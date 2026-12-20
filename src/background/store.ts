import { DEFAULT_SETTINGS } from "../shared/types";
import type { Settings } from "../shared/types";

const SETTINGS_KEY = "settings.v1";
const SESSION_KEY = "session.v1";

let sessionAccess: Promise<void> | null = null;
function ensureSessionAccess(): Promise<void> {
  if (!sessionAccess) {
    // 只允许受信任扩展上下文读取 storage.session。
    sessionAccess = chrome.storage.session
      .setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })
      .catch(() => undefined);
  }
  return sessionAccess;
}

/** storage.local：只存组织/绑定 ID/默认分支/偏好；不存 PAT、不存 API 响应、不存代码。 */
export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = got[SETTINGS_KEY] as Partial<Settings> | undefined;
  if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    schemaVersion: 1,
    refreshSeconds:
      typeof raw.refreshSeconds === "number" && [30, 60, 120, 300].includes(raw.refreshSeconds)
        ? raw.refreshSeconds
        : DEFAULT_SETTINGS.refreshSeconds,
  };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await loadSettings();
  const next: Settings = {
    ...cur,
    ...patch,
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

/** PAT 只在受信任扩展上下文的 storage.session 中：worker 冷启可恢复，浏览器重启需重新输入。 */
export async function saveToken(token: string | null): Promise<void> {
  await ensureSessionAccess();
  if (token === null) {
    await chrome.storage.session.remove(SESSION_KEY);
  } else {
    await chrome.storage.session.set({ [SESSION_KEY]: { token } });
  }
}

export async function loadToken(): Promise<string | null> {
  await ensureSessionAccess();
  const got = await chrome.storage.session.get(SESSION_KEY);
  const s = got[SESSION_KEY] as { token?: string } | undefined;
  return typeof s?.token === "string" && s.token ? s.token : null;
}

export async function clearConnectionState(): Promise<void> {
  await saveToken(null);
}
