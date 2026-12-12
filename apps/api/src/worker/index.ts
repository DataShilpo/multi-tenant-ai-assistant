import { config } from "../config.js";
import { pool } from "../db/client.js";
import { createEmbeddingProvider } from "../rag/embeddings.js";
import { processNext } from "./process.js";

const provider = createEmbeddingProvider(); // fails fast if the provider is misconfigured
console.log(`Worker started. Embedding provider: ${provider.name}`);
if (provider.name === "fake") {
  console.warn("WARNING: EMBEDDING_PROVIDER=fake. Search will only match shared words, not meaning. Use openai or ollama for real results.");
}

let stopping = false;
const stop = () => {
  stopping = true;
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

while (!stopping) {
  try {
    const result = await processNext({ embedder: provider });
    if (result === "idle") await sleep(config.WORKER_POLL_MS);
    else console.log(`document: ${result}`);
  } catch (err) {
    // e.g. the database is unreachable. Keep the worker alive and try again shortly.
    console.error("worker error:", err instanceof Error ? err.message : err);
    await sleep(config.WORKER_POLL_MS);
  }
}

await pool.end();
console.log("Worker stopped.");
