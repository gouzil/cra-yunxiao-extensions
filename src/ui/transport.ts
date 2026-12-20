import type { MsgRequest, MsgResponse } from "../shared/messages";

export function isDemoPage(): boolean {
  return typeof location !== "undefined" && location.hash.startsWith("#demo");
}

export { demoTransport } from "./demoTransport";

export interface Transport {
  send<T>(msg: MsgRequest): Promise<MsgResponse<T>>;
  openOptionsPage(): Promise<void>;
  openTabPage(path: string): Promise<void>;
}

/** 扩展内真实通道：只与固定操作名通信。 */
export function browserTransport(): Transport {
  return {
    async send<T>(msg: MsgRequest): Promise<MsgResponse<T>> {
      return chrome.runtime.sendMessage(msg) as Promise<MsgResponse<T>>;
    },
    async openOptionsPage(): Promise<void> {
      if (typeof chrome.runtime?.openOptionsPage === "function") {
        await chrome.runtime.openOptionsPage();
      } else {
        window.open(chrome.runtime.getURL("options.html"), "_blank");
      }
    },
    async openTabPage(path: string): Promise<void> {
      await chrome.tabs.create({ url: chrome.runtime.getURL(path) });
    },
  };
}
