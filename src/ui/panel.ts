import { badge, clear, fmtClock, fmtTime, h, iconBtn } from "./dom";
import type { Transport } from "./transport";
import { ciStateLabel, mrStateLabel, runStatusLabel } from "../core/labels";
import type { AppMeta, DashboardEnvelope } from "../shared/messages";
import type {
  DashboardData,
  ExpandedMr,
  MrSummary,
  ReviewItem,
  SectionError,
  Settings,
} from "../shared/types";
import type { SectionData } from "../shared/types";

const EMPTY_ERR: SectionError = { code: "UNKNOWN", message: "" };

export class PanelView {
  private readonly root: HTMLElement;
  private readonly transport: Transport;
  private prefs: Settings | null = null;
  private meta: AppMeta | null = null;
  private state: DashboardData | null = null;
  private connOk = false;
  private accountName: string | null = null;
  private expanded = new Set<number>();
  private busy = false;
  private timer: number | null = null;

  constructor(root: HTMLElement, transport: Transport) {
    this.root = root;
    this.transport = transport;
  }

  async init(): Promise<void> {
    await this.load();
    // 预览用：URL 携带 expand=101,103 时自动展开对应 MR
    const vm = /[?&]expand=([0-9,]+)/.exec(location.search + location.hash);
    const expandRaw = vm?.[1];
    if (expandRaw) {
      for (const id of expandRaw.split(",").map(Number)) {
        if (Number.isInteger(id)) this.expanded.add(id);
      }
      this.render();
    }
    this.scheduleTimer();
  }

  private scheduleTimer(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    const sec = this.prefs?.refreshSeconds ?? 60;
    this.timer = window.setInterval(() => void this.refresh("all"), sec * 1000);
  }

  private async load(): Promise<void> {
    const res = await this.transport.send<DashboardEnvelope>({ op: "GET_STATE" });
    if (res.ok) {
      this.prefs = res.data.prefs;
      this.meta = res.data.meta;
      this.connOk = res.data.conn?.connected ?? false;
      this.accountName = res.data.conn?.accountName ?? null;
      this.state = res.data.state;
      this.expanded = new Set([...this.expanded].filter((id) => this.state?.expanded[id]));
    } else {
      this.renderError("加载失败", res.error);
      return;
    }
    this.render();
  }

  private async refresh(scope: "all" | "mr" | "review" | "flow"): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.paintBusy(true);
    try {
      const res = await this.transport.send<DashboardData>({ op: "REFRESH", scope });
      if (res.ok) {
        if (this.state) {
          const merged: DashboardData = {
            ...res.data,
            expanded: scope === "all" ? res.data.expanded : { ...this.state.expanded },
          };
          this.state = merged;
        } else {
          this.state = res.data;
        }
      } else {
        this.showToast(this.errorText(res.error));
      }
    } finally {
      this.busy = false;
      this.paintBusy(false);
    }
    this.render();
  }

  private paintBusy(on: boolean): void {
    const btn = this.root.querySelector("[data-refresh-btn]") as HTMLButtonElement | null;
    if (btn) {
      btn.disabled = on;
      btn.classList.toggle("spinning", on);
    }
  }

  private renderError(title: string, err: SectionError): void {
    clear(this.root);
    this.root.appendChild(
      h("div", { class: "panel-root" }, [
        h("div", { class: "panel-body" }, [
          h("div", { class: "section" }, [
            h("div", { class: "sec-head" }, h("span", {}, title)),
            h("div", { class: "sec-error" }, this.errorText(err)),
            h(
              "div",
              { class: "act-row" },
              h(
                "button",
                { class: "ghost-btn", onclick: () => this.transport.openOptionsPage() },
                "打开设置",
              ),
            ),
          ]),
        ]),
      ]),
    );
  }

  private render(): void {
    clear(this.root);
    if (!this.prefs) return;
    const prefs = this.prefs;
    const state = this.state;
    this.root.appendChild(
      h("div", { class: "panel-root" }, [
        this.header(prefs),
        h("div", { class: "panel-body" }, [
          !state || (!this.connOk && !prefs.demoMode)
            ? this.notConnected()
            : [this.mySection(state.my), this.reviewSection(state.review), this.flowSection(state.flow)],
          this.toastEl,
        ]),
        this.footer(),
      ]),
    );
  }

  private toastEl: HTMLElement | null = null;
  private showToast(msg: string): void {
    if (this.toastEl) this.toastEl.remove();
    this.toastEl = h("div", { class: "toast" }, msg);
    document.body.appendChild(this.toastEl);
    window.setTimeout(() => this.toastEl?.remove(), 4000);
  }

  private header(prefs: Settings): HTMLElement {
    const demo = prefs.demoMode;
    const dot = h("span", { class: "conn-dot " + (demo ? "ok" : this.connOk ? "ok" : "off") });
    const settingsBtn = iconBtn("⚙", "设置", () => void this.transport.openOptionsPage());
    const tabBtn = iconBtn("⧉", "在新标签页打开", () => void this.transport.openTabPage("sidepanel.html"));
    const refreshBtn = iconBtn("⟳", "刷新", () => void this.refresh("all"));
    refreshBtn.setAttribute("data-refresh-btn", "");
    const sub: (string | HTMLElement)[] = [];
    if (demo) {
      sub.push(h("span", { class: "badge tone-warn" }, "演示数据"), h("span", { class: "sep" }, "·"));
    }
    if (prefs.orgId) sub.push(h("span", { class: "mono" }, prefs.orgId));
    if (prefs.repoName) sub.push(h("span", { class: "sep" }, "·"), h("span", {}, prefs.repoName));
    if (prefs.defaultBranch) sub.push(h("span", { class: "branch-chip" }, prefs.defaultBranch));
    sub.push(
      h("span", { class: "sep" }, "·"),
      h(
        "span",
        { class: "refresh-time" },
        this.state?.fetchedAt ? fmtClock(this.state.fetchedAt) + " 更新" : "未刷新",
      ),
    );
    return h("div", { class: "panel-header" }, [
      h("div", { class: "ph-row" }, [
        h(
          "div",
          { class: "ph-title" },
          dot,
          demo ? h("span", {}, "云效侧栏 · 演示") : h("span", {}, "云效侧栏"),
        ),
        refreshBtn,
        tabBtn,
        settingsBtn,
      ]),
      h("div", { class: "ph-sub" }, sub),
    ]);
  }

  private footer(): HTMLElement {
    return h("div", { class: "panel-footer" }, [
      h("span", {}, "v" + (this.meta?.version ?? "0.1.0")),
      h("span", { class: "sep" }, "·"),
      h("span", {}, "只读 · 令牌不进本地存储"),
      h("span", { style: "flex:1" }),
      h("a", { href: "#", onclick: () => this.transport.openOptionsPage() }, "设置"),
    ]);
  }

  private notConnected(): HTMLElement {
    return h("div", { class: "section" }, [
      h("div", { class: "sec-empty" }, [
        "尚未连接云效。",
        h("br"),
        h(
          "button",
          { class: "ghost-btn", style: "margin-top:8px", onclick: () => this.transport.openOptionsPage() },
          "打开设置连接",
        ),
      ]),
    ]);
  }

  private errorBanner(err: SectionError | null, stale: boolean): HTMLElement | null {
    if (!err || err === EMPTY_ERR) return null;
    return h("div", {}, [
      h("div", { class: "sec-error" }, this.errorText(err)),
      stale ? h("div", { class: "sec-stale" }, "显示上次成功数据，可能已过期") : null,
    ]);
  }

  private errorText(err: SectionError): string {
    switch (err.code) {
      case "AUTH_REQUIRED":
        return "令牌无效或已过期，请在设置中重新连接";
      case "PERMISSION_DENIED":
        return "缺少读取权限：" + err.message;
      case "RATE_LIMITED":
        return "请求过于频繁，请稍后重试";
      case "NOT_FOUND":
        return "未找到资源：" + err.message;
      case "TIMEOUT":
        return "请求超时";
      case "NETWORK_ERROR":
        return "网络请求失败";
      default:
        return err.message || "发生错误";
    }
  }

  // ---------- 我的 MR ----------
  private mySection(sec: SectionData<MrSummary>): HTMLElement {
    return h("div", { class: "section" }, [
      h("div", { class: "sec-head" }, [
        h("span", {}, "我的 MR"),
        h("span", { class: "count" }, String(sec.items.length)),
        h("span", { class: "spacer" }),
        h("button", { class: "icon-btn", title: "仅刷新本区块", onclick: () => this.refresh("mr") }, "⟳"),
      ]),
      this.errorBanner(sec.error, sec.items.length > 0 && sec.fetchedAt !== null),
      sec.items.length === 0 && !sec.error ? h("div", { class: "sec-empty" }, "暂无我创建的进行中 MR") : null,
      ...sec.items.map((m) => this.mrRow(m, null, this.expanded.has(m.localId))),
      sec.truncated ? h("div", { class: "sec-hint" }, "还有更多数据未加载（受扫描页数限制）") : null,
    ]);
  }

  // ---------- 待我评审 ----------
  private reviewSection(
    sec: SectionData<ReviewItem> & { branchFilterApplied: boolean; rawCount: number },
  ): HTMLElement {
    const pending = sec.items.filter((i) => i.reviewFlag === "pending").length;
    return h("div", { class: "section" }, [
      h("div", { class: "sec-head" }, [
        h("span", {}, "待我评审"),
        h("span", { class: "count" }, String(sec.items.length)),
        h("span", { class: "spacer" }),
        h("button", { class: "icon-btn", title: "仅刷新本区块", onclick: () => this.refresh("review") }, "⟳"),
      ]),
      sec.branchFilterApplied
        ? h("div", { class: "sec-hint" }, "已按目标分支过滤，尚未评审 " + pending + " 条")
        : null,
      this.errorBanner(sec.error, sec.items.length > 0 && sec.fetchedAt !== null),
      sec.items.length === 0 && !sec.error
        ? h(
            "div",
            { class: "sec-empty" },
            sec.branchFilterApplied ? "该分支下暂无待评审 MR" : "暂无待我评审的 MR",
          )
        : null,
      ...sec.items.map((m) => this.mrRow(m, m, this.expanded.has(m.localId))),
      sec.truncated ? h("div", { class: "sec-hint" }, "还有更多数据未加载（受扫描页数限制）") : null,
    ]);
  }

  private reviewBadge(m: ReviewItem): HTMLElement | null {
    switch (m.reviewFlag) {
      case "pending":
        return badge("尚未评审", "warn");
      case "done":
        return badge("已评审", "ok");
      default:
        return badge("状态未知", "neutral");
    }
  }

  // ---------- 流水线 ----------
  private flowSection(flow: DashboardData["flow"]): HTMLElement {
    const head = h("div", { class: "sec-head" }, [
      h("span", {}, "流水线"),
      h("span", { class: "spacer" }),
      h("button", { class: "icon-btn", title: "仅刷新本区块", onclick: () => this.refresh("flow") }, "⟳"),
    ]);
    if (!flow.pipelineName) {
      return h("div", { class: "section" }, [
        head,
        h("div", { class: "sec-empty" }, "未绑定关注流水线，可在设置中按名称搜索绑定"),
        this.errorBanner(flow.error, false),
      ]);
    }
    const body: HTMLElement[] = [];
    if (flow.error) body.push(this.errorBanner(flow.error, flow.fetchedAt !== null) ?? h("span", {}));
    if (flow.run) {
      const st = runStatusLabel(flow.run.status);
      const chips = flow.run.stages.map((s) => h("span", { class: "stage-chip " + st.tone }, s.name));
      const runLink = h(
        "button",
        {
          class: "link-btn",
          onclick: () => this.openLink(flow.run!.webUrl),
        },
        "打开运行详情",
      );
      body.push(
        h("div", { class: "flow-card" }, [
          h("div", { class: "flow-head" }, [
            badge(st.label, st.tone),
            h("span", { class: "flow-name" }, flow.pipelineName),
            h("span", { class: "flow-tag" }, "该流水线最近一次"),
          ]),
          h("div", { class: "flow-meta" }, [
            h("span", {}, "运行 #" + flow.run.pipelineRunId),
            flow.run.updateTimeMs ? h("span", {}, fmtClock(flow.run.updateTimeMs)) : null,
          ]),
          chips.length ? h("div", { class: "flow-stages" }, chips) : null,
          h("div", { class: "act-row" }, runLink),
        ]),
      );
    } else if (!flow.hasRunRecord && !flow.error) {
      body.push(h("div", { class: "sec-empty" }, "该流水线尚无运行记录"));
    } else if (flow.hasRunRecord && !flow.error) {
      body.push(h("div", { class: "sec-empty" }, "运行状态暂不可用"));
    }
    return h("div", { class: "section" }, [head, ...body]);
  }

  // ---------- MR 行 ----------
  private mrRow(m: MrSummary, review: ReviewItem | null, open: boolean): HTMLElement {
    const st = mrStateLabel(m.state, m.workInProgress);
    const main = h("div", { class: "mr-main", onclick: () => this.toggleExpand(m.localId) }, [
      h("span", { class: "mr-num" }, "!" + m.localId),
      h("div", { style: "flex:1;min-width:0" }, [
        h("div", { class: "mr-title" }, m.title),
        h("div", { class: "mr-meta" }, [
          badge(st.label, st.tone),
          review ? this.reviewBadge(review) : null,
          m.hasConflict ? badge("冲突", "danger") : null,
          m.unResolvedCommentCount > 0
            ? h("span", { class: "warn-text" }, m.unResolvedCommentCount + " 未解决")
            : null,
          h("span", { class: "branch" }, m.sourceBranch),
          h("span", { class: "arrow" }, "→"),
          h("span", { class: "branch" }, m.targetBranch),
          m.updatedAt ? h("span", {}, fmtTime(m.updatedAt)) : null,
        ]),
      ]),
      h("span", { class: "mr-chev " + (open ? "open" : ""), style: "align-self:center" }, "›"),
    ]);
    const rows: HTMLElement[] = [main];
    if (open) {
      const expandedEl = h("div", { class: "mr-expanded" }, "加载中…");
      rows.push(expandedEl);
      void this.loadExpand(m, expandedEl);
    }
    return h("div", { class: "mr-row" }, rows);
  }

  private toggleExpand(localId: number): void {
    if (this.expanded.has(localId)) this.expanded.delete(localId);
    else this.expanded.add(localId);
    this.render();
  }

  private async loadExpand(m: MrSummary, el: HTMLElement): Promise<void> {
    const res = await this.transport.send<ExpandedMr>({ op: "EXPAND_MR", localId: m.localId });
    if (!res.ok) {
      clear(el);
      el.appendChild(h("div", { class: "ci-empty" }, this.errorText(res.error)));
      return;
    }
    const x = res.data;
    if (this.state) {
      this.state = {
        ...this.state,
        expanded: { ...this.state.expanded, [String(m.localId)]: x },
      };
    }
    clear(el);
    el.appendChild(this.expandBody(m, x));
  }

  private expandBody(m: MrSummary, x: ExpandedMr): HTMLElement {
    const parts: (HTMLElement | string | null)[] = [];
    // 版本
    parts.push(h("h4", {}, "当前版本"));
    if (x.patchSet) {
      parts.push(
        h("div", { class: "ver-line" }, [
          h("span", {}, "版本" + x.patchSet.versionNo),
          h("span", { class: "commit" }, x.patchSet.commitId.slice(0, 10)),
          x.ci && x.ci.latest === false ? badge("可能不是最新", "warn") : null,
        ]),
      );
    } else if (x.patchError) {
      parts.push(h("div", { class: "ci-empty" }, "版本读取失败：" + this.errorText(x.patchError)));
    } else {
      parts.push(h("div", { class: "ci-empty" }, "无法确认当前版本（未取到源侧版本记录），请到官方页面核对"));
    }
    // CI
    parts.push(h("h4", {}, "CI 检查"));
    if (x.ci) {
      if (x.ci.items.length === 0) {
        parts.push(h("div", { class: "ci-empty" }, "当前版本没有 CI 检查记录"));
      } else {
        parts.push(
          h(
            "div",
            { class: "ci-list" },
            x.ci.items.map((it) => {
              const st = ciStateLabel(it.state);
              return h("div", { class: "ci-item" }, [
                badge(st.label, st.tone),
                h("span", { class: "name" }, it.taskName),
                it.required ? h("span", { class: "req" }, "必过") : null,
                it.source === "FLOW" && it.buildUrl
                  ? h("a", { href: "#", onclick: () => this.openLink(it.buildUrl) }, "查看")
                  : null,
              ]);
            }),
          ),
        );
      }
    } else if (x.ciError) {
      parts.push(h("div", { class: "ci-empty" }, "CI 检查读取失败：" + this.errorText(x.ciError)));
    } else {
      parts.push(h("div", { class: "ci-empty" }, "无法确认版本，未请求 CI 检查（避免把旧版本结果带过来）"));
    }
    // 评审规则
    if (x.detail) {
      const rules = x.detail.requirementItems.map((r) =>
        h("div", { class: "rule-item" }, [
          h("span", { class: "icon" }, r.pass ? "✅" : "⏳"),
          h("span", {}, ruleName(r.itemType)),
        ]),
      );
      if (rules.length) {
        parts.push(h("h4", {}, "合并条件"));
        parts.push(h("div", { style: "display:flex;flex-direction:column;gap:4px" }, rules));
      }
    }
    // 链接
    const links: HTMLElement[] = [];
    if (m.detailUrl)
      links.push(
        h("button", { class: "link-btn", onclick: () => this.openLink(m.detailUrl) }, "打开官方 MR"),
      );
    if (x.ci && x.ci.items.length) {
      const url = x.ci.items.find((i) => i.buildUrl)?.buildUrl ?? null;
      if (url)
        links.push(h("button", { class: "link-btn plain", onclick: () => this.openLink(url) }, "检查链接"));
    }
    if (links.length) parts.push(h("div", { class: "act-row" }, links));
    return h("div", {}, parts);
  }

  private openLink(url: string | null): void {
    if (!url) return;
    void this.transport.send<{ opened: boolean }>({ op: "OPEN_URL", url }).then((res) => {
      if (!res.ok) this.showToast(this.errorText(res.error));
    });
  }
}

function ruleName(t: string): string {
  switch (t) {
    case "MERGE_CONFLICT_CHECK":
      return "无合并冲突";
    case "REVIEWER_APPROVED_CHECK":
      return "评审人已通过";
    default:
      return t || "未知条件";
  }
}
