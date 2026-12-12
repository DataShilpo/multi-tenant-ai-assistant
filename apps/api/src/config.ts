import { config as loadEnv } from "dotenv";
import { z } from "zod";

// Works when started from apps/api (reads the repo-root .env) or from the repo root.
loadEnv({ path: [".env", "../../.env"], quiet: true });

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required (runtime role mtai_app)"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  JWT_EXPIRES_IN: z.string().default("1h"),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  INVITE_TTL_DAYS: z.coerce.number().int().positive().default(7),

  // --- uploads and storage
  STORAGE_DIR: z.string().min(1).default("storage"),
  MAX_UPLOAD_MB: z.coerce.number().positive().max(50).default(10),

  // --- embeddings (used by the worker). "fake" is for tests and offline dev only: not semantic.
  EMBEDDING_PROVIDER: z.enum(["fake", "openai", "ollama"]).default("fake"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().default("https://api.openai.com/v1"),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  OLLAMA_URL: z.string().default("http://localhost:11434"),
  OLLAMA_EMBEDDING_MODEL: z.string().default("nomic-embed-text"),

  // --- ingestion worker
  WORKER_POLL_MS: z.coerce.number().int().min(100).default(2000),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  JOB_RETRY_BACKOFF_SECONDS: z.coerce.number().int().min(0).default(30),
  JOB_LOCK_TIMEOUT_SECONDS: z.coerce.number().int().min(30).default(600),
  CHUNK_SIZE: z.coerce.number().int().min(200).max(4000).default(1000),
  CHUNK_OVERLAP: z.coerce.number().int().min(0).max(1000).default(150),

  // --- AI service (Python) and chat
  AI_SERVICE_URL: z.string().default("http://localhost:8000"),
  AI_INTERNAL_KEY: z.string().min(16, "AI_INTERNAL_KEY must be at least 16 characters").default("dev-internal-key-change-me-please"),
  // While a slow model is thinking, send an invisible comment so no proxy or browser thinks the connection died.
  SSE_HEARTBEAT_MS: z.coerce.number().int().positive().default(15000),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(300000),

  // --- Redis (rate limits and quota counters)
  REDIS_URL: z.string().default("redis://localhost:6379"),
  CHAT_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(30), // per signed-in user
  PUBLIC_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(10), // per visitor IP and assistant (widget)
  PUBLIC_ASSISTANT_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(120), // per assistant, all visitors

  // --- HTTP
  TRUST_PROXY: z.coerce.number().int().min(0).default(0), // number of reverse proxies in front (Nginx = 1)
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
  throw new Error(`Invalid environment:\n${lines.join("\n")}`);
}

export const config = parsed.data;

// A key that is public in the source code must never protect a real deployment.
if (config.NODE_ENV === "production" && config.AI_INTERNAL_KEY === "dev-internal-key-change-me-please") {
  throw new Error("Set AI_INTERNAL_KEY to a long random value in production");
}
