import type { Request, Response } from "express";
import { config } from "./config.js";
import { withContext } from "./db/client.js";
import { usageEvents } from "./db/schema.js";
import { HttpError, badGateway, notFound } from "./errors.js";
import { addTokens, type Reservation } from "./quota.js";
import { z } from "zod";

export const chatBody = z.object({
  question: z.string().trim().min(1).max(2000),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) }))
    .max(20)
    .default([]),
  stream: z.boolean().default(true),
});

export interface ChatJob {
  workspaceId: string;
  assistantId: string;
  systemPrompt: string;
  question: string;
  history: { role: "user" | "assistant"; content: string }[];
  stream: boolean;
  source: "dashboard" | "widget";
  reservation: Extract<Reservation, { ok: true }>;
}

interface DoneData {
  answered: boolean;
  citations: number[];
  usage?: { promptTokens?: number; completionTokens?: number };
  [k: string]: unknown;
}

const upstreamRequest = (job: ChatJob, path: string, signal: AbortSignal) =>
  fetch(`${config.AI_SERVICE_URL.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-key": config.AI_INTERNAL_KEY },
    body: JSON.stringify({
      workspace_id: job.workspaceId,
      assistant_id: job.assistantId,
      question: job.question,
      history: job.history,
      system_prompt: job.systemPrompt,
    }),
    signal,
  });

/** Visitors of the widget get what they need to show an answer, not internals such as scores or token counts. */
function forVisitor(kind: string, data: any): unknown {
  if (kind === "meta") return { sources: data.sources.map(({ score: _s, ...rest }: any) => rest) };
  if (kind === "done") return { answered: data.answered, citations: data.citations };
  return data;
}

async function record(job: ChatJob, done: DoneData, startedAt: number): Promise<void> {
  const prompt = done.usage?.promptTokens ?? 0;
  const completion = done.usage?.completionTokens ?? 0;
  try {
    await withContext({ workspaceId: job.workspaceId }, (tx) =>
      tx.insert(usageEvents).values({
        workspaceId: job.workspaceId,
        assistantId: job.assistantId,
        source: job.source,
        answered: done.answered,
        promptTokens: prompt,
        completionTokens: completion,
        latencyMs: Date.now() - startedAt,
      }),
    );
  } catch (err) {
    console.error("could not record usage:", (err as Error).message);
  }
  await addTokens(job.workspaceId, prompt + completion);
}

const sse = (kind: string, data: unknown) => `event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`;

/** Sends the question to the AI service and returns the answer to the client. Gives the reserved query back if nothing was served. */
export async function runChat(req: Request, res: Response, job: ChatJob): Promise<void> {
  const startedAt = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), config.AI_TIMEOUT_MS);
  res.on("close", () => {
    if (!res.writableEnded) abort.abort(); // the visitor left: stop paying for the answer
  });
  let served = false;
  let heartbeat: NodeJS.Timeout | undefined;
  try {
    let upstream: globalThis.Response;
    try {
      upstream = await upstreamRequest(job, job.stream ? "/v1/chat/stream" : "/v1/chat", abort.signal);
    } catch {
      throw badGateway("The AI service is not reachable right now. Please try again in a moment.");
    }
    if (upstream.status === 404) throw notFound("Assistant not found");
    if (!upstream.ok) throw badGateway("The AI service could not answer right now.", upstream.status === 502 ? "model_unavailable" : "ai_unavailable");

    if (!job.stream) {
      const body = (await upstream.json()) as DoneData & { answer: string; sources: any[] };
      served = true;
      await record(job, body, startedAt);
      const visitor = job.source === "widget";
      res.json({
        answer: body.answer,
        answered: body.answered,
        citations: body.citations,
        sources: visitor ? (forVisitor("meta", { sources: body.sources }) as any).sources : body.sources,
        ...(visitor ? {} : { usage: body.usage }),
      });
      return;
    }

    res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": keep-alive\n\n");
    }, config.SSE_HEARTBEAT_MS);

    const decoder = new TextDecoder();
    let buffer = "";
    let done: DoneData | undefined;
    const handle = (block: string) => {
      const lines = block.split("\n");
      const kind = lines[0]?.replace(/^event: ?/, "") ?? "";
      const payload = lines.find((l) => l.startsWith("data:"))?.replace(/^data: ?/, "");
      if (!kind || payload === undefined) return;
      const data = JSON.parse(payload);
      if (kind === "done") done = data as DoneData;
      res.write(sse(kind, job.source === "widget" ? forVisitor(kind, data) : data));
    };
    for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let i: number;
      while ((i = buffer.indexOf("\n\n")) !== -1) {
        handle(buffer.slice(0, i));
        buffer = buffer.slice(i + 2);
      }
    }
    if (done) {
      served = true;
      await record(job, done, startedAt);
    }
    res.end();
  } catch (err) {
    if (res.headersSent) {
      // already streaming: finish with an error event instead of a status code
      if (!res.writableEnded) {
        res.write(sse("error", { code: "interrupted", message: "The answer was interrupted." }));
        res.end();
      }
      return;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (heartbeat) clearInterval(heartbeat);
    if (!served) await job.reservation.release();
  }
}
