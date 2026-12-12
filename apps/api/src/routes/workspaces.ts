import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { hashInviteToken, newInviteToken } from "../auth.js";
import { PG_UNIQUE_VIOLATION, db, pgErrorCode, setWorkspace, withContext } from "../db/client.js";
import { invitations, memberships, plans, users, workspaces } from "../db/schema.js";
import { config } from "../config.js";
import { HttpError, badRequest, conflict, forbidden, gone, notFound } from "../errors.js";
import { authenticate, loadTenant, requireRole, uuidParam } from "../middleware.js";
import { sql } from "drizzle-orm";
import { getLimits, usedFromDatabase } from "../quota.js";
import { assistantRouter } from "./assistants.js";

// ------------------------------------------------------------------ top-level routes

export const workspaceCollectionRouter = Router();

const createBody = z.object({ name: z.string().trim().min(1).max(100) });

workspaceCollectionRouter.post("/workspaces", authenticate, async (req, res) => {
  const { name } = createBody.parse(req.body);
  const userId = req.userId!;
  const id = randomUUID(); // chosen here, so the RLS context can name the new workspace before it exists

  const created = await withContext({ userId, workspaceId: id }, async (tx) => {
    const [plan] = await tx.select({ id: plans.id }).from(plans).where(eq(plans.name, "free"));
    if (!plan) throw new Error("Default plan 'free' is missing; run migrations");
    const [ws] = await tx.insert(workspaces).values({ id, name, planId: plan.id }).returning();
    await tx.insert(memberships).values({ workspaceId: id, userId, role: "owner" });
    return ws!;
  });
  res.status(201).json({ workspace: { id: created.id, name: created.name, role: "owner" } });
});

workspaceCollectionRouter.get("/workspaces", authenticate, async (req, res) => {
  const userId = req.userId!;
  const mine = await withContext({ userId }, (tx) =>
    tx
      .select({ id: workspaces.id, name: workspaces.name, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(eq(memberships.userId, userId)),
  );
  res.json({ workspaces: mine });
});

const acceptBody = z.object({ token: z.string().min(20).max(200) });

workspaceCollectionRouter.post("/invitations/accept", authenticate, async (req, res) => {
  const { token } = acceptBody.parse(req.body);
  const userId = req.userId!;
  const [me] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  const inviteHash = hashInviteToken(token);

  try {
    const result = await withContext({ userId, inviteHash }, async (tx) => {
      // Visible only because the token hash matches (RLS "invitations_by_token").
      const [inv] = await tx.select().from(invitations).where(eq(invitations.tokenHash, inviteHash));
      if (!inv) throw notFound("Invitation not found");
      if (inv.status !== "pending") throw gone("This invitation is no longer valid");
      if (inv.expiresAt.getTime() < Date.now()) throw gone("This invitation has expired");
      if (inv.email.toLowerCase() !== me!.email.toLowerCase()) {
        throw forbidden("This invitation was sent to a different email address");
      }
      await setWorkspace(tx, inv.workspaceId); // verified by the token and email checks above
      await tx.insert(memberships).values({ workspaceId: inv.workspaceId, userId, role: inv.role });
      await tx.update(invitations).set({ status: "accepted" }).where(eq(invitations.id, inv.id));
      return { workspaceId: inv.workspaceId, role: inv.role };
    });
    res.json(result);
  } catch (err) {
    if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw conflict("You are already a member of this workspace");
    throw err;
  }
});

// ------------------------------------------------------------------ /workspaces/:workspaceId/*

export const workspaceRouter = Router({ mergeParams: true });
workspaceRouter.use(authenticate, loadTenant);
workspaceRouter.use("/assistants", assistantRouter);

const ctx = (req: { userId?: string; tenant?: { workspaceId: string } }) => ({
  userId: req.userId!,
  workspaceId: req.tenant!.workspaceId,
});

workspaceRouter.get("/", async (req, res) => {
  const [row] = await withContext(ctx(req), (tx) =>
    tx
      .select({
        id: workspaces.id,
        name: workspaces.name,
        plan: plans.name,
        monthlyQueryLimit: plans.monthlyQueryLimit,
        monthlyTokenLimit: plans.monthlyTokenLimit,
      })
      .from(workspaces)
      .innerJoin(plans, eq(plans.id, workspaces.planId)),
  );
  if (!row) throw notFound();
  res.json({ workspace: { ...row, role: req.tenant!.role } });
});

// ---- members

workspaceRouter.get("/members", async (req, res) => {
  const members = await withContext(ctx(req), (tx) =>
    tx
      .select({ userId: users.id, email: users.email, name: users.name, role: memberships.role })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId)),
  );
  res.json({ members });
});

const roleBody = z.object({ role: z.enum(["admin", "member"]) });

workspaceRouter.patch("/members/:userId", requireRole("owner"), async (req, res) => {
  const targetId = uuidParam(req, "userId");
  const { role } = roleBody.parse(req.body);
  const updated = await withContext(ctx(req), async (tx) => {
    const [target] = await tx.select().from(memberships).where(eq(memberships.userId, targetId));
    if (!target) throw notFound("Member not found");
    if (target.role === "owner") throw badRequest("The owner's role cannot be changed");
    const [row] = await tx
      .update(memberships)
      .set({ role })
      .where(eq(memberships.userId, targetId))
      .returning({ userId: memberships.userId, role: memberships.role });
    return row!;
  });
  res.json({ member: updated });
});

workspaceRouter.delete("/members/:userId", async (req, res) => {
  const targetId = uuidParam(req, "userId");
  const actorId = req.userId!;
  const actorRole = req.tenant!.role;
  await withContext(ctx(req), async (tx) => {
    const [target] = await tx.select().from(memberships).where(eq(memberships.userId, targetId));
    if (!target) throw notFound("Member not found");
    if (target.role === "owner") throw badRequest("The owner cannot be removed");
    const self = targetId === actorId;
    // members may only leave; admins may remove members; the owner may remove anyone but themselves
    const allowed = self || actorRole === "owner" || (actorRole === "admin" && target.role === "member");
    if (!allowed) throw forbidden();
    await tx.delete(memberships).where(eq(memberships.userId, targetId));
  });
  res.status(204).end();
});

// ---- invitations (admin and owner)

const inviteBody = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: z.enum(["admin", "member"]).default("member"),
});

workspaceRouter.post("/invitations", requireRole("owner", "admin"), async (req, res) => {
  const { email, role } = inviteBody.parse(req.body);
  if (role === "admin" && req.tenant!.role !== "owner") {
    throw forbidden("Only the owner can invite an admin");
  }
  const token = newInviteToken();
  const expiresAt = new Date(Date.now() + config.INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);

  const invitation = await withContext(ctx(req), async (tx) => {
    const [row] = await tx
      .insert(invitations)
      .values({
        workspaceId: req.tenant!.workspaceId,
        email,
        role,
        tokenHash: hashInviteToken(token),
        expiresAt,
        invitedBy: req.userId!,
      })
      .returning({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt });
    return row!;
  });
  // Email delivery comes later; for now the one-time token is returned to the inviter.
  res.status(201).json({ invitation, token });
});

workspaceRouter.get("/invitations", requireRole("owner", "admin"), async (req, res) => {
  const rows = await withContext(ctx(req), (tx) =>
    tx
      .select({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        status: invitations.status,
        expiresAt: invitations.expiresAt,
      })
      .from(invitations),
  );
  res.json({ invitations: rows });
});

workspaceRouter.delete("/invitations/:invitationId", requireRole("owner", "admin"), async (req, res) => {
  const id = uuidParam(req, "invitationId");
  const revoked = await withContext(ctx(req), (tx) =>
    tx
      .update(invitations)
      .set({ status: "revoked" })
      .where(and(eq(invitations.id, id), eq(invitations.status, "pending")))
      .returning({ id: invitations.id }),
  );
  if (revoked.length === 0) throw new HttpError(404, "not_found", "Pending invitation not found");
  res.status(204).end();
});

// ------------------------------------------------------------------ usage

/** This month's usage against the plan, plus the last 30 days per day. Any member can read it. */
workspaceRouter.get("/usage", async (req, res) => {
  const workspaceId = req.tenant!.workspaceId;
  const [limits, used, days, byAssistant] = await Promise.all([
    getLimits(workspaceId),
    usedFromDatabase(workspaceId),
    withContext(ctx(req), (tx) =>
      tx.execute(sql`
        select to_char(date_trunc('day', created_at at time zone 'UTC'), 'YYYY-MM-DD') as day,
               count(*)::int as queries,
               count(*) filter (where answered)::int as answered,
               coalesce(sum(prompt_tokens + completion_tokens), 0)::int as tokens
          from usage_events
         where created_at >= now() - interval '30 days'
         group by 1 order by 1`),
    ),
    withContext(ctx(req), (tx) =>
      tx.execute(sql`
        select assistant_id as "assistantId", count(*)::int as queries, count(*) filter (where answered)::int as answered
          from usage_events where created_at >= date_trunc('month', now() at time zone 'UTC') group by 1 order by 2 desc`),
    ),
  ]);
  res.json({
    plan: limits.planName,
    month: { queries: used.queries, tokens: used.tokens },
    limits: { queries: limits.queries, tokens: limits.tokens },
    daily: days.rows,
    byAssistant: byAssistant.rows,
  });
});
