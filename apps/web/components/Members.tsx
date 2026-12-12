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
    <section className="card stack" aria-label="Members">
      <h2>Members</h2>
      <table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead>
        <tbody>{members.map((m) => (<tr key={m.userId}><td>{m.name || "—"}</td><td>{m.email}</td><td><span className="badge">{m.role}</span></td></tr>))}</tbody>
      </table>
      <ErrorNote error={error} />
      {canInvite && (
        <form className="row" onSubmit={invite}>
          <input name="email" type="email" required placeholder="teammate@company.com" aria-label="Email to invite" style={{ flex: 1, minWidth: 200 }} />
          <select name="role" aria-label="Role" style={{ width: "auto" }} defaultValue="member">
            <option value="member">member</option>
            {myRole === "owner" && <option value="admin">admin</option>}
          </select>
          <button className="btn">Invite</button>
        </form>
      )}
      {token && (
        <div className="stack" role="status">
          <p className="small">Email delivery is not set up yet. Send this one-time code to <strong>{token.email}</strong>; they enter it after signing in with that email. It will not be shown again.</p>
          <pre className="code">{token.value}</pre>
        </div>
      )}
    </section>
  );
}
