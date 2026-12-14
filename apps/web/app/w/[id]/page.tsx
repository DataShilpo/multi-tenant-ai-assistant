"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorNote, Shell } from "@/components/Shell";
import { Members } from "@/components/Members";
import { UsageCard, type Usage } from "@/components/UsageCard";
import { api } from "@/lib/api";
import { friendlyError } from "@/lib/friendly";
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
      setError(friendlyError(e));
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
      <header className="page-head row between">
        <h1>{ws?.name ?? "Workspace"}</h1>
        {ws && (
          <p className="row" style={{ margin: 0 }}>
            <span className="badge">{ws.plan} plan</span>
            <span className="badge">you are {ws.role}</span>
          </p>
        )}
      </header>
      {error && (
        <>
          <ErrorNote error={error} />
          <p className="small"><Link href="/">Go to your workspaces</Link></p>
        </>
      )}
      <div className="dash">
        <div className="dash-col">
          {usage && <UsageCard usage={usage} />}
          <section className="panel" aria-label="Assistants">
            <div className="panel-head">
              <h2>Assistants</h2>
              <span className="small muted">{assistants?.length ?? ""}</span>
            </div>
            {assistants === null ? (
              <p className="empty">Loading…</p>
            ) : assistants.length === 0 ? (
              <p className="empty">No assistants yet.{canEdit ? " Create one below, then upload a PDF." : ""}</p>
            ) : (
              <ul className="rows">
                {assistants.map((a) => (
                  <li key={a.id}>
                    <Link href={`/w/${id}/a/${a.id}`} className="rowlink">
                      <span className="tile" aria-hidden="true">{a.name.slice(0, 1).toUpperCase()}</span>
                      <strong>{a.name}</strong>
                      <span className="muted small">{a.allowedOrigins.length} website{a.allowedOrigins.length === 1 ? "" : "s"} allowed</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {canEdit && (
              <form className="panel-foot" onSubmit={create}>
                <input name="name" maxLength={100} required placeholder="New assistant name" aria-label="New assistant name" />
                <button className="btn">Create</button>
              </form>
            )}
          </section>
        </div>
        <div className="dash-col">{ws && <Members workspaceId={id} myRole={ws.role} />}</div>
      </div>
    </Shell>
  );
}
