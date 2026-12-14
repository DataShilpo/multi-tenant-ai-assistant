"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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

export function Playground({ workspaceId, assistantId, onFocusDoc, active = true }: { workspaceId: string; assistantId: string; onFocusDoc?: (documentId: string | null) => void; active?: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ msg: number; n: number } | null>(null);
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
    setOpen(null);
    onFocusDoc?.(null);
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

  /** Show or hide the passage a citation points at, and light up its document in the list. */
  function toggle(msg: number, s: Source) {
    const same = open?.msg === msg && open.n === s.n;
    setOpen(same ? null : { msg, n: s.n });
    onFocusDoc?.(same ? null : s.documentId);
  }

  /** The answer text with each [n] turned into a button that opens its source. */
  function withCitations(m: Msg, index: number): ReactNode[] {
    return m.text.split(/(\[\d+\])/g).map((part, i) => {
      const match = /^\[(\d+)\]$/.exec(part);
      const src = match ? m.sources?.find((s) => s.n === Number(match[1])) : undefined;
      if (!src) return part;
      const isOpen = open?.msg === index && open.n === src.n;
      return (
        <button key={i} type="button" className="cite" aria-expanded={isOpen} aria-label={`Source ${src.n}: ${src.filename}`} onClick={() => toggle(index, src)}>
          {src.n}
        </button>
      );
    });
  }

  return (
    <section className="pane" data-on={active} aria-label="Try the assistant">
      <div className="pane-head">
        <h2>Conversation</h2>
        <span className="small muted">Same answers visitors get, plus scores. Counts towards your monthly limit.</span>
      </div>
      <div className="pane-body" role="log" aria-live="polite" aria-label="Conversation">
        {msgs.length === 0 ? (
          <p className="hint"><strong>Ask something your documents cover, then something they don't.</strong> Click a number in an answer to see the passage it came from.</p>
        ) : (
          <div className="log">
            {msgs.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="q">{m.text}</div>
              ) : (
                <div key={i} className={`a${m.answered === false ? " refused" : ""}`}>
                  <div className="a-text">{m.text ? withCitations(m, i) : m.pending ? "Thinking…" : ""}</div>
                  {m.answered && m.sources && m.sources.length > 0 && (
                    <div className="srcs" aria-label="Sources">
                      {m.sources.filter((s) => !m.citations?.length || m.citations.includes(s.n)).map((s) => (
                        <button key={s.n} type="button" className="src-chip" aria-expanded={open?.msg === i && open.n === s.n} onClick={() => toggle(i, s)}>
                          <b>{s.n}</b>
                          <span>{s.filename}{s.page ? `, page ${s.page}` : ""}</span>
                          {s.score !== undefined && <em>{s.score.toFixed(2)}</em>}
                        </button>
                      ))}
                    </div>
                  )}
                  {open?.msg === i && (() => {
                    const s = m.sources?.find((x) => x.n === open.n);
                    return s ? <blockquote className="evidence">{s.snippet}</blockquote> : null;
                  })()}
                  {m.answered === false && <p className="a-note">Not found in the documents, so it declined to answer.{m.tokens ? "" : " No model call was made."}</p>}
                </div>
              ),
            )}
            <div ref={end} />
          </div>
        )}
      </div>
      {error && <div style={{ padding: "0 12px 8px" }}><ErrorNote error={error} /></div>}
      <form className="composer" onSubmit={ask}>
        <input name="q" maxLength={2000} required autoComplete="off" placeholder="Ask a question…" aria-label="Your question" disabled={busy} />
        <button className="btn" disabled={busy}>{busy ? "Answering…" : "Ask"}</button>
        <button type="button" className="btn ghost" onClick={() => { setMsgs([]); setError(null); setOpen(null); onFocusDoc?.(null); }} disabled={busy || msgs.length === 0}>Clear</button>
      </form>
    </section>
  );
}
