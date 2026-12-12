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

const STATUS_TEXT: Record<Doc["status"], string> = { uploaded: "Waiting", processing: "Reading…", ready: "Ready", failed: "Failed" };
const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function Documents({ workspaceId, assistantId, canEdit }: { workspaceId: string; assistantId: string; canEdit: boolean }) {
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

  return (
    <section className="card stack" aria-label="Documents">
      <h2>Documents</h2>
      <p className="muted small">The assistant answers only from these PDFs. Scanned (image-only) PDFs are not supported yet.</p>
      {canEdit && (
        <div className={`drop${over ? " over" : ""}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
          <p style={{ margin: "0 0 8px" }}>{uploading ? "Uploading…" : "Drop PDF files here, or"}</p>
          <button className="btn" disabled={uploading} onClick={() => input.current?.click()}>Choose PDF</button>
          <input ref={input} type="file" accept="application/pdf" multiple hidden aria-label="Choose PDF files" onChange={(e) => e.target.files && void upload(e.target.files)} />
        </div>
      )}
      <ErrorNote error={error} />
      {docs === null ? <p className="muted">Loading…</p> : docs.length === 0 ? <p className="muted">No documents yet.</p> : (
        <table>
          <thead><tr><th>File</th><th>Status</th><th>Pages</th><th>Size</th>{canEdit && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <td>{d.filename}{d.failureReason && <div className="small" style={{ color: "var(--danger)" }}>{d.failureReason}</div>}</td>
                <td><span className={`badge ${d.status}`}>{STATUS_TEXT[d.status]}</span></td>
                <td>{d.pageCount ?? "—"}</td>
                <td>{kb(d.sizeBytes)}</td>
                {canEdit && (
                  <td>
                    <div className="row">
                      {d.status === "failed" && <button className="btn ghost small" onClick={() => act(() => api(`${base}/${d.id}/retry`, { method: "POST" }))}>Retry</button>}
                      <button className="btn danger small" aria-label={`Delete ${d.filename}`} onClick={() => confirm(`Delete ${d.filename}? Its text is removed from the assistant.`) && act(() => api(`${base}/${d.id}`, { method: "DELETE" }))}>Delete</button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
