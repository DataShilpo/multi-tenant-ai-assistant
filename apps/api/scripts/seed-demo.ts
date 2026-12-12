// Creates a demo account, workspace and assistant, uploads demo/acme-handbook.pdf and waits until it is searchable.
// Needs the API (npm run dev) and the worker (npm run worker) running. Run: npx tsx scripts/seed-demo.ts
import { readFile } from "node:fs/promises";
import path from "node:path";

const API = process.env.API_URL ?? "http://localhost:4000";
const EMAIL = process.env.DEMO_EMAIL ?? "demo@example.test";
const PASSWORD = process.env.DEMO_PASSWORD ?? "demo-password-123";
const ORIGINS = (process.env.DEMO_ORIGINS ?? "http://localhost:3000,http://localhost:8080").split(",");

async function call(pathname: string, init: RequestInit & { token?: string } = {}) {
  const res = await fetch(API + pathname, { ...init, headers: { ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...(init.body && typeof init.body === "string" ? { "Content-Type": "application/json" } : {}) } });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let auth = await call("/auth/login", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
if (auth.status !== 200) auth = await call("/auth/register", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD, name: "Demo" }) });
if (!auth.body?.token) throw new Error(`Could not sign in: ${JSON.stringify(auth.body)}`);
const token = auth.body.token as string;

const ws = (await call("/workspaces", { method: "POST", token, body: JSON.stringify({ name: "Acme Shop (demo)" }) })).body.workspace.id as string;
const assistant = (
  await call(`/workspaces/${ws}/assistants`, {
    method: "POST",
    token,
    body: JSON.stringify({ name: "Acme helper", systemPrompt: "You are the friendly support assistant of Acme Shop. Keep answers short.", allowedOrigins: ORIGINS }),
  })
).body.assistant as { id: string; publicKey: string };

const form = new FormData();
form.append("file", new Blob([await readFile(path.resolve("../../demo/acme-handbook.pdf"))], { type: "application/pdf" }), "acme-handbook.pdf");
const up = await fetch(`${API}/workspaces/${ws}/assistants/${assistant.id}/documents`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
const doc = (await up.json()).document as { id: string };

process.stdout.write("Waiting for the worker");
for (let i = 0; i < 90; i++) {
  const d = (await call(`/workspaces/${ws}/assistants/${assistant.id}/documents/${doc.id}`, { token })).body.document;
  if (d.status === "ready") break;
  if (d.status === "failed") throw new Error(`\nProcessing failed: ${d.failureReason}`);
  process.stdout.write(".");
  await new Promise((r) => setTimeout(r, 1000));
}

console.log(`
Demo is ready.
  Sign in:      ${EMAIL} / ${PASSWORD}
  WORKSPACE_ID  ${ws}
  ASSISTANT_ID  ${assistant.id}
  PUBLIC_KEY    ${assistant.publicKey}
Evaluate:       cd apps/ai && python -m eval.run --workspace ${ws} --assistant ${assistant.id}
`);
