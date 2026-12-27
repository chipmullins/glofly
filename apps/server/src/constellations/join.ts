import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { constellationBans, constellations } from "../db/schema";
import type { Tx } from "../messages/routes";
import { deletionPending } from "../friends/rules";
import { lockedDown, LOCKDOWN_MESSAGE } from "../admin/lockdown";
import { frozen, FROZEN_MESSAGE } from "./perms";
import { addMember, afterJoin, ConstellationFull, TooManyConstellations } from "./members";
import { logModeration } from "./activity";
import { afterJoinSafety } from "./raid";
import { joinsPaused, JOINS_PAUSED_MESSAGE } from "./safety";

// Every way into a constellation ends here (invite links, public joins, friends' invites, Campfire
// invites), so bans, paused joins, freezes and Lockdown always count.

export async function isBanned(constellationId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: constellationBans.userId })
    .from(constellationBans)
    .where(and(eq(constellationBans.constellationId, constellationId), eq(constellationBans.userId, userId)));
  return !!row;
}

export type JoinResult = { ok: true; added: boolean } | { ok: false; status: number; error?: string; message: string };

/** Why someone can't join right now, or null. */
export async function whyCantJoin(constellationId: string, userId: string): Promise<Extract<JoinResult, { ok: false }> | null> {
  // Glofly Control: no joining a frozen constellation, or as a new account during Lockdown.
  if (await frozen(constellationId)) return { ok: false, status: 403, message: FROZEN_MESSAGE };
  if (await lockedDown(userId)) return { ok: false, status: 403, message: LOCKDOWN_MESSAGE.message };
  if (await isBanned(constellationId, userId)) return { ok: false, status: 403, message: "You can't join this constellation." };
  // Raid protection (or a moderator) paused joins.
  if (await joinsPaused(constellationId)) return { ok: false, status: 403, error: "joins_paused", message: JOINS_PAUSED_MESSAGE };
  if (await deletionPending(userId)) return { ok: false, status: 403, message: "Your account is set to be deleted." };
  return null;
}

/** Puts someone in a constellation (the caller checked they're invited). `afterAdd` runs in the same transaction. */
export async function joinConstellation(constellationId: string, userId: string, afterAdd?: (tx: Tx) => Promise<void>): Promise<JoinResult> {
  const why = await whyCantJoin(constellationId, userId);
  if (why) return why;
  try {
    const added = await db.transaction(async (tx) => {
      await tx.select({ id: constellations.id }).from(constellations).where(eq(constellations.id, constellationId)).for("update");
      const fresh = await addMember(tx, constellationId, userId);
      if (fresh && afterAdd) await afterAdd(tx);
      return fresh;
    });
    if (added) {
      await afterJoin(constellationId, userId);
      await logModeration(constellationId, userId, "joined", userId);
      await afterJoinSafety(constellationId, userId).catch((err) => console.error("Raid check failed", err));
    }
    return { ok: true, added };
  } catch (err) {
    if (err instanceof ConstellationFull) return { ok: false, status: 409, message: "This constellation is full." };
    if (err instanceof TooManyConstellations) return { ok: false, status: 409, message: "You're in a lot of constellations already. Leave one first." };
    throw err;
  }
}
