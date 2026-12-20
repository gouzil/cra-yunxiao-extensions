import { CloudHttpClient } from "./httpClient";
import { ApiError } from "./apiError";
import {
  parseAccount,
  parseCiCheckList,
  parseMrDetailData,
  parseMrList,
  parsePatchSets,
  parseRepoDetail,
  parseRepoList,
  pickCurrentPatchSet,
} from "./codeupAdapter";
import { parsePipelineList, fetchLatestPipelineRun } from "./flowAdapter";
import type {
  AccountInfo,
  CiCheckInfo,
  FlowRunSummary,
  MrDetailData,
  MrSummary,
  PatchSetInfo,
  PipelineBinding,
  RepoInfo,
} from "../shared/types";

export interface CloudBackend {
  connectionId: string;
  verifyAccount(): Promise<AccountInfo>;
  getRepository(ref: number | string): Promise<RepoInfo | null>;
  searchRepositories(query: string): Promise<{ repos: RepoInfo[]; truncated: boolean }>;
  listMyMRs(): Promise<{ items: MrSummary[]; truncated: boolean }>;
  listReviewMRs(): Promise<{ items: MrSummary[]; truncated: boolean }>;
  getMrDetail(localId: number): Promise<MrDetailData>;
  /** 当前版本：MERGE_SOURCE + 最大 versionNo；无法确认时 patch=null。 */
  getCurrentPatchSet(localId: number): Promise<{ patch: PatchSetInfo | null; certain: boolean }>;
  getCiCheck(localId: number, patch: PatchSetInfo): Promise<CiCheckInfo>;
  searchPipelines(query: string): Promise<{ items: PipelineBinding[]; truncated: boolean }>;
  latestPipelineRun(pipelineId: number): Promise<{ run: FlowRunSummary | null; hasRunRecord: boolean }>;
}

export interface RealBackendOptions {
  client: CloudHttpClient;
  orgId: string;
  repoId: number;
  accountId: string;
}

function codeupBase(orgId: string): string {
  return "/oapi/v1/codeup/organizations/" + encodeURIComponent(orgId);
}
function flowBase(orgId: string): string {
  return "/oapi/v1/flow/organizations/" + encodeURIComponent(orgId);
}

/**
 * 从粘贴内容提取可查询的仓库标识：
 * - 纯数字 → 数值 ID；
 * - URL（codeup.aliyun.com/org/ns/repo 等）→ 截取含组织/命名空间段，URL 编码一次；
 * - 裸路径 → 直接编码一次。
 */
export function normalizeRepoRef(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return t;
  let path = t;
  try {
    if (/^https?:\/\//.test(t)) {
      const u = new URL(t);
      path = u.pathname.replace(/^\//, "").replace(/\.git$/, "");
    } else if (t.includes("/")) {
      path = t.replace(/\.git$/, "");
    }
  } catch {
    return null;
  }
  path = path.replace(/\/$/, "");
  if (!path || path.includes("..") || path.includes("//")) return null;
  return encodeURIComponent(path);
}

export class RealBackend implements CloudBackend {
  readonly connectionId: string;
  private readonly client: CloudHttpClient;
  private readonly orgId: string;
  private readonly repoId: number;
  private readonly accountId: string;

  constructor(opts: RealBackendOptions) {
    this.client = opts.client;
    this.orgId = opts.orgId;
    this.repoId = opts.repoId;
    this.accountId = opts.accountId;
    this.connectionId = opts.orgId;
  }

  async verifyAccount(): Promise<AccountInfo> {
    const { data } = await this.client.getOne<unknown>({
      op: "platform.user",
      path: "/oapi/v1/platform/user",
    });
    const acc = parseAccount(data);
    if (!acc.id) throw new ApiError("账号接口未返回用户 ID", { code: "UNKNOWN" });
    return acc;
  }

  async getRepository(ref: number | string): Promise<RepoInfo | null> {
    const { data } = await this.client.getOne<unknown>({
      op: "codeup.repoDetail",
      path: codeupBase(this.orgId) + "/repositories/" + String(ref),
    });
    return parseRepoDetail(data);
  }

  async searchRepositories(query: string): Promise<{ repos: RepoInfo[]; truncated: boolean }> {
    const q = query.trim().toLowerCase();
    const page = await this.client.getList<unknown>({
      op: "codeup.repoList",
      path: codeupBase(this.orgId) + "/repositories",
      query: q ? { search: q } : undefined,
      perPage: 20,
      maxPages: 2,
    });
    const repos = parseRepoList(page.items);
    // search 参数是否被服务端支持未验证：客户端按路径二次过滤，保证结果贴合查询。
    const filtered = q
      ? repos.filter((r) => r.nameWithNamespace.toLowerCase().includes(q) || r.path.toLowerCase().includes(q))
      : repos;
    return { repos: filtered, truncated: page.truncated };
  }

  private async listMRs(kind: "author" | "reviewer"): Promise<{ items: MrSummary[]; truncated: boolean }> {
    const res = await this.client.getList<unknown>({
      op: kind === "author" ? "codeup.myMRs" : "codeup.reviewMRs",
      path: codeupBase(this.orgId) + "/changeRequests",
      query: {
        projectIds: this.repoId,
        [kind === "author" ? "authorIds" : "reviewerIds"]: this.accountId,
        state: "opened",
      },
      perPage: 20,
      maxPages: 5,
    });
    return { items: parseMrList(res.items), truncated: res.truncated };
  }

  listMyMRs(): Promise<{ items: MrSummary[]; truncated: boolean }> {
    return this.listMRs("author");
  }

  listReviewMRs(): Promise<{ items: MrSummary[]; truncated: boolean }> {
    return this.listMRs("reviewer");
  }

  async getMrDetail(localId: number): Promise<MrDetailData> {
    const { data } = await this.client.getOne<unknown>({
      op: "codeup.mrDetail",
      path: codeupBase(this.orgId) + "/repositories/" + this.repoId + "/changeRequests/" + localId,
    });
    return parseMrDetailData(data);
  }

  async getCurrentPatchSet(localId: number): Promise<{ patch: PatchSetInfo | null; certain: boolean }> {
    const res = await this.client.getList<unknown>({
      op: "codeup.patchSets",
      path:
        codeupBase(this.orgId) +
        "/repositories/" +
        this.repoId +
        "/changeRequests/" +
        localId +
        "/diffs/patches",
      perPage: 50,
      maxPages: 2,
    });
    const patches = parsePatchSets(res.items);
    const patch = pickCurrentPatchSet(patches);
    // 分页截断时可能漏掉更新的版本 → certain=false，UI 显示“待确认”。
    return { patch, certain: patch !== null && !res.truncated };
  }

  async getCiCheck(localId: number, patch: PatchSetInfo): Promise<CiCheckInfo> {
    const { data } = await this.client.getOne<unknown>({
      op: "codeup.ciCheckList",
      path:
        codeupBase(this.orgId) +
        "/repositories/" +
        this.repoId +
        "/changeRequests/" +
        localId +
        "/ciCheckList",
      query: { patchSetBizId: patch.patchSetBizId },
    });
    return parseCiCheckList(data, patch.patchSetBizId, patch.versionNo, patch.commitId);
  }

  async searchPipelines(query: string): Promise<{ items: PipelineBinding[]; truncated: boolean }> {
    const q = query.trim().toLowerCase();
    const res = await this.client.getList<unknown>({
      op: "flow.pipelines",
      path: flowBase(this.orgId) + "/pipelines",
      query: q ? { search: q } : undefined,
      perPage: 50,
      maxPages: 2,
    });
    const all = parsePipelineList(res.items);
    const filtered = q ? all.filter((p) => p.pipelineName.toLowerCase().includes(q)) : all;
    return { items: filtered, truncated: res.truncated };
  }

  latestPipelineRun(pipelineId: number): Promise<{ run: FlowRunSummary | null; hasRunRecord: boolean }> {
    return fetchLatestPipelineRun(this.client, this.orgId, pipelineId);
  }
}
