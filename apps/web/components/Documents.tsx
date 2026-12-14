"use client";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { ErrorNote } from "./Shell";
import { ApiError, api } from "@/lib/api";

interface Doc {
  id: string;
  filename: string;
  sizeBytes: number;
  status: "uploaded" | "processing" | "ready" | "failed";
  failureReason: string | null;
  pageCount: number | null;
  chunkCount: number;
  createdAt: string;
}

const STATUS_TEXT: Record<Doc["status"], string> = { uploaded: "Waiting", processing: "Reading", ready: "Ready", failed: "Failed" };
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function Documents({ workspaceId, assistantId, canEdit, focusId, active = true }: { workspaceId: string; assistantId: string; canEdit: boolean; focusId?: string | null; active?: boolean }) {
  const base = `/workspaces/${workspaceId}/assistants/${assistantId}/documents`;
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api<{ documents: Doc[] }>(base).then((r) => setDocs(r.documents)).catch((e) => setError(e.message)), [base]);
  useEffect(() => { void load(); }, [load]);

  // while anything is still being processed, check again every 2 seconds
  const busy = docs?.some((d) => d.status === "uploaded" || d.status === "processing");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void load(), 2000);
    return () => clearInterval(t);
  }, [busy, load]);

  // a source chip was clicked in the conversation: bring that document into view
  useEffect(() => {
    if (focusId) document.getElementById(`doc-${focusId}`)?.scrollIntoView({ block: "nearest" });
  }, [focusId]);

  async function upload(files: FileList | File[]) {
    setError(null);
    setUploading(true);
    for (const file of Array.from(files)) {
      try {
        const form = new FormData();
        form.append("file", file);
        await api(base, { method: "POST", form });
      } catch (e) {
        setError(`${file.name}: ${e instanceof ApiError ? e.message : "upload failed"}`);
      }
    }
    setUploading(false);
    if (input.current) input.current.value = "";
    await load();
  }

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try { await fn(); await load(); } catch (e) { setError((e as Error).message); }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (canEdit && e.dataTransfer.files.length) void upload(e.dataTransfer.files);
  };

  const ready = docs?.filter((d) => d.status === "ready") ?? [];
  const passages = ready.reduce((s, d) => s + d.chunkCount, 0);

  return (
    <section className="pane" data-on={active} aria-label="Documents">
      <div className="pane-head">
        <h2>Documents</h2>
        <span className="small muted">{docs ? `${ready.length} ready · ${passages.toLocaleString("en-US")} passages` : ""}</span>
      </div>
      {canEdit && (
        <div className={`drop${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
          <span>{uploading ? "Uploading…" : "Drop PDFs here"}</span>
          <button className="btn small" disabled={uploading} onClick={() => input.current?.click()}>Choose PDF</button>
          <input ref={input} type="file" accept="application/pdf" multiple hidden aria-label="Choose PDF files" onChange={(e) => e.target.files && void upload(e.target.files)} />
        </div>
      )}
      <div className="pane-body">
        {error && <div style={{ padding: "8px 12px 0" }}><ErrorNote error={error} /></div>}
        {docs === null ? <p className="empty">Loading…</p> : docs.length === 0 ? (
          <p className="empty">{canEdit ? "Nothing here yet. Add a PDF and the assistant will answer from it. Scanned, image-only PDFs are not supported." : "No documents yet."}</p>
        ) : (
          <ul className="docs">
            {docs.map((d) => (
              <li key={d.id} id={`doc-${d.id}`} className={`doc${focusId === d.id ? " hit" : ""}`}>
                <span className="doc-name" title={d.filename}>{d.filename}</span>
                <span className={`status ${d.status}`}><i />{STATUS_TEXT[d.status]}</span>
                <span className="doc-meta">{d.pageCount ? `${d.pageCount} ${d.pageCount === 1 ? "page" : "pages"} · ` : ""}{kb(d.sizeBytes)}</span>
                {d.failureReason && <span className="doc-err">{d.failureReason}</span>}
                {canEdit && (
                  <div className="doc-acts">
                    {d.status === "failed" && <button className="btn ghost small" onClick={() => act(() => api(`${base}/${d.id}/retry`, { method: "POST" }))}>Retry</button>}
                    <button className="btn danger small" aria-label={`Delete ${d.filename}`} onClick={() => confirm(`Delete ${d.filename}? Its text is removed from the assistant.`) && act(() => api(`${base}/${d.id}`, { method: "DELETE" }))}>Delete</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
