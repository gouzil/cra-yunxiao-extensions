// 页面内演示通道：无 chrome API 环境（#demo 预览）下用真实 core 服务跑合成数据。
import { DemoBackend } from "../core/demoBackend";
import { DashboardService } from "../core/dashboardService";
import { DEFAULT_SETTINGS } from "../shared/types";
import type { Settings, DemoKind, DashboardData, ExpandedMr } from "../shared/types";
import type { AppMeta, ConnectResult, MsgRequest, MsgResponse } from "../shared/messages";
import type { Transport } from "./transport";

export function demoKindFromHash(): string {
  try {
    return new URLSearchParams(location.hash.split("?")[1] ?? "").get("kind") ?? "ok";
  } catch {
    return "ok";
  }
}

export function demoTransport(): Transport {
  let prefs: Settings = {
    ...DEFAULT_SETTINGS,
    orgId: "demo-org-674543bc",
    repoId: 9001,
    repoName: "演示组 / cro / api",
    defaultBranch: "rdev",
    pipelineBinding: { pipelineId: 90001, pipelineName: "演示-拉取校验" },
    demoMode: true,
    demoKind: (demoKindFromHash() as DemoKind) || "ok",
  };
  let service: DashboardService | null = null;
  let state: DashboardData | null = null;

  function svc(): DashboardService {
    if (!service) {
      const backend = new DemoBackend(prefs.orgId, prefs.repoId ?? 9001, prefs.demoKind);
      service = new DashboardService({
        backend,
        accountId: "demo-user-0001",
        repoId: prefs.repoId ?? 9001,
        defaultBranch: prefs.defaultBranch,
      });
    }
    return service;
  }

  async function refresh(): Promise<DashboardData> {
    const s = svc();
    const my = await s.refreshMy(0);
    const review = await s.refreshReview(0);
    const flow = prefs.pipelineBinding
      ? await s.refreshFlow(0, prefs.pipelineBinding.pipelineId, prefs.pipelineBinding.pipelineName)
      : { run: null, hasRunRecord: false, error: null, fetchedAt: null, pipelineName: null };
    state = {
      connectionId: s.connectionId,
      repoId: prefs.repoId,
      repoName: prefs.repoName,
      defaultBranch: prefs.defaultBranch,
      fetchedAt: Date.now(),
      my,
      review,
      flow,
      expanded: state?.expanded ?? {},
    };
    return state;
  }

  async function handle(msg: MsgRequest): Promise<MsgResponse<unknown>> {
    switch (msg.op) {
      case "GET_APPMETA":
        return {
          ok: true,
          data: {
            version: "0.1.0-demo",
            browser: navigator.userAgent,
            sidePanelSupported: false,
            demoMode: true,
          } satisfies AppMeta,
        };
      case "GET_STATE": {
        const metaRes = await handle({ op: "GET_APPMETA" });
        const meta = metaRes.ok
          ? (metaRes.data as AppMeta)
          : { version: "demo", browser: navigator.userAgent, sidePanelSupported: false, demoMode: true };
        return {
          ok: true,
          data: { state: await refresh(), prefs, connected: false, accountName: "演示用户", meta },
        };
      }
      case "REFRESH": {
        const s = svc();
        const data = await refresh();
        if (msg.scope === "mr") {
          const m = await s.refreshMy(0);
          data.my = m;
        }
        if (msg.scope === "review") {
          const r = await s.refreshReview(0);
          data.review = r;
        }
        if (msg.scope === "flow" && prefs.pipelineBinding) {
          data.flow = await s.refreshFlow(
            0,
            prefs.pipelineBinding.pipelineId,
            prefs.pipelineBinding.pipelineName,
          );
        }
        state = data;
        return { ok: true, data };
      }
      case "EXPAND_MR": {
        const x: ExpandedMr = await svc().expand(0, msg.localId);
        if (state) state.expanded = { ...state.expanded, [String(msg.localId)]: x };
        return { ok: true, data: x };
      }
      case "SEARCH_REPOS": {
        const r = await svc().searchRepos(msg.query);
        return { ok: true, data: r };
      }
      case "VERIFY_REPO":
        return { ok: true, data: { repo: null, error: "演示模式不支持仓库校验" } };
      case "SEARCH_PIPELINES": {
        const r = await svc().searchPipelines(msg.query);
        return { ok: true, data: r };
      }
      case "SAVE_SETTINGS":
        prefs = { ...prefs, ...msg.patch };
        if (msg.patch.repoId !== undefined || msg.patch.demoKind !== undefined) {
          service = null;
        }
        return { ok: true, data: prefs };
      case "BIND_PIPELINE":
        prefs = { ...prefs, pipelineBinding: msg.binding };
        return { ok: true, data: prefs };
      case "OPEN_URL": {
        window.open(msg.url, "_blank");
        return { ok: true, data: { opened: true } };
      }
      case "CONNECT":
        return {
          ok: true,
          data: {
            connected: false,
            connectionId: null,
            account: null,
            repo: null,
            steps: [{ path: "account", ok: false, message: "演示模式无需连接" }],
          } satisfies ConnectResult,
        };
      case "DISCONNECT":
        service = null;
        return { ok: true, data: null };
      case "GET_DIAGNOSTICS":
        return { ok: true, data: [] };
    }
    return { ok: false, error: { code: "INVALID_ARGUMENT", message: "未知操作" } };
  }

  return {
    async send<T>(msg: MsgRequest): Promise<MsgResponse<T>> {
      return (await handle(msg)) as MsgResponse<T>;
    },
    openOptionsPage(): Promise<void> {
      window.open(location.pathname.replace(/sidepanel\.html/, "options.html") + "#demo", "_blank");
      return Promise.resolve();
    },
    openTabPage(path: string): Promise<void> {
      window.open(location.pathname + "#demo", "_blank");
      void path;
      return Promise.resolve();
    },
  };
}
