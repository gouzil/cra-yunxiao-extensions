import type { DiagnosticEntry } from "./types";

// 脱敏诊断日志：只记录操作名、HTTP 状态、请求 ID、耗时；不记录业务数据、URL、令牌。
const MAX = 50;
const entries: DiagnosticEntry[] = [];

export function logDiag(e: Omit<DiagnosticEntry, "at">) {
  entries.push({ ...e, at: Date.now() });
  if (entries.length > MAX) entries.splice(0, entries.length - MAX);
}

export function getDiag(): DiagnosticEntry[] {
  return entries.slice();
}

export function clearDiag() {
  entries.length = 0;
}
