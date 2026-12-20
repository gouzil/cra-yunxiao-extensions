import { badge, clear, h } from "./dom";
import type { Transport } from "./transport";
import type { AppMeta, ConnectResult, RepoSearchResult } from "../shared/messages";
import type { DiagnosticEntry, PipelineBinding, RepoInfo, Settings } from "../shared/types";
import { DEFAULT_SETTINGS } from "../shared/types";

const DEMO_KINDS = [
  { id: "ok", label: "常规（MR/评审/流水线齐全）" },
  { id: "empty", label: "无结果（无 MR、无评审、无运行）" },
  { id: "multi-page", label: "多页（截断提示）" },
  { id: "both-repos", label: "双仓库同编号 MR" },
  { id: "review-done", label: "评审均已完成" },
  { id: "draft", label: "草稿 MR" },
  { id: "forbidden", label: "403 缺权限" },
  { id: "rate-limit", label: "429 限流" },
  { id: "unknown-enum", label: "未知枚举" },
  { id: "no-flow-run", label: "流水线无运行记录" },
  { id: "auth", label: "401 未授权" },
  { id: "missing-status", label: "缺失状态字段" },
];

export class OptionsView {
  private readonly root: HTMLElement;
  private readonly transport: Transport;
  private prefs: Settings = { ...DEFAULT_SETTINGS };
  private meta: AppMeta | null = null;
  private token = "";
  private connectResult: ConnectResult | null = null;
  private repoResults: RepoSearchResult[] = [];
  private pipeResults: PipelineBinding[] = [];
  private busy = false;

  constructor(root: HTMLElement, transport: Transport) {
    this.root = root;
    this.transport = transport;
  }

  async init(): Promise<void> {
    await this.load();
  }

  private async load(): Promise<void> {
    const [metaRes, prefs] = await Promise.all([
      this.transport.send<AppMeta>({ op: "GET_APPMETA" }),
      this.transport.send<Settings>({ op: "SAVE_SETTINGS", patch: {} }).catch(() => null),
    ]);
    if (metaRes.ok) this.meta = metaRes.data;
    if (prefs && prefs.ok) this.prefs = { ...DEFAULT_SETTINGS, ...prefs.data };
    this.render();
  }

  private render(): void {
    clear(this.root);
    const p = this.prefs;
    this.root.appendChild(
      h("div", { class: "options-wrap" }, [
        h("div", { class: "options-header" }, [
          h("h1", {}, "云效侧栏 · 设置"),
          h("div", { class: "sub" }, [
            "v" + (this.meta?.version ?? "0.1.0"),
            this.meta?.sidePanelSupported ? " · 支持侧栏" : " · 侧栏不可用（将用标签页打开）",
            p.demoMode ? " · 演示模式" : "",
          ]),
        ]),
        this.connectionCard(p),
        this.repoCard(p),
        this.prefsCard(p),
        this.pipelineCard(p),
        this.demoCard(p),
        this.diagnosticsCard(),
        this.securityCard(),
      ]),
    );
  }

  private async save(patch: Partial<Settings>): Promise<void> {
    const res = await this.transport.send<Settings>({ op: "SAVE_SETTINGS", patch });
    if (res.ok) {
      this.prefs = { ...this.prefs, ...res.data };
      this.render();
      this.toast("已保存");
    } else {
      this.toast(res.error.message);
    }
  }

  private toast(msg: string): void {
    const el = h("div", { class: "toast" }, msg);
    document.body.appendChild(el);
    window.setTimeout(() => el.remove(), 3000);
  }

  // ---------- 连接 ----------
  private connectionCard(p: Settings): HTMLElement {
    const tokenInput = h("input", {
      type: "password",
      placeholder: "个人访问令牌（PAT）",
      value: this.token,
      oninput: (e: Event) => {
        this.token = (e.target as HTMLInputElement).value;
      },
    }) as HTMLInputElement;
    const orgInput = h("input", {
      placeholder: "组织 ID（如 674543bc…）",
      value: p.orgId,
      oninput: (e: Event) => {
        p.orgId = (e.target as HTMLInputElement).value.trim();
      },
    }) as HTMLInputElement;
    const steps = this.connectResult
      ? this.connectResult.steps.map((s) =>
          h("div", { class: "step-item" }, [
            h("span", { class: "step-icon " + (s.ok ? "ok" : "fail") }, s.ok ? "✓" : "✕"),
            h("span", { class: "step-name" }, stepName(s.path)),
            h("span", {}, s.message),
          ]),
        )
      : [];
    return h("div", { class: "card" }, [
      h("h2", {}, "连接与凭据", h("span", { class: "tag" }, "PAT 仅存于本机扩展会话")),
      h("div", { class: "field" }, [
        h("label", {}, "版本"),
        h(
          "select",
          {
            onchange: (e: Event) => {
              p.edition = (e.target as HTMLSelectElement).value as "center";
            },
          },
          [
            h(
              "option",
              { value: "center", selected: p.edition === "center" },
              "中心版（openapi-rdc.aliyuncs.com）",
            ),
            h("option", { value: "region", disabled: true }, "Region 版（暂未支持）"),
          ],
        ),
      ]),
      h("div", { class: "field" }, [h("label", {}, "组织 ID"), orgInput]),
      h("div", { class: "field" }, [
        h("label", {}, "个人访问令牌（只读）"),
        tokenInput,
        h(
          "div",
          { class: "hint" },
          "令牌不会写入 storage.local，也不会出现在日志中；浏览器重启后需重新输入。",
        ),
      ]),
      h("div", { class: "row" }, [
        h(
          "button",
          {
            class: "primary-btn",
            disabled: this.busy,
            onclick: () => void this.connect(tokenInput.value, orgInput.value, p),
          },
          this.busy ? "连接中…" : "连接并验证",
        ),
        h("button", { class: "ghost-btn", onclick: () => void this.disconnect() }, "断开连接"),
      ]),
      steps.length ? h("div", { class: "step-list" }, steps) : null,
      this.connectResult && !this.connectResult.connected
        ? h("div", { class: "hint", style: "margin-top:8px;color:var(--danger)" }, "连接未完成：修正后重试")
        : null,
    ]);
  }

  private async connect(token: string, orgId: string, p: Settings): Promise<void> {
    if (!token) {
      this.toast("请填写 PAT");
      return;
    }
    if (!orgId) {
      this.toast("请填写组织 ID");
      return;
    }
    this.busy = true;
    this.render();
    const res = await this.transport.send<ConnectResult>({
      op: "CONNECT",
      token,
      orgId,
      edition: p.edition,
      regionBaseUrl: p.regionBaseUrl,
    });
    this.busy = false;
    if (res.ok) {
      this.connectResult = res.data;
      this.token = "";
      if (res.data.connected) {
        await this.load();
        this.toast("连接成功");
      } else {
        this.render();
      }
    } else {
      this.toast(res.error.message);
      this.render();
    }
  }

  private async disconnect(): Promise<void> {
    await this.transport.send({ op: "DISCONNECT" });
    this.connectResult = null;
    this.prefs = { ...DEFAULT_SETTINGS };
    this.token = "";
    await this.save({});
    this.toast("已断开，令牌已清除");
  }

  // ---------- 仓库 ----------
  private repoCard(p: Settings): HTMLElement {
    const q = h("input", { placeholder: "按名称搜索仓库，如 cro-api" }) as HTMLInputElement;
    const paste = h("input", { placeholder: "或粘贴仓库 ID / 完整路径 / 地址" }) as HTMLInputElement;
    const results = this.repoResults.map((r) =>
      h(
        "div",
        {
          class: "repo-item",
          onclick: () => void this.bindRepo(r),
        },
        [
          h("span", { class: "name" }, r.nameWithNamespace),
          h("span", { class: "meta" }, "#" + r.id + (r.defaultBranch ? " · " + r.defaultBranch : "")),
          p.repoId === r.id ? h("span", { class: "bound-chip" }, "已绑定") : null,
        ],
      ),
    );
    return h("div", { class: "card" }, [
      h("h2", {}, "仓库绑定", p.repoId ? badge(p.repoName ?? String(p.repoId), "ok") : null),
      h("div", { class: "row" }, [
        h("div", { class: "field" }, [h("label", {}, "搜索"), q]),
        h("button", { class: "ghost-btn", onclick: () => void this.searchRepos(q.value) }, "搜索"),
      ]),
      h("div", { class: "row" }, [
        h("div", { class: "field" }, [h("label", {}, "粘贴校验"), paste]),
        h("button", { class: "ghost-btn", onclick: () => void this.verifyRepo(paste.value) }, "校验"),
      ]),
      results.length
        ? h("div", {}, results)
        : h("div", { class: "hint" }, "搜索或粘贴后从结果中选择一个仓库"),
      h("div", { class: "hint", style: "margin-top:8px" }, "默认关注目标分支在下方设置（建议 rdev）。"),
    ]);
  }

  private async searchRepos(q: string): Promise<void> {
    if (!q.trim()) return;
    const res = await this.transport.send<{ repos: RepoInfo[]; truncated: boolean }>({
      op: "SEARCH_REPOS",
      query: q,
    });
    if (res.ok) {
      this.repoResults = res.data.repos;
      this.render();
    } else {
      this.toast(res.error.message);
    }
  }

  private async verifyRepo(ref: string): Promise<void> {
    if (!ref.trim()) return;
    const res = await this.transport.send<{ repo: RepoInfo | null; error: string | null }>({
      op: "VERIFY_REPO",
      ref,
    });
    if (res.ok && res.data.repo) {
      await this.bindRepo(res.data.repo);
    } else {
      this.toast(res.ok ? (res.data.error ?? "未找到仓库") : res.error.message);
    }
  }

  private async bindRepo(r: RepoInfo): Promise<void> {
    await this.save({ repoId: r.id, repoName: r.nameWithNamespace });
    if (r.defaultBranch) await this.save({ defaultBranch: r.defaultBranch });
  }

  // ---------- 偏好 ----------
  private prefsCard(p: Settings): HTMLElement {
    return h("div", { class: "card" }, [
      h("h2", {}, "默认目标分支与刷新"),
      h("div", { class: "row" }, [
        h("div", { class: "field" }, [
          h("label", {}, "目标分支"),
          h("input", {
            value: p.defaultBranch,
            onchange: (e: Event) =>
              void this.save({ defaultBranch: (e.target as HTMLInputElement).value.trim() || "rdev" }),
          }),
        ]),
        h("div", { class: "field" }, [
          h("label", {}, "自动刷新"),
          h(
            "select",
            {
              onchange: (e: Event) =>
                void this.save({ refreshSeconds: Number((e.target as HTMLSelectElement).value) }),
            },
            [
              [30, "30 秒"],
              [60, "60 秒"],
              [120, "2 分钟"],
              [300, "5 分钟"],
            ].map(([v, l]) => h("option", { value: String(v), selected: p.refreshSeconds === v }, l)),
          ),
        ]),
      ]),
    ]);
  }

  // ---------- 流水线 ----------
  private pipelineCard(p: Settings): HTMLElement {
    const q = h("input", { placeholder: "按名称搜索流水线，如 pull-ci-check" }) as HTMLInputElement;
    const results = this.pipeResults.map((p2) =>
      h(
        "div",
        {
          class: "pipe-item",
          onclick: () => void this.bindPipeline(p2),
        },
        [
          h("span", { class: "name" }, p2.pipelineName),
          h("span", { class: "meta" }, "#" + p2.pipelineId),
          p.pipelineBinding?.pipelineId === p2.pipelineId
            ? h("span", { class: "bound-chip" }, "已绑定")
            : null,
        ],
      ),
    );
    return h("div", { class: "card" }, [
      h(
        "h2",
        {},
        "关注流水线（Flow）",
        p.pipelineBinding ? badge(p.pipelineBinding.pipelineName, "ok") : null,
      ),
      h("div", { class: "row" }, [
        h("div", { class: "field" }, [h("label", {}, "搜索"), q]),
        h("button", { class: "ghost-btn", onclick: () => void this.searchPipes(q.value) }, "搜索"),
      ]),
      results.length
        ? h("div", {}, results)
        : h("div", { class: "hint" }, "侧栏“流水线”区块展示该流水线最近一次运行，不代表某条 MR 的检查结果。"),
      p.pipelineBinding
        ? h("div", { class: "act-row" }, [
            h(
              "button",
              { class: "link-btn plain", onclick: () => void this.save({ pipelineBinding: null }) },
              "解除绑定",
            ),
          ])
        : null,
    ]);
  }

  private async searchPipes(q: string): Promise<void> {
    const res = await this.transport.send<{ items: PipelineBinding[]; truncated: boolean }>({
      op: "SEARCH_PIPELINES",
      query: q,
    });
    if (res.ok) {
      this.pipeResults = res.data.items;
      this.render();
    } else {
      this.toast(res.error.message);
    }
  }

  private async bindPipeline(b: PipelineBinding): Promise<void> {
    await this.save({ pipelineBinding: b });
  }

  // ---------- 演示 ----------
  private demoCard(p: Settings): HTMLElement {
    return h("div", { class: "card" }, [
      h("h2", {}, "演示模式", h("span", { class: "tag" }, "无需凭据")),
      h(
        "div",
        { class: "hint", style: "margin-bottom:8px" },
        "用内置合成数据冒烟测试侧栏与设置页；不访问云效。",
      ),
      h("label", {}, "数据集"),
      h(
        "select",
        {
          onchange: (e: Event) => {
            const kind = (e.target as HTMLSelectElement).value;
            void this.save({ demoKind: kind as Settings["demoKind"], demoMode: true });
          },
        },
        DEMO_KINDS.map((k) => h("option", { value: k.id, selected: p.demoKind === k.id }, k.label)),
      ),
      h("div", { class: "act-row" }, [
        h(
          "button",
          { class: "ghost-btn", onclick: () => void this.save({ demoMode: !p.demoMode }) },
          p.demoMode ? "退出演示模式" : "进入演示模式",
        ),
      ]),
    ]);
  }

  // ---------- 诊断 ----------
  private diagnosticsCard(): HTMLElement {
    const listEl = h("div", { class: "diag-list" });
    void this.transport.send<DiagnosticEntry[]>({ op: "GET_DIAGNOSTICS" }).then((res) => {
      if (res.ok) {
        clear(listEl);
        for (const d of res.data.slice(-20)) {
          listEl.appendChild(
            h("div", { class: "diag-item" }, [
              h("span", {}, new Date(d.at).toLocaleTimeString()),
              h("span", {}, d.op),
              h("span", {}, String(d.status)),
              h("span", {}, d.code ?? ""),
              h("span", {}, d.ms + "ms"),
              d.requestId ? h("span", {}, d.requestId) : null,
            ]),
          );
        }
      }
    });
    return h("div", { class: "card" }, [
      h("h2", {}, "诊断日志", h("span", { class: "tag" }, "脱敏：操作名/状态/耗时")),
      listEl,
      h("div", { class: "act-row" }, [
        h("button", { class: "link-btn plain", onclick: () => this.render() }, "刷新"),
      ]),
    ]);
  }

  private securityCard(): HTMLElement {
    return h("div", { class: "card" }, [
      h("h2", {}, "安全说明"),
      h("div", { class: "note" }, [
        "· 本扩展只发起 HTTPS 只读 GET，无任何写操作路由；",
        h("br"),
        "· PAT 仅保存在受信任扩展上下文（storage.session），浏览器重启后需要重新输入；",
        h("br"),
        "· 打开的链接仅限白名单官方域名（codeup/flow/devops.aliyun.com 及你配置的 Region 域名），跳转不附加令牌；",
        h("br"),
        "· 诊断日志只记录操作名、HTTP 状态、请求 ID 与耗时，不记录业务数据；",
        h("br"),
        "· 合并、评论、重跑等操作请到云效官网完成。",
      ]),
    ]);
  }
}

function stepName(path: string): string {
  switch (path) {
    case "account":
      return "账号";
    case "repo":
      return "仓库";
    case "mr":
      return "MR";
    case "flow":
      return "Flow";
    default:
      return path;
  }
}
