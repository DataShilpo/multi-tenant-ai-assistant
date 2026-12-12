// Tenant isolation through the HTTP API: one workspace must never see or change another's data.
import { beforeAll, describe, expect, it } from "vitest";
import { addMember, api, bearer, createWorkspace, registerUser, type TestUser } from "./helpers.js";

describe("tenant isolation (HTTP)", () => {
  let alice: TestUser; // owner of workspace A
  let bob: TestUser; // owner of workspace B
  let wsA: string;
  let wsB: string;
  let bobInvitationId: string;

  beforeAll(async () => {
    alice = await registerUser("alice");
    bob = await registerUser("bob");
    wsA = await createWorkspace(alice, "Workspace A");
    wsB = await createWorkspace(bob, "Workspace B");
    const inv = await api()
      .post(`/workspaces/${wsB}/invitations`)
      .set(bearer(bob.token))
      .send({ email: "someone@example.test", role: "member" });
    bobInvitationId = inv.body.invitation.id;
  });

  it("rejects requests without a token or with a bad token", async () => {
    expect((await api().get("/me")).status).toBe(401);
    expect((await api().get("/me").set(bearer("not-a-jwt"))).status).toBe(401);
    expect((await api().get(`/workspaces/${wsA}`)).status).toBe(401);
  });

  it("unknown routes are 404, not a leak of what needs auth", async () => {
    expect((await api().get("/does-not-exist")).status).toBe(404);
    expect((await api().get("/health")).status).toBe(200);
  });

  it("lists only the caller's own workspaces", async () => {
    const res = await api().get("/workspaces").set(bearer(alice.token));
    expect(res.status).toBe(200);
    expect(res.body.workspaces.map((w: { id: string }) => w.id)).toEqual([wsA]);
  });

  it.each(["", "/members", "/invitations"])("alice cannot read workspace B%s", async (suffix) => {
    const res = await api().get(`/workspaces/${wsB}${suffix}`).set(bearer(alice.token));
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain("Workspace B");
  });

  it("alice cannot write to workspace B", async () => {
    const invite = await api()
      .post(`/workspaces/${wsB}/invitations`)
      .set(bearer(alice.token))
      .send({ email: "x@example.test", role: "member" });
    expect(invite.status).toBe(404);

    const demote = await api().patch(`/workspaces/${wsB}/members/${bob.id}`).set(bearer(alice.token)).send({ role: "member" });
    expect(demote.status).toBe(404);

    const remove = await api().delete(`/workspaces/${wsB}/members/${bob.id}`).set(bearer(alice.token));
    expect(remove.status).toBe(404);
  });

  it("alice cannot reach B's invitation by id through her own workspace", async () => {
    const res = await api().delete(`/workspaces/${wsA}/invitations/${bobInvitationId}`).set(bearer(alice.token));
    expect(res.status).toBe(404);
    // and it is still pending for bob
    const list = await api().get(`/workspaces/${wsB}/invitations`).set(bearer(bob.token));
    const inv = list.body.invitations.find((i: { id: string }) => i.id === bobInvitationId);
    expect(inv.status).toBe("pending");
  });

  it("a member list only contains that workspace's members, even for someone in two workspaces", async () => {
    const carol = await registerUser("carol");
    const wsC1 = await createWorkspace(carol, "Carol One");
    const wsC2 = await createWorkspace(carol, "Carol Two");
    const dave = await registerUser("dave");
    await addMember(carol, wsC1, dave, "member");

    const one = await api().get(`/workspaces/${wsC1}/members`).set(bearer(carol.token));
    const two = await api().get(`/workspaces/${wsC2}/members`).set(bearer(carol.token));
    expect(one.body.members).toHaveLength(2);
    expect(two.body.members).toHaveLength(1);
    expect(two.body.members[0].userId).toBe(carol.id);
  });

  it("an invitation cannot be accepted by a different email address", async () => {
    const owner = await registerUser("owner");
    const ws = await createWorkspace(owner, "Invite Co");
    const wanted = await registerUser("wanted");
    const intruder = await registerUser("intruder");

    const inv = await api()
      .post(`/workspaces/${ws}/invitations`)
      .set(bearer(owner.token))
      .send({ email: wanted.email, role: "member" });

    const stolen = await api().post("/invitations/accept").set(bearer(intruder.token)).send({ token: inv.body.token });
    expect(stolen.status).toBe(403);
    const check = await api().get(`/workspaces/${ws}`).set(bearer(intruder.token));
    expect(check.status).toBe(404);
  });
});
