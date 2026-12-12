import { and, eq, gte, sql } from "drizzle-orm";
import { withContext } from "./db/client.js";
import { plans, usageEvents, workspaces } from "./db/schema.js";
import type { RedisLike } from "./redis.js";
import { redis as defaultRedis } from "./redis.js";

export interface Limits {
  planName: string;
  queries: number;
  tokens: number;
}
export interface Used {
  queries: number;
  tokens: number;
}

export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const monthKey = (d = new Date()) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
const qKey = (ws: string, d?: Date) => `quota:${ws}:${monthKey(d)}:q`;
const tKey = (ws: string, d?: Date) => `quota:${ws}:${monthKey(d)}:t`;
const TTL_SECONDS = 40 * 24 * 3600;

export async function getLimits(workspaceId: string): Promise<Limits> {
  const [row] = await withContext({ workspaceId }, (tx) =>
    tx
      .select({ planName: plans.name, queries: plans.monthlyQueryLimit, tokens: plans.monthlyTokenLimit })
      .from(workspaces)
      .innerJoin(plans, eq(plans.id, workspaces.planId))
      .where(eq(workspaces.id, workspaceId)),
  );
  if (!row) throw new Error("workspace not found");
  return row;
}

/** The source of truth: what usage_events says for this month. */
export async function usedFromDatabase(workspaceId: string, now = new Date()): Promise<Used> {
  const [row] = await withContext({ workspaceId }, (tx) =>
    tx
      .select({
        queries: sql<number>`count(*)::int`,
        tokens: sql<number>`coalesce(sum(${usageEvents.promptTokens} + ${usageEvents.completionTokens}), 0)::int`,
      })
      .from(usageEvents)
      .where(and(eq(usageEvents.workspaceId, workspaceId), gte(usageEvents.createdAt, monthStart(now)))),
  );
  return { queries: row?.queries ?? 0, tokens: row?.tokens ?? 0 };
}

export type Reservation =
  | { ok: true; release: () => Promise<void>; used: Used }
  | { ok: false; reason: "queries" | "tokens"; limits: Limits; used: Used };

/**
 * Takes one query from the monthly allowance BEFORE the model is called, so many requests
 * arriving at once cannot all slip under the limit. `release` gives it back if nothing was served.
 * Redis counters are seeded from the database the first time a month is seen. If Redis is down,
 * the database count is used instead (slower, and not atomic, but still enforced).
 */
export async function reserveQuery(workspaceId: string, client: RedisLike = defaultRedis): Promise<Reservation> {
  const limits = await getLimits(workspaceId);
  const noop = async () => undefined;

  try {
    const q = qKey(workspaceId);
    const t = tKey(workspaceId);
    if ((await client.get(q)) === null) {
      const seed = await usedFromDatabase(workspaceId);
      await client.set(q, seed.queries, "EX", TTL_SECONDS, "NX");
      await client.set(t, seed.tokens, "EX", TTL_SECONDS, "NX");
    }
    const tokensUsed = Number((await client.get(t)) ?? 0);
    if (tokensUsed >= limits.tokens) return { ok: false, reason: "tokens", limits, used: { queries: Number(await client.get(q)), tokens: tokensUsed } };
    const queries = await client.incrby(q, 1);
    if (queries > limits.queries) {
      await client.decrby(q, 1);
      return { ok: false, reason: "queries", limits, used: { queries: queries - 1, tokens: tokensUsed } };
    }
    return { ok: true, used: { queries, tokens: tokensUsed }, release: async () => void (await client.decrby(q, 1).catch(() => undefined)) };
  } catch (err) {
    console.warn("quota counters unavailable, using the database:", (err as Error).message);
    const used = await usedFromDatabase(workspaceId);
    if (used.tokens >= limits.tokens) return { ok: false, reason: "tokens", limits, used };
    if (used.queries >= limits.queries) return { ok: false, reason: "queries", limits, used };
    return { ok: true, used, release: noop };
  }
}

/** Adds the tokens actually used. Best effort: the database row is the record, this is the fast counter. */
export async function addTokens(workspaceId: string, tokens: number, client: RedisLike = defaultRedis): Promise<void> {
  if (tokens <= 0) return;
  try {
    await client.incrby(tKey(workspaceId), tokens);
  } catch {
    /* the usage_events row is still written */
  }
}
