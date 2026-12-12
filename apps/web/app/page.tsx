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
      <div>
        <h1>Your workspaces</h1>
        <p className="muted">A workspace is one company or team. Its assistants and documents are private to its members.</p>
      </div>
      <ErrorNote error={error} />
      <section className="card stack" aria-label="Workspaces">
        {list === null ? (
          <p className="muted">Loading…</p>
        ) : list.length === 0 ? (
          <p className="muted">You have no workspace yet. Create the first one below.</p>
        ) : (
          <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {list.map((w) => (
              <li key={w.id} className="row between">
                <Link href={`/w/${w.id}`}><strong>{w.name}</strong></Link>
                <span className="badge">{w.role}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form className="card row" onSubmit={create}>
        <label style={{ flex: 1, minWidth: 220 }}>
          New workspace
          <input name="name" maxLength={100} required placeholder="e.g. Acme Shop" />
        </label>
        <button className="btn" style={{ alignSelf: "end" }}>Create</button>
      </form>
      <form className="card row" onSubmit={accept}>
        <label style={{ flex: 1, minWidth: 220 }}>
          Join with an invitation code
          <input name="token" required minLength={20} autoComplete="off" placeholder="Paste the code you received" />
        </label>
        <button className="btn ghost" style={{ alignSelf: "end" }}>Join</button>
      </form>
    </Shell>
  );
}
