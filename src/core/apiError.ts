import type { ErrorCode, SectionError } from "../shared/types";

/** 云效 API 调用失败（HTTP/网络/超时）统一异常。 */
export class ApiError extends Error {
  code: ErrorCode;
  status: number | null;
  requestId: string | null;
  retryAfterMs: number | null;

  constructor(
    msg: string,
    opts: {
      code: ErrorCode;
      status?: number | null;
      requestId?: string | null;
      retryAfterMs?: number | null;
    },
  ) {
    super(msg);
    this.name = "ApiError";
    this.code = opts.code;
    this.status = opts.status ?? null;
    this.requestId = opts.requestId ?? null;
    this.retryAfterMs = opts.retryAfterMs ?? null;
  }

  toSection(): SectionError {
    return {
      code: this.code,
      message: this.message,
      requestId: this.requestId ?? undefined,
      retryAfterMs: this.retryAfterMs ?? undefined,
    };
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}
