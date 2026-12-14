"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth";

/** `bare` gives the page the whole window below the top bar (the assistant workbench); otherwise a centred column. */
export function Shell({ children, crumbs = [], bare = false }: { children: ReactNode; crumbs?: { href?: string; label: string }[]; bare?: boolean }) {
  const { user, ready, signOut, serverProblem, retry } = useAuth();
  if (serverProblem)
    return (
      <main className="center">
        <div className="notice" role="alert">
          <h1>Cannot reach the server</h1>
          <p className="muted">{serverProblem}</p>
          <p className="small muted">In development: the API terminal must be running (port 4000) and Docker must be running Postgres and Redis (<span className="mono">docker compose up -d</span>).</p>
          <button className="btn" onClick={retry}>Try again</button>
        </div>
      </main>
    );
  if (!ready || !user) return <main className="center muted">Loading…</main>;
  return (
    <>
      <header className="topbar">
        <nav aria-label="Breadcrumb" className="crumbs">
          <Link href="/" className="brand">
            Assistants
          </Link>
          {crumbs.map((c, i) => (
            <span key={i}>
              <span aria-hidden="true">/</span>
              {c.href ? <Link href={c.href}>{c.label}</Link> : <span aria-current="page">{c.label}</span>}
            </span>
          ))}
        </nav>
        <div className="who">
          <span className="muted">{user.email}</span>
          <button className="btn ghost small" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <main className={bare ? "bare" : "page"}>{children}</main>
    </>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="error">
      {error}
    </p>
  );
}
