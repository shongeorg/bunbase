export interface BunBaseErrorOptions {
  status?: number;
  code?: string;
  details?: unknown;
  body?: unknown;
}

/** Error thrown by every SDK operation that fails (HTTP non-2xx, WebSocket errors, local validation). */
export class BunBaseError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly body?: unknown;

  constructor(message: string, options: BunBaseErrorOptions = {}) {
    super(message);
    this.name = "BunBaseError";
    this.status = options.status ?? 0;
    this.code = options.code ?? "BUNBASE_ERROR";
    this.details = options.details;
    this.body = options.body;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isBunBaseError(error: unknown): error is BunBaseError {
  return error instanceof BunBaseError;
}

export function toBunBaseError(error: unknown): BunBaseError {
  if (error instanceof BunBaseError) return error;
  if (error instanceof Error) {
    return new BunBaseError(error.message, { code: "BUNBASE_ERROR" });
  }
  return new BunBaseError(String(error), { code: "BUNBASE_ERROR" });
}
