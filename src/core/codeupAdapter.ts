import type { CloudHttpClient, PageResult } from "./httpClient";
import type {
  AccountInfo,
  CiCheckInfo,
  CiCheckItem,
  MrDetailData,
  MrSummary,
  PatchSetInfo,
  RepoInfo,
  ReviewerSummary,
} from "../shared/types";

export type BackendGetList<T> = (opts: Parameters<CloudHttpClient["getList"]>[0]) => Promise<PageResult<T>>;

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function bool(v: unknown): boolean {
  return v === true;
}
function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function parseAccount(raw: unknown): AccountInfo {
  const r = asRecord(raw) ?? {};
  return {
    id: str(r.id) ?? "",
    name: str(r.name) ?? "",
    lastOrganization: str(r.lastOrganization) ?? null,
  };
}

function parseReviewer(raw: unknown): ReviewerSummary {
  const r = asRecord(raw) ?? {};
  return {
    id: num(r.id) ?? -1,
    name: str(r.name) ?? "",
    userId: str(r.userId) ?? null,
    hasReviewed: r.hasReviewed === true,
    reviewTime: str(r.reviewTime) ?? null,
  };
}

export function parseRepoList(raw: unknown): RepoInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: RepoInfo[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    const id = num(r.id);
    if (id === null) continue;
    out.push({
      id,
      path: str(r.path) ?? "",
      nameWithNamespace: str(r.nameWithNamespace) ?? str(r.path) ?? "",
      webUrl: str(r.webUrl) ?? null,
      defaultBranch: str(r.defaultBranch) ?? null,
      description: str(r.description) ?? null,
    });
  }
  return out;
}

export function parseRepoDetail(raw: unknown): RepoInfo | null {
  const r = asRecord(raw);
  if (!r) return null;
  const id = num(r.id);
  if (id === null) return null;
  return {
    id,
    path: str(r.path) ?? "",
    nameWithNamespace: str(r.nameWithNamespace) ?? str(r.path) ?? "",
    webUrl: str(r.webUrl) ?? null,
    defaultBranch: str(r.defaultBranch) ?? null,
    description: str(r.description) ?? null,
  };
}

export function parseMrList(raw: unknown): MrSummary[] {
  if (!Array.isArray(raw)) return [];
  const out: MrSummary[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    const localId = num(r.localId);
    if (localId === null) continue;
    const author = asRecord(r.author) ?? {};
    const reviewersRaw = Array.isArray(r.reviewers) ? r.reviewers : [];
    out.push({
      localId,
      mrBizId: str(r.mrBizId) ?? null,
      title: str(r.title) ?? "(无标题)",
      state: str(r.state) ?? "UNKNOWN",
      workInProgress: r.workInProgress === true,
      authorId: str(author.userId) ?? null,
      authorName: str(author.name) ?? "",
      sourceBranch: str(r.sourceBranch) ?? "?",
      targetBranch: str(r.targetBranch) ?? "?",
      updatedAt: str(r.updatedAt) ?? null,
      hasConflict: r.hasConflict === true,
      unResolvedCommentCount: num(r.unResolvedCommentCount) ?? 0,
      changeSizeBucket: str(r.changeSizeBucket) ?? null,
      reviewers: reviewersRaw.map(parseReviewer),
      detailUrl: str(r.detailUrl) ?? null,
      webUrl: str(r.webUrl) ?? null,
    });
  }
  return out;
}

export function parseMrDetailData(raw: unknown): MrDetailData {
  const r = asRecord(raw) ?? {};
  const checkList = asRecord(r.checkList);
  const requirementItems: { itemType: string; pass: boolean }[] = [];
  const needAttentionItems: string[] = [];
  if (checkList) {
    if (Array.isArray(checkList.requirementRuleItems)) {
      for (const ri of checkList.requirementRuleItems) {
        const rr = asRecord(ri);
        if (!rr) continue;
        requirementItems.push({
          itemType: str(rr.itemType) ?? "UNKNOWN_RULE",
          pass: rr.pass === true,
        });
      }
    }
    if (Array.isArray(checkList.needAttentionItems)) {
      for (const n of checkList.needAttentionItems) {
        const s = str(n);
        if (s) needAttentionItems.push(s);
      }
    }
  }
  return {
    allRequirementsPass:
      r.allRequirementsPass === true || r.allRequirementsPass === false ? r.allRequirementsPass : null,
    conflictCheckStatus: str(r.conflictCheckStatus) ?? null,
    requirementItems,
    needAttentionItems,
  };
}

export function parsePatchSets(raw: unknown): PatchSetInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: PatchSetInfo[] = [];
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    const patchSetBizId = str(r.patchSetBizId);
    const versionNo = num(r.versionNo);
    if (!patchSetBizId || versionNo === null) continue;
    out.push({
      patchSetBizId,
      commitId: str(r.commitId) ?? "",
      versionNo,
      patchSetName: str(r.patchSetName) ?? null,
      ref: str(r.ref) ?? null,
    });
  }
  return out;
}

/**
 * 当前版本：取源侧（MERGE_SOURCE）versionNo 最大的 patch set。
 * 无法确认（没有 MERGE_SOURCE 记录）时返回 null，由 UI 显示“待确认”并跳官网。
 */
export function pickCurrentPatchSet(
  patches: PatchSetInfo[],
  relatedMergeItemTypes: Record<string, string> = {},
): PatchSetInfo | null {
  const ranked = patches.filter(
    (p) => (relatedMergeItemTypes[p.patchSetBizId] ?? "MERGE_SOURCE") === "MERGE_SOURCE",
  );
  if (ranked.length === 0) return null;
  let best = ranked[0]!;
  for (const p of ranked) {
    if (p.versionNo > best.versionNo) best = p;
  }
  return best;
}

export function parseCiCheckList(
  raw: unknown,
  patchSetBizId: string,
  versionNo: number,
  commitId: string,
): CiCheckInfo {
  const r = asRecord(raw) ?? {};
  const items: CiCheckItem[] = [];
  const list = Array.isArray(r.check_list) ? r.check_list : [];
  const counts = { success: 0, fail: 0, running: 0, error: 0, unknown: 0 };
  const stat = asRecord(r.check_stat_info);
  for (const item of list) {
    const it = asRecord(item);
    if (!it) continue;
    const state = str(it.state) ?? "";
    if (state === "PASS") counts.success++;
    else if (state === "FAIL") counts.fail++;
    else if (state === "RUNNING" || state === "IN_PROGRESS") counts.running++;
    else if (state === "ERROR") counts.error++;
    else counts.unknown++;
    items.push({
      taskName: str(it.task_name) ?? str(it.name) ?? "(未命名检查)",
      state,
      required: it.required === true,
      source: str(it.ci_test_check_type) ?? null,
      buildUrl: str(it.build_url) ?? null,
      pipelineId: num(it.pipeline_id),
      invalid: it.invalid === true,
    });
  }
  return {
    patchSetBizId,
    versionNo,
    commitId,
    latest: r.latest === true || r.latest === false ? r.latest : null,
    items,
    counts,
    fetchedAt: Date.now(),
  };
}
