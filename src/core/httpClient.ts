import { ApiError } from "./apiError";
import { logDiag } from "../shared/logger";
import type { ErrorCode } from "../shared/types";

export interface FetchLike {
  (input: string, init?: RequestInit): Promise<ResponseLike>;
}

export interface ResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface PageResult<T> {
  items: T[];
  truncated: boolean;
  requestId: string | null;
}

export interface RequestOptions {
  op: string;
  path: string;
  query?: Record<string, string | number | undefined>;
  maxPages?: number;
  perPage?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_PER_PAGE = 20;
const DEFAULT_MAX_PAGES = 10;
const MAX_CONCURRENCY = 3;

/**
 * 云效数据面只读客户端。
 * - 仅 HTTPS（adapter 构建 host/path），credentials omit、redirect error；
 * - 单次超时（默认 10s）；并发上限 3；相同请求合并（coalescing）；
 * - 429 读取 Retry-After；401/403/404/5xx 映射为类型化错误；
 * - 列表按 x-next-page 推进（头缺失按 page+1），限制扫描页数并报告 truncated。
 */
export class CloudHttpClient {
  readonly baseUrl: string;
  readonly token: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly perPage: number;
  private readonly maxPages: number;
  private inflight = new Map<string, Promise<unknown>>();
  private running = 0;
  private queue: (() => void)[] = [];

  constructor(opts: {
    baseUrl: string;
    token: string;
    fetchImpl?: FetchLike;
    timeoutMs?: number;
    perPage?: number;
    maxPages?: number;
  }) {
    if (!/^https:\/\//.test(opts.baseUrl)) throw new Error("仅支持 HTTPS base URL");
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.token = opts.token;
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.perPage = opts.perPage ?? DEFAULT_PER_PAGE;
    this.maxPages = opts.maxPages ?? DEFAULT_MAX_PAGES;
  }

  private async acquire(): Promise<void> {
    if (this.running < MAX_CONCURRENCY) {
      this.running++;
      return;
    }
    await new Promise<void>((res) => this.queue.push(res));
    this.running++;
  }
  private release(): void {
    this.running--;
    const next = this.queue.shift();
    if (next) next();
  }

  private buildUrl(path: string, query: Record<string, string | number | undefined> | undefined): string {
    const u = new URL(this.baseUrl + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === "") continue;
        u.searchParams.set(k, String(v));
      }
    }
    return u.toString();
  }

  private async rawFetch(
    op: string,
    url: string,
  ): Promise<{ body: unknown; requestId: string | null; headers: { get(n: string): string | null } }> {
    const started = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          accept: "application/json",
          "x-yunxiao-token": this.token,
        },
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      });
      const requestId = res.headers.get("x-request-id") ?? res.headers.get("traceId") ?? null;
      const text = await res.text();
      let body: unknown = null;
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      }
      if (!res.ok) {
        throw this.mapHttpError(op, res.status, text, body, requestId, res.headers);
      }
      return { body, requestId, headers: res.headers };
    } catch (e) {
      if (e instanceof ApiError) throw e;
      const t = (e as { name?: string })?.name;
      if (t === "AbortError") {
        throw new ApiError("请求超时，请稍后重试", { code: "TIMEOUT" });
      }
      throw new ApiError("网络请求失败，请检查网络或主机权限", { code: "NETWORK_ERROR" });
    } finally {
      clearTimeout(timer);
      logDiag({ op, status: 0, code: "fetch", requestId: null, ms: Math.round(performance.now() - started) });
    }
  }

  private mapHttpError(
    op: string,
    status: number,
    text: string,
    body: unknown,
    requestId: string | null,
    headers: { get(n: string): string | null },
  ): ApiError {
    const anyBody = body as {
      code?: string;
      errorCode?: string;
      errorDescription?: string;
      errorMessage?: string;
    } | null;
    const msg =
      (typeof anyBody?.errorMessage === "string" && anyBody.errorMessage) ||
      (typeof anyBody?.errorDescription === "string" && anyBody.errorDescription) ||
      "请求失败 HTTP " + status;
    let code: ErrorCode;
    switch (status) {
      case 401:
        code = "AUTH_REQUIRED";
        break;
      case 403:
        code = "PERMISSION_DENIED";
        break;
      case 404:
        code = "NOT_FOUND";
        break;
      case 429: {
        code = "RATE_LIMITED";
        const ra = headers.get("retry-after");
        const retryAfterMs = ra ? Number(ra) * 1000 : null;
        logDiag({ op, status, code: anyBody?.errorCode ?? "RATE_LIMITED", requestId, ms: 0 });
        return new ApiError("请求过于频繁，请稍后再试", {
          code,
          status,
          requestId,
          retryAfterMs: Number.isFinite(retryAfterMs) && retryAfterMs! > 0 ? retryAfterMs : null,
        });
      }
      default:
        code = status >= 500 ? "SERVER_ERROR" : "UNKNOWN";
    }
    logDiag({ op, status, code: anyBody?.errorCode ?? code, requestId, ms: 0 });
    return new ApiError(msg, { code, status, requestId });
  }

  private lastHeader(headers: { get(n: string): string | null }): number | null {
    for (const name of ["x-next-page", "x-next-page-total"]) {
      const v = headers.get(name);
      if (v !== null && /^\d+$/.test(v.trim())) {
        const n = Number(v.trim());
        if (Number.isSafeInteger(n) && n > 0) return n;
      }
    }
    return null;
  }

  async getList<T>(opts: RequestOptions): Promise<PageResult<T>> {
    const query: Record<string, string | number | undefined> = {
      ...(opts.query ?? {}),
      perPage: opts.perPage ?? this.perPage,
    };
    const key = opts.op + "|" + opts.path + "|" + JSON.stringify(query);
    if (this.inflight.has(key)) return this.inflight.get(key) as Promise<PageResult<T>>;
    const p = this.runList<T>(opts, query);
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }

  private async runList<T>(
    opts: RequestOptions,
    query: Record<string, string | number | undefined>,
  ): Promise<PageResult<T>> {
    await this.acquire();
    try {
      const maxPages = opts.maxPages ?? this.maxPages;
      const all: T[] = [];
      let page = query.page !== undefined ? Number(query.page) : 1;
      let truncated = false;
      let requestId: string | null = null;
      for (let i = 0; i < maxPages; i++) {
        const q: Record<string, string | number | undefined> = { ...query, page };
        const url = this.buildUrl(opts.path, q);
        const { body, headers, requestId: rid } = await this.rawFetch(opts.op, url);
        requestId = rid ?? requestId;
        if (!Array.isArray(body)) {
          return { items: all as T[], truncated: false, requestId };
        }
        const arr = body as unknown[];
        all.push(...(arr as T[]));
        const per = Number(q.perPage ?? this.perPage);
        const chunkFilled = arr.length >= per && per > 0;
        if (!chunkFilled) break;
        const next = this.lastHeader(headers);
        if (next !== null) {
          if (next <= page) break;
          page = next;
        } else {
          page = page + 1;
        }
        truncated = i === maxPages - 1;
      }
      return { items: all, truncated, requestId };
    } finally {
      this.release();
    }
  }

  async getOne<T>(opts: RequestOptions): Promise<{ data: T; requestId: string | null }> {
    await this.acquire();
    try {
      const url = this.buildUrl(opts.path, opts.query);
      const { body, requestId } = await this.rawFetch(opts.op, url);
      return { data: body as T, requestId };
    } finally {
      this.release();
    }
  }
}
