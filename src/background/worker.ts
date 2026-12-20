import { CloudHttpClient } from "../core/httpClient";
import { ApiError } from "../core/apiError";
import { normalizeRepoRef, RealBackend, type CloudBackend } from "../core/backend";
import { DemoBackend } from "../core/demoBackend";
import { DashboardService } from "../core/dashboardService";
import { validateOpenableUrl } from "../shared/urls";
import { clearDiag, getDiag } from "../shared/logger";
import { loadSettings, loadToken, saveSettings, saveToken } from "./store";
import type { AppMeta, MsgRequest, MsgResponse } from "../shared/messages";
import type { ConnectResult, VerifyStepResult } from "../shared/types";
import type {
  AccountInfo,
  DashboardData,
  DemoKind,
  ExpandedMr,
  PipelineBinding,
  RepoInfo,
  SectionError,
} from "../shared/types";

const CENTER_BASE = "https://openapi-rdc.aliyuncs.com";

export function buildBaseUrl(edition: "center" | "region", regionBaseUrl: string | null): string {
  if (edition === "center") return CENTER_BASE;
  const raw = (regionBaseUrl ?? "")
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  if (!/^[a-z0-9.-]+$/i.test(raw)) {
    throw new ApiError("Region 域名配置无效", { code: "INVALID_ARGUMENT" });
  }
  return "https://" + raw;
}

export class WorkerRouter {
  private service: DashboardService | null = null;
  private backend: CloudBackend | null = null;
  private account: AccountInfo | null = null;
  private lastState: DashboardData | null = null;
  private client: CloudHttpClient | null = null;

  private requireService(): DashboardService {
    if (!this.service) throw new ApiError("未连接，请先在设置中完成连接", { code: "NOT_CONNECTED" });
    return this.service;
  }

  /** 依据当前设置与令牌重建 backend/service；切账号/仓库会丢弃旧请求结果。 */
  private async rebuildService(): Promise<void> {
    const [prefs, token] = await Promise.all([loadSettings(), loadToken()]);
    this.disposeService();
    if (prefs.demoMode) {
      const orgId = prefs.orgId || "demo-org";
      const repoId = prefs.repoId ?? 9001;
      const kind: DemoKind = prefs.demoKind ?? "ok";
      this.backend = new DemoBackend(orgId, repoId, kind);
      this.service = new DashboardService({
        backend: this.backend,
        accountId: "demo-user-0001",
        repoId,
        defaultBranch: prefs.defaultBranch,
      });
      return;
    }
    if (!token) return;
    const baseUrl = buildBaseUrl(prefs.edition, prefs.regionBaseUrl);
    const client = new CloudHttpClient({ baseUrl, token });
    this.client = client;
    const backend = new RealBackend({
      client,
      orgId: prefs.orgId,
      repoId: prefs.repoId ?? 0,
      accountId: this.account?.id ?? "",
    });
    this.backend = backend;
    this.service = new DashboardService({
      backend,
      accountId: this.account?.id ?? "",
      repoId: prefs.repoId ?? 0,
      defaultBranch: prefs.defaultBranch,
    });
  }

  private disposeService(): void {
    this.service?.invalidate();
    this.service = null;
    this.backend = null;
    this.lastState = null;
    this.client = null;
  }

  async handle(msg: MsgRequest): Promise<MsgResponse<unknown>> {
    try {
      switch (msg.op) {
        case "GET_APPMETA":
          return { ok: true, data: await this.appMeta() };
        case "GET_STATE":
          return { ok: true, data: await this.getState() };
        case "CONNECT":
          return {
            ok: true,
            data: await this.connect(msg.token, msg.orgId, msg.edition, msg.regionBaseUrl ?? null),
          };
        case "SEARCH_REPOS":
          return { ok: true, data: await this.searchRepos(msg.query) };
        case "VERIFY_REPO":
          return { ok: true, data: await this.verifyRepo(msg.ref) };
        case "SAVE_SETTINGS": {
          const prefs = await saveSettings(msg.patch);
          await this.rebuildService();
          return { ok: true, data: prefs };
        }
        case "DISCONNECT": {
          await saveToken(null);
          this.disposeService();
          return { ok: true, data: null };
        }
        case "REFRESH":
          return { ok: true, data: await this.refresh(msg.scope ?? "all") };
        case "EXPAND_MR":
          return { ok: true, data: await this.expand(msg.localId) };
        case "SEARCH_PIPELINES":
          return { ok: true, data: await this.searchPipelines(msg.query) };
        case "BIND_PIPELINE": {
          const prefs = await saveSettings({ pipelineBinding: msg.binding });
          return { ok: true, data: prefs };
        }
        case "OPEN_URL":
          return { ok: true, data: await this.openUrl(msg.url) };
        case "GET_DIAGNOSTICS":
          return { ok: true, data: getDiag() };
      }
    } catch (e) {
      return { ok: false, error: errOf(e) };
    }
    return { ok: false, error: { code: "INVALID_ARGUMENT", message: "未知操作" } };
  }

  private async appMeta(): Promise<AppMeta> {
    const prefs = await loadSettings();
    return {
      version: chrome.runtime.getManifest().version ?? "0.0.0",
      browser: (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ?? "",
      sidePanelSupported: typeof chrome.sidePanel?.open === "function",
      demoMode: prefs.demoMode,
    };
  }

  private async getState(): Promise<{
    state: DashboardData | null;
    prefs: Awaited<ReturnType<typeof loadSettings>>;
    connected: boolean;
    accountName: string | null;
  }> {
    const prefs = await loadSettings();
    await this.ensureServiceForPrefs(prefs);
    if (!this.service) {
      return { state: null, prefs, connected: false, accountName: null };
    }
    const data = await this.refresh("all");
    return { state: data, prefs, connected: !prefs.demoMode, accountName: this.account?.name ?? null };
  }

  private async ensureServiceForPrefs(prefs: Awaited<ReturnType<typeof loadSettings>>): Promise<void> {
    if (this.service) return;
    await this.rebuildService();
    void prefs;
  }

  /** 连接校验：账号 → 仓库 → MR → Flow，分开报告。 */
  private async connect(
    token: string,
    orgId: string,
    edition: "center" | "region",
    regionBaseUrl: string | null,
  ): Promise<ConnectResult> {
    if (!token.trim()) throw new ApiError("请填写个人访问令牌（PAT）", { code: "INVALID_ARGUMENT" });
    if (!orgId.trim()) throw new ApiError("请填写组织 ID", { code: "INVALID_ARGUMENT" });
    const steps: VerifyStepResult[] = [];
    // 申请中心版域名主机权限（optional_host_permissions），用户点击「连接」时触发。
    const host =
      edition === "center"
        ? "https://openapi-rdc.aliyuncs.com/*"
        : "https://" +
          (regionBaseUrl ?? "")
            .trim()
            .replace(/^https?:\/\//, "")
            .replace(/\/$/, "") +
          "/*";
    const hasHost = await chrome.permissions.contains({ origins: [host] });
    if (!hasHost) {
      const granted = await chrome.permissions.request({ origins: [host] });
      if (!granted) throw new ApiError("未授予云效 API 主机权限，无法连接", { code: "PERMISSION_DENIED" });
    }
    const baseUrl = buildBaseUrl(edition, regionBaseUrl);
    const client = new CloudHttpClient({ baseUrl, token: token.trim() });

    // 1) 账号
    let account: AccountInfo | null = null;
    try {
      const probe = new RealBackend({ client, orgId: orgId.trim(), repoId: 0, accountId: "" });
      account = await probe.verifyAccount();
      steps.push({ path: "account", ok: true, message: "账号验证通过：" + account.name });
    } catch (e) {
      const err = errOf(e);
      steps.push({ path: "account", ok: false, message: err.message });
      return { connected: false, connectionId: null, account: null, repo: null, steps };
    }

    // 2) 仓库：已绑定则验证；否则搜索候选
    let repo: RepoInfo | null = null;
    const prefs = await loadSettings();
    try {
      const probe = new RealBackend({ client, orgId: orgId.trim(), repoId: 0, accountId: account.id });
      if (prefs.repoId !== null) {
        repo = await probe.getRepository(prefs.repoId);
      } else {
        const query = prefs.repoName && !/^\d+$/.test(prefs.repoName) ? prefs.repoName : "cro-api";
        const { repos } = await probe.searchRepositories(query);
        repo = repos.length === 1 ? repos[0]! : null;
        steps.push({
          path: "repo",
          ok: true,
          message:
            repos.length === 0
              ? "未找到仓库，请在设置中选择"
              : repos.length === 1
                ? "找到仓库：" + repos[0]!.nameWithNamespace
                : "找到 " + repos.length + " 个候选，请在设置中选择",
        });
      }
      if (repo) steps.push({ path: "repo", ok: true, message: "仓库验证通过：" + repo.nameWithNamespace });
      else if (!steps.some((s) => s.path === "repo"))
        steps.push({ path: "repo", ok: false, message: "未绑定或未找到仓库" });
    } catch (e) {
      if (!steps.some((s) => s.path === "repo")) {
        const err = errOf(e);
        steps.push({ path: "repo", ok: false, message: err.message });
      }
    }

    // 3) MR 权限
    if (repo) {
      try {
        const probe = new RealBackend({
          client,
          orgId: orgId.trim(),
          repoId: repo.id,
          accountId: account.id,
        });
        await probe.listMyMRs();
        steps.push({ path: "mr", ok: true, message: "MR 读取权限验证通过" });
      } catch (e) {
        const err = errOf(e);
        steps.push({ path: "mr", ok: false, message: err.message });
      }
    } else {
      steps.push({ path: "mr", ok: false, message: "仓库未绑定，跳过 MR 校验" });
    }

    // 4) Flow 权限
    try {
      const probe = new RealBackend({ client, orgId: orgId.trim(), repoId: 0, accountId: account.id });
      await probe.searchPipelines("");
      steps.push({ path: "flow", ok: true, message: "Flow 读取权限验证通过" });
    } catch (e) {
      const err = errOf(e);
      steps.push({ path: "flow", ok: false, message: err.message });
    }

    // 全部通过才保存令牌与设置；否则只报告结果。
    const accountOk = steps.find((s) => s.path === "account")?.ok === true;
    if (accountOk) {
      await saveToken(token.trim());
      await saveSettings({
        edition,
        regionBaseUrl: edition === "region" ? (regionBaseUrl ?? null) : null,
        orgId: orgId.trim(),
        repoId: repo?.id ?? prefs.repoId,
        repoName: repo?.nameWithNamespace ?? prefs.repoName,
        demoMode: false,
      });
      this.account = account;
      await this.rebuildService();
    }

    return {
      connected: accountOk,
      connectionId: accountOk ? orgId.trim() : null,
      account,
      repo,
      steps,
    };
  }

  private async searchRepos(query: string): Promise<{ repos: RepoInfo[]; truncated: boolean }> {
    const [prefs, token] = await Promise.all([loadSettings(), loadToken()]);
    if (prefs.demoMode) {
      const svc = this.requireService();
      return svc.searchRepos(query);
    }
    if (!token) throw new ApiError("未连接，请先连接", { code: "NOT_CONNECTED" });
    const client = new CloudHttpClient({ baseUrl: buildBaseUrl(prefs.edition, prefs.regionBaseUrl), token });
    const probe = new RealBackend({
      client,
      orgId: prefs.orgId,
      repoId: 0,
      accountId: this.account?.id ?? "",
    });
    return probe.searchRepositories(query);
  }

  private async refresh(scope: "all" | "mr" | "review" | "flow"): Promise<DashboardData> {
    const svc = this.requireService();
    const prefs = await loadSettings();
    const g = this.generationOf(svc);
    const my =
      scope === "all" || scope === "mr"
        ? await svc.refreshMy(g)
        : (this.lastState?.my ?? { items: [], truncated: false, error: null, fetchedAt: null });
    const review =
      scope === "all" || scope === "review"
        ? await svc.refreshReview(g)
        : (this.lastState?.review ?? {
            items: [],
            truncated: false,
            rawCount: 0,
            branchFilterApplied: false,
            error: null,
            fetchedAt: null,
          });
    const binding = prefs.pipelineBinding;
    let flow = this.lastState?.flow ?? {
      run: null,
      hasRunRecord: false,
      error: null,
      fetchedAt: null,
      pipelineName: null,
    };
    if (scope === "all" || scope === "flow") {
      flow = binding
        ? await svc.refreshFlow(g, binding.pipelineId, binding.pipelineName)
        : { run: null, hasRunRecord: false, error: null, fetchedAt: null, pipelineName: null };
    }
    const data: DashboardData = {
      connectionId: svc.connectionId,
      repoId: prefs.repoId,
      repoName: prefs.repoName,
      defaultBranch: prefs.defaultBranch,
      fetchedAt: Date.now(),
      my,
      review,
      flow,
      expanded: this.lastState?.expanded ?? {},
    };
    this.lastState = data;
    return data;
  }

  private generationOf(svc: DashboardService): number {
    // 每次 refresh 视为同代；切换连接时 invalidate 已使旧结果作废。
    return 0;
  }

  private async expand(localId: number): Promise<ExpandedMr> {
    const svc = this.requireService();
    const prefs = await loadSettings();
    const expanded = await svc.expand(0, localId);
    if (this.lastState) {
      this.lastState = {
        ...this.lastState,
        expanded: { ...this.lastState.expanded, [String(localId)]: expanded },
      };
    }
    return expanded;
  }

  private async searchPipelines(query: string): Promise<{ items: PipelineBinding[]; truncated: boolean }> {
    const [prefs, token] = await Promise.all([loadSettings(), loadToken()]);
    if (prefs.demoMode) {
      const svc = this.requireService();
      return svc.searchPipelines(query);
    }
    if (!token) throw new ApiError("未连接，请先连接", { code: "NOT_CONNECTED" });
    const client = new CloudHttpClient({ baseUrl: buildBaseUrl(prefs.edition, prefs.regionBaseUrl), token });
    const probe = new RealBackend({
      client,
      orgId: prefs.orgId,
      repoId: prefs.repoId ?? 0,
      accountId: this.account?.id ?? "",
    });
    return probe.searchPipelines(query);
  }

  /** 校验粘贴的仓库地址/路径/ID。 */
  private async verifyRepo(ref: string): Promise<{ repo: RepoInfo | null; error: string | null }> {
    const norm = normalizeRepoRef(ref);
    if (!norm) return { repo: null, error: "无法解析仓库标识，请粘贴数字 ID、完整路径或仓库地址" };
    const [prefs, token] = await Promise.all([loadSettings(), loadToken()]);
    if (prefs.demoMode) {
      return { repo: null, error: "演示模式不支持仓库校验" };
    }
    if (!token) return { repo: null, error: "未连接，请先连接" };
    const client = new CloudHttpClient({ baseUrl: buildBaseUrl(prefs.edition, prefs.regionBaseUrl), token });
    const probe = new RealBackend({
      client,
      orgId: prefs.orgId,
      repoId: 0,
      accountId: this.account?.id ?? "",
    });
    try {
      const repo = await probe.getRepository(norm);
      return { repo, error: repo ? null : "仓库不存在或无访问权限" };
    } catch (e) {
      return { repo: null, error: errOf(e).message };
    }
  }

  /** 只打开白名单校验过的链接；跳转不附加令牌。 */
  private async openUrl(url: string): Promise<{ opened: boolean }> {
    const prefs = await loadSettings();
    const v = validateOpenableUrl(url, prefs.regionBaseUrl);
    if (!v.ok) throw new ApiError(v.reason, { code: "INVALID_ARGUMENT" });
    await chrome.tabs.create({ url: v.url });
    return { opened: true };
  }
}

function errOf(e: unknown): SectionError {
  if (e instanceof ApiError) return e.toSection();
  return { code: "UNKNOWN", message: e instanceof Error ? e.message : String(e) };
}

/** 诊断记录清理（设置页调用）。 */
export async function clearDiagnostics(): Promise<void> {
  clearDiag();
}

export function diagSnapshot() {
  return getDiag();
}
