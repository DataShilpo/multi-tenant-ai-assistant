import { Router, type Request, type Response } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { chatBody, runChat } from "../chat.js";
import { config } from "../config.js";
import { db } from "../db/client.js";
import { HttpError, forbidden, notFound, tooMany } from "../errors.js";
import { reserveQuery } from "../quota.js";
import { hit } from "../ratelimit.js";

/**
 * Endpoints used by the embeddable widget, from visitors' browsers. There is no login: the assistant is
 * identified by its public key, and the page's Origin must be in that assistant's allowed list.
 * The key is not a secret (it sits in page source); the Origin check, rate limits and monthly quota are what protect the owner.
 */
export const publicRouter = Router();

const keyShape = z.string().regex(/^pk_[A-Za-z0-9_-]{10,80}$/);

interface Resolved {
  workspaceId: string;
  assistantId: string;
  name: string;
  systemPrompt: string;
  allowedOrigins: string[];
}

async function resolveKey(key: string): Promise<Resolved | null> {
  const result = await db.execute(sql`select * from resolve_public_key(${key})`);
  const row = result.rows[0] as { workspace_id: string; assistant_id: string; name: string; system_prompt: string; allowed_origins: string[] } | undefined;
  return row ? { workspaceId: row.workspace_id, assistantId: row.assistant_id, name: row.name, systemPrompt: row.system_prompt, allowedOrigins: row.allowed_origins } : null;
}

/**
 * CORS: the answer to a browser's pre-check cannot depend on the key (it is not in the pre-check), so any
 * origin may ask. The real decision is made on the actual request, and even refusals carry the header so the
 * widget can show a clear message. No cookies are used, so nothing is exposed by this.
 */
publicRouter.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.set({ "Access-Control-Allow-Origin": origin, Vary: "Origin" });
  }
  if (req.method === "OPTIONS") {
    res.set({ "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "600" });
    res.status(204).end();
    return;
  }
  next();
});

async function openAssistant(req: Request, key: unknown): Promise<{ assistant: Resolved; ip: string }> {
  const ip = req.ip ?? "unknown";
  const coarse = await hit("pub-ip", ip, config.PUBLIC_RATE_LIMIT_PER_MIN * 6);
  if (!coarse.allowed) throw tooMany("rate_limited", "Too many requests. Please wait a moment.", coarse.retryAfterSeconds);

  const parsed = keyShape.safeParse(key);
  const assistant = parsed.success ? await resolveKey(parsed.data) : null;
  if (!assistant) throw notFound("Assistant not found");

  const origin = req.headers.origin;
  if (!origin || !assistant.allowedOrigins.includes(origin)) {
    throw forbidden("This website is not allowed to use this assistant. Add its address to the allowed origins in the dashboard.");
  }
  return { assistant, ip };
}

publicRouter.get("/assistant", async (req, res) => {
  const { assistant } = await openAssistant(req, req.query.key);
  res.json({ name: assistant.name });
});

const publicChatBody = chatBody.extend({ key: z.string().max(200) });

publicRouter.post("/chat", async (req: Request, res: Response) => {
  const body = publicChatBody.parse(req.body);
  const { assistant, ip } = await openAssistant(req, body.key);

  const perVisitor = await hit("pub", `${ip}:${assistant.assistantId}`, config.PUBLIC_RATE_LIMIT_PER_MIN);
  if (!perVisitor.allowed) throw tooMany("rate_limited", "You are sending messages too fast. Please wait a moment.", perVisitor.retryAfterSeconds);
  const perAssistant = await hit("pub-a", assistant.assistantId, config.PUBLIC_ASSISTANT_RATE_LIMIT_PER_MIN);
  if (!perAssistant.allowed) throw tooMany("rate_limited", "This assistant is busy. Please try again shortly.", perAssistant.retryAfterSeconds);

  const reservation = await reserveQuery(assistant.workspaceId);
  if (!reservation.ok) {
    // visitors are told nothing about plans or limits
    throw new HttpError(503, "assistant_unavailable", "This assistant is temporarily unavailable.");
  }
  await runChat(req, res, {
    workspaceId: assistant.workspaceId,
    assistantId: assistant.assistantId,
    systemPrompt: assistant.systemPrompt,
    question: body.question,
    history: body.history,
    stream: body.stream,
    source: "widget",
    reservation,
  });
});
