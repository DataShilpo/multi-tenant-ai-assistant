import { eq, sql } from "drizzle-orm";
import { access } from "node:fs/promises";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { withContext } from "../src/db/client.js";
import { chunks, documents } from "../src/db/schema.js";
import { fakeEmbedding, type EmbeddingProvider, EMBEDDING_DIMENSIONS } from "../src/rag/embeddings.js";
import { searchChunks } from "../src/rag/retrieval.js";
import { processNext } from "../src/worker/process.js";
import { addMember, api, bearer, createWorkspace, registerUser, type TestUser } from "./helpers.js";
import { makeBlankPdf, makePdf } from "./pdf.js";

const exists = (p: string) => access(p).then(() => true, () => false);

/** Processes until the queue is empty. */
async function drain(options: Parameters<typeof processNext>[0] = {}) {
  const results: string[] = [];
  for (let i = 0; i < 50; i++) {
    const r = await processNext(options);
    if (r === "idle") return results;
    results.push(r);
  }
  throw new Error("queue never drained");
}

describe("document upload and ingestion", () => {
  let owner: TestUser, member: TestUser, outsider: TestUser, ws: string, otherWs: string, assistantId: string, otherAssistant: string;

  const upload = (user: TestUser, workspace: string, assistant: string, file: Buffer | string, name = "guide.pdf", type = "application/pdf") =>
    api().post(`/workspaces/${workspace}/assistants/${assistant}/documents`).set(bearer(user.token)).attach("file", Buffer.from(file), { filename: name, contentType: type });
  const getDoc = async (id: string, workspace = ws, assistant = assistantId, user = owner) =>
    (await api().get(`/workspaces/${workspace}/assistants/${assistant}/documents/${id}`).set(bearer(user.token))).body.document;

  beforeAll(async () => {
    owner = await registerUser("ing-owner");
    member = await registerUser("ing-member");
    outsider = await registerUser("ing-out");
    ws = await createWorkspace(owner, "Ingest A");
    otherWs = await createWorkspace(outsider, "Ingest B");
    await addMember(owner, ws, member, "member");
    assistantId = (await api().post(`/workspaces/${ws}/assistants`).set(bearer(owner.token)).send({ name: "Bot" })).body.assistant.id;
    otherAssistant = (await api().post(`/workspaces/${otherWs}/assistants`).set(bearer(outsider.token)).send({ name: "Other bot" })).body.assistant.id;
    await drain(); // clear anything left in the queue by other test files
  });

  it("uploads a PDF, then the worker makes it searchable", async () => {
    const pdf = await makePdf([
      "Refund policy. Customers can request a refund within thirty days of purchase. Refunds are paid back to the original card within five business days.",
      "Shipping information. Orders ship from our Dhaka warehouse and usually arrive in three days inside Bangladesh.",
    ]);
    const res = await upload(owner, ws, assistantId, pdf, "Policies.pdf");
    expect(res.status).toBe(202);
    expect(res.body.document).toMatchObject({ filename: "Policies.pdf", status: "uploaded", attempts: 0, chunkCount: 0 });
    const id = res.body.document.id as string;

    expect(await drain()).toEqual(["ready"]);

    const doc = await getDoc(id);
    expect(doc).toMatchObject({ status: "ready", pageCount: 2, failureReason: null, attempts: 1 });
    expect(doc.chunkCount).toBeGreaterThanOrEqual(2);

    // search: the refund question finds the refund page, the shipping question finds the shipping page
    const ask = (q: string) => withContext({ workspaceId: ws }, (tx) => searchChunks(tx, assistantId, fakeEmbedding(q), 1));
    const [refund] = await ask("how many days until I get my refund");
    expect(refund).toMatchObject({ documentId: id, page: 1 });
    expect(refund!.content).toMatch(/refund/i);
    const [shipping] = await ask("where do orders ship from");
    expect(shipping).toMatchObject({ documentId: id, page: 2 });
  });

  it("keeps the stored vectors at the configured size and tags the page", async () => {
    const r = await withContext({ workspaceId: ws }, (tx) => tx.execute(sql`select vector_dims(embedding) as d, metadata->>'page' as page from chunks limit 1`));
    expect(Number((r.rows[0] as { d: number }).d)).toBe(EMBEDDING_DIMENSIONS);
    expect(["1", "2"]).toContain((r.rows[0] as { page: string }).page);
  });

  it("rejects non-PDF content even when the name and type claim PDF", async () => {
    const res = await upload(owner, ws, assistantId, "<html>not a pdf at all</html>", "fake.pdf");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_file");
  });

  it("rejects a request without a file", async () => {
    const res = await api().post(`/workspaces/${ws}/assistants/${assistantId}/documents`).set(bearer(owner.token)).field("note", "hi");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("missing_file");
  });

  it("rejects a file over the size limit with 413", async () => {
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(config.MAX_UPLOAD_MB * 1024 * 1024 + 10)]);
    const res = await upload(owner, ws, assistantId, big, "big.pdf");
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("file_too_large");
  });

  it("only owners and admins upload; members can list", async () => {
    const pdf = await makePdf(["Members cannot upload documents."]);
    expect((await upload(member, ws, assistantId, pdf)).status).toBe(403);
    const list = await api().get(`/workspaces/${ws}/assistants/${assistantId}/documents`).set(bearer(member.token));
    expect(list.status).toBe(200);
  });

  it("never uses the uploaded file name as a path", async () => {
    const res = await upload(owner, ws, assistantId, await makePdf(["Path test document."]), "../../etc/passwd.pdf");
    expect(res.status).toBe(202);
    expect(res.body.document.filename).toBe("passwd.pdf");
    // stored under workspace/document UUIDs, whatever the name was
    expect(await exists(path.join(config.STORAGE_DIR, ws, `${res.body.document.id}.pdf`))).toBe(true);
    await drain();
  });

  it("fails a scanned (text-less) PDF permanently, with a readable reason and no retries", async () => {
    const res = await upload(owner, ws, assistantId, await makeBlankPdf(), "scan.pdf");
    expect(await drain()).toEqual(["failed"]);
    const doc = await getDoc(res.body.document.id);
    expect(doc.status).toBe("failed");
    expect(doc.failureReason).toMatch(/OCR|No readable text/);
    expect(doc.attempts).toBe(1);
  });

  it("fails a corrupt PDF permanently", async () => {
    const res = await upload(owner, ws, assistantId, "%PDF-1.4\nthis is not really a pdf file", "corrupt.pdf");
    expect(res.status).toBe(202);
    expect(await drain()).toEqual(["failed"]);
    expect((await getDoc(res.body.document.id)).failureReason).toMatch(/Could not read this PDF/);
  });

  describe("when the embedding service fails", () => {
    const flaky = (failures: number): EmbeddingProvider & { calls: number } => ({
      name: "flaky",
      calls: 0,
      async embed(texts) {
        this.calls++;
        if (this.calls <= failures) throw new Error("embedding service is down");
        return texts.map(fakeEmbedding);
      },
    });

    it("retries and then succeeds", async () => {
      const res = await upload(owner, ws, assistantId, await makePdf(["Retry me until the embedding service recovers."]), "retry.pdf");
      const embedder = flaky(2);
      expect(await drain({ embedder })).toEqual(["retry", "retry", "ready"]);
      expect(await getDoc(res.body.document.id)).toMatchObject({ status: "ready", attempts: 3, failureReason: null });
    });

    it("gives up after JOB_MAX_ATTEMPTS, then a manual retry works", async () => {
      const res = await upload(owner, ws, assistantId, await makePdf(["This one fails until someone fixes the key."]), "giveup.pdf");
      const id = res.body.document.id as string;
      expect(await drain({ embedder: flaky(99) })).toEqual(["retry", "retry", "failed"]);
      const failed = await getDoc(id);
      expect(failed).toMatchObject({ status: "failed", attempts: 3 });
      expect(failed.failureReason).toMatch(/Failed after 3 attempts: embedding service is down/);

      // retry is for owners/admins, and only for failed documents
      const retryUrl = `/workspaces/${ws}/assistants/${assistantId}/documents/${id}/retry`;
      expect((await api().post(retryUrl).set(bearer(member.token))).status).toBe(403);
      expect((await api().post(retryUrl).set(bearer(owner.token))).status).toBe(202);
      expect((await api().post(retryUrl).set(bearer(owner.token))).status).toBe(409); // already queued again
      expect(await drain()).toEqual(["ready"]);
      expect(await getDoc(id)).toMatchObject({ status: "ready", attempts: 1, failureReason: null });
    });
  });

  it("two workers never take the same document", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await upload(owner, ws, assistantId, await makePdf([`Concurrent document number ${i} with some text.`]), `c${i}.pdf`);
      ids.push(r.body.document.id);
    }
    const results = (await Promise.all(Array.from({ length: 8 }, () => processNext()))).sort();
    expect(results.filter((r) => r === "ready")).toHaveLength(4);
    expect(results.filter((r) => r === "idle")).toHaveLength(4);
    for (const id of ids) expect(await getDoc(id)).toMatchObject({ status: "ready", attempts: 1 });
  });

  it("takes back a document whose worker died (stale lock) and finishes it", async () => {
    const res = await upload(owner, ws, assistantId, await makePdf(["A worker crashed while handling this document."]), "stale.pdf");
    const id = res.body.document.id as string;
    // simulate a worker that claimed it long ago and then died
    await withContext({ workspaceId: ws }, (tx) =>
      tx.update(documents).set({ status: "processing", attempts: 1, lockedAt: new Date(Date.now() - (config.JOB_LOCK_TIMEOUT_SECONDS + 60) * 1000) }).where(eq(documents.id, id)),
    );
    expect(await drain()).toEqual(["ready"]);
    expect(await getDoc(id)).toMatchObject({ status: "ready", attempts: 2 });
  });

  it("does not take a document that another worker is still processing", async () => {
    const res = await upload(owner, ws, assistantId, await makePdf(["Someone is working on this right now."]), "busy.pdf");
    const id = res.body.document.id as string;
    await withContext({ workspaceId: ws }, (tx) => tx.update(documents).set({ status: "processing", attempts: 1, lockedAt: new Date() }).where(eq(documents.id, id)));
    expect(await processNext()).toBe("idle");
    expect((await getDoc(id)).status).toBe("processing");
    await withContext({ workspaceId: ws }, (tx) => tx.update(documents).set({ status: "failed" }).where(eq(documents.id, id)));
  });

  it("writes nothing if the document was deleted while it was being processed", async () => {
    const res = await upload(owner, ws, assistantId, await makePdf(["Deleted halfway through processing."]), "gone.pdf");
    const id = res.body.document.id as string;
    const slow: EmbeddingProvider = {
      name: "slow",
      async embed(texts) {
        await api().delete(`/workspaces/${ws}/assistants/${assistantId}/documents/${id}`).set(bearer(owner.token));
        return texts.map(fakeEmbedding);
      },
    };
    expect(await processNext({ embedder: slow })).toBe("aborted");
    const left = await withContext({ workspaceId: ws }, (tx) => tx.select().from(chunks).where(eq(chunks.documentId, id)));
    expect(left).toEqual([]);
  });

  it("a slow worker that lost its claim to another worker writes nothing", async () => {
    const res = await upload(owner, ws, assistantId, await makePdf(["Two workers end up on this document."]), "lost.pdf");
    const id = res.body.document.id as string;
    const slow: EmbeddingProvider = {
      name: "slow",
      async embed(texts) {
        // meanwhile the lock expired and a second worker claimed the document (attempt 2)
        await withContext({ workspaceId: ws }, (tx) => tx.update(documents).set({ attempts: 2, lockedAt: new Date() }).where(eq(documents.id, id)));
        return texts.map(fakeEmbedding);
      },
    };
    expect(await processNext({ embedder: slow })).toBe("aborted");
    expect(await getDoc(id)).toMatchObject({ status: "processing", attempts: 2, chunkCount: 0 });
    expect(await withContext({ workspaceId: ws }, (tx) => tx.select().from(chunks).where(eq(chunks.documentId, id)))).toEqual([]);
    await withContext({ workspaceId: ws }, (tx) => tx.update(documents).set({ status: "failed" }).where(eq(documents.id, id)));
  });

  it("deleting a document removes its chunks and its file", async () => {
    const res = await upload(owner, ws, assistantId, await makePdf(["Delete me and everything derived from me."]), "del.pdf");
    const id = res.body.document.id as string;
    await drain();
    const file = path.join(config.STORAGE_DIR, ws, `${id}.pdf`);
    expect(await exists(file)).toBe(true);
    const before = await withContext({ workspaceId: ws }, (tx) => tx.select().from(chunks).where(eq(chunks.documentId, id)));
    expect(before.length).toBeGreaterThan(0);

    expect((await api().delete(`/workspaces/${ws}/assistants/${assistantId}/documents/${id}`).set(bearer(member.token))).status).toBe(403);
    expect((await api().delete(`/workspaces/${ws}/assistants/${assistantId}/documents/${id}`).set(bearer(owner.token))).status).toBe(204);
    expect(await exists(file)).toBe(false);
    expect(await withContext({ workspaceId: ws }, (tx) => tx.select().from(chunks).where(eq(chunks.documentId, id)))).toEqual([]);
    expect((await getDoc(id))).toBeUndefined();
  });

  it("deleting an assistant removes its documents, chunks and files", async () => {
    const a = (await api().post(`/workspaces/${ws}/assistants`).set(bearer(owner.token)).send({ name: "Temp" })).body.assistant.id as string;
    const res = await upload(owner, ws, a, await makePdf(["Belongs to a temporary assistant."]), "temp.pdf");
    const id = res.body.document.id as string;
    await drain();
    const file = path.join(config.STORAGE_DIR, ws, `${id}.pdf`);
    expect(await exists(file)).toBe(true);
    expect((await api().delete(`/workspaces/${ws}/assistants/${a}`).set(bearer(owner.token))).status).toBe(204);
    expect(await exists(file)).toBe(false);
    expect(await withContext({ workspaceId: ws }, (tx) => tx.select().from(chunks).where(eq(chunks.assistantId, a)))).toEqual([]);
  });

  it("isolates tenants: no cross-workspace listing, reading, uploading or searching", async () => {
    const pdf = await makePdf(["Confidential pricing sheet for workspace A only. Secretword zebrafish."]);
    const up = await upload(owner, ws, assistantId, pdf, "secret.pdf");
    const id = up.body.document.id as string;
    await drain();

    const base = `/workspaces/${ws}/assistants/${assistantId}/documents`;
    // not a member of ws
    expect((await api().get(base).set(bearer(outsider.token))).status).toBe(404);
    expect((await api().get(`${base}/${id}`).set(bearer(outsider.token))).status).toBe(404);
    expect((await upload(outsider, ws, assistantId, pdf)).status).toBe(404);
    // member of their own workspace, using A's assistant/document ids there
    const own = `/workspaces/${otherWs}/assistants`;
    expect((await api().get(`${own}/${assistantId}/documents`).set(bearer(outsider.token))).status).toBe(404);
    expect((await api().get(`${own}/${assistantId}/documents/${id}`).set(bearer(outsider.token))).status).toBe(404);
    expect((await upload(outsider, otherWs, assistantId, pdf)).status).toBe(404); // A's assistant does not exist in B
    expect((await api().delete(`${own}/${otherAssistant}/documents/${id}`).set(bearer(outsider.token))).status).toBe(404); // right assistant, A's document id
    expect((await api().post(`${own}/${otherAssistant}/documents/${id}/retry`).set(bearer(outsider.token))).status).toBe(404);
    expect((await getDoc(id)).status).toBe("ready");

    // vector search in B's context never returns A's chunks, even when asked for A's assistant
    const leak = await withContext({ workspaceId: otherWs }, (tx) => searchChunks(tx, assistantId, fakeEmbedding("secretword zebrafish pricing"), 10));
    expect(leak).toEqual([]);
    const own2 = await withContext({ workspaceId: otherWs }, (tx) => searchChunks(tx, otherAssistant, fakeEmbedding("secretword zebrafish pricing"), 10));
    expect(own2).toEqual([]);
  });
});
