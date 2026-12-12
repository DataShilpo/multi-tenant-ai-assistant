import { eq, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { DUMMY_HASH, hashPassword, signToken, verifyPassword } from "../auth.js";
import { PG_UNIQUE_VIOLATION, db, pgErrorCode, withContext } from "../db/client.js";
import { memberships, users, workspaces } from "../db/schema.js";
import { conflict, unauthorized } from "../errors.js";
import { authenticate } from "../middleware.js";

export const authRouter = Router();

const email = z.string().trim().toLowerCase().email().max(254);

const registerBody = z.object({
  email,
  // bcrypt only uses the first 72 bytes, so longer passwords are rejected instead of silently cut
  password: z.string().min(8).max(72),
  name: z.string().trim().max(100).default(""),
});

const loginBody = z.object({ email, password: z.string().min(1).max(72) });

authRouter.post("/auth/register", async (req, res) => {
  const body = registerBody.parse(req.body);
  const passwordHash = await hashPassword(body.password);
  try {
    const [user] = await db
      .insert(users)
      .values({ email: body.email, name: body.name, passwordHash })
      .returning({ id: users.id, email: users.email, name: users.name });
    res.status(201).json({ user, token: signToken(user!.id) });
  } catch (err) {
    if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw conflict("An account with this email already exists");
    throw err;
  }
});

authRouter.post("/auth/login", async (req, res) => {
  const body = loginBody.parse(req.body);
  const [user] = await db
    .select()
    .from(users)
    .where(eq(sql`lower(${users.email})`, body.email));
  const ok = await verifyPassword(body.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok || user.status !== "active") throw unauthorized("Invalid email or password");
  res.json({ user: { id: user.id, email: user.email, name: user.name }, token: signToken(user.id) });
});

authRouter.get("/me", authenticate, async (req, res) => {
  const userId = req.userId!;
  const [user] = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, userId));
  const mine = await withContext({ userId }, (tx) =>
    tx
      .select({ id: workspaces.id, name: workspaces.name, role: memberships.role })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(eq(memberships.userId, userId)),
  );
  res.json({ user, workspaces: mine });
});
