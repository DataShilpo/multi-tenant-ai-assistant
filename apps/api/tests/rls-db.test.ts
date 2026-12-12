// Row-Level Security checked directly in the database, with no application code in the way.
// These tests prove the database itself refuses cross-tenant access, even if an API route had a bug.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkspace, registerUser } from "./helpers.js";

// A single connection, so we can also prove one request's context never leaks into the next.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

async function inContext<T>(settings: Record<string, string>, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [key, value] of Object.entries(settings)) {
      await client.query("SELECT set_config($1, $2, true)", [key, value]);
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

const count = async (c: pg.PoolClient, table: string) =>
  Number((await c.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

describe("row-level security (database level)", () => {
  let wsA: string;
  let wsB: string;
  let userA: string;
  let userB: string;

  beforeAll(async () => {
    const a = await registerUser("rls-a");
    const b = await registerUser("rls-b");
    userA = a.id;
    userB = b.id;
    wsA = await createWorkspace(a, "RLS A");
    wsB = await createWorkspace(b, "RLS B");
  });

  afterAll(async () => {
    await pool.end();
  });

  it("the runtime role is not a superuser and cannot bypass RLS", async () => {
    const { rows } = await pool.query(
      "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it("with no context, tenant tables return no rows", async () => {
    for (const table of ["workspaces", "memberships", "invitations"]) {
      const { rows } = await pool.query(`SELECT count(*) AS n FROM ${table}`);
      expect(Number(rows[0].n)).toBe(0);
    }
  });

  it("with a workspace set, only that workspace's rows are visible", async () => {
    await inContext({ "app.workspace_id": wsA, "app.user_id": userA }, async (c) => {
      const ws = await c.query("SELECT id FROM workspaces");
      expect(ws.rows.map((r) => r.id)).toEqual([wsA]);
      const m = await c.query("SELECT DISTINCT workspace_id FROM memberships");
      expect(m.rows.map((r) => r.workspace_id)).toEqual([wsA]);
    });
  });

  it("a user in two workspaces sees only the current one once a workspace is set", async () => {
    const multi = await registerUser("rls-multi");
    const first = await createWorkspace(multi, "Multi One");
    const second = await createWorkspace(multi, "Multi Two");

    await inContext({ "app.workspace_id": first, "app.user_id": multi.id }, async (c) => {
      const m = await c.query("SELECT workspace_id FROM memberships");
      expect(m.rows.map((r) => r.workspace_id)).toEqual([first]);
      const ws = await c.query("SELECT id FROM workspaces");
      expect(ws.rows.map((r) => r.id)).toEqual([first]);
    });
    // with only the user set, both are listed (this is how GET /workspaces works)
    await inContext({ "app.user_id": multi.id }, async (c) => {
      const m = await c.query("SELECT workspace_id FROM memberships ORDER BY workspace_id");
      expect(m.rows.map((r) => r.workspace_id).sort()).toEqual([first, second].sort());
    });
  });

  it("with only a user set, the user sees just their own memberships and workspaces", async () => {
    await inContext({ "app.user_id": userA }, async (c) => {
      const m = await c.query("SELECT user_id FROM memberships");
      expect(m.rows.every((r) => r.user_id === userA)).toBe(true);
      const ws = await c.query("SELECT id FROM workspaces");
      expect(ws.rows.map((r) => r.id)).toEqual([wsA]);
    });
  });

  it("cannot insert a row for another workspace", async () => {
    await expect(
      inContext({ "app.workspace_id": wsA, "app.user_id": userA }, (c) =>
        c.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'member')", [wsB, userA]),
      ),
    ).rejects.toMatchObject({ code: "42501" }); // insufficient_privilege: row violates RLS
  });

  it("cannot update or delete another workspace's rows (0 rows affected)", async () => {
    await inContext({ "app.workspace_id": wsA, "app.user_id": userA }, async (c) => {
      const upd = await c.query("UPDATE memberships SET role = 'member' WHERE workspace_id = $1", [wsB]);
      expect(upd.rowCount).toBe(0);
      const del = await c.query("DELETE FROM memberships WHERE workspace_id = $1", [wsB]);
      expect(del.rowCount).toBe(0);
      const rename = await c.query("UPDATE workspaces SET name = 'hacked' WHERE id = $1", [wsB]);
      expect(rename.rowCount).toBe(0);
    });
    // B's data is untouched
    await inContext({ "app.workspace_id": wsB, "app.user_id": userB }, async (c) => {
      expect(await count(c, "memberships")).toBe(1);
      const ws = await c.query("SELECT name FROM workspaces");
      expect(ws.rows[0].name).toBe("RLS B");
    });
  });

  it("context never leaks to the next transaction on the same connection", async () => {
    await inContext({ "app.workspace_id": wsA, "app.user_id": userA }, async (c) => {
      expect(await count(c, "workspaces")).toBe(1);
    });
    // same single pooled connection, new transaction, no settings:
    const c = await pool.connect();
    try {
      expect(await count(c, "workspaces")).toBe(0);
      expect(await count(c, "memberships")).toBe(0);
    } finally {
      c.release();
    }
  });
});
