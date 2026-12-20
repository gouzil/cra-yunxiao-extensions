// 受控消息协议：固定操作名 + 校验过的标识，不做任意 URL / 操作代理。
import type {
  CloudConnState,
  ConnectResult,
  DashboardData,
  DemoKind,
  DiagnosticEntry,
  PipelineBinding,
  RepoInfo,
  Settings,
} from "./types";
import type { SectionError } from "./types";

export type MsgOp =
  | "GET_APPMETA"
  | "GET_STATE"
  | "CONNECT"
  | "SEARCH_REPOS"
  | "VERIFY_REPO"
  | "SAVE_SETTINGS"
  | "DISCONNECT"
  | "REFRESH"
  | "EXPAND_MR"
  | "SEARCH_PIPELINES"
  | "BIND_PIPELINE"
  | "OPEN_URL"
  | "GET_DIAGNOSTICS";

export type MsgRequest =
  | { op: "GET_APPMETA" }
  | { op: "GET_STATE" }
  | {
      op: "CONNECT";
      token: string;
      orgId: string;
      edition: "center" | "region";
      regionBaseUrl?: string | null;
    }
  | { op: "SEARCH_REPOS"; query: string }
  | { op: "VERIFY_REPO"; ref: string }
  | { op: "SAVE_SETTINGS"; patch: Partial<Settings> }
  | { op: "DISCONNECT" }
  | { op: "REFRESH"; scope?: "all" | "mr" | "review" | "flow" }
  | { op: "EXPAND_MR"; localId: number }
  | { op: "SEARCH_PIPELINES"; query: string }
  | { op: "BIND_PIPELINE"; binding: PipelineBinding }
  | { op: "OPEN_URL"; url: string }
  | { op: "GET_DIAGNOSTICS" };

export interface AppMeta {
  version: string;
  browser: string;
  sidePanelSupported: boolean;
  demoMode: boolean;
}

export type MsgResponse<T = unknown> = { ok: true; data: T } | { ok: false; error: SectionError };

/** 需要先在设置里演示模式选中的演示数据集。 */
export type RepoSearchResult = RepoInfo;

export interface DashboardEnvelope {
  state: DashboardData;
  prefs: Settings;
  conn: CloudConnState;
  meta: AppMeta;
}

export type { ConnectResult, DashboardData, DemoKind, DiagnosticEntry, Settings };
