import type { ErrorCode, SectionError } from "./types";

export function makeError(code: ErrorCode, message: string, extra?: Partial<SectionError>): SectionError {
  return { code, message, ...extra };
}

export function isRetriable(code: ErrorCode): boolean {
  return code === "RATE_LIMITED" || code === "SERVER_ERROR" || code === "NETWORK_ERROR" || code === "TIMEOUT";
}
