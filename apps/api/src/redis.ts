import { Redis } from "ioredis";
import { config } from "./config.js";

export type RedisLike = Pick<Redis, "multi" | "get" | "set" | "incrby" | "decrby" | "quit">;

/** One shared client. If Redis is down, commands fail fast instead of queueing forever. */
export const redis: Redis = new Redis(config.REDIS_URL, {
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  lazyConnect: false,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});
redis.on("error", () => undefined); // errors surface through each command; avoid unhandled 'error' events
