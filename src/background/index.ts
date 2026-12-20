// MV3 Service Worker 入口：消息路由 + 侧栏打开/回退。
import { WorkerRouter } from "./worker";
import type { MsgRequest } from "../shared/messages";
import type { MsgResponse } from "../shared/messages";
import type { SectionError } from "../shared/types";

const router = new WorkerRouter();

function errOf(e: unknown): SectionError {
  return {
    code: "UNKNOWN",
    message: e instanceof Error ? e.message : String(e),
  };
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const req = message as MsgRequest | undefined;
  if (!req || typeof req !== "object" || typeof (req as { op?: unknown }).op !== "string") {
    sendResponse({ ok: false, error: { code: "INVALID_ARGUMENT", message: "未知消息" } });
    return false;
  }
  router
    .handle(req)
    .then((res: MsgResponse<unknown>) => sendResponse(res))
    .catch((e: unknown) => sendResponse({ ok: false, error: errOf(e) }));
  return true; // 异步响应
});

// 点击工具栏：优先打开侧栏；侧栏不可用时回退到标签页打开同一全页。
chrome.action.onClicked.addListener(async (tab) => {
  try {
    if (typeof chrome.sidePanel?.open === "function") {
      await chrome.sidePanel.open({ windowId: tab.windowId ?? chrome.windows.WINDOW_ID_CURRENT });
      return;
    }
  } catch {
    /* 侧栏不可用 → 回退 */
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL("sidepanel.html") });
});
