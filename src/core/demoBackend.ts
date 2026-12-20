import { ApiError } from "./apiError";
import { getFixtureSet } from "./fixtures";
import type { CloudBackend } from "./backend";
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
import { parsePipelineList } from "./flowAdapter";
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
import type { DemoKind } from "../shared/types";

export class DemoBackend implements CloudBackend {
  readonly connectionId: string;
  private readonly fx: ReturnType<typeof getFixtureSet>;
  private readonly orgId: string;
  private readonly repoId: number;

  constructor(orgId: string, repoId: number, kind: DemoKind) {
    this.connectionId = "demo-" + orgId;
    this.orgId = orgId;
    this.repoId = repoId;
    this.fx = getFixtureSet(kind);
  }

  private maybeFail(op: string): void {
    const fail = this.fx.fail[op];
    if (fail) {
      throw new ApiError(fail.message, {
        code:
          fail.status === 401
            ? "AUTH_REQUIRED"
            : fail.status === 403
              ? "PERMISSION_DENIED"
              : fail.status === 404
                ? "NOT_FOUND"
                : fail.status === 429
                  ? "RATE_LIMITED"
                  : "UNKNOWN",
        status: fail.status,
        requestId: "demo-trace-" + op,
        retryAfterMs: fail.retryAfterMs ?? null,
      });
    }
  }

  async verifyAccount(): Promise<AccountInfo> {
    this.maybeFail("platform.user");
    return parseAccount(this.fx.account);
  }

  async getRepository(ref: number | string): Promise<RepoInfo | null> {
    const id = Number(ref);
    const raw = this.fx.repos.find((r) => (r as { id?: unknown }).id === id);
    return raw ? parseRepoDetail(raw) : null;
  }

  async searchRepositories(query: string): Promise<{ repos: RepoInfo[]; truncated: boolean }> {
    this.maybeFail("codeup.repoList");
    const q = query.trim().toLowerCase();
    const all = parseRepoList(this.fx.repos);
    const filtered = q
      ? all.filter((r) => r.nameWithNamespace.toLowerCase().includes(q) || r.path.toLowerCase().includes(q))
      : all;
    return { repos: filtered, truncated: this.fx.kind === "multi-page" };
  }

  async listMyMRs(): Promise<{ items: MrSummary[]; truncated: boolean }> {
    this.maybeFail("codeup.myMRs");
    return { items: parseMrList(this.fx.myMRs), truncated: this.fx.kind === "multi-page" };
  }

  async listReviewMRs(): Promise<{ items: MrSummary[]; truncated: boolean }> {
    this.maybeFail("codeup.reviewMRs");
    return { items: parseMrList(this.fx.reviewMRs), truncated: this.fx.kind === "multi-page" };
  }

  async getMrDetail(localId: number): Promise<MrDetailData> {
    this.maybeFail("codeup.mrDetail");
    return parseMrDetailData(
      this.fx.detail[String(localId)] ?? {
        allRequirementsPass: false,
        conflictCheckStatus: "NO_CONFLICT",
        checkList: {
          needAttentionItems: [],
          requirementRuleItems: [{ itemType: "REVIEWER_APPROVED_CHECK", pass: false }],
        },
      },
    );
  }

  async getCurrentPatchSet(localId: number): Promise<{ patch: PatchSetInfo | null; certain: boolean }> {
    this.maybeFail("codeup.patchSets");
    const patches = parsePatchSets(this.fx.patches[String(localId)] ?? []);
    const patch = pickCurrentPatchSet(patches);
    return { patch, certain: patch !== null };
  }

  async getCiCheck(localId: number, patch: PatchSetInfo): Promise<CiCheckInfo> {
    this.maybeFail("codeup.ciCheckList");
    const raw = this.fx.ci[patch.patchSetBizId] ?? { check_list: [], check_stat_info: null, latest: true };
    return parseCiCheckList(raw, patch.patchSetBizId, patch.versionNo, patch.commitId);
  }

  async searchPipelines(query: string): Promise<{ items: PipelineBinding[]; truncated: boolean }> {
    this.maybeFail("flow.pipelines");
    const q = query.trim().toLowerCase();
    const all = parsePipelineList(this.fx.pipelines);
    const filtered = q ? all.filter((p) => p.pipelineName.toLowerCase().includes(q)) : all;
    return { items: filtered, truncated: false };
  }

  async latestPipelineRun(
    pipelineId: number,
  ): Promise<{ run: FlowRunSummary | null; hasRunRecord: boolean }> {
    this.maybeFail("flow.latestRun");
    if (this.fx.latestRun === null) return { run: null, hasRunRecord: false };
    const r = this.fx.latestRun as {
      pipelineId?: unknown;
      pipelineRunId?: unknown;
      status?: unknown;
      stages?: unknown;
    };
    return {
      hasRunRecord: true,
      run: {
        pipelineId: Number(r.pipelineId) || pipelineId,
        pipelineRunId: Number(r.pipelineRunId) || 1,
        status: typeof r.status === "string" ? r.status : "UNKNOWN",
        createTimeMs: 1797497976000,
        updateTimeMs: 1797498100000,
        webUrl: "https://flow.aliyun.com/pipelines/90001/builds/335",
        stages: [],
        triggerLabel: null,
      },
    };
  }
}
