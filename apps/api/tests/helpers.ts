import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../src/app.js";

export const app = createApp();
export const api = () => request(app);

export const uniqueEmail = (label = "user") => `${label}-${randomUUID().slice(0, 8)}@example.test`;
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

export async function registerUser(label = "user"): Promise<TestUser> {
  const email = uniqueEmail(label);
  const res = await api().post("/auth/register").send({ email, password: "correct-horse-battery", name: label });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.user.id, email, token: res.body.token };
}

export async function createWorkspace(user: TestUser, name = "Acme"): Promise<string> {
  const res = await api().post("/workspaces").set(bearer(user.token)).send({ name });
  if (res.status !== 201) throw new Error(`create workspace failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.workspace.id as string;
}

/** Owner invites `invitee` as `role`, invitee accepts. Returns nothing; throws on failure. */
export async function addMember(owner: TestUser, workspaceId: string, invitee: TestUser, role: "admin" | "member") {
  const inv = await api()
    .post(`/workspaces/${workspaceId}/invitations`)
    .set(bearer(owner.token))
    .send({ email: invitee.email, role });
  if (inv.status !== 201) throw new Error(`invite failed: ${inv.status} ${JSON.stringify(inv.body)}`);
  const acc = await api().post("/invitations/accept").set(bearer(invitee.token)).send({ token: inv.body.token });
  if (acc.status !== 200) throw new Error(`accept failed: ${acc.status} ${JSON.stringify(acc.body)}`);
}

// ---------------------------------------------------------------- chat helpers
import pg from "pg";

export async function createAssistant(user: TestUser, workspaceId: string, body: object = { name: "Bot" }) {
  const res = await api().post(`/workspaces/${workspaceId}/assistants`).set(bearer(user.token)).send(body);
  if (res.status !== 201) throw new Error(`create assistant failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.assistant as { id: string; publicKey: string; name: string };
}

/** Puts a workspace on a plan with tiny limits (admin connection: normal users cannot change plans). */
export async function setPlanLimits(workspaceId: string, queries: number, tokens: number) {
  const admin = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
  await admin.connect();
  try {
    const name = `test-${queries}-${tokens}`;
    await admin.query(
      "INSERT INTO plans (name, monthly_query_limit, monthly_token_limit) VALUES ($1, $2, $3) ON CONFLICT (name) DO NOTHING",
      [name, queries, tokens],
    );
    await admin.query("UPDATE workspaces SET plan_id = (SELECT id FROM plans WHERE name = $1) WHERE id = $2", [name, workspaceId]);
  } finally {
    await admin.end();
  }
}

export async function lastAiRequest(): Promise<{ headers: Record<string, string>; path: string; body: Record<string, any> }> {
  return (await fetch("http://127.0.0.1:48999/_last")).json() as any;
}

/** Parses a server-sent-events body into [kind, data] pairs. */
export function parseSse(text: string): [string, any][] {
  return text
    .trim()
    .split("\n\n")
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      return [lines[0]!.replace(/^event: ?/, ""), JSON.parse(lines.find((l) => l.startsWith("data:"))!.replace(/^data: ?/, ""))] as [string, any];
    });
}

/** POST that collects a text/event-stream body (supertest does not buffer it by default). */
export function postRaw(path: string, headers: Record<string, string>, body: object) {
  return api()
    .post(path)
    .set(headers)
    .send(body)
    .buffer(true)
    .parse((res, cb) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => (data += c));
      res.on("end", () => cb(null, data));
    });
}
