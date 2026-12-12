import { and, desc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { Router, type RequestHandler } from "express";
import multer from "multer";
import { config } from "../config.js";
import { withContext } from "../db/client.js";
import { assistants, documents } from "../db/schema.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { requireRole, uuidParam } from "../middleware.js";
import { looksLikePdf } from "../rag/pdf.js";
import { storage, storageKey } from "../storage.js";

export const documentRouter = Router({ mergeParams: true });

const ctx = (req: { userId?: string; tenant?: { workspaceId: string } }) => ({
  userId: req.userId!,
  workspaceId: req.tenant!.workspaceId,
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5, parts: 6 },
});

type DocumentRow = typeof documents.$inferSelect;
const present = (d: DocumentRow) => ({
  id: d.id,
  assistantId: d.assistantId,
  filename: d.filename,
  sizeBytes: d.sizeBytes,
  status: d.status,
  failureReason: d.failureReason,
  attempts: d.attempts,
  pageCount: d.pageCount,
  chunkCount: d.chunkCount,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});

/** The assistant must exist in this workspace; checked before anything is read or stored. */
const loadAssistant: RequestHandler = async (req, _res, next) => {
  const assistantId = uuidParam(req, "assistantId");
  const [found] = await withContext(ctx(req), (tx) => tx.select({ id: assistants.id }).from(assistants).where(eq(assistants.id, assistantId)));
  if (!found) throw notFound("Assistant not found");
  next();
};
documentRouter.use(loadAssistant);

/** Display name only. It is never used to build a path. Browsers send UTF-8 names that multer reads as latin1. */
function cleanFilename(original: string): string {
  let name = original;
  const decoded = Buffer.from(original, "latin1").toString("utf8");
  if (!decoded.includes("�")) name = decoded;
  name = path.basename(name.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (name || "document.pdf").slice(0, 200);
}

documentRouter.post("/", requireRole("owner", "admin"), upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) throw badRequest('Send the PDF as multipart form data in a field named "file"', "missing_file");
  if (!looksLikePdf(file.buffer)) throw badRequest("The file is not a PDF", "invalid_file");

  const workspaceId = req.tenant!.workspaceId;
  const assistantId = uuidParam(req, "assistantId");
  const id = randomUUID();
  const key = storageKey(workspaceId, id);

  await storage.put(key, file.buffer);
  try {
    const row = await withContext(ctx(req), async (tx) => {
      const [created] = await tx
        .insert(documents)
        .values({ id, workspaceId, assistantId, filename: cleanFilename(file.originalname), sizeBytes: file.size, storageKey: key, uploadedBy: req.userId! })
        .returning();
      return created!;
    });
    res.status(202).json({ document: present(row) }); // 202: accepted, processing happens in the background
  } catch (err) {
    await storage.delete(key).catch(() => undefined); // do not leave an orphan file behind
    throw err;
  }
});

documentRouter.get("/", async (req, res) => {
  const assistantId = uuidParam(req, "assistantId");
  const rows = await withContext(ctx(req), (tx) =>
    tx.select().from(documents).where(eq(documents.assistantId, assistantId)).orderBy(desc(documents.createdAt)),
  );
  res.json({ documents: rows.map(present) });
});

documentRouter.get("/:documentId", async (req, res) => {
  const assistantId = uuidParam(req, "assistantId");
  const id = uuidParam(req, "documentId");
  const [row] = await withContext(ctx(req), (tx) =>
    tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.assistantId, assistantId))),
  );
  if (!row) throw notFound("Document not found");
  res.json({ document: present(row) });
});

documentRouter.delete("/:documentId", requireRole("owner", "admin"), async (req, res) => {
  const assistantId = uuidParam(req, "assistantId");
  const id = uuidParam(req, "documentId");
  const key = await withContext(ctx(req), async (tx) => {
    const [row] = await tx
      .delete(documents)
      .where(and(eq(documents.id, id), eq(documents.assistantId, assistantId)))
      .returning({ key: documents.storageKey }); // chunks are removed by ON DELETE CASCADE
    return row?.key;
  });
  if (!key) throw notFound("Document not found");
  await storage.delete(key).catch(() => undefined);
  res.status(204).end();
});

/** Puts a failed document back in the queue (for example after fixing the embedding API key). */
documentRouter.post("/:documentId/retry", requireRole("owner", "admin"), async (req, res) => {
  const assistantId = uuidParam(req, "assistantId");
  const id = uuidParam(req, "documentId");
  const row = await withContext(ctx(req), async (tx) => {
    const [updated] = await tx
      .update(documents)
      .set({ status: "uploaded", attempts: 0, failureReason: null, lockedAt: null, runAfter: new Date(), updatedAt: new Date() })
      .where(and(eq(documents.id, id), eq(documents.assistantId, assistantId), eq(documents.status, "failed")))
      .returning();
    if (updated) return updated;
    const [existing] = await tx.select({ id: documents.id }).from(documents).where(and(eq(documents.id, id), eq(documents.assistantId, assistantId)));
    if (!existing) throw notFound("Document not found");
    throw conflict("Only a failed document can be retried");
  });
  res.status(202).json({ document: present(row) });
});
