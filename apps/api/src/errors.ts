export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: { headers?: Record<string, string>; details?: Record<string, unknown> } = {},
  ) {
    super(message);
  }
}

export const badRequest = (message: string, code = "bad_request") => new HttpError(400, code, message);
export const unauthorized = (message = "Authentication required") => new HttpError(401, "unauthorized", message);
export const forbidden = (message = "You do not have permission to do this") => new HttpError(403, "forbidden", message);
export const notFound = (message = "Not found") => new HttpError(404, "not_found", message);
export const conflict = (message: string) => new HttpError(409, "conflict", message);
export const gone = (message: string) => new HttpError(410, "gone", message);
export const tooMany = (code: string, message: string, retryAfterSeconds?: number, details?: Record<string, unknown>) =>
  new HttpError(429, code, message, { headers: retryAfterSeconds ? { "Retry-After": String(retryAfterSeconds) } : undefined, details });
export const badGateway = (message: string, code = "ai_unavailable") => new HttpError(502, code, message);
