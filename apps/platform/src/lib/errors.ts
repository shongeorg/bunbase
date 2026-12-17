export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, code = "BAD_REQUEST", details?: unknown) =>
  new AppError(400, code, message, details);

export const unauthorized = (message = "Unauthorized", code = "UNAUTHORIZED") =>
  new AppError(401, code, message);

export const forbidden = (message = "Forbidden", code = "FORBIDDEN") =>
  new AppError(403, code, message);

export const notFound = (message = "Not found", code = "NOT_FOUND") =>
  new AppError(404, code, message);

export const conflict = (message: string, code = "CONFLICT") =>
  new AppError(409, code, message);

export const tooManyRequests = (message = "Too many requests", code = "RATE_LIMITED") =>
  new AppError(429, code, message);

export const internal = (message = "Internal server error", code = "INTERNAL_ERROR") =>
  new AppError(500, code, message);
