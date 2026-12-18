import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import { db } from "../db";
import { constellations, users } from "../db/schema";
import { redis } from "../redis";
import { deleteConstellation } from "../constellations/routes";
import { purgeDeletedAccounts } from "../account/deletion";
import { demoCodeKey, demoJoinKey } from "./info";

// 1.0.1: demo worlds are deleted, with everything in them, once their 24 hours are up (an hourly
// sweep from index.ts). Their constellations go first (with their nebulas, emoji, the Campfire
// table's home: campfire/routes.ts sweepDeletedCampaigns removes the table), then each account
// the same way Control's "Delete now" does (purgeDeletedAccounts: chats, photos, files).
// The App Store reviewer's world never expires (demo/reviewer.ts resets it instead).

export async function removeDemoWorld(worldId: string): Promise<void> {
  const people = await db.select({ id: users.id }).from(users).where(eq(users.demoWorld, worldId));
  const ids = people.map((p) => p.id);
  if (ids.length) {
    const owned = await db.select({ id: constellations.id }).from(constellations).where(inArray(constellations.ownerId, ids));
    for (const c of owned) await deleteConstellation(c.id);
  }
  for (const p of people) {
    await db.update(users).set({ deleteAfter: new Date(Date.now() - 1000) }).where(eq(users.id, p.id));
    await purgeDeletedAccounts(p.id);
  }
  const code = await redis.get(demoCodeKey(worldId)).catch(() => null);
  if (code) await redis.del([demoCodeKey(worldId), demoJoinKey(code)]).catch(() => undefined);
}

export async function sweepDemoWorlds(): Promise<void> {
  const due = await db
    .selectDistinct({ world: users.demoWorld })
    .from(users)
    .where(and(eq(users.demo, "visitor"), isNotNull(users.demoWorld), lt(users.demoExpiresAt, new Date())))
    .limit(200);
  for (const w of due) {
    try {
      await removeDemoWorld(w.world!);
    } catch (err) {
      console.error("Couldn't remove a demo world:", err);
    }
  }
  if (due.length) console.log(`Removed ${due.length} demo world${due.length === 1 ? "" : "s"}.`);
}
