import { API_URL, ApiError, parseError, tokenStore } from "./api";

export interface Source {
  n: number;
  documentId: string;
  filename: string;
  page: number | null;
  score?: number;
  snippet: string;
}
export interface Turn {
  role: "user" | "assistant";
  content: string;
}
export interface Handlers {
  onMeta: (sources: Source[]) => void;
  onToken: (text: string) => void;
  onDone: (done: { answered: boolean; citations: number[]; usage?: { promptTokens: number; completionTokens: number } }) => void;
}

/** Asks a question and reads the answer as it streams in. Throws ApiError for HTTP errors; `signal` cancels. */
export async function streamChat(path: string, question: string, history: Turn[], h: Handlers, signal?: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${tokenStore.get() ?? ""}` },
      body: JSON.stringify({ question, history }),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") return;
    throw new ApiError(0, "network", "Cannot reach the server.");
  }
  if (!res.ok || !res.body) throw await parseError(res);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      const kind = /^event: ?(.*)$/m.exec(block)?.[1];
      const line = /^data: ?(.*)$/m.exec(block)?.[1];
      if (!kind || line === undefined) continue;
      const data = JSON.parse(line);
      if (kind === "meta") h.onMeta(data.sources);
      else if (kind === "token") h.onToken(data.text);
      else if (kind === "done") h.onDone(data);
      else if (kind === "error") throw new ApiError(502, data.code, data.message);
    }
  }
}
