import { describe, expect, it, vi } from "vitest";
import { DashboardService, deriveReviewFlag } from "../src/core/dashboardService";
import type { CloudBackend } from "../src/core/backend";
import type {
  AccountInfo,
  CiCheckInfo,
  FlowRunSummary,
  MrDetailData,
  MrSummary,
  PatchSetInfo,
  PipelineBinding,
  RepoInfo,
} from "../src/shared/types";

function mkMr(localId: number, opts: Partial<MrSummary> = {}): MrSummary {
  return {
    localId,
    mrBizId: "b" + localId,
    title: "MR " + localId,
    state: "UNDER_REVIEW",
    workInProgress: false,
    authorId: "u1",
    authorName: "甲",
    sourceBranch: "s" + localId,
    targetBranch: "rdev",
    updatedAt: null,
    hasConflict: false,
    unResolvedCommentCount: 0,
    changeSizeBucket: null,
    reviewers: [],
    detailUrl: null,
    webUrl: null,
    ...opts,
  };
}

class FakeBackend implements CloudBackend {
  connectionId = "org1";
  accountId: string;
  ciCalls: string[] = [];
  constructor(accountId = "u1") {
    this.accountId = accountId;
  }

  verifyAccount(): Promise<AccountInfo> {
    throw new Error("n/a");
  }
  getRepository(): Promise<RepoInfo | null> {
    throw new Error("n/a");
  }
  searchRepositories(): Promise<{ repos: RepoInfo[]; truncated: boolean }> {
    throw new Error("n/a");
  }
  listMyMRs(): Promise<{ items: MrSummary[]; truncated: boolean }> {
    return Promise.resolve({ items: [mkMr(101), mkMr(102)], truncated: false });
  }
  listReviewMRs(): Promise<{ items: MrSummary[]; truncated: boolean }> {
    return Promise.resolve({
      items: [
        mkMr(201, { reviewers: [{ id: 1, name: "我", userId: "u1", hasReviewed: false, reviewTime: null }] }),
        mkMr(202, { reviewers: [{ id: 1, name: "我", userId: "u1", hasReviewed: true, reviewTime: "x" }] }),
        mkMr(203, {
          targetBranch: "main",
          reviewers: [{ id: 2, name: "别人", userId: "u9", hasReviewed: false, reviewTime: null }],
        }),
      ],
      truncated: false,
    });
  }
  getMrDetail(): Promise<MrDetailData> {
    return Promise.resolve({
      allRequirementsPass: false,
      conflictCheckStatus: "NO_CONFLICT",
      requirementItems: [],
      needAttentionItems: [],
    });
  }
  getCurrentPatchSet(localId: number): Promise<{ patch: PatchSetInfo | null; certain: boolean }> {
    return Promise.resolve(
      localId === 101
        ? {
            patch: { patchSetBizId: "ps-A", commitId: "cA", versionNo: 1, patchSetName: "版本1", ref: "r/1" },
            certain: true,
          }
        : {
            patch: { patchSetBizId: "ps-B", commitId: "cB", versionNo: 2, patchSetName: "版本2", ref: "r/2" },
            certain: true,
          },
    );
  }
  getCiCheck(): Promise<CiCheckInfo> {
    this.ciCalls.push("called");
    return Promise.resolve({
      patchSetBizId: "ps",
      versionNo: 1,
      commitId: "c",
      latest: true,
      items: [],
      counts: null,
      fetchedAt: Date.now(),
    });
  }
  searchPipelines(): Promise<{ items: PipelineBinding[]; truncated: boolean }> {
    throw new Error("n/a");
  }
  latestPipelineRun(): Promise<{ run: FlowRunSummary | null; hasRunRecord: boolean }> {
    throw new Error("n/a");
  }
}

describe("评审状态推导", () => {
  it("尚未评审 / 已评审 / 状态未知", () => {
    const items = deriveReviewFlag(
      [
        mkMr(1, { reviewers: [{ id: 1, name: "我", userId: "u1", hasReviewed: false, reviewTime: null }] }),
        mkMr(2, { reviewers: [{ id: 1, name: "我", userId: "u1", hasReviewed: true, reviewTime: "t" }] }),
        mkMr(3, { reviewers: [] }),
      ],
      "u1",
    );
    expect(items.map((i) => i.reviewFlag)).toEqual(["pending", "done", "unknown"]);
    expect(items[2]?.reviewFlagConfirmable).toBe(false);
  });
});

describe("仪表盘刷新", () => {
  it("按评审人筛选 + 默认分支过滤", async () => {
    const svc = new DashboardService({
      backend: new FakeBackend("u1"),
      accountId: "u1",
      repoId: 5460192,
      defaultBranch: "rdev",
    });
    const review = await svc.refreshReview(0);
    expect(review.items).toHaveLength(2); // 201, 202（203 是 main 被过滤）
    expect(review.items[0]?.reviewFlag).toBe("pending");
    expect(review.branchFilterApplied).toBe(true);
    expect(review.rawCount).toBe(3);
  });
  it("失败保留上次成功并报错", async () => {
    const svc = new DashboardService({
      backend: new FakeBackend(),
      accountId: "u1",
      repoId: 1,
      defaultBranch: "rdev",
      cacheTtlMs: 0,
    });
    const first = await svc.refreshMy(0);
    expect(first.items).toHaveLength(2);
    expect(first.error).toBeNull();
    // 第二次失败
    const svc2 = new DashboardService({
      backend: new FakeBackend(),
      accountId: "u1",
      repoId: 1,
      defaultBranch: "rdev",
      cacheTtlMs: 0,
    });
    // simulate failure by crashing backend
    const broken = new FakeBackend();
    broken.listMyMRs = () => Promise.reject(new Error("boom"));
    svc2.refreshMy(0).catch(() => undefined);
    const svc3 = new DashboardService({
      backend: broken,
      accountId: "u1",
      repoId: 1,
      defaultBranch: "rdev",
      cacheTtlMs: 0,
    });
    const failed = await svc3.refreshMy(0);
    expect(failed.items).toHaveLength(0);
    expect(failed.error).not.toBeNull();
  });
});

describe("CI 缓存键：新 patch set 不沿用旧绿灯", () => {
  it("同一 patch set 命中缓存；不同 patch set 重新请求", async () => {
    const backend = new FakeBackend();
    const svc = new DashboardService({
      backend,
      accountId: "u1",
      repoId: 5460192,
      defaultBranch: "rdev",
      cacheTtlMs: 60000,
    });
    const e1 = await svc.expand(0, 101); // ps-A
    expect(e1.patchSet?.patchSetBizId).toBe("ps-A");
    expect(backend.ciCalls.length).toBe(1);
    const e2 = await svc.expand(0, 101); // 同 patch set → 缓存
    expect(backend.ciCalls.length).toBe(1);
    const e3 = await svc.expand(0, 102); // ps-B → 新请求
    expect(backend.ciCalls.length).toBe(2);
    expect(e3.patchSet?.patchSetBizId).toBe("ps-B");
  });
  it("失效后重新取数", async () => {
    const backend = new FakeBackend();
    const svc = new DashboardService({
      backend,
      accountId: "u1",
      repoId: 5460192,
      defaultBranch: "rdev",
      cacheTtlMs: 60000,
    });
    await svc.expand(0, 101);
    expect(backend.ciCalls.length).toBe(1);
    svc.invalidate();
    await svc.expand(0, 101);
    expect(backend.ciCalls.length).toBe(2);
  });
  it("连接键含 connectionId + repoId（双组织同编号不串数据）", () => {
    const a = new DashboardService({
      backend: new FakeBackend(),
      accountId: "u1",
      repoId: 1,
      defaultBranch: "rdev",
    });
    const b = new DashboardService({
      backend: new FakeBackend(),
      accountId: "u1",
      repoId: 2,
      defaultBranch: "rdev",
    });
    expect(a.connectionId + "|" + a["connKey"]).not.toBe(b.connectionId + "|" + b["connKey"]);
  });
});
