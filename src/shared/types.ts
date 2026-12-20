// 共享领域模型与设置（不存 PAT、不存原始 API 响应、不存代码）。
export type Edition = "center" | "region";

export interface PipelineBinding {
  pipelineId: number;
  pipelineName: string;
}

/** storage.local 中的持久设置（非敏感）。 */
export interface Settings {
  schemaVersion: 1;
  edition: Edition;
  /** Region 版实例域名，保留配置但不对外标为已支持。 */
  regionBaseUrl: string | null;
  orgId: string;
  repoId: number | null;
  /** 展示名，如 "cro/api"（nameWithNamespace 或用户粘贴的路径）。 */
  repoName: string | null;
  /** 默认关注目标分支，如 rdev。 */
  defaultBranch: string;
  pipelineBinding: PipelineBinding | null;
  refreshSeconds: number;
  demoMode: boolean;
  /** 演示数据集：ok/empty/multi-page/... */
  demoKind: DemoKind;
  updatedAt: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: 1,
  edition: "center",
  regionBaseUrl: null,
  orgId: "",
  repoId: null,
  repoName: null,
  defaultBranch: "rdev",
  pipelineBinding: null,
  refreshSeconds: 60,
  demoMode: false,
  demoKind: "ok",
  updatedAt: null,
};

export interface AccountInfo {
  id: string;
  name: string;
  lastOrganization: string | null;
}

export type VerifyPath = "account" | "repo" | "mr" | "flow";

export interface VerifyStepResult {
  path: VerifyPath;
  ok: boolean;
  message: string;
}

export interface ConnectResult {
  connected: boolean;
  connectionId: string | null;
  account: AccountInfo | null;
  repo: RepoInfo | null;
  steps: VerifyStepResult[];
}

export interface RepoInfo {
  id: number;
  path: string;
  nameWithNamespace: string;
  webUrl: string | null;
  defaultBranch: string | null;
  description: string | null;
}

export interface ReviewerSummary {
  id: number;
  name: string;
  userId: string | null;
  hasReviewed: boolean;
  reviewTime: string | null;
}

/** 仓库编号为 localId（库内编号）。 */
export interface MrSummary {
  localId: number;
  mrBizId: string | null;
  title: string;
  /** 原始枚举（UNDER_REVIEW / TO_BE_MERGED / ...），未知枚举安全显示。 */
  state: string;
  workInProgress: boolean;
  authorId: string | null;
  authorName: string;
  sourceBranch: string;
  targetBranch: string;
  updatedAt: string | null;
  hasConflict: boolean;
  unResolvedCommentCount: number;
  changeSizeBucket: string | null;
  reviewers: ReviewerSummary[];
  detailUrl: string | null;
  webUrl: string | null;
}

/** 待我评审：按当前用户在该 MR 上的状态区分。 */
export type ReviewFlag = "pending" | "done" | "unknown";

export interface ReviewItem extends MrSummary {
  reviewFlag: ReviewFlag;
  /** 服务端 reviewers 中当前用户的状态是否可确认。 */
  reviewFlagConfirmable: boolean;
}

export interface PatchSetInfo {
  patchSetBizId: string;
  commitId: string;
  versionNo: number;
  patchSetName: string | null;
  ref: string | null;
}

export interface CiCheckItem {
  taskName: string;
  state: string;
  required: boolean;
  /** FLOW / SCAN / COMMIT_STATUS 等来源。 */
  source: string | null;
  buildUrl: string | null;
  pipelineId: number | null;
  invalid: boolean;
}

export interface CiSummaryCounts {
  success: number;
  fail: number;
  running: number;
  error: number;
  /** 服务器返回但没有认识的状态。 */
  unknown: number;
}

export interface CiCheckInfo {
  patchSetBizId: string;
  versionNo: number;
  commitId: string;
  latest: boolean | null;
  items: CiCheckItem[];
  counts: CiSummaryCounts | null;
  fetchedAt: number;
}

export interface MrDetailData {
  allRequirementsPass: boolean | null;
  conflictCheckStatus: string | null;
  requirementItems: { itemType: string; pass: boolean }[];
  needAttentionItems: string[];
}

export interface FlowRunSummary {
  pipelineId: number;
  pipelineRunId: number;
  status: string;
  createTimeMs: number | null;
  updateTimeMs: number | null;
  webUrl: string | null;
  stages: { name: string; status: string }[];
  /** 触发类型说明（按 triggerMode 数字映射；未知显示为空）。 */
  triggerLabel: string | null;
}

export interface SectionError {
  code: ErrorCode;
  message: string;
  retryAfterMs?: number;
  requestId?: string;
}

export type ErrorCode =
  | "AUTH_REQUIRED"
  | "PERMISSION_DENIED"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "NETWORK_ERROR"
  | "TIMEOUT"
  | "INVALID_ARGUMENT"
  | "NOT_CONNECTED"
  | "DEMO_UNAVAILABLE"
  | "UNKNOWN";

export interface ExpandedMr {
  connectionId: string;
  repoId: number;
  localId: number;
  patchSet: PatchSetInfo | null;
  patchError: SectionError | null;
  detail: MrDetailData | null;
  detailError: SectionError | null;
  ci: CiCheckInfo | null;
  ciError: SectionError | null;
}

export interface SectionData<T> {
  items: T[];
  /** 存在未加载的后续分页。 */
  truncated: boolean;
  error: SectionError | null;
  fetchedAt: number | null;
}

export interface DashboardData {
  connectionId: string | null;
  repoId: number | null;
  repoName: string | null;
  defaultBranch: string;
  fetchedAt: number | null;
  my: SectionData<MrSummary>;
  review: SectionData<ReviewItem> & { branchFilterApplied: boolean; rawCount: number };
  flow: {
    /** 绑定的流水线名。 */
    pipelineName: string | null;
    run: FlowRunSummary | null;
    /** 最近一次运行记录是否存在（404 无记录 ≠ 失败）。 */
    hasRunRecord: boolean;
    error: SectionError | null;
    fetchedAt: number | null;
  };
  expanded: Record<string, ExpandedMr>;
}

export interface DiagnosticEntry {
  at: number;
  op: string;
  status: number | null;
  code: string | null;
  requestId: string | null;
  ms: number;
}

export type DemoKind =
  | "ok"
  | "empty"
  | "multi-page"
  | "both-repos"
  | "review-done"
  | "draft"
  | "forbidden"
  | "rate-limit"
  | "unknown-enum"
  | "no-flow-run"
  | "auth"
  | "missing-status";

export interface CloudDiagnosticsState {
  version: string;
  lastError: DiagnosticEntry | null;
}

export interface CloudConnState {
  connected: boolean;
  connectionId: string | null;
  accountName: string | null;
  tokenStored: boolean;
}
