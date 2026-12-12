import { and, eq, sql } from "drizzle-orm";
import { config } from "../config.js";
import { db, withContext } from "../db/client.js";
import { chunks, documents } from "../db/schema.js";
import { chunkText } from "../rag/chunker.js";
import { createEmbeddingProvider, type EmbeddingProvider } from "../rag/embeddings.js";
import { PermanentError } from "../rag/errors.js";
import { extractPages } from "../rag/pdf.js";
import { storage as defaultStorage, type FileStorage } from "../storage.js";

export type ProcessResult =
  | "idle" // nothing waiting
  | "ready" // processed and stored
  | "retry" // failed this time, scheduled to run again
  | "failed" // gave up; the document is marked failed
  | "aborted"; // the document was deleted or re-claimed while we worked; nothing stored

export interface ProcessOptions {
  embedder?: EmbeddingProvider;
  storage?: FileStorage;
}

interface Claimed {
  id: string;
  workspaceId: string;
  assistantId: string;
  storageKey: string;
  attempts: number;
}

let defaultEmbedder: EmbeddingProvider | undefined;
const getDefaultEmbedder = () => (defaultEmbedder ??= createEmbeddingProvider());

/** Takes the next waiting document (any workspace) and marks it processing. Returns null if none. */
async function claimNext(): Promise<Claimed | null> {
  const result = await db.execute(sql`select * from claim_next_document(${config.JOB_LOCK_TIMEOUT_SECONDS}::integer)`);
  const row = result.rows[0] as
    | { id: string; workspace_id: string; assistant_id: string; storage_key: string; attempts: number }
    | undefined;
  if (!row) return null;
  return { id: row.id, workspaceId: row.workspace_id, assistantId: row.assistant_id, storageKey: row.storage_key, attempts: row.attempts };
}

const short = (s: string) => (s.length > 500 ? `${s.slice(0, 497)}...` : s);

/**
 * Does one unit of work. Safe to call from many workers at once: the claim is atomic, and every
 * write below only applies if this worker still owns the document (status processing, same attempt number).
 */
export async function processNext(options: ProcessOptions = {}): Promise<ProcessResult> {
  const job = await claimNext();
  if (!job) return "idle";

  const owned = and(eq(documents.id, job.id), eq(documents.status, "processing"), eq(documents.attempts, job.attempts));

  // A worker that kept crashing on this document: stop re-claiming it forever.
  if (job.attempts > config.JOB_MAX_ATTEMPTS) {
    await withContext({ workspaceId: job.workspaceId }, (tx) =>
      tx
        .update(documents)
        .set({ status: "failed", failureReason: `Gave up after ${config.JOB_MAX_ATTEMPTS} attempts (the worker stopped before finishing).`, lockedAt: null, updatedAt: new Date() })
        .where(owned),
    );
    return "failed";
  }

  try {
    const file = await (options.storage ?? defaultStorage).get(job.storageKey);
    const pages = await extractPages(file);

    const pieces: { content: string; page: number }[] = [];
    pages.forEach((text, i) => {
      for (const content of chunkText(text, { size: config.CHUNK_SIZE, overlap: config.CHUNK_OVERLAP })) {
        pieces.push({ content, page: i + 1 });
      }
    });
    if (pieces.length === 0) {
      throw new PermanentError(
        "No readable text found. This looks like a scanned or image-only PDF; text recognition (OCR) is not supported yet.",
      );
    }

    const embedder = options.embedder ?? getDefaultEmbedder();
    const vectors = await embedder.embed(pieces.map((p) => p.content));
    if (vectors.length !== pieces.length) throw new Error(`Embedding service returned ${vectors.length} vectors for ${pieces.length} chunks`);

    const stored = await withContext({ workspaceId: job.workspaceId }, async (tx) => {
      const updated = await tx
        .update(documents)
        .set({ status: "ready", failureReason: null, lockedAt: null, pageCount: pages.length, chunkCount: pieces.length, updatedAt: new Date() })
        .where(owned)
        .returning({ id: documents.id });
      if (updated.length === 0) return false; // deleted, or another worker took over: write nothing

      await tx.delete(chunks).where(eq(chunks.documentId, job.id));
      for (let i = 0; i < pieces.length; i += 100) {
        await tx.insert(chunks).values(
          pieces.slice(i, i + 100).map((p, j) => ({
            workspaceId: job.workspaceId,
            assistantId: job.assistantId,
            documentId: job.id,
            chunkIndex: i + j,
            content: p.content,
            embedding: vectors[i + j]!,
            metadata: { page: p.page },
          })),
        );
      }
      return true;
    });
    return stored ? "ready" : "aborted";
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const permanent = err instanceof PermanentError || (err as NodeJS.ErrnoException)?.code === "ENOENT";
    const message = (err as NodeJS.ErrnoException)?.code === "ENOENT" ? "The uploaded file is missing from storage." : raw;

    if (permanent || job.attempts >= config.JOB_MAX_ATTEMPTS) {
      const reason = permanent ? message : `Failed after ${job.attempts} attempts: ${message}`;
      await withContext({ workspaceId: job.workspaceId }, (tx) =>
        tx.update(documents).set({ status: "failed", failureReason: short(reason), lockedAt: null, updatedAt: new Date() }).where(owned),
      );
      return "failed";
    }

    const runAfter = new Date(Date.now() + config.JOB_RETRY_BACKOFF_SECONDS * job.attempts * 1000);
    await withContext({ workspaceId: job.workspaceId }, (tx) =>
      tx
        .update(documents)
        .set({ status: "uploaded", failureReason: short(`Attempt ${job.attempts} failed: ${message}`), lockedAt: null, runAfter, updatedAt: new Date() })
        .where(owned),
    );
    return "retry";
  }
}
