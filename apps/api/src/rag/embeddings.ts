import { config } from "../config.js";
import { EMBEDDING_DIMENSIONS } from "../db/schema.js";

export { EMBEDDING_DIMENSIONS };

export interface EmbeddingProvider {
  readonly name: string;
  /** One vector of EMBEDDING_DIMENSIONS numbers per input text, in the same order. */
  embed(texts: string[]): Promise<number[][]>;
}

const BATCH_SIZE = 64;

// ------------------------------------------------------------------ fake (tests and offline dev)

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Hashed bag-of-words vector. Deterministic and offline, and texts that share words get a higher
 * cosine similarity. It does NOT understand meaning ("car" and "automobile" are unrelated), so it is
 * only for tests and for trying the pipeline without an API key.
 */
export function fakeEmbedding(text: string): number[] {
  const v = new Float64Array(EMBEDDING_DIMENSIONS);
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const token of tokens) {
    const h = fnv1a(token);
    const i = h % EMBEDDING_DIMENSIONS;
    v[i] = (v[i] ?? 0) + (h & 0x10000 ? 1 : -1);
  }
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm);
  if (norm === 0) {
    v[0] = 1; // empty or symbol-only text: any fixed unit vector
    norm = 1;
  }
  return Array.from(v, (x) => x / norm);
}

export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly name = "fake";
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(fakeEmbedding);
  }
}

// ------------------------------------------------------------------ HTTP providers

interface HttpOptions {
  /** Pause between retries is baseDelayMs * 2^attempt. Tests pass 0. */
  baseDelayMs?: number;
  maxAttempts?: number;
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, opts: HttpOptions): Promise<unknown> {
  const maxAttempts = opts.maxAttempts ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 500;
  let lastError: Error = new Error("request failed");
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempt - 1)));
    let res: Response;
    try {
      res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    } catch (err) {
      lastError = new Error(`Could not reach the embedding service: ${(err as Error).message}`);
      continue; // network error: retry
    }
    if (res.ok) return res.json();
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    lastError = new Error(`Embedding service returned ${res.status}${detail ? `: ${detail}` : ""}`);
    if (res.status !== 429 && res.status < 500) break; // a 4xx other than 429 will not get better by retrying
  }
  throw lastError;
}

function checkVectors(vectors: unknown, expected: number, source: string): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== expected) {
    throw new Error(`${source} returned ${Array.isArray(vectors) ? vectors.length : 0} vectors for ${expected} texts`);
  }
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `${source} returned vectors of size ${Array.isArray(v) ? v.length : "?"}, expected ${EMBEDDING_DIMENSIONS}. ` +
          `Use a ${EMBEDDING_DIMENSIONS}-dimension model or change the database column.`,
      );
    }
  }
  return vectors as number[][];
}

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly name = "openai";
  constructor(
    private apiKey: string,
    private baseUrl = "https://api.openai.com/v1",
    private model = "text-embedding-3-small",
    private http: HttpOptions = {},
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      const json = (await postJson(
        `${this.baseUrl.replace(/\/$/, "")}/embeddings`,
        { authorization: `Bearer ${this.apiKey}` },
        { model: this.model, input: batch, dimensions: EMBEDDING_DIMENSIONS },
        this.http,
      )) as { data?: { index: number; embedding: number[] }[] };
      const ordered = [...(json.data ?? [])].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      out.push(...checkVectors(ordered, batch.length, "OpenAI"));
    }
    return out;
  }
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  readonly name = "ollama";
  constructor(
    private baseUrl = "http://localhost:11434",
    private model = "nomic-embed-text",
    private http: HttpOptions = {},
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      const json = (await postJson(`${this.baseUrl.replace(/\/$/, "")}/api/embed`, {}, { model: this.model, input: batch }, this.http)) as {
        embeddings?: number[][];
      };
      out.push(...checkVectors(json.embeddings, batch.length, "Ollama"));
    }
    return out;
  }
}

export function createEmbeddingProvider(): EmbeddingProvider {
  switch (config.EMBEDDING_PROVIDER) {
    case "openai":
      if (!config.OPENAI_API_KEY) throw new Error("EMBEDDING_PROVIDER=openai needs OPENAI_API_KEY");
      return new OpenAIEmbeddingProvider(config.OPENAI_API_KEY, config.OPENAI_BASE_URL, config.OPENAI_EMBEDDING_MODEL);
    case "ollama":
      return new OllamaEmbeddingProvider(config.OLLAMA_URL, config.OLLAMA_EMBEDDING_MODEL);
    default:
      return new FakeEmbeddingProvider();
  }
}
