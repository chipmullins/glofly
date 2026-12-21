import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { isDemoCode, type DemoInfo } from "@glofly/shared";
import { db } from "../db";
import { demoVisits, users } from "../db/schema";
import { redis } from "../redis";

// 1.0.1: what the apps are told about a demo account (GET /account, GET /demo/me), and the
// link that opens Sam in a second window. A leaf-ish module (db and redis only) so the account
// routes can use it without pulling in the seeding code.

const joinKey = (code: string) => `demo:join:${code}`;
const codeKey = (worldId: string) => `demo:code:${worldId}`;
export const demoJoinKey = joinKey;
export const demoCodeKey = codeKey;

const webAddress = () => (process.env.WEB_ORIGIN?.trim() || "https://chat.glofly.app").replace(/\/+$/, "");

/** The code that signs in as Sam (kept as long as the world lasts). */
export async function samCodeFor(worldId: string, samId: string, expiresAt: Date | null): Promise<string> {
  const existing = await redis.get(codeKey(worldId)).catch(() => null);
  if (existing && isDemoCode(existing)) return existing;
  const code = randomBytes(24).toString("base64url");
  const ttl = expiresAt ? Math.max(60, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)) : 30 * 24 * 60 * 60;
  await redis.set(joinKey(code), JSON.stringify({ samId, worldId }), { EX: ttl });
  await redis.set(codeKey(worldId), code, { EX: ttl });
  return code;
}

/** The signed-in person's demo, or null for everyone else. */
export async function demoInfoFor(userId: string): Promise<DemoInfo | null> {
  const [u] = await db
    .select({ demo: users.demo, world: users.demoWorld, expires: users.demoExpiresAt, role: users.demoRole })
    .from(users)
    .where(eq(users.id, userId));
  if (!u?.demo || !u.world) return null;
  const who: DemoInfo["who"] = u.role === "sam" ? "sam" : "riley";
  let samLink: string | undefined;
  if (who === "riley") {
    const [sam] = await db.select({ id: users.id }).from(users).where(and(eq(users.demoWorld, u.world), eq(users.demoRole, "sam")));
    if (sam) samLink = `${webAddress()}/?demo=${await samCodeFor(u.world, sam.id, u.expires)}`;
  }
  // 1.0.2: what the visitor has tried (the Things to try card) and the world (Make your own account).
  const [visit] = await db
    .select({ milestones: demoVisits.milestones, sam: demoVisits.samJoinedAt })
    .from(demoVisits)
    .where(eq(demoVisits.worldId, u.world));
  const tried = visit ? [...visit.milestones, ...(visit.sam ? ["sam"] : [])] : [];
  return { kind: u.demo, expiresAt: u.expires?.toISOString() ?? null, who, world: u.world, tried, ...(samLink ? { samLink } : {}) };
}
