"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ErrorNote } from "@/components/Shell";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function LoginPage() {
  const router = useRouter();
  const { user, ready, signIn } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ready && user) router.replace("/");
  }, [ready, user, router]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const f = new FormData(e.currentTarget);
    try {
      const body: Record<string, string> = { email: String(f.get("email")), password: String(f.get("password")) };
      if (mode === "register") body.name = String(f.get("name") ?? "");
      const r = await api<{ token: string; user: { id: string; email: string; name: string } }>(`/auth/${mode}`, { method: "POST", body });
      signIn(r.token, r.user);
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError ? (err.status === 401 ? "Wrong email or password." : err.message) : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="center">
      <form className="card stack" style={{ width: "min(400px, 92vw)" }} onSubmit={submit}>
        <div>
          <h1>{mode === "login" ? "Sign in" : "Create account"}</h1>
          <p className="muted small">Assistants that answer from your own documents.</p>
        </div>
        {mode === "register" && (
          <label>
            Name
            <input name="name" autoComplete="name" />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <label>
          Password
          <input name="password" type="password" required minLength={8} maxLength={72} autoComplete={mode === "login" ? "current-password" : "new-password"} />
        </label>
        <ErrorNote error={error} />
        <button className="btn" disabled={busy}>
          {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
        <button type="button" className="btn ghost" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(null); }}>
          {mode === "login" ? "I need an account" : "I already have an account"}
        </button>
      </form>
    </main>
  );
}
