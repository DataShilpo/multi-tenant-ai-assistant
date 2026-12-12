import http from "node:http";

/** A stand-in for the Python AI service, so Node tests do not need Python or a model. */
export const MOCK_AI_PORT = 48999;
export const MOCK_AI_KEY = "test-internal-key-1234567890";

export interface Seen {
  headers: http.IncomingHttpHeaders;
  path: string;
  body: Record<string, any>;
}
let last: Seen | undefined;

const send = (res: http.ServerResponse, kind: string, data: unknown) => res.write(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`);

export function startMockAi(): Promise<() => Promise<void>> {
  const server = http.createServer((req, res) => {
    if (req.url === "/_last") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(last ?? null));
      return;
    }
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      const body = raw ? JSON.parse(raw) : {};
      last = { headers: req.headers, path: req.url ?? "", body };
      if (req.headers["x-internal-key"] !== MOCK_AI_KEY) return void res.writeHead(401).end();
      const q: string = body.question ?? "";
      if (q.includes("BOOM")) return void res.writeHead(500).end("model exploded");
      if (q.includes("MISSING")) return void res.writeHead(404).end();
      const sources = [{ n: 1, documentId: "d1", filename: "Policies.pdf", page: 1, score: 0.91, snippet: "Refunds take five days." }];
      const usage = { promptTokens: 10, completionTokens: 5 };
      if (req.url === "/v1/chat") {
        res.setHeader("content-type", "application/json");
        return void res.end(JSON.stringify({ answer: "Refunds take five days. [1]", answered: true, citations: [1], sources, topScore: 0.91, usage }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      send(res, "meta", { sources });
      send(res, "token", { text: "Refunds take " });
      if (q.includes("SLOW")) await new Promise((r) => setTimeout(r, 400));
      send(res, "token", { text: "five days. [1]" });
      if (q.includes("CUTOFF")) { await new Promise((r) => setTimeout(r, 60)); return void res.destroy(); } // dies before "done"
      send(res, "done", { answered: !q.includes("UNKNOWN"), citations: [1], topScore: 0.91, usage });
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(MOCK_AI_PORT, "127.0.0.1", () => resolve(() => new Promise((r) => server.close(() => r())))));
}
