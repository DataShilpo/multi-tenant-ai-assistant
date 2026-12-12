import { and, eq } from "drizzle-orm";
import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import { ZodError, z } from "zod";
import multer from "multer";
import { config } from "./config.js";
import { verifyToken } from "./auth.js";
import { db, withContext } from "./db/client.js";
import { memberships, users, type Role } from "./db/schema.js";
import { HttpError, forbidden, notFound, unauthorized } from "./errors.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
      tenant?: { workspaceId: string; role: Role };
    }
  }
}

const uuid = z.string().uuid();

/** Reads a route parameter and checks it is a UUID. */
export function uuidParam(req: Request, name: string): string {
  const parsed = uuid.safeParse(req.params[name]);
  if (!parsed.success) throw new HttpError(400, "bad_request", `Invalid ${name}`);
  return parsed.data;
}

/** Requires a valid Bearer token for an active user. Sets req.userId. */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const userId = token ? verifyToken(token) : null;
  if (!userId) throw unauthorized();

  const [user] = await db.select({ status: users.status }).from(users).where(eq(users.id, userId));
  if (!user || user.status !== "active") throw unauthorized();

  req.userId = userId;
  next();
};

/**
 * For /workspaces/:workspaceId/* routes. Confirms the caller is a member and sets req.tenant.
 * The lookup runs with only app.user_id set (RLS "memberships_mine"), so it can never read
 * another person's row. Non-members get 404, so workspace ids cannot be probed.
 */
export const loadTenant: RequestHandler = async (req, _res, next) => {
  const workspaceId = uuidParam(req, "workspaceId");
  const userId = req.userId!;
  const [row] = await withContext({ userId }, (tx) =>
    tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId))),
  );
  if (!row) throw notFound("Workspace not found");
  req.tenant = { workspaceId, role: row.role };
  next();
};

export const requireRole =
  (...allowed: Role[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.tenant || !allowed.includes(req.tenant.role)) throw forbidden();
    next();
  };

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(notFound("Route not found"));

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: { code: "validation_error", message: "Invalid request", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
    });
    return;
  }
  if (err instanceof HttpError) {
    if (err.extra.headers) res.set(err.extra.headers);
    res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.extra.details ? { details: err.extra.details } : {}) } });
    return;
  }
  if (err instanceof multer.MulterError) {
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    res.status(tooBig ? 413 : 400).json({
      error: { code: tooBig ? "file_too_large" : "invalid_upload", message: tooBig ? `The file is larger than ${config.MAX_UPLOAD_MB} MB` : "Invalid upload" },
    });
    return;
  }
  // body-parser errors (bad JSON, too large)
  const status = (err as { status?: number }).status;
  if (typeof status === "number" && status >= 400 && status < 500) {
    res.status(status).json({ error: { code: "bad_request", message: "Invalid request body" } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: "internal_error", message: "Something went wrong" } });
};
