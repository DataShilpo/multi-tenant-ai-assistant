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
  const [show, setShow] = useState(false);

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

  const login = mode === "login";

  return (
    <main className="auth">
      <aside className="auth-brand">
        <span className="wordmark">Assistants</span>
        <div className="auth-pitch">
          <h2>Answers that show where they came from.</h2>
          <p>Upload your documents. The assistant answers only from them, and every answer points to the page it used.</p>
          {/* A fixed example of the product's main idea; it is decoration, not live data. */}
          <div className="demo" aria-hidden="true">
            <div className="demo-q">How long does delivery inside Dhaka take?</div>
            <p className="demo-a">
              Delivery inside Dhaka takes 1 to 2 days. <span className="demo-cite">1</span>
            </p>
            <blockquote className="demo-ev">…Delivery inside Dhaka takes 1 to 2 days and delivery to other districts takes 3 to 5 days. Orders above 3000 taka ship free…</blockquote>
            <p className="demo-src">acme-handbook.pdf, page 2</p>
          </div>
        </div>
        <ul className="auth-points">
          <li>Declines instead of guessing when the documents don't say</li>
          <li>Each company's data stays separate from every other's</li>
          <li>One line of code puts it on your website</li>
        </ul>
      </aside>

      <section className="auth-form">
        <form onSubmit={submit} aria-labelledby="auth-title">
          <span className="wordmark only-narrow">Assistants</span>
          <h1 id="auth-title">{login ? "Sign in" : "Create your account"}</h1>
          <p className="muted">{login ? "Welcome back." : "Start on the free plan. You can invite your team later."}</p>
          {!login && (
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
            <span className="row between" style={{ alignItems: "baseline" }}>
              Password
              <button type="button" className="linkish" aria-pressed={show} onClick={() => setShow(!show)}>
                {show ? "Hide" : "Show"}
              </button>
            </span>
            <input name="password" type={show ? "text" : "password"} required minLength={8} maxLength={72} autoComplete={login ? "current-password" : "new-password"} />
            {!login && <span className="help">At least 8 characters.</span>}
          </label>
          <ErrorNote error={error} />
          <button className="btn" disabled={busy}>
            {busy ? "Please wait…" : login ? "Sign in" : "Create account"}
          </button>
          <p className="switch">
            {login ? "New here?" : "Already have an account?"}{" "}
            <button type="button" className="linkish" onClick={() => { setMode(login ? "register" : "login"); setError(null); }}>
              {login ? "Create an account" : "Sign in"}
            </button>
          </p>
        </form>
      </section>
    </main>
  );
}
