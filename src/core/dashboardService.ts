import type { CloudBackend } from "./backend";
import { ApiError } from "./apiError";
import type {
  CiCheckInfo,
  DashboardData,
  ExpandedMr,
  MrDetailData,
  MrSummary,
  PipelineBinding,
  RepoInfo,
  ReviewItem,
  SectionError,
} from "../shared/types";

const TTL_MS = 60_000;

interface Cached<T> {
  at: number;
  value: T;
}

function fresh<T>(c: Cached<T> | null, ttl: number): { value: T; at: number } | null {
  if (!c) return null;
  if (Date.now() - c.at > ttl) return null;
  return { value: c.value, at: c.at };
}

function errOf(e: unknown): SectionError {
  if (e instanceof ApiError) return e.toSection();
  return { code: "UNKNOWN", message: e instanceof Error ? e.message : String(e) };
}

/** 按当前用户在该 MR 的评审人记录推导待办状态；不在名单中 → 状态未知。 */
export function deriveReviewFlag(items: MrSummary[], accountId: string): ReviewItem[] {
  return items.map((m) => {
    const mine = m.reviewers.find((r) => r.userId === accountId);
    if (!mine) return { ...m, reviewFlag: "unknown", reviewFlagConfirmable: false };
    return {
      ...m,
      reviewFlag: mine.hasReviewed ? "done" : "pending",
      reviewFlagConfirmable: true,
    };
  });
}

export interface DashboardServiceOptions {
  backend: CloudBackend;
  accountId: string;
  repoId: number;
  defaultBranch: string;
  cacheTtlMs?: number;
}

export type FlowSectionState = DashboardData["flow"] & { pipelineName: string | null };

/**
 * 组装仪表盘：三区块独立取数、独立短缓存（默认 60s）；
 * 失败时保留上次成功结果并标过期，不把失败渲染成“没有 MR”；
 * MR/CI 缓存键至少含 connectionId + repoId + localId + patchSetBizId，
 * 新提交（新 patch set）不会沿用旧版本绿灯。
 */
export class DashboardService {
  private readonly backend: CloudBackend;
  private readonly accountId: string;
  private readonly repoId: number;
  private readonly defaultBranch: string;
  private readonly ttl: number;
  private generation = 0;
  private myCache: Cached<{ items: MrSummary[]; truncated: boolean }> | null = null;
  private reviewCache: Cached<{ items: ReviewItem[]; truncated: boolean; rawCount: number }> | null = null;
  private flowCache: Cached<FlowSectionState> | null = null;
  private detailCache = new Map<string, Cached<MrDetailData>>();
  private patchCache = new Map<string, Cached<{ patch: PatchSetOrNull; certain: boolean }>>();
  private ciCache = new Map<string, Cached<CiCheckInfo>>();
  private inflight = new Map<string, Promise<unknown>>();

  constructor(opts: DashboardServiceOptions) {
    this.backend = opts.backend;
    this.accountId = opts.accountId;
    this.repoId = opts.repoId;
    this.defaultBranch = opts.defaultBranch;
    this.ttl = opts.cacheTtlMs ?? TTL_MS;
  }

  get connectionId(): string {
    return this.backend.connectionId;
  }

  get connKey(): string {
    return this.connectionId + "|" + this.repoId;
  }

  /** 切账号/仓库：丢弃旧缓存与在途结果。 */
  invalidate(): void {
    this.generation++;
    this.myCache = null;
    this.reviewCache = null;
    this.flowCache = null;
    this.detailCache.clear();
    this.patchCache.clear();
    this.ciCache.clear();
    this.inflight.clear();
  }

  private async guarded<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;
    const gen = this.generation;
    const p = (async () => {
      const out = await fn();
      if (gen !== this.generation) {
        throw new ApiError("连接已切换，结果已丢弃", { code: "UNKNOWN" });
      }
      return out;
    })();
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      if (this.inflight.get(key) === p) this.inflight.delete(key);
    }
  }

  async refreshMy(g: number): Promise<DashboardData["my"]> {
    const cached = fresh(this.myCache, this.ttl);
    if (cached) {
      return {
        items: cached.value.items,
        truncated: cached.value.truncated,
        error: null,
        fetchedAt: cached.at,
      };
    }
    try {
      const res = await this.guarded("my|" + this.connKey, () => this.backend.listMyMRs());
      this.myCache = { at: Date.now(), value: res };
      return { items: res.items, truncated: res.truncated, error: null, fetchedAt: Date.now() };
    } catch (e) {
      const old = fresh(this.myCache, Infinity);
      return {
        items: old?.value.items ?? [],
        truncated: old?.value.truncated ?? false,
        error: errOf(e),
        fetchedAt: old?.at ?? null,
      };
    }
  }

  async refreshReview(g: number): Promise<DashboardData["review"]> {
    const cached = fresh(this.reviewCache, this.ttl);
    const branchFilterApplied = !!this.defaultBranch;
    if (cached) {
      return {
        items: this.applyBranchFilter(cached.value.items),
        truncated: cached.value.truncated,
        rawCount: cached.value.rawCount,
        branchFilterApplied,
        error: null,
        fetchedAt: cached.at,
      };
    }
    try {
      const res = await this.guarded("review|" + this.connKey, () => this.backend.listReviewMRs());
      const flagged = deriveReviewFlag(res.items, this.accountId);
      this.reviewCache = {
        at: Date.now(),
        value: { items: flagged, truncated: res.truncated, rawCount: res.items.length },
      };
      return {
        items: this.applyBranchFilter(flagged),
        truncated: res.truncated,
        rawCount: res.items.length,
        branchFilterApplied,
        error: null,
        fetchedAt: Date.now(),
      };
    } catch (e) {
      const old = fresh(this.reviewCache, Infinity);
      const raw = old?.value.items ?? [];
      return {
        items: this.applyBranchFilter(raw),
        truncated: old?.value.truncated ?? false,
        rawCount: old?.value.rawCount ?? raw.length,
        branchFilterApplied,
        error: errOf(e),
        fetchedAt: old?.at ?? null,
      };
    }
  }

  private applyBranchFilter(items: ReviewItem[]): ReviewItem[] {
    if (!this.defaultBranch) return items;
    return items.filter((i) => i.targetBranch === this.defaultBranch);
  }

  async refreshFlow(g: number, pipelineId: number, pipelineName: string): Promise<FlowSectionState> {
    const cached = fresh(this.flowCache, this.ttl);
    if (cached) return cached.value;
    try {
      const res = await this.guarded("flow|" + this.connKey + "|" + pipelineId, () =>
        this.backend.latestPipelineRun(pipelineId),
      );
      const state: FlowSectionState = {
        run: res.run,
        hasRunRecord: res.hasRunRecord,
        error: null,
        fetchedAt: Date.now(),
        pipelineName,
      };
      this.flowCache = { at: Date.now(), value: state };
      return state;
    } catch (e) {
      const old = fresh(this.flowCache, Infinity);
      return {
        run: old?.value.run ?? null,
        hasRunRecord: old?.value.hasRunRecord ?? false,
        error: errOf(e),
        fetchedAt: old?.at ?? null,
        pipelineName,
      };
    }
  }

  async expand(g: number, localId: number): Promise<ExpandedMr> {
    const base = "detail|" + this.connKey + "|" + localId;
    const out: ExpandedMr = {
      connectionId: this.connectionId,
      repoId: this.repoId,
      localId,
      patchSet: null,
      patchError: null,
      detail: null,
      detailError: null,
      ci: null,
      ciError: null,
    };

    const dc = fresh(this.detailCache.get(base) ?? null, this.ttl);
    if (dc) {
      out.detail = dc.value;
    } else {
      try {
        const d = await this.guarded(base, () => this.backend.getMrDetail(localId));
        this.detailCache.set(base, { at: Date.now(), value: d });
        out.detail = d;
      } catch (e) {
        out.detailError = errOf(e);
      }
    }

    const pc = fresh(this.patchCache.get(base) ?? null, this.ttl);
    if (pc) {
      out.patchSet = pc.value.patch;
    } else {
      try {
        const p = await this.guarded(base, () => this.backend.getCurrentPatchSet(localId));
        this.patchCache.set(base, { at: Date.now(), value: p });
        out.patchSet = p.patch;
      } catch (e) {
        out.patchError = errOf(e);
      }
    }

    if (out.patchSet) {
      // CI 缓存键必须含 patchSetBizId：新提交后旧绿灯不会被沿用。
      const ciKey = "ci|" + this.connKey + "|" + localId + "|" + out.patchSet.patchSetBizId;
      const cc = fresh(this.ciCache.get(ciKey) ?? null, this.ttl);
      if (cc) {
        out.ci = cc.value;
      } else {
        try {
          const ci = await this.guarded(ciKey, () => this.backend.getCiCheck(localId, out.patchSet!));
          this.ciCache.set(ciKey, { at: Date.now(), value: ci });
          out.ci = ci;
        } catch (e) {
          out.ciError = errOf(e);
        }
      }
    }

    return out;
  }

  async searchRepos(query: string): Promise<{ repos: RepoInfo[]; truncated: boolean }> {
    return this.backend.searchRepositories(query);
  }

  async searchPipelines(query: string): Promise<{ items: PipelineBinding[]; truncated: boolean }> {
    return this.backend.searchPipelines(query);
  }
}

type PatchSetOrNull = ExpandedMr["patchSet"];
