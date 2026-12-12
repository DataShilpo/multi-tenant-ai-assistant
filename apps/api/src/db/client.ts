import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { config } from "../config.js";
import * as schema from "./schema.js";

// Connects as the runtime role (mtai_app): not a superuser, cannot bypass Row-Level Security.
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });
export const db = drizzle(pool, { schema });

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface RequestContext {
  userId?: string;
  workspaceId?: string;
  inviteHash?: string;
}

/**
 * Run `fn` in a transaction whose RLS context is set with set_config(..., is_local = true).
 * The settings vanish when the transaction ends, so a pooled connection can never carry one
 * request's tenant into the next. Tenant tables queried outside this helper return no rows.
 */
export async function withContext<T>(ctx: RequestContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select
      set_config('app.user_id', ${ctx.userId ?? ""}, true),
      set_config('app.workspace_id', ${ctx.workspaceId ?? ""}, true),
      set_config('app.invite_hash', ${ctx.inviteHash ?? ""}, true)`);
    return fn(tx);
  });
}

/** Switch the workspace mid-transaction. Only call this with an id you have already verified. */
export async function setWorkspace(tx: Tx, workspaceId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
}

export const PG_UNIQUE_VIOLATION = "23505";

export function pgErrorCode(err: unknown): string | undefined {
  // drizzle wraps driver errors; the pg error can be on err or err.cause
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code;
}
