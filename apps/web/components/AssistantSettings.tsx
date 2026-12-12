"use client";
import { useState, type FormEvent } from "react";
import { ErrorNote } from "./Shell";
import { API_URL, ApiError, api } from "@/lib/api";

export interface Assistant {
  id: string;
  name: string;
  systemPrompt: string;
  publicKey: string;
  allowedOrigins: string[];
}

/** The public address the visitor's browser uses to reach the API (the dashboard may reach it differently, e.g. through Nginx). */
const publicApiBase = () => (API_URL.startsWith("http") ? API_URL : `${window.location.origin}${API_URL}`);

export function AssistantSettings({ workspaceId, assistant, canEdit, onChange }: { workspaceId: string; assistant: Assistant; canEdit: boolean; onChange: (a: Assistant) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const origins = String(f.get("origins") ?? "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    setError(null);
    setSaved(false);
    try {
      const r = await api<{ assistant: Assistant }>(`/workspaces/${workspaceId}/assistants/${assistant.id}`, {
        method: "PATCH",
        body: { name: String(f.get("name")), systemPrompt: String(f.get("prompt")), allowedOrigins: origins },
      });
      onChange(r.assistant);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError && err.details ? `${err.message}: ${JSON.stringify(err.details)}` : (err as Error).message);
    }
  }

  const snippet = `<script src="${publicApiBase()}/widget.js" data-key="${assistant.publicKey}" defer></script>`;

  return (
    <>
      <form className="card stack" onSubmit={save} aria-label="Settings">
        <h2>Settings</h2>
        <label>Name<input name="name" defaultValue={assistant.name} maxLength={100} required disabled={!canEdit} /></label>
        <label>
          Instructions (tone and scope)
          <textarea name="prompt" defaultValue={assistant.systemPrompt} maxLength={4000} disabled={!canEdit} placeholder="e.g. You are the friendly support assistant of Acme Shop. Keep answers short." />
          <span className="muted small" style={{ fontWeight: 400 }}>It cannot make the assistant answer from outside your documents.</span>
        </label>
        <label>
          Websites allowed to show the chat (one per line)
          <textarea name="origins" defaultValue={assistant.allowedOrigins.join("\n")} disabled={!canEdit} placeholder={"https://shop.example.com\nhttp://localhost:3000"} spellCheck={false} />
          <span className="muted small" style={{ fontWeight: 400 }}>Exact address, no path or trailing slash. Empty means the widget works nowhere.</span>
        </label>
        <ErrorNote error={error} />
        {saved && <p role="status" className="ok">Saved.</p>}
        {canEdit && <div><button className="btn">Save</button></div>}
      </form>

      <section className="card stack" aria-label="Embed code">
        <h2>Add it to your website</h2>
        <p className="muted small">Paste this before the closing &lt;/body&gt; tag. Options: <span className="mono">data-title</span>, <span className="mono">data-color="#16a34a"</span>, <span className="mono">data-position="left"</span>, <span className="mono">data-lang="bn"</span>, <span className="mono">data-welcome</span>.</p>
        <pre className="code" tabIndex={0}>{snippet}</pre>
        <div>
          <button className="btn ghost" onClick={async () => { await navigator.clipboard.writeText(snippet); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? "Copied" : "Copy code"}</button>
        </div>
      </section>
    </>
  );
}
