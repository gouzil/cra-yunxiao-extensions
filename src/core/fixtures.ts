// 合成演示数据（脱敏）：结构对照真实响应，业务内容全部虚构。
import type { DemoKind } from "../shared/types";

export interface FixtureSet {
  kind: DemoKind;
  account: { id: string; name: string };
  repos: unknown[];
  myMRs: unknown[];
  reviewMRs: unknown[];
  detail: Record<string, unknown>;
  patches: Record<string, unknown[]>;
  ci: Record<string, unknown>;
  pipelines: unknown[];
  latestRun: unknown;
  /** 特定操作的失败（op → ApiError 描述）。 */
  fail: Record<string, { status: number; code: string; message: string; retryAfterMs?: number }>;
}

const USER_ID = "demo-user-0001";
const A = { id: 7001, name: "演示作者甲", userId: USER_ID, state: "active", email: "a@example.test" };
const B = {
  id: 7002,
  name: "演示作者乙",
  userId: "demo-user-0002",
  state: "active",
  email: "b@example.test",
};
const ME = { id: 7001, name: "演示用户", userId: USER_ID, state: "active", email: "me@example.test" };

function reviewer(name: string, userId: string, id: number, hasReviewed: boolean, reviewTime: string | null) {
  return {
    id,
    name,
    userId,
    hasReviewed,
    hasCommented: false,
    reviewTime,
    state: "active",
    email: name + "@example.test",
  };
}

function mrRaw(o: {
  localId: number;
  title: string;
  state?: string;
  wip?: boolean;
  author?: unknown;
  reviewers?: unknown[];
  targetBranch?: string;
  sourceBranch?: string;
  updatedAt?: string;
  hasConflict?: boolean;
  unresolved?: number;
  bucket?: string | null;
  noReviewerFlag?: boolean;
}): unknown {
  return {
    localId: o.localId,
    mrBizId: "biz-" + o.localId + "-" + Math.random().toString(16).slice(2, 10),
    projectId: 9001,
    title: o.title,
    state: o.state ?? "UNDER_REVIEW",
    workInProgress: o.wip ?? false,
    author: o.author ?? A,
    reviewers: o.reviewers ?? [reviewer("演示评审丙", "demo-user-0003", 7003, false, null)],
    sourceBranch: o.sourceBranch ?? "feat/demo-" + o.localId,
    targetBranch: o.targetBranch ?? "rdev",
    updatedAt: o.updatedAt ?? "2026-12-15T10:00:00+08:00",
    hasConflict: o.hasConflict ?? false,
    unResolvedCommentCount: o.unresolved ?? 2,
    changeSizeBucket: o.bucket ?? "M",
    detailUrl: "https://codeup.aliyun.com/demo-org/demo/cro-api/change/" + o.localId,
    webUrl: "https://codeup.aliyun.com/demo-org/demo/cro-api",
    totalCommentCount: 3,
  };
}

function repoRaw(id: number, ns: string, name: string): unknown {
  return {
    id,
    name,
    path: name,
    namespaceId: 1000 + id,
    nameWithNamespace: "demo-org / " + ns + " / " + name,
    pathWithNamespace: "demo-org/" + ns + "/" + name,
    webUrl: "https://codeup.aliyun.com/demo-org/" + ns + "/" + name,
    httpUrlToRepo: "https://codeup.aliyun.com/demo-org/" + ns + "/" + name + ".git",
    defaultBranch: "rdev",
    description: "演示仓库",
    visibility: "private",
    archived: false,
  };
}

function patchRaw(versionNo: number, mergeSource = true): unknown {
  return {
    commitId: "c" + String(versionNo).padStart(8, "0") + "abcdef0123456789abcdef0123456789",
    createTime: "2026-12-1" + versionNo + "T10:00:00+08:00",
    mrBizId: "biz-1",
    patchSetBizId: "ps" + String(versionNo).padStart(4, "0"),
    patchSetName: "版本" + versionNo,
    ref: "refs/changes/1/" + versionNo,
    relatedMergeItemType: mergeSource ? "MERGE_SOURCE" : "MERGE_TARGET",
    shortId: "c" + versionNo,
    user_id: 7001,
    versionNo,
  };
}

function ciRaw(states: string[], latest = true): unknown {
  return {
    check_list: states.map((s, i) => ({
      build_id: 100 + i,
      build_url: "https://flow.aliyun.com/pipelines/90001/builds/" + (100 + i),
      ci_test_check_type: "FLOW",
      invalid: false,
      pipeline_id: 90001,
      required: i === 0,
      state: s,
      task_name: "演示检查" + (i + 1),
    })),
    check_runs: null,
    check_stat_info: {
      success_count: states.filter((s) => s === "PASS").length,
      failure_count: states.filter((s) => s === "FAIL").length,
      error_count: states.filter((s) => s === "ERROR").length,
      in_progress_count: states.filter((s) => s === "RUNNING" || s === "IN_PROGRESS").length,
      running_count: 0,
    },
    commit_statuses: [],
    display_type: "DISPLAY_CHECK_RUN_RECORD",
    item_count: states.length,
    latest,
  };
}

function runRaw(status: string): unknown {
  return {
    updateTime: 1797498100000,
    createTime: 1797497976000,
    pipelineId: 90001,
    pipelineRunId: 335,
    status,
    triggerMode: 3,
    stageGroup: [["check"]],
    groups: [{ name: "合并请求校验", id: 1 }],
    pipelineType: "PIPELINEASCODE",
    stages: [
      {
        name: "合并请求校验",
        stageInfo: {
          startTime: 1797497978000,
          endTime: 1797498101000,
          name: "合并请求校验",
          status,
          id: 413147526,
          jobs: [],
        },
      },
    ],
  };
}

function build(kind: DemoKind): FixtureSet {
  const f: FixtureSet = {
    kind,
    account: { id: USER_ID, name: "演示用户" },
    repos: [repoRaw(9001, "cro", "api")],
    myMRs: [],
    reviewMRs: [],
    detail: {},
    patches: {},
    ci: {},
    pipelines: [
      {
        pipelineId: 90001,
        pipelineName: "演示-拉取校验",
        createAccountId: USER_ID,
        createTime: 1796104070000,
      },
    ],
    latestRun: runRaw("SUCCESS"),
    fail: {},
  };

  switch (kind) {
    case "empty":
      f.myMRs = [];
      f.reviewMRs = [];
      f.latestRun = null;
      break;
    case "multi-page":
      f.repos = [
        repoRaw(9001, "cro", "api"),
        repoRaw(9002, "cro", "gateway"),
        repoRaw(9003, "cro", "web"),
        repoRaw(9004, "mic", "server"),
        repoRaw(9005, "base", "asr"),
        repoRaw(9006, "argus", "ops"),
        repoRaw(9007, "argus", "cna"),
      ];
      for (let i = 1; i <= 7; i++)
        f.myMRs.push(
          mrRaw({
            localId: i,
            title: "分页演示变更 " + i,
            author: i % 2 ? A : B,
            targetBranch: i % 3 ? "rdev" : "main",
          }),
        );
      for (let i = 1; i <= 7; i++)
        f.reviewMRs.push(
          mrRaw({
            localId: i,
            title: "分页评审 " + i,
            reviewers: [reviewer("演示评审丙", "demo-user-0003", 7003, false, null)],
          }),
        );
      f.patches["1"] = [patchRaw(1)];
      f.ci["ps0001"] = ciRaw(["PASS"]);
      break;
    case "both-repos":
      f.repos = [repoRaw(9001, "cro", "api"), repoRaw(9011, "cro-admin", "api")];
      f.myMRs = [mrRaw({ localId: 1, title: "仓库一 MR #1" }), mrRaw({ localId: 1, title: "仓库二 MR #1" })];
      f.reviewMRs = [
        mrRaw({
          localId: 1,
          title: "仓库一评审 #1",
          reviewers: [reviewer("演示用户", USER_ID, 7001, false, null)],
        }),
      ];
      f.patches["1"] = [patchRaw(1)];
      f.ci["ps0001"] = ciRaw(["PASS"]);
      break;
    case "review-done":
      f.reviewMRs = [
        mrRaw({
          localId: 21,
          title: "已评审示例",
          reviewers: [reviewer("演示用户", USER_ID, 7001, true, "2026-12-14T09:00:00+08:00")],
        }),
        mrRaw({
          localId: 22,
          title: "另一已评审示例",
          reviewers: [reviewer("演示用户", USER_ID, 7001, true, "2026-12-13T09:00:00+08:00")],
        }),
      ];
      break;
    case "draft":
      f.myMRs = [
        mrRaw({ localId: 31, title: "草稿 MR", wip: true, state: "UNDER_REVIEW" }),
        mrRaw({ localId: 32, title: "DRAFT 状态 MR", state: "DRAFT" }),
      ];
      f.patches["31"] = [patchRaw(1)];
      f.ci["ps0001"] = ciRaw(["PASS"]);
      break;
    case "forbidden":
      f.fail["codeup.repoList"] = { status: 403, code: "FORBIDDEN_REPO", message: "没有仓库读取权限" };
      break;
    case "rate-limit":
      f.fail["codeup.reviewMRs"] = {
        status: 429,
        code: "RATE_LIMIT",
        message: "请求过于频繁",
        retryAfterMs: 30_000,
      };
      break;
    case "unknown-enum":
      f.myMRs = [mrRaw({ localId: 41, title: "未知状态 MR", state: "MYSTERIOUS_STATE" })];
      f.reviewMRs = [mrRaw({ localId: 42, title: "未知评审 MR", reviewers: [] })];
      f.patches["41"] = [patchRaw(1), patchRaw(2)];
      f.ci["ps0002"] = ciRaw(["WEIRD", "PASS"]);
      f.latestRun = runRaw("BLOOP");
      break;
    case "no-flow-run":
      f.latestRun = null;
      break;
    case "auth":
      f.fail["platform.user"] = { status: 401, code: "UNAUTHORIZED", message: "令牌无效或已过期" };
      break;
    case "missing-status":
      f.myMRs = [
        mrRaw({
          localId: 51,
          title: "缺失状态字段 MR",
          reviewers: [{ id: 7001, name: "演示用户", userId: USER_ID }],
        }),
      ];
      f.patches["51"] = [patchRaw(1, false)];
      f.ci["ps0001"] = {
        check_list: [
          { task_name: "无状态检查", build_url: "https://flow.aliyun.com/pipelines/90001/builds/1" },
        ],
        check_stat_info: null,
        latest: false,
      };
      break;
    default: // ok
      f.myMRs = [
        mrRaw({
          localId: 101,
          title: "feat: 演示变更一",
          author: A,
          updatedAt: "2026-12-16T10:00:00+08:00",
          unresolved: 12,
        }),
        mrRaw({
          localId: 102,
          title: "fix: 演示变更二",
          author: A,
          state: "TO_BE_MERGED",
          updatedAt: "2026-12-15T10:00:00+08:00",
          unresolved: 0,
          bucket: "S",
        }),
      ];
      f.reviewMRs = [
        mrRaw({
          localId: 103,
          title: "评审中：等待我的意见",
          sourceBranch: "feat/pending",
          reviewers: [reviewer("演示用户", USER_ID, 7001, false, null)],
        }),
        mrRaw({
          localId: 104,
          title: "评审完成：已给出意见",
          sourceBranch: "feat/done",
          reviewers: [reviewer("演示用户", USER_ID, 7001, true, "2026-12-13T09:00:00+08:00")],
        }),
        mrRaw({
          localId: 105,
          title: "评审人名单里没有我",
          sourceBranch: "feat/not-me",
          reviewers: [reviewer("演示评审丁", "demo-user-0004", 7004, false, null)],
        }),
      ];
      f.patches["101"] = [patchRaw(1), patchRaw(2), patchRaw(3), patchRaw(4)];
      f.patches["103"] = [patchRaw(1)];
      f.ci["ps0004"] = ciRaw(["PASS"]);
      f.ci["ps0001"] = ciRaw(["FAIL", "RUNNING"]);
      f.latestRun = runRaw("SUCCESS");
      break;
  }
  return f;
}

export function getFixtureSet(kind: DemoKind): FixtureSet {
  return build(kind);
}
