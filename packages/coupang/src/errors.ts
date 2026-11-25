/** Coupang returned an HTTP error or a non-zero rCode. */
export class CoupangApiError extends Error {
  readonly rCode: string;
  readonly httpStatus: number;
  readonly endpoint: string;

  constructor(opts: { endpoint: string; httpStatus: number; rCode: string; rMessage?: string | null }) {
    super(`Coupang API ${opts.endpoint} failed: HTTP ${opts.httpStatus}, rCode ${opts.rCode}${opts.rMessage ? ` (${opts.rMessage})` : ""}`);
    this.name = "CoupangApiError";
    this.rCode = opts.rCode;
    this.httpStatus = opts.httpStatus;
    this.endpoint = opts.endpoint;
  }
}

/**
 * The hourly limit is reached and waiting would exceed maxWaitMs.
 * The caller (a worker job) should reschedule itself for retryAt.
 */
export class RateLimitDeferredError extends Error {
  readonly retryAt: Date;

  constructor(retryAt: Date) {
    super(`Coupang hourly call limit reached; retry at ${retryAt.toISOString()}`);
    this.name = "RateLimitDeferredError";
    this.retryAt = retryAt;
  }
}
