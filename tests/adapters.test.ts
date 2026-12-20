import { describe, expect, it } from "vitest";
import {
  parseAccount,
  parseCiCheckList,
  parseMrDetailData,
  parseMrList,
  parsePatchSets,
  parseRepoDetail,
  parseRepoList,
  pickCurrentPatchSet,
} from "../src/core/codeupAdapter";
import { parsePipelineList } from "../src/core/flowAdapter";
import { ciStateLabel, mrStateLabel, runStatusLabel } from "../src/core/labels";

describe("账号", () => {
  it("解析 platform/user", () => {
    const a = parseAccount({ id: "uid-1", name: "张三", lastOrganization: "org-1" });
    expect(a.id).toBe("uid-1");
    expect(a.name).toBe("张三");
  });
  it("空响应不崩溃", () => {
    expect(parseAccount(null).id).toBe("");
    expect(parseAccount(undefined).id).toBe("");
  });
});

describe("仓库", () => {
  const list = [
    {
      id: 5460192,
      path: "api",
      nameWithNamespace: "org / cro / api",
      webUrl: "https://codeup.aliyun.com/o/cro/api",
      defaultBranch: "rdev",
      description: "cro-api",
    },
    {
      id: 7399317,
      path: "api",
      nameWithNamespace: "org / cro-admin / api",
      webUrl: "https://codeup.aliyun.com/o/ca/api",
    },
  ];
  it("解析列表并跳过坏项", () => {
    const repos = parseRepoList([...list, { path: "no-id" }]);
    expect(repos).toHaveLength(2);
    expect(repos[0]!.id).toBe(5460192);
  });
  it("解析详情", () => {
    const r = parseRepoDetail(list[0]);
    expect(r?.defaultBranch).toBe("rdev");
  });
  it("非对象返回 null", () => {
    expect(parseRepoDetail("x")).toBeNull();
  });
});

describe("MR 列表解析", () => {
  const raw = [
    {
      localId: 2628,
      mrBizId: "b1",
      title: "refactor: 移除旧渠道",
      state: "UNDER_REVIEW",
      workInProgress: false,
      author: { id: 1630149, name: "田川", userId: "u-1" },
      reviewers: [{ id: 1630149, name: "田川", userId: "u-1", hasReviewed: false, reviewTime: null }],
      sourceBranch: "codex/remove",
      targetBranch: "rdev",
      updatedAt: "2026-12-16T10:37:23+08:00",
      hasConflict: false,
      unResolvedCommentCount: 12,
      changeSizeBucket: "XL",
      detailUrl: "https://codeup.aliyun.com/o/cro/api/change/2628",
      webUrl: "https://codeup.aliyun.com/o/cro/api",
    },
    { localId: 2495 },
  ];
  it("完整字段映射", () => {
    const m = parseMrList(raw)[0]!;
    expect(m.localId).toBe(2628);
    expect(m.state).toBe("UNDER_REVIEW");
    expect(m.reviewers[0]?.hasReviewed).toBe(false);
    expect(m.targetBranch).toBe("rdev");
    expect(m.detailUrl).toContain("change/2628");
  });
  it("缺失字段安全默认", () => {
    const m = parseMrList(raw)[1]!;
    expect(m.title).toBe("(无标题)");
    expect(m.state).toBe("UNKNOWN");
    expect(m.reviewers).toEqual([]);
  });
});

describe("patch set 当前版本判定", () => {
  const patches = [
    { patchSetBizId: "ps1", commitId: "aaa", versionNo: 1, patchSetName: "版本1", ref: "r/1" },
    { patchSetBizId: "ps9", commitId: "zzz", versionNo: 9, patchSetName: "版本9", ref: "r/9" },
    { patchSetBizId: "ps5", commitId: "mmm", versionNo: 5, patchSetName: "版本5", ref: "r/5" },
  ];
  it("不取数组第一条：取 MERGE_SOURCE 中 versionNo 最大", () => {
    const picked = pickCurrentPatchSet(patches);
    expect(picked?.patchSetBizId).toBe("ps9");
  });
  it("MERGE_SOURCE 之外的类型参与排序（默认视为 MERGE_SOURCE）", () => {
    // 默认所有条目都按 MERGE_SOURCE 语义参与
    const picked = pickCurrentPatchSet(patches);
    expect(picked?.versionNo).toBe(9);
  });
  it("空列表返回 null", () => {
    expect(pickCurrentPatchSet([])).toBeNull();
  });
  it("解析原始响应保留 commitId/patchSetBizId", () => {
    const parsed = parsePatchSets([
      {
        commitId: "a1676d22",
        patchSetBizId: "903aaf2e",
        patchSetName: "版本1",
        ref: "refs/changes/1/1",
        relatedMergeItemType: "MERGE_SOURCE",
        versionNo: 1,
      },
      {
        commitId: "3190b756",
        patchSetBizId: "6521f249",
        patchSetName: "版本9",
        ref: "refs/changes/1/9",
        relatedMergeItemType: "MERGE_SOURCE",
        versionNo: 9,
      },
    ]);
    expect(pickCurrentPatchSet(parsed)?.patchSetBizId).toBe("6521f249");
    expect(parsed[0]?.commitId).toBe("a1676d22");
  });
});

describe("CI 检查解析", () => {
  const raw = {
    check_list: [
      {
        build_id: 318,
        build_url: "https://flow.aliyun.com/pipelines/5432389/builds/318",
        ci_test_check_type: "FLOW",
        invalid: false,
        pipeline_id: 5432389,
        required: false,
        state: "PASS",
        task_name: "pull-ci-check",
      },
      { task_name: "weird-check", state: "WEIRD", required: true },
    ],
    check_stat_info: {
      success_count: 1,
      failure_count: 0,
      in_progress_count: 0,
      error_count: 0,
      running_count: 0,
    },
    latest: true,
  };
  it("映射 check_list 与计数", () => {
    const ci = parseCiCheckList(raw, "biz1", 9, "c1");
    expect(ci.patchSetBizId).toBe("biz1");
    expect(ci.items).toHaveLength(2);
    expect(ci.items[0]?.buildUrl).toContain("flow.aliyun.com");
    expect(ci.items[0]?.source).toBe("FLOW");
    expect(ci.counts?.success).toBe(1);
    expect(ci.counts?.unknown).toBe(1);
  });
  it("缺失状态不误判为通过", () => {
    const ci = parseCiCheckList({ check_list: [{ task_name: "no-state" }] }, "b1", 1, "c1");
    expect(ci.items[0]?.state).toBe("");
    expect(ci.counts?.unknown).toBe(1);
    expect(ci.counts?.success).toBe(0);
  });
});

describe("MR 详情解析", () => {
  it("requirementRuleItems 与 allRequirementsPass", () => {
    const d = parseMrDetailData({
      allRequirementsPass: false,
      conflictCheckStatus: "NO_CONFLICT",
      checkList: {
        needAttentionItems: [],
        requirementRuleItems: [
          { itemType: "MERGE_CONFLICT_CHECK", pass: true },
          { itemType: "REVIEWER_APPROVED_CHECK", pass: false },
        ],
      },
    });
    expect(d.allRequirementsPass).toBe(false);
    expect(d.requirementItems).toHaveLength(2);
    expect(d.requirementItems[1]?.pass).toBe(false);
  });
});

describe("流水线解析", () => {
  it("解析 pipelineId/pipelineName", () => {
    const list = parsePipelineList([
      { createAccountId: "a", createTime: 1, pipelineId: 5432389, pipelineName: "pull-ci-check" },
      { createAccountId: "b", createTime: 2 },
    ]);
    expect(list).toHaveLength(1);
    expect(list[0]?.pipelineName).toBe("pull-ci-check");
  });
});

describe("状态标签（未知枚举安全显示）", () => {
  it("MR 状态", () => {
    expect(mrStateLabel("UNDER_REVIEW", false).label).toBe("评审中");
    expect(mrStateLabel("TO_BE_MERGED", false).label).toBe("待合并");
    expect(mrStateLabel("DRAFT", false).label).toBe("草稿");
    expect(mrStateLabel("UNDER_REVIEW", true).label).toBe("草稿");
    expect(mrStateLabel("MYSTERIOUS_STATE", false).label).toBe("MYSTERIOUS_STATE");
  });
  it("CI 状态", () => {
    expect(ciStateLabel("PASS").label).toBe("通过");
    expect(ciStateLabel("FAIL").label).toBe("失败");
    expect(ciStateLabel("").label).toBe("无状态");
    expect(ciStateLabel("BLOOP").label).toBe("BLOOP");
  });
  it("运行状态", () => {
    expect(runStatusLabel("SUCCESS").label).toBe("成功");
    expect(runStatusLabel("FAIL").label).toBe("失败");
    expect(runStatusLabel("BLOOP").label).toBe("BLOOP");
  });
});
