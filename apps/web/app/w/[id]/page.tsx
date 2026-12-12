"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorNote, Shell } from "@/components/Shell";
import { Members } from "@/components/Members";
import { UsageCard, type Usage } from "@/components/UsageCard";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Workspace { id: string; name: string; plan: string; role: "owner" | "admin" | "member" }
interface Assistant { id: string; name: string; allowedOrigins: string[]; createdAt: string }

export default function WorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [ws, setWs] = useState<Workspace | null>(null);
  const [assistants, setAssistants] = useState<Assistant[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [w, a, u] = await Promise.all([
        api<{ workspace: Workspace }>(`/workspaces/${id}`),
        api<{ assistants: Assistant[] }>(`/workspaces/${id}/assistants`),
        api<Usage>(`/workspaces/${id}/usage`),
      ]);
      setWs(w.workspace);
      setAssistants(a.assistants);
      setUsage(u);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? "Workspace not found." : (e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    if (!name) return;
    try {
      await api(`/workspaces/${id}/assistants`, { method: "POST", body: { name } });
      form.reset();
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const canEdit = ws?.role === "owner" || ws?.role === "admin";

  return (
    <Shell crumbs={[{ label: ws?.name ?? "…" }]}>
      <div>
        <h1>{ws?.name ?? "Workspace"}</h1>
        <p className="muted">{ws ? `Plan: ${ws.plan} · your role: ${ws.role}` : " "}</p>
      </div>
      <ErrorNote error={error} />
      {usage && <UsageCard usage={usage} />}

      <section className="card stack" aria-label="Assistants">
        <h2>Assistants</h2>
        {assistants === null ? (
          <p className="muted">Loading…</p>
        ) : assistants.length === 0 ? (
          <p className="muted">No assistants yet.{canEdit ? " Create one below, then upload a PDF." : ""}</p>
        ) : (
          <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {assistants.map((a) => (
              <li key={a.id} className="row between">
                <Link href={`/w/${id}/a/${a.id}`}><strong>{a.name}</strong></Link>
                <span className="muted small">{a.allowedOrigins.length} website{a.allowedOrigins.length === 1 ? "" : "s"} allowed</span>
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form className="row" onSubmit={create}>
            <input name="name" maxLength={100} required placeholder="New assistant name" aria-label="New assistant name" style={{ flex: 1, minWidth: 200 }} />
            <button className="btn">Create assistant</button>
          </form>
        )}
      </section>

      {ws && <Members workspaceId={id} myRole={ws.role} />}
    </Shell>
  );
}
