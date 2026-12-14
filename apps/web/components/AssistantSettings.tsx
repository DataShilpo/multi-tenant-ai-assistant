"use client";
import { useState, type FormEvent } from "react";
import { ErrorNote } from "./Shell";
import type { Usage } from "./UsageCard";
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

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const p = Math.min(100, limit ? Math.round((used / limit) * 100) : 0);
  return (
    <div className="meter">
      <div className="meter-top"><span>{label}</span><span className="muted">{compact.format(used)} of {compact.format(limit)}</span></div>
      <div className={`bar${p >= 90 ? " hot" : ""}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}><i style={{ width: `${p}%` }} /></div>
    </div>
  );
}

export function AssistantSettings({ workspaceId, assistant, canEdit, onChange, usage, active = true }: { workspaceId: string; assistant: Assistant; canEdit: boolean; onChange: (a: Assistant) => void; usage?: Usage | null; active?: boolean }) {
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
    <section className="pane" data-on={active} aria-label="Assistant settings">
      <div className="pane-head"><h2>Assistant</h2></div>
      <div className="pane-body">
        <div className="pane-pad">
          {usage && (
            <div className="group" aria-label="Usage this month">
              <div className="meter-top"><span style={{ fontWeight: 650 }}>This month</span><span className="muted">{usage.plan} plan</span></div>
              <Meter label="Questions" used={usage.month.queries} limit={usage.limits.queries} />
              <Meter label="Tokens" used={usage.month.tokens} limit={usage.limits.tokens} />
              {usage.month.queries >= usage.limits.queries && <p className="error">Question limit reached. Visitors see the assistant as unavailable until next month.</p>}
            </div>
          )}

          <form className="group" onSubmit={save} aria-label="Settings">
            <label>Name<input name="name" defaultValue={assistant.name} maxLength={100} required disabled={!canEdit} /></label>
            <label>
              Instructions
              <textarea name="prompt" rows={4} defaultValue={assistant.systemPrompt} maxLength={4000} disabled={!canEdit} placeholder="e.g. You are the friendly support assistant of Acme Shop. Keep answers short." />
              <span className="help">Sets tone and scope. It cannot make the assistant answer from outside your documents.</span>
            </label>
            <label>
              Websites allowed to show the chat
              <textarea name="origins" rows={3} defaultValue={assistant.allowedOrigins.join("\n")} disabled={!canEdit} placeholder={"https://shop.example.com\nhttp://localhost:3000"} spellCheck={false} />
              <span className="help">One per line, exact address without a path or trailing slash. Empty means the widget works nowhere.</span>
            </label>
            <ErrorNote error={error} />
            {saved && <p role="status" className="ok">Saved.</p>}
            {canEdit && <div><button className="btn">Save changes</button></div>}
          </form>

          <div className="group" aria-label="Embed code">
            <div className="row between"><h2>Add to your website</h2>
              <button className="btn ghost small" onClick={async () => { await navigator.clipboard.writeText(snippet); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? "Copied" : "Copy code"}</button>
            </div>
            <pre className="code" tabIndex={0}>{snippet}</pre>
            <details>
              <summary>Options</summary>
              <p className="help" style={{ margin: 0 }}>Add to the tag: <span className="mono">data-title</span>, <span className="mono">data-color="#16a34a"</span>, <span className="mono">data-position="left"</span>, <span className="mono">data-lang="bn"</span>, <span className="mono">data-welcome</span>. Paste it before the closing &lt;/body&gt;.</p>
            </details>
          </div>
        </div>
      </div>
    </section>
  );
}
