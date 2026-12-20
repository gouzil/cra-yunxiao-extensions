import { describe, expect, it, vi } from "vitest";
import { CloudHttpClient, type FetchLike, type ResponseLike } from "../src/core/httpClient";
import { ApiError } from "../src/core/apiError";

function resp(status: number, body: unknown, headers: Record<string, string> = {}): ResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

function makeFetch(routes: (url: string, init?: RequestInit) => ResponseLike | Promise<ResponseLike>): {
  fetch: FetchLike;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    fetch: async (url, init) => {
      calls.push(url);
      return routes(url, init);
    },
    calls,
  };
}

describe("HTTP 客户端错误映射", () => {
  it("401 → AUTH_REQUIRED", async () => {
    const f = makeFetch(() => resp(401, { errorCode: "UNAUTHORIZED", errorMessage: "token invalid" }));
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
    });
    await expect(c.getOne({ op: "x", path: "/oapi/v1/platform/user" })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
  });
  it("403 → PERMISSION_DENIED 且保留请求体信息", async () => {
    const f = makeFetch(() => resp(403, { errorCode: "FORBIDDEN", errorMessage: "缺少仓库读取权限" }));
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
    });
    let err: ApiError | null = null;
    try {
      await c.getOne({ op: "x", path: "/x" });
    } catch (e) {
      err = e as ApiError;
    }
    expect(err!.code).toBe("PERMISSION_DENIED");
    expect(err!.message).toContain("缺少仓库读取权限");
  });
  it("404 → NOT_FOUND", async () => {
    const f = makeFetch(() => resp(404, { code: 404, errorCode: "USER_NOT_FOUND_ERROR" }));
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
    });
    await expect(c.getOne({ op: "x", path: "/x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("429 → RATE_LIMITED 并读取 Retry-After", async () => {
    const f = makeFetch(() => resp(429, { errorCode: "RATE_LIMIT" }, { "retry-after": "30" }));
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
    });
    let err: ApiError | null = null;
    try {
      await c.getOne({ op: "x", path: "/x" });
    } catch (e) {
      err = e as ApiError;
    }
    expect(err!.code).toBe("RATE_LIMITED");
    expect(err!.retryAfterMs).toBe(30000);
  });
  it("5xx → SERVER_ERROR", async () => {
    const f = makeFetch(() => resp(503, {}));
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
    });
    await expect(c.getOne({ op: "x", path: "/x" })).rejects.toMatchObject({ code: "SERVER_ERROR" });
  });
  it("非 JSON 错误体不崩溃", async () => {
    const f = makeFetch(() => resp(500, "boom"));
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
    });
    await expect(c.getOne({ op: "x", path: "/x" })).rejects.toMatchObject({ code: "SERVER_ERROR" });
  });
  it("网络错误 → NETWORK_ERROR", async () => {
    const f = makeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
    });
    await expect(c.getOne({ op: "x", path: "/x" })).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });
  it("超时 → TIMEOUT（AbortError）", async () => {
    const f = makeFetch(
      (url, init) =>
        new Promise<ResponseLike>((_res, rej) => {
          void url;
          if (init?.signal) {
            init.signal.addEventListener("abort", () =>
              rej(Object.assign(new Error("aborted"), { name: "AbortError" })),
            );
          }
        }),
    );
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "t",
      fetchImpl: f.fetch,
      timeoutMs: 50,
    });
    await expect(c.getOne({ op: "x", path: "/x" })).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});

describe("请求安全属性", () => {
  it("仅构造 HTTPS URL，携带 x-yunxiao-token", async () => {
    let captured: { url: string; init?: RequestInit } | null = null;
    const f = makeFetch((url, init) => {
      captured = { url, init };
      return resp(200, { ok: true });
    });
    const c = new CloudHttpClient({
      baseUrl: "https://openapi-rdc.aliyuncs.com",
      token: "secret-token",
      fetchImpl: f.fetch,
    });
    await c.getOne({ op: "x", path: "/oapi/v1/platform/user" });
    expect(captured!.url).toMatch(/^https:\/\/openapi-rdc\.aliyuncs\.com\/oapi\/v1\/platform\/user$/);
    expect(captured!.init?.headers).toMatchObject({ "x-yunxiao-token": "secret-token" });
    expect(captured!.init?.credentials).toBe("omit");
    expect(captured!.init?.redirect).toBe("error");
  });
  it("拒绝非 HTTPS base", () => {
    expect(() => new CloudHttpClient({ baseUrl: "http://x", token: "t" })).toThrow();
  });
});

describe("分页与合并", () => {
  it("x-next-page 头驱动翻页", async () => {
    const pages: Record<number, unknown[]> = { 1: [{ id: "a" }], 2: [{ id: "b" }] };
    const f = makeFetch((url) => {
      const page = Number(/page=(\d+)/.exec(url)?.[1] ?? 1);
      return resp(200, pages[page] ?? [], page === 1 ? { "x-next-page": "2" } : {});
    });
    const c = new CloudHttpClient({
      baseUrl: "https://x.com",
      token: "t",
      fetchImpl: f.fetch,
      perPage: 1,
      maxPages: 5,
    });
    const res = await c.getList<{ id: string }>({ op: "x", path: "/list" });
    expect(res.items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(res.truncated).toBe(false);
    expect(f.calls.length).toBeGreaterThanOrEqual(2);
  });
  it("缺少响应头时按 page+1 推进，到达 maxPages 标记 truncated", async () => {
    const perPage = 2;
    const f = makeFetch((url) => {
      const page = Number(/page=(\d+)/.exec(url)?.[1] ?? 1);
      const items = [page * 10, page * 10 + 1];
      return resp(200, items);
    });
    const c = new CloudHttpClient({
      baseUrl: "https://x.com",
      token: "t",
      fetchImpl: f.fetch,
      perPage,
      maxPages: 2,
    });
    const res = await c.getList<number>({ op: "x", path: "/list" });
    expect(res.items).toEqual([10, 11, 20, 21]);
    expect(res.truncated).toBe(true);
  });
  it("相同请求合并（coalescing）：同一 URL 只发一次", async () => {
    let count = 0;
    const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const f = makeFetch(async () => {
      count++;
      await delay(30);
      return resp(200, [{ id: 1 }]);
    });
    const c = new CloudHttpClient({ baseUrl: "https://x.com", token: "t", fetchImpl: f.fetch });
    const [a, b, d] = await Promise.all([
      c.getList<{ id: number }>({ op: "x", path: "/list" }),
      c.getList<{ id: number }>({ op: "x", path: "/list" }),
      c.getList<{ id: number }>({ op: "x", path: "/list" }),
    ]);
    expect(count).toBe(1);
    expect(a.items).toEqual(b.items);
    expect(d.items).toEqual(a.items);
  });
  it("并发上限 3", async () => {
    let active = 0,
      peak = 0;
    const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const f = makeFetch(async () => {
      active++;
      peak = Math.max(peak, active);
      await delay(40);
      active--;
      return resp(200, []);
    });
    const c = new CloudHttpClient({ baseUrl: "https://x.com", token: "t", fetchImpl: f.fetch });
    await Promise.all(Array.from({ length: 8 }, (_, i) => c.getList<unknown>({ op: "x", path: "/l" + i })));
    expect(peak).toBeLessThanOrEqual(3);
  });
});

describe("flow latest run 404 区分", async () => {
  const { fetchLatestPipelineRun } = await import("../src/core/flowAdapter");
  it("404 → 无记录（非失败）", async () => {
    const f = makeFetch(() => resp(404, {}));
    const c = new CloudHttpClient({ baseUrl: "https://x.com", token: "t", fetchImpl: f.fetch });
    const r = await fetchLatestPipelineRun(c, "org1", 1);
    expect(r.hasRunRecord).toBe(false);
    expect(r.run).toBeNull();
  });
  it("200 → 解析运行状态与阶段", async () => {
    const f = makeFetch(() =>
      resp(200, {
        pipelineId: 1,
        pipelineRunId: 335,
        status: "SUCCESS",
        createTime: 1000,
        updateTime: 2000,
        stages: [{ name: "校验", stageInfo: { status: "SUCCESS", name: "校验" } }],
      }),
    );
    const c = new CloudHttpClient({ baseUrl: "https://x.com", token: "t", fetchImpl: f.fetch });
    const r = await fetchLatestPipelineRun(c, "org1", 1);
    expect(r.hasRunRecord).toBe(true);
    expect(r.run?.status).toBe("SUCCESS");
    expect(r.run?.webUrl).toContain("flow.aliyun.com");
    expect(r.run?.stages[0]?.status).toBe("SUCCESS");
  });
});

describe("normalizeRepoRef", async () => {
  const { normalizeRepoRef } = await import("../src/core/backend");
  it("纯数字按 ID", () => {
    expect(normalizeRepoRef("5460192")).toBe("5460192");
  });
  it("完整 URL 提取路径并编码一次", () => {
    const ref = normalizeRepoRef("https://codeup.aliyun.com/674543bc2150cbd451861024/cro/api.git");
    expect(ref).toBe("674543bc2150cbd451861024%2Fcro%2Fapi");
  });
  it("裸路径编码一次", () => {
    expect(normalizeRepoRef("cro/api")).toBe("cro%2Fapi");
  });
  it("危险输入拒绝", () => {
    expect(normalizeRepoRef("../etc/passwd")).toBeNull();
  });
});
