// Roles inside one workspace, and the invitation lifecycle.
import { beforeAll, describe, expect, it } from "vitest";
import { addMember, api, bearer, createWorkspace, registerUser, uniqueEmail, type TestUser } from "./helpers.js";

describe("roles and invitations", () => {
  let owner: TestUser;
  let admin: TestUser;
  let member: TestUser;
  let other: TestUser;
  let ws: string;

  beforeAll(async () => {
    owner = await registerUser("owner");
    admin = await registerUser("admin");
    member = await registerUser("member");
    other = await registerUser("other");
    ws = await createWorkspace(owner, "Roles Co");
    await addMember(owner, ws, admin, "admin");
    await addMember(owner, ws, member, "member");
  });

  it("registration rejects a duplicate email and a weak password", async () => {
    const dup = await api().post("/auth/register").send({ email: owner.email.toUpperCase(), password: "another-long-password" });
    expect(dup.status).toBe(409);
    const weak = await api().post("/auth/register").send({ email: uniqueEmail(), password: "short" });
    expect(weak.status).toBe(400);
  });

  it("login works with the right password only", async () => {
    const ok = await api().post("/auth/login").send({ email: owner.email, password: "correct-horse-battery" });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    const bad = await api().post("/auth/login").send({ email: owner.email, password: "wrong-password-here" });
    expect(bad.status).toBe(401);
    const unknown = await api().post("/auth/login").send({ email: uniqueEmail("nobody"), password: "wrong-password-here" });
    expect(unknown.status).toBe(401);
  });

  it("any member can read the workspace and its members", async () => {
    const res = await api().get(`/workspaces/${ws}/members`).set(bearer(member.token));
    expect(res.status).toBe(200);
    expect(res.body.members).toHaveLength(3);
    const info = await api().get(`/workspaces/${ws}`).set(bearer(member.token));
    expect(info.body.workspace).toMatchObject({ plan: "free", role: "member" });
  });

  it("a member cannot invite or list invitations", async () => {
    const invite = await api()
      .post(`/workspaces/${ws}/invitations`)
      .set(bearer(member.token))
      .send({ email: other.email, role: "member" });
    expect(invite.status).toBe(403);
    expect((await api().get(`/workspaces/${ws}/invitations`).set(bearer(member.token))).status).toBe(403);
  });

  it("an admin can invite a member but not an admin", async () => {
    const asMember = await api().post(`/workspaces/${ws}/invitations`).set(bearer(admin.token)).send({ email: uniqueEmail(), role: "member" });
    expect(asMember.status).toBe(201);
    const asAdmin = await api().post(`/workspaces/${ws}/invitations`).set(bearer(admin.token)).send({ email: uniqueEmail(), role: "admin" });
    expect(asAdmin.status).toBe(403);
  });

  it("only the owner changes roles, and the owner role cannot be changed", async () => {
    const byAdmin = await api().patch(`/workspaces/${ws}/members/${member.id}`).set(bearer(admin.token)).send({ role: "admin" });
    expect(byAdmin.status).toBe(403);
    const ownerSelf = await api().patch(`/workspaces/${ws}/members/${owner.id}`).set(bearer(owner.token)).send({ role: "member" });
    expect(ownerSelf.status).toBe(400);
    const ok = await api().patch(`/workspaces/${ws}/members/${member.id}`).set(bearer(owner.token)).send({ role: "admin" });
    expect(ok.status).toBe(200);
    // put it back for later tests
    await api().patch(`/workspaces/${ws}/members/${member.id}`).set(bearer(owner.token)).send({ role: "member" });
  });

  it("removal rules: owner is protected, members cannot remove others, admins remove members", async () => {
    expect((await api().delete(`/workspaces/${ws}/members/${owner.id}`).set(bearer(admin.token))).status).toBe(400);
    expect((await api().delete(`/workspaces/${ws}/members/${admin.id}`).set(bearer(member.token))).status).toBe(403);

    const temp = await registerUser("temp");
    await addMember(owner, ws, temp, "member");
    expect((await api().delete(`/workspaces/${ws}/members/${temp.id}`).set(bearer(admin.token))).status).toBe(204);
    expect((await api().get(`/workspaces/${ws}`).set(bearer(temp.token))).status).toBe(404);
  });

  it("a member can leave on their own", async () => {
    const leaver = await registerUser("leaver");
    await addMember(owner, ws, leaver, "member");
    expect((await api().delete(`/workspaces/${ws}/members/${leaver.id}`).set(bearer(leaver.token))).status).toBe(204);
  });

  it("an invitation works once, revoked ones are gone, and a bad token is 404", async () => {
    const invitee = await registerUser("invitee");
    const inv = await api().post(`/workspaces/${ws}/invitations`).set(bearer(owner.token)).send({ email: invitee.email, role: "member" });
    const first = await api().post("/invitations/accept").set(bearer(invitee.token)).send({ token: inv.body.token });
    expect(first.status).toBe(200);
    const again = await api().post("/invitations/accept").set(bearer(invitee.token)).send({ token: inv.body.token });
    expect(again.status).toBe(410);

    const second = await registerUser("second");
    const inv2 = await api().post(`/workspaces/${ws}/invitations`).set(bearer(owner.token)).send({ email: second.email, role: "member" });
    const revoke = await api().delete(`/workspaces/${ws}/invitations/${inv2.body.invitation.id}`).set(bearer(owner.token));
    expect(revoke.status).toBe(204);
    const afterRevoke = await api().post("/invitations/accept").set(bearer(second.token)).send({ token: inv2.body.token });
    expect(afterRevoke.status).toBe(410);

    const fake = await api().post("/invitations/accept").set(bearer(second.token)).send({ token: "x".repeat(43) });
    expect(fake.status).toBe(404);
  });

  it("an invitation's token is never returned by the list endpoint", async () => {
    const res = await api().get(`/workspaces/${ws}/invitations`).set(bearer(owner.token));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);
  });
});
