"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth";

export function Shell({ children, crumbs = [] }: { children: ReactNode; crumbs?: { href?: string; label: string }[] }) {
  const { user, ready, signOut } = useAuth();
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
              <span aria-hidden="true"> / </span>
              {c.href ? <Link href={c.href}>{c.label}</Link> : <span aria-current="page">{c.label}</span>}
            </span>
          ))}
        </nav>
        <div className="who">
          <span className="muted">{user.email}</span>
          <button className="btn ghost" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <main className="page">{children}</main>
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
