"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorNote } from "./Shell";
import { api } from "@/lib/api";

interface Member { userId: string; email: string; name: string; role: string }

export function Members({ workspaceId, myRole }: { workspaceId: string; myRole: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<{ email: string; value: string } | null>(null);
  const canInvite = myRole === "owner" || myRole === "admin";

  const load = useCallback(() => api<{ members: Member[] }>(`/workspaces/${workspaceId}/members`).then((r) => setMembers(r.members)).catch((e) => setError(e.message)), [workspaceId]);
  useEffect(() => { void load(); }, [load]);

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setError(null);
    try {
      const r = await api<{ token: string }>(`/workspaces/${workspaceId}/invitations`, { method: "POST", body: { email: String(f.get("email")), role: String(f.get("role")) } });
      setToken({ email: String(f.get("email")), value: r.token });
      form.reset();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section className="panel" aria-label="Members">
      <div className="panel-head">
        <h2>Members</h2>
        <span className="small muted">{members.length}</span>
      </div>
      <ul className="rows">
        {members.map((m) => (
          <li key={m.userId} className="member">
            <span className="tile" aria-hidden="true">{(m.name || m.email).slice(0, 1).toUpperCase()}</span>
            <span className="member-who">
              <strong>{m.name || m.email}</strong>
              {m.name && <span className="muted small">{m.email}</span>}
            </span>
            <span className="badge">{m.role}</span>
          </li>
        ))}
      </ul>
      {error && <div className="panel-body"><ErrorNote error={error} /></div>}
      {canInvite && (
        <form className="panel-foot wrap" onSubmit={invite}>
          <input name="email" type="email" required placeholder="teammate@company.com" aria-label="Email to invite" />
          <select name="role" aria-label="Role" defaultValue="member">
            <option value="member">member</option>
            {myRole === "owner" && <option value="admin">admin</option>}
          </select>
          <button className="btn">Invite</button>
        </form>
      )}
      {token && (
        <div className="panel-body stack" role="status">
          <p className="small" style={{ margin: 0 }}>Email delivery is not set up yet. Send this one-time code to <strong>{token.email}</strong>; they enter it after signing in with that email. It will not be shown again.</p>
          <pre className="code">{token.value}</pre>
        </div>
      )}
    </section>
  );
}
