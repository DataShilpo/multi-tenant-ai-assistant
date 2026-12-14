"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ErrorNote, Shell } from "@/components/Shell";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Workspace {
  id: string;
  name: string;
  role: string;
}

export default function Home() {
  const router = useRouter();
  const { user } = useAuth();
  const [list, setList] = useState<Workspace[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    api<{ workspaces: Workspace[] }>("/workspaces").then((r) => setList(r.workspaces)).catch((e) => setError(e.message));
  }, [user]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    if (!name) return;
    try {
      const r = await api<{ workspace: Workspace }>("/workspaces", { method: "POST", body: { name } });
      router.push(`/w/${r.workspace.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the workspace");
    }
  }

  async function accept(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const r = await api<{ workspaceId: string }>("/invitations/accept", { method: "POST", body: { token: String(new FormData(form).get("token")).trim() } });
      router.push(`/w/${r.workspaceId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not accept the invitation");
    }
  }

  return (
    <Shell>
      <header className="page-head">
        <h1>Workspaces</h1>
        <p className="muted">One workspace per company or team. Its assistants and documents are private to its members.</p>
      </header>
      <ErrorNote error={error} />
      <div className="dash">
        <section className="panel" aria-label="Your workspaces">
          <div className="panel-head">
            <h2>Your workspaces</h2>
            <span className="small muted">{list ? list.length : ""}</span>
          </div>
          {list === null ? (
            <p className="empty">Loading…</p>
          ) : list.length === 0 ? (
            <p className="empty">You have no workspace yet. Create your first one on the right.</p>
          ) : (
            <ul className="rows">
              {list.map((w) => (
                <li key={w.id}>
                  <Link href={`/w/${w.id}`} className="rowlink">
                    <span className="tile" aria-hidden="true">{w.name.slice(0, 1).toUpperCase()}</span>
                    <strong>{w.name}</strong>
                    <span className="badge">{w.role}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="dash-col">
          <form className="panel" onSubmit={create} aria-label="New workspace">
            <div className="panel-head"><h2>New workspace</h2></div>
            <div className="panel-body stack">
              <label>
                Name
                <input name="name" maxLength={100} required placeholder="e.g. Acme Shop" />
              </label>
              <div><button className="btn">Create workspace</button></div>
            </div>
          </form>
          <form className="panel" onSubmit={accept} aria-label="Join with an invitation code">
            <div className="panel-head"><h2>Join a team</h2></div>
            <div className="panel-body stack">
              <label>
                Invitation code
                <input name="token" required minLength={20} autoComplete="off" placeholder="Paste the code you received" />
              </label>
              <div><button className="btn ghost">Join</button></div>
            </div>
          </form>
        </div>
      </div>
    </Shell>
  );
}
