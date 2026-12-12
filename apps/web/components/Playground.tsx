"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ErrorNote } from "./Shell";
import { ApiError } from "@/lib/api";
import { streamChat, type Source, type Turn } from "@/lib/sse";

interface Msg {
  role: "user" | "assistant";
  text: string;
  sources?: Source[];
  citations?: number[];
  answered?: boolean;
  tokens?: number;
  pending?: boolean;
}

export function Playground({ workspaceId, assistantId }: { workspaceId: string; assistantId: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs]);
  useEffect(() => () => { abort.current?.abort(); }, []);

  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const question = String(new FormData(form).get("q") ?? "").trim();
    if (!question || busy) return;
    form.reset();
    setError(null);
    setBusy(true);
    const history: Turn[] = msgs.filter((m) => !m.pending).map((m) => ({ role: m.role, content: m.text.slice(0, 2000) }));
    setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: "", pending: true }]);
    const patch = (fn: (last: Msg) => Msg) => setMsgs((m) => [...m.slice(0, -1), fn(m[m.length - 1]!)]);
    abort.current = new AbortController();
    try {
      await streamChat(
        `/workspaces/${workspaceId}/assistants/${assistantId}/chat`,
        question,
        history,
        {
          onMeta: (sources) => patch((l) => ({ ...l, sources })),
          onToken: (t) => patch((l) => ({ ...l, text: l.text + t })),
          onDone: (d) => patch((l) => ({ ...l, pending: false, answered: d.answered, citations: d.citations, tokens: d.usage ? d.usage.promptTokens + d.usage.completionTokens : undefined })),
        },
        abort.current.signal,
      );
    } catch (err) {
      setMsgs((m) => (m[m.length - 1]?.text ? m.map((x, i) => (i === m.length - 1 ? { ...x, pending: false } : x)) : m.slice(0, -2)));
      setError(err instanceof ApiError ? (err.code === "quota_exceeded" ? err.message : err.status === 429 ? "You are sending messages too fast. Wait a few seconds." : err.message) : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack" aria-label="Try the assistant">
      <h2>Try it</h2>
      <p className="muted small">This is exactly what visitors get, plus scores. Questions here count towards your monthly limit.</p>
      <div className="chat" role="log" aria-live="polite" aria-label="Conversation">
        {msgs.length === 0 && <p className="muted">Ask something that is in your documents, and something that is not.</p>}
        {msgs.map((m, i) => (
          <div key={i} style={{ display: "grid" }}>
            <div className={`bubble ${m.role === "user" ? "user" : "bot"}${m.answered === false ? " refused" : ""}`}>{m.text || (m.pending ? "Thinking…" : "")}</div>
            {m.role === "assistant" && m.answered && m.sources && m.sources.length > 0 && (
              <ul className="src" aria-label="Sources">
                {m.sources.filter((s) => !m.citations?.length || m.citations.includes(s.n)).map((s) => (
                  <li key={s.n}><strong>[{s.n}]</strong> {s.filename}{s.page ? `, page ${s.page}` : ""}{s.score !== undefined ? ` · match ${s.score.toFixed(2)}` : ""}</li>
                ))}
              </ul>
            )}
            {m.answered === false && <p className="src">Not found in the documents, so it declined to answer.{m.tokens ? "" : " (No model call was made.)"}</p>}
          </div>
        ))}
        <div ref={end} />
      </div>
      <ErrorNote error={error} />
      <form className="row" onSubmit={ask}>
        <input name="q" maxLength={2000} required autoComplete="off" placeholder="Ask a question…" aria-label="Your question" style={{ flex: 1, minWidth: 200 }} disabled={busy} />
        <button className="btn" disabled={busy}>{busy ? "Answering…" : "Ask"}</button>
        <button type="button" className="btn ghost" onClick={() => { setMsgs([]); setError(null); }} disabled={busy || msgs.length === 0}>Clear</button>
      </form>
    </section>
  );
}
