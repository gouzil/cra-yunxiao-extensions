// 极简 DOM 构建：用户数据一律走 textContent，不拼 innerHTML。
export type Child = string | number | Node | null | undefined | Child[];

export function h(tag: string, attrs?: Record<string, unknown> | null, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined) continue;
      if (k === "class") el.className = String(v);
      else if (k === "dataset") Object.assign(el.dataset, v as Record<string, string>);
      else if (k.startsWith("on") && typeof v === "function") {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === "href" || k === "src") {
        el.setAttribute(k, String(v));
      } else if (typeof v === "boolean") {
        if (v) el.setAttribute(k, "");
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  append(el, ...children);
  return el;
}

export function append(el: HTMLElement, ...children: Child[]): HTMLElement {
  for (const c of children) {
    if (c === null || c === undefined) continue;
    if (Array.isArray(c)) {
      append(el, ...c);
    } else if (typeof c === "string" || typeof c === "number") {
      el.appendChild(document.createTextNode(String(c)));
    } else {
      el.appendChild(c);
    }
  }
  return el;
}

export function clear(el: HTMLElement): HTMLElement {
  el.textContent = "";
  return el;
}

export function fmtTime(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Math.max(0, now - t);
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return min + " 分钟前";
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + " 小时前";
  const d = Math.floor(hr / 24);
  if (d < 30) return d + " 天前";
  const dt = new Date(t);
  return dt.getMonth() + 1 + "月" + dt.getDate() + "日";
}

export function fmtClock(ms: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

export const TONES: Record<string, string> = {
  neutral: "tone-neutral",
  ok: "tone-ok",
  warn: "tone-warn",
  danger: "tone-danger",
  info: "tone-info",
};

export function badge(label: string, tone: keyof typeof TONES | string): HTMLElement {
  return h("span", { class: "badge " + (TONES[tone] ?? "tone-neutral") }, label);
}

export function iconBtn(label: string, title: string, onClick: () => void): HTMLElement {
  return h(
    "button",
    { class: "icon-btn", type: "button", title, onclick: onClick, "aria-label": title },
    label,
  );
}
