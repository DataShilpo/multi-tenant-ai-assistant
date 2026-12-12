import type { RedisLike } from "./redis.js";
import { redis as defaultRedis } from "./redis.js";

export interface LimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * Fixed-window counter in Redis: at most `limit` hits per `windowSeconds` for a key.
 * If Redis is unreachable the request is ALLOWED (fail open): an outage of the counter store
 * must not take the product down. The monthly quota (quota.ts) is the hard cost limit and falls back to the database.
 */
export async function hit(scope: string, id: string, limit: number, windowSeconds = 60, client: RedisLike = defaultRedis, now = Date.now()): Promise<LimitResult> {
  const window = Math.floor(now / 1000 / windowSeconds);
  const key = `rl:${scope}:${id}:${window}`;
  try {
    const res = await client.multi().incr(key).expire(key, windowSeconds + 1).exec();
    const count = Number(res?.[0]?.[1] ?? 0);
    if (count > limit) {
      const retryAfterSeconds = Math.max(1, (window + 1) * windowSeconds - Math.floor(now / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  } catch (err) {
    console.warn("rate limiter unavailable, allowing request:", (err as Error).message);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
