// Row-Level Security for the Step 2 tables, checked directly in the database.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeEmbedding } from "../src/rag/embeddings.js";
import { api, bearer, createWorkspace, registerUser } from "./helpers.js";
import { makePdf } from "./pdf.js";
import { processNext } from "../src/worker/process.js";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

async function inContext<T>(settings: Record<string, string>, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [k, v] of Object.entries(settings)) await client.query("SELECT set_config($1, $2, true)", [k, v]);
    const r = await fn(client);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
const count = async (c: pg.PoolClient, table: string) => Number((await c.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

describe("row-level security: assistants, documents, chunks", () => {
  let wsA: string, wsB: string, assistantA: string;

  beforeAll(async () => {
    const a = await registerUser("rls2-a");
    const b = await registerUser("rls2-b");
    wsA = await createWorkspace(a);
    wsB = await createWorkspace(b);
    assistantA = (await api().post(`/workspaces/${wsA}/assistants`).set(bearer(a.token)).send({ name: "A" })).body.assistant.id;
    await api()
      .post(`/workspaces/${wsA}/assistants/${assistantA}/documents`)
      .set(bearer(a.token))
      .attach("file", await makePdf(["Some text for the isolation check."]), { filename: "a.pdf", contentType: "application/pdf" });
    while ((await processNext()) !== "idle");
  });
  afterAll(() => pool.end());

  it("returns nothing without a workspace context", async () => {
    await inContext({}, async (c) => {
      for (const t of ["assistants", "documents", "chunks"]) expect(await count(c, t)).toBe(0);
    });
  });

  it("returns the rows of the current workspace only", async () => {
    await inContext({ "app.workspace_id": wsA }, async (c) => {
      expect(await count(c, "assistants")).toBeGreaterThanOrEqual(1);
      expect(await count(c, "documents")).toBeGreaterThanOrEqual(1);
      expect(await count(c, "chunks")).toBeGreaterThanOrEqual(1);
    });
    await inContext({ "app.workspace_id": wsB }, async (c) => {
      for (const t of ["assistants", "documents", "chunks"]) expect(await count(c, t)).toBe(0);
    });
  });

  it("refuses to insert a row for another workspace", async () => {
    await expect(
      inContext({ "app.workspace_id": wsB }, (c) =>
        c.query("INSERT INTO assistants (workspace_id, name, public_key) VALUES ($1, 'x', 'pk_evil')", [wsA]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("refuses a chunk that points at another workspace's document (composite foreign key)", async () => {
    const doc = await inContext({ "app.workspace_id": wsA }, async (c) => (await c.query("SELECT id FROM documents LIMIT 1")).rows[0].id as string);
    await expect(
      inContext({ "app.workspace_id": wsB }, (c) =>
        c.query(
          "INSERT INTO chunks (workspace_id, assistant_id, document_id, chunk_index, content, embedding) VALUES ($1, $2, $3, 0, 'x', $4::vector)",
          [wsB, assistantA, doc, `[${fakeEmbedding("x").join(",")}]`],
        ),
      ),
    ).rejects.toThrow();
  });

  it("the claim function (the one deliberate cross-tenant door, used by the worker) returns only job fields", async () => {
    await inContext({}, async (c) => {
      const r = await c.query("SELECT * FROM claim_next_document(600)");
      expect(Object.keys(r.fields.reduce((o, f) => ({ ...o, [f.name]: 1 }), {}))).toEqual(["id", "workspace_id", "assistant_id", "storage_key", "attempts"]);
    });
  });
});
