import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

const MAIN_JS = readFileSync(new URL("../main.js", import.meta.url), "utf-8");

type Fetch = (
  url: string,
  init?: { headers?: Record<string, string> },
) => { status: number; url: string; body: string };
type Plugin = Record<string, (input?: any) => any>;

const CODEUP = "https://codeup.aliyun.com";
const APPSHELL = "https://appshell-devops.aliyun.com";
const ALLOWED = [CODEUP, APPSHELL];
const ORG_ID = "674543bc2150cbd451861024"; // 演示用固定值
const ME_UID = "684fb271e5683b38471884c1"; // extern_uid / tb_user_id
const ME_NUM = 1630149;

let log: { url: string; headers?: Record<string, string> }[] = [];
let routes = new Map<string, { status?: number; json?: unknown; loginRedirect?: boolean }>();

const AUTHOR = { id: ME_NUM, name: "田川", tb_user_id: ME_UID };
const OTHER = { id: 999, name: "同事乙", tb_user_id: "000000000000000000000002" };

function searchUrl(page = 0, per = 20) {
  return (
    CODEUP +
    "/api/v4/projects/code_reviews/advanced_search_cr?_input_charset=utf-8&page=" +
    page +
    "&state=opened&order_by=updated_at&per_page=" +
    per +
    "&sub_state_list=wip%2Cunder_review"
  );
}
function mr(over: any): any {
  const merged = {
    local_id: 101,
    title: "feat: 演示变更",
    state: "opened",
    work_in_progress: false,
    source_branch: "feat/a",
    target_branch: "rdev",
    project_id: 5460192,
    name_with_namespace: ORG_ID + " / cro / api",
    created_at: "2026-12-18T09:00:00+08:00",
    updated_at: "2026-12-18T10:00:00+08:00",
    web_url: "https://codeup.aliyun.com/" + ORG_ID + "/cro/api",
    detail_url: undefined as unknown as string,
    author: AUTHOR,
    assignees: [AUTHOR],
    ...over,
  };
  if (!merged.detail_url)
    merged.detail_url = "https://codeup.aliyun.com/" + ORG_ID + "/cro/api/change/" + merged.local_id;
  return merged;
}

function stubFetch(): Fetch {
  return (url, init) => {
    const u = new URL(url);
    if (!ALLOWED.includes(u.origin)) throw new Error("origin outside the grant: " + url);
    log.push({ url, headers: init?.headers });
    const entry = routes.get(url);
    if (entry?.loginRedirect)
      return { status: 200, url: "https://account.aliyun.com/login/login.htm", body: "<html>login</html>" };
    if (entry?.status) return { status: entry.status, url, body: '{"error":"x"}' };
    return { status: 200, url, body: JSON.stringify(entry?.json ?? []) };
  };
}

function loadPlugin(fetch: Fetch): Plugin {
  const cra = { session: { fetch } };
  const fn = new Function("cra", '"use strict";\n' + MAIN_JS);
  return fn(cra) as Plugin;
}

beforeEach(() => {
  log = [];
  routes = new Map();
  routes.set(APPSHELL + "/api/v1/organizations", {
    json: { code: 200, result: { result: [{ _id: ORG_ID, name: "微塔智能" }] } },
  });
  routes.set(CODEUP + "/api/v3/user", { json: { id: ME_NUM, name: "田川", extern_uid: ME_UID } });
  routes.set(searchUrl(0), {
    json: [
      mr({}),
      mr({ local_id: 102, title: "fix: 待评审", author: OTHER, assignees: [AUTHOR] }),
      mr({ local_id: 103, title: "draft", work_in_progress: true, assignees: [] }),
    ],
  });
  routes.set(searchUrl(1), { json: [] });
});

describe("零输入：无 setup、无令牌", () => {
  it("describe() 没有 setup 字段（什么都不用填）", () => {
    const p = loadPlugin(stubFetch()).describe!({});
    expect(p.setup).toBeUndefined();
    expect(p.filters.map((f: any) => f.id)).toEqual(["authored", "review"]);
    for (const code of ["notSignedIn", "rateLimited", "unexpectedPage", "network"])
      expect(p.statusMessages[code]).toBeTruthy();
  });
  it("刷新档位经 Cra 分钟化不重复", () => {
    const p = loadPlugin(stubFetch()).describe!({});
    const t = (s: number) => {
      const m = Math.max(1, Math.round(s / 60));
      return m === 1 ? "1 minute" : m + " minutes";
    };
    expect(new Set(p.refreshIntervals.map((s: number) => t(s))).size).toBe(p.refreshIntervals.length);
  });
});

describe("refresh：Cookie 会话，一个文件夹装全部", () => {
  it("不填任何设置即可刷新：合并我创建的+待我评审，并按仓库分组", () => {
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored", "review"], state: {}, groups: [] });
    expect(r.items.length).toBe(3);
    expect(r.items.every((i: any) => i.group === "cro/api")).toBe(true);
    const mine = r.items.find((i: any) => i.id.endsWith("/101"));
    expect(mine.details.labels).toContainEqual({ name: "待评审", color: "bf8700" });
  });
  it("只开“我创建的”：过滤掉仅被指派评审的", () => {
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] });
    expect(r.items.map((i: any) => i.id)).toEqual(["5460192/101", "5460192/103"]);
  });
  it("只开“待我评审”：命中 assignees 里的我", () => {
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["review"], state: {}, groups: [] });
    expect(r.items.map((i: any) => i.id)).toEqual(["5460192/101", "5460192/102"]);
  });
  it("wip 草稿、冲突、评论数进 details；按时间倒序", () => {
    routes.set(searchUrl(0), {
      json: [
        mr({
          local_id: 101,
          title: "带冲突",
          has_conflict: true,
          un_resolved_comment_count: 3,
          created_at: "2026-12-18T08:00:00+08:00",
        }),
        mr({
          local_id: 103,
          title: "草稿",
          work_in_progress: true,
          created_at: "2026-12-18T09:00:00+08:00",
          assignees: [],
        }),
      ],
    });
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored", "review"], state: {}, groups: [] });
    const c = r.items.find((i: any) => i.id.endsWith("/101"));
    expect(c.details.labels).toContainEqual({ name: "冲突", color: "f4511e" });
    expect(c.details.commentCount).toBe(3);
    const d = r.items.find((i: any) => i.id.endsWith("/103"));
    expect(d.details.draft).toBe(true);
    const order = r.items.map((i: any) => i.updatedAt);
    expect([...order].sort((a, b) => b - a)).toEqual(order);
  });
  it("多组织时按 组织/仓库 分组；group 不重复", () => {
    routes.set(APPSHELL + "/api/v1/organizations", {
      json: {
        code: 200,
        result: {
          result: [
            { _id: ORG_ID, name: "微塔智能" },
            { _id: "999999999999999999999999", name: "Moonlit" },
          ],
        },
      },
    });
    routes.set(searchUrl(0), {
      json: [
        mr({
          local_id: 7,
          name_with_namespace: "674543bc2150cbd451861024 / a / b",
          created_at: "2026-12-18T11:00:00+08:00",
        }),
      ],
    });
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored", "review"], state: {}, groups: [] });
    expect(r.items[0].group).toBe("微塔智能/a/b");
  });
  it("URL 必须唯一（weft 校验）：同仓库多条 MR 用 detail_url，不撞车", () => {
    routes.set(searchUrl(0), { json: [mr({ local_id: 1 }), mr({ local_id: 2 }), mr({ local_id: 3 })] });
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] });
    const urls = r.items.map((i: any) => i.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(r.items.every((i: any) => i.url.endsWith("/change/" + i.id.split("/")[1]))).toBe(true);
  });
  it("web_url 是仓库页也不影响：detail_url 缺失时用拼出的 MR 页", () => {
    routes.set(searchUrl(0), { json: [mr({ local_id: 5 }), mr({ local_id: 6 })] });
    routes.set(searchUrl(0) + "", {
      json: [mr({ local_id: 5, detail_url: undefined }), mr({ local_id: 6, detail_url: "" })],
    });
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] });
    const urls = r.items.map((i: any) => i.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.every((u: string) => /\/change\/\d+$/.test(u))).toBe(true);
  });
  it("空结果 → 成功空文件夹", () => {
    routes.set(searchUrl(0), { json: [] });
    const p = loadPlugin(stubFetch());
    expect(p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] }).items).toEqual([]);
  });
  it("嵌套分组仓库路径只去组织段（保留 a/b/c）", () => {
    routes.set(searchUrl(0), {
      json: [mr({ local_id: 9, name_with_namespace: ORG_ID + " / a / b / c", assignees: [AUTHOR] })],
    });
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] });
    expect(r.items[0].group).toBe("a/b/c");
  });
});

describe("错误映射与失败不伪装为空", () => {
  it("未登录（302 出域登录页）→ notSignedIn", () => {
    const fetch: Fetch = (url) => ({
      status: 200,
      url: "https://account.aliyun.com/login/login.htm",
      body: "<html>login</html>",
    });
    const p = loadPlugin(fetch);
    expect(() => p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] })).toThrowError(
      "notSignedIn",
    );
  });
  it("401/403/429/网络失败 各自映射", () => {
    for (const [code, expectMsg] of [
      [401, "notSignedIn"],
      [403, "unexpectedPage"],
      [429, "rateLimited"],
    ] as [number, string][]) {
      const fetch: Fetch = (url) => ({ status: code, url, body: "{}" });
      const p = loadPlugin(fetch);
      expect(() => p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] })).toThrowError(
        expectMsg,
      );
    }
    const fetch0: Fetch = (url) => ({ status: 0, url, body: "" }) as any;
    expect(() =>
      loadPlugin(fetch0).refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] }),
    ).toThrowError("network");
  });
  it("组织接口失败可降级（无前缀仍出数据）", () => {
    routes.set(APPSHELL + "/api/v1/organizations", { status: 500 });
    const p = loadPlugin(stubFetch());
    const r = p.refresh!({ settings: {}, filters: ["authored"], state: {}, groups: [] });
    expect(r.items.some((i: any) => i.id.endsWith("/101"))).toBe(true);
  });
});

describe("checks / signIn / pageChanged", () => {
  it("checks 暂不产生检查（无 CI 冒绿）", () => {
    const p = loadPlugin(stubFetch());
    expect(
      p.checks!({
        url: "https://codeup.aliyun.com/" + ORG_ID + "/cro/api/change/101",
        revision: null,
        settings: {},
        state: {},
      }),
    ).toEqual({});
  });
  it("signIn 指向 codeup 并说明无需令牌", () => {
    const s = loadPlugin(stubFetch()).signIn!({ settings: {}, state: {} });
    expect(s.url).toBe("https://codeup.aliyun.com");
    expect(s.warning).toContain("无需任何令牌");
  });
  it("pageChanged 在云效/控制台页面延时刷新", () => {
    const p = loadPlugin(stubFetch());
    expect(
      p.pageChanged!({
        url: "https://codeup.aliyun.com/" + ORG_ID + "/cro/api",
        previousURL: "",
        settings: {},
        state: {},
      }).refreshAfter,
    ).toEqual([2]);
    expect(
      p.pageChanged!({ url: "https://example.com", previousURL: "", settings: {}, state: {} }).refreshAfter,
    ).toEqual([]);
  });
});
