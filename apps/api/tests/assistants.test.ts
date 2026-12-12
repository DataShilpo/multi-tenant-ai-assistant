import { beforeAll, describe, expect, it } from "vitest";
import { addMember, api, bearer, createWorkspace, registerUser, type TestUser } from "./helpers.js";

describe("assistants", () => {
  let owner: TestUser, member: TestUser, outsider: TestUser, ws: string, other: string;

  beforeAll(async () => {
    owner = await registerUser("as-owner");
    member = await registerUser("as-member");
    outsider = await registerUser("as-out");
    ws = await createWorkspace(owner, "Assist A");
    other = await createWorkspace(outsider, "Assist B");
    await addMember(owner, ws, member, "member");
  });

  const create = (user: TestUser, workspace: string, body: object = { name: "Support bot" }) =>
    api().post(`/workspaces/${workspace}/assistants`).set(bearer(user.token)).send(body);

  it("owner creates an assistant and gets a public key", async () => {
    const res = await create(owner, ws, { name: "  Support bot ", systemPrompt: "Be brief.", allowedOrigins: ["https://shop.example.com", "https://shop.example.com", "http://localhost:3000"] });
    expect(res.status).toBe(201);
    expect(res.body.assistant).toMatchObject({ name: "Support bot", systemPrompt: "Be brief." });
    expect(res.body.assistant.publicKey).toMatch(/^pk_[\w-]{20,}$/);
    expect(res.body.assistant.allowedOrigins).toEqual(["https://shop.example.com", "http://localhost:3000"]); // de-duplicated
  });

  it("each assistant gets a different key", async () => {
    const a = await create(owner, ws);
    const b = await create(owner, ws);
    expect(a.body.assistant.publicKey).not.toBe(b.body.assistant.publicKey);
  });

  it.each([
    ["http for a real host", "http://shop.example.com"],
    ["a path", "https://shop.example.com/page"],
    ["a trailing slash", "https://shop.example.com/"],
    ["not a URL", "shop.example.com"],
    ["a script scheme", "javascript:alert(1)"],
  ])("rejects an origin with %s", async (_label, origin) => {
    const res = await create(owner, ws, { name: "x", allowedOrigins: [origin] });
    expect(res.status).toBe(400);
  });

  it("rejects an empty name", async () => {
    expect((await create(owner, ws, { name: "   " })).status).toBe(400);
  });

  it("members can read but not write", async () => {
    const made = await create(owner, ws);
    const id = made.body.assistant.id;
    expect((await api().get(`/workspaces/${ws}/assistants`).set(bearer(member.token))).status).toBe(200);
    expect((await api().get(`/workspaces/${ws}/assistants/${id}`).set(bearer(member.token))).status).toBe(200);
    expect((await create(member, ws)).status).toBe(403);
    expect((await api().patch(`/workspaces/${ws}/assistants/${id}`).set(bearer(member.token)).send({ name: "x" })).status).toBe(403);
    expect((await api().delete(`/workspaces/${ws}/assistants/${id}`).set(bearer(member.token))).status).toBe(403);
  });

  it("updates only the fields sent, and refuses an empty update", async () => {
    const made = await create(owner, ws, { name: "Old", systemPrompt: "keep me" });
    const id = made.body.assistant.id;
    const res = await api().patch(`/workspaces/${ws}/assistants/${id}`).set(bearer(owner.token)).send({ name: "New" });
    expect(res.body.assistant).toMatchObject({ name: "New", systemPrompt: "keep me" });
    expect((await api().patch(`/workspaces/${ws}/assistants/${id}`).set(bearer(owner.token)).send({})).status).toBe(400);
  });

  it("deletes an assistant", async () => {
    const made = await create(owner, ws);
    const id = made.body.assistant.id;
    expect((await api().delete(`/workspaces/${ws}/assistants/${id}`).set(bearer(owner.token))).status).toBe(204);
    expect((await api().get(`/workspaces/${ws}/assistants/${id}`).set(bearer(owner.token))).status).toBe(404);
  });

  it("isolates tenants: another workspace cannot see, change or delete it", async () => {
    const made = await create(owner, ws);
    const id = made.body.assistant.id;
    // not a member of ws: 404 for everything, whatever the id
    expect((await api().get(`/workspaces/${ws}/assistants`).set(bearer(outsider.token))).status).toBe(404);
    expect((await api().get(`/workspaces/${ws}/assistants/${id}`).set(bearer(outsider.token))).status).toBe(404);
    // right workspace id for them, but the other tenant's assistant id: not found, and not changed
    expect((await api().get(`/workspaces/${other}/assistants/${id}`).set(bearer(outsider.token))).status).toBe(404);
    expect((await api().patch(`/workspaces/${other}/assistants/${id}`).set(bearer(outsider.token)).send({ name: "hacked" })).status).toBe(404);
    expect((await api().delete(`/workspaces/${other}/assistants/${id}`).set(bearer(outsider.token))).status).toBe(404);
    const list = await api().get(`/workspaces/${other}/assistants`).set(bearer(outsider.token));
    expect(list.body.assistants).toEqual([]);
    const still = await api().get(`/workspaces/${ws}/assistants/${id}`).set(bearer(owner.token));
    expect(still.body.assistant.name).toBe("Support bot");
  });

  it("requires login and a valid id", async () => {
    expect((await api().get(`/workspaces/${ws}/assistants`)).status).toBe(401);
    expect((await api().get(`/workspaces/${ws}/assistants/not-a-uuid`).set(bearer(owner.token))).status).toBe(400);
  });
});
