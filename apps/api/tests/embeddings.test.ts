import { afterEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIMENSIONS, FakeEmbeddingProvider, OllamaEmbeddingProvider, OpenAIEmbeddingProvider, fakeEmbedding } from "../src/rag/embeddings.js";

const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
const vec = () => Array(EMBEDDING_DIMENSIONS).fill(0.01);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => vi.unstubAllGlobals());

describe("fake embedding", () => {
  it("is deterministic, unit length, and the right size", () => {
    const a = fakeEmbedding("refund policy");
    expect(a).toEqual(fakeEmbedding("refund policy"));
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(cosine(a, a)).toBeCloseTo(1, 6);
  });
  it("ranks shared words above unrelated text", () => {
    const q = fakeEmbedding("how long do refunds take");
    expect(cosine(q, fakeEmbedding("refunds take five days"))).toBeGreaterThan(cosine(q, fakeEmbedding("our office is in Dhaka")));
  });
  it("handles empty text", async () => {
    const [v] = await new FakeEmbeddingProvider().embed([""]);
    expect(v).toHaveLength(EMBEDDING_DIMENSIONS);
  });
});

describe("OpenAI provider", () => {
  it("sends the model and dimensions, and restores the order by index", async () => {
    const fetchMock = vi.fn(async () => json({ data: [{ index: 1, embedding: vec().map(() => 2) }, { index: 0, embedding: vec().map(() => 1) }] }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await new OpenAIEmbeddingProvider("k", "https://x.test/v1", "m", { baseDelayMs: 0 }).embed(["a", "b"]);
    expect(out[0]![0]).toBe(1);
    expect(out[1]![0]).toBe(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.test/v1/embeddings");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "m", dimensions: EMBEDDING_DIMENSIONS, input: ["a", "b"] });
  });
  it("retries a 429 and then succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ error: "slow down" }, 429))
      .mockResolvedValueOnce(json({ data: [{ index: 0, embedding: vec() }] }));
    vi.stubGlobal("fetch", fetchMock);
    await new OpenAIEmbeddingProvider("k", undefined, undefined, { baseDelayMs: 0 }).embed(["a"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("does not retry a 401", async () => {
    const fetchMock = vi.fn(async () => json({ error: "bad key" }, 401));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new OpenAIEmbeddingProvider("k", undefined, undefined, { baseDelayMs: 0 }).embed(["a"])).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("rejects vectors of the wrong size with a helpful message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ data: [{ index: 0, embedding: [1, 2, 3] }] })));
    await expect(new OpenAIEmbeddingProvider("k", undefined, undefined, { baseDelayMs: 0 }).embed(["a"])).rejects.toThrow(/expected 768/);
  });
});

describe("Ollama provider", () => {
  it("reads embeddings from /api/embed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ embeddings: [vec()] })));
    expect(await new OllamaEmbeddingProvider("http://o.test", "m", { baseDelayMs: 0 }).embed(["a"])).toHaveLength(1);
  });
  it("gives a clear error when the server is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    await expect(new OllamaEmbeddingProvider("http://o.test", "m", { baseDelayMs: 0, maxAttempts: 2 }).embed(["a"])).rejects.toThrow(/Could not reach/);
  });
});
