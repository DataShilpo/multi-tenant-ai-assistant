import { and, eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { withContext } from "../db/client.js";
import { assistants, documents } from "../db/schema.js";
import { chatBody, runChat } from "../chat.js";
import { config } from "../config.js";
import { notFound, tooMany } from "../errors.js";
import { reserveQuery } from "../quota.js";
import { hit } from "../ratelimit.js";
import { requireRole, uuidParam } from "../middleware.js";
import { storage } from "../storage.js";
import { documentRouter } from "./documents.js";

export const assistantRouter = Router({ mergeParams: true });

const ctx = (req: { userId?: string; tenant?: { workspaceId: string } }) => ({
  userId: req.userId!,
  workspaceId: req.tenant!.workspaceId,
});

/** https origins, or http only for localhost. No path, no trailing slash: exactly what a browser sends as Origin. */
function isValidOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.origin === value && (url.protocol === "https:" || (url.protocol === "http:" && local));
  } catch {
    return false;
  }
}

const origin = z
  .string()
  .max(200)
  .refine(isValidOrigin, "Use an origin like https://shop.example.com (https only, no path or trailing slash; http is allowed for localhost)");

const writeFields = {
  name: z.string().trim().min(1).max(100),
  systemPrompt: z.string().max(4000),
  allowedOrigins: z
    .array(origin)
    .max(20)
    .transform((list) => [...new Set(list)]),
};

const createBody = z.object({
  name: writeFields.name,
  systemPrompt: writeFields.systemPrompt.default(""),
  allowedOrigins: writeFields.allowedOrigins.default([]),
});
const updateBody = z
  .object({ name: writeFields.name, systemPrompt: writeFields.systemPrompt, allowedOrigins: writeFields.allowedOrigins })
  .partial()
  .refine((b) => Object.keys(b).length > 0, "Send at least one field to change");

type AssistantRow = typeof assistants.$inferSelect;
const present = (a: AssistantRow) => ({
  id: a.id,
  name: a.name,
  systemPrompt: a.systemPrompt,
  publicKey: a.publicKey,
  allowedOrigins: a.allowedOrigins,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
});

assistantRouter.post("/", requireRole("owner", "admin"), async (req, res) => {
  const body = createBody.parse(req.body);
  const row = await withContext(ctx(req), async (tx) => {
    const [created] = await tx
      .insert(assistants)
      .values({ workspaceId: req.tenant!.workspaceId, ...body, publicKey: `pk_${randomBytes(24).toString("base64url")}` })
      .returning();
    return created!;
  });
  res.status(201).json({ assistant: present(row) });
});

assistantRouter.get("/", async (req, res) => {
  const rows = await withContext(ctx(req), (tx) => tx.select().from(assistants).orderBy(assistants.createdAt));
  res.json({ assistants: rows.map(present) });
});

assistantRouter.get("/:assistantId", async (req, res) => {
  const id = uuidParam(req, "assistantId");
  const [row] = await withContext(ctx(req), (tx) => tx.select().from(assistants).where(eq(assistants.id, id)));
  if (!row) throw notFound("Assistant not found");
  res.json({ assistant: present(row) });
});

assistantRouter.patch("/:assistantId", requireRole("owner", "admin"), async (req, res) => {
  const id = uuidParam(req, "assistantId");
  const body = updateBody.parse(req.body);
  const [row] = await withContext(ctx(req), (tx) =>
    tx
      .update(assistants)
      .set({ ...body, updatedAt: new Date() })
      .where(eq(assistants.id, id))
      .returning(),
  );
  if (!row) throw notFound("Assistant not found");
  res.json({ assistant: present(row) });
});

assistantRouter.delete("/:assistantId", requireRole("owner", "admin"), async (req, res) => {
  const id = uuidParam(req, "assistantId");
  const keys = await withContext(ctx(req), async (tx) => {
    const [found] = await tx.select({ id: assistants.id }).from(assistants).where(eq(assistants.id, id));
    if (!found) throw notFound("Assistant not found");
    const files = await tx.select({ key: documents.storageKey }).from(documents).where(eq(documents.assistantId, id));
    await tx.delete(assistants).where(and(eq(assistants.id, id))); // documents and chunks go with it (ON DELETE CASCADE)
    return files.map((f) => f.key);
  });
  await Promise.all(keys.map((k) => storage.delete(k).catch(() => undefined)));
  res.status(204).end();
});

/** Ask a question as a signed-in member (the dashboard playground). Streams server-sent events unless `stream: false`. */
assistantRouter.post("/:assistantId/chat", async (req, res) => {
  const id = uuidParam(req, "assistantId");
  const body = chatBody.parse(req.body);
  const [assistant] = await withContext(ctx(req), (tx) => tx.select({ systemPrompt: assistants.systemPrompt }).from(assistants).where(eq(assistants.id, id)));
  if (!assistant) throw notFound("Assistant not found");

  const limit = await hit("chat-user", req.userId!, config.CHAT_RATE_LIMIT_PER_MIN);
  if (!limit.allowed) throw tooMany("rate_limited", "You are sending messages too fast. Please wait a moment.", limit.retryAfterSeconds);

  const reservation = await reserveQuery(req.tenant!.workspaceId);
  if (!reservation.ok) {
    const { limits, used, reason } = reservation;
    throw tooMany("quota_exceeded", `The monthly ${reason === "queries" ? "question" : "token"} limit of the ${limits.planName} plan is used up.`, undefined, { reason, plan: limits.planName, limits, used });
  }
  await runChat(req, res, {
    workspaceId: req.tenant!.workspaceId,
    assistantId: id,
    systemPrompt: assistant.systemPrompt,
    question: body.question,
    history: body.history,
    stream: body.stream,
    source: "dashboard",
    reservation,
  });
});

// /workspaces/:workspaceId/assistants/:assistantId/documents
assistantRouter.use("/:assistantId/documents", documentRouter);
