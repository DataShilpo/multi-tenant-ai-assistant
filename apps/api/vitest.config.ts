import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    env: {
      NODE_ENV: "test",
      JWT_SECRET: "test-only-secret-not-for-production",
      BCRYPT_COST: "4", // fast hashing in tests only
      STORAGE_DIR: mkdtempSync(path.join(tmpdir(), "mtai-test-storage-")),
      EMBEDDING_PROVIDER: "fake",
      MAX_UPLOAD_MB: "1",
      JOB_MAX_ATTEMPTS: "3",
      JOB_RETRY_BACKOFF_SECONDS: "0",
      AI_SERVICE_URL: "http://127.0.0.1:48999",
      AI_INTERNAL_KEY: "test-internal-key-1234567890",
      REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
      TRUST_PROXY: "1", // tests pick a visitor IP with X-Forwarded-For
      CHAT_RATE_LIMIT_PER_MIN: "8",
      PUBLIC_RATE_LIMIT_PER_MIN: "5",
    },
    globalSetup: ["./tests/global-setup.ts"],
    // Tests share one database; run files one after another.
    fileParallelism: false,
    testTimeout: 20000,
  },
});
