import type { RequestHandler } from "express";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { rateLimit } from "../rateLimit";
import { attackExpressions, type Sheet5e } from "@glofly/shared";
import { db } from "../db";
import { campfireCampaigns, campfireCharacters, campfireMembers, campfireScenes, campfireTokens, users } from "../db/schema";
import { redis } from "../redis";
import { actAs } from "./actAs";
import { noteDemoMilestone } from "./visits";

// 1.0.2 Try a round: one button on a demo's Campfire table plays a short round by the 5e rules.
// The visitor (Riley) is the game master; everything happens through Campfire's own API (actAs.ts)
// so the table shows the real thing: the turn order is set up and rolled, a goblin rushes Lyra
// and attacks (an attack roll against her AC, then damage the game master approves), Maya plays
// Lyra's turn and swings back, and the turn moves on. The visitor approves the damage like any
// game master would; whatever they leave waiting is theirs to approve or skip.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const roundLimiter = rateLimit("demo:round", {
  windowMs: 10 * 60 * 1000,
  limit: 10,
  keyGenerator: (_req, res) => (res.locals.user as { id: string }).id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "too_many_requests", message: "That's a lot of rounds! Give the goblins a minute." },
});
const roundHandler: RequestHandler = async (_req, res) => {
  const refused = await tryRound(res.locals.user as Who);
  if (refused) {
    res.status(409).json({ error: "refused", message: refused });
    return;
  }
  res.status(202).json({ ok: true });
};
/** POST /demo/round and POST /campfire/demo-round (after requireAuth). */
export const demoRoundRoute: RequestHandler[] = [roundLimiter, roundHandler];

type Who = { id: string; demoWorld: string | null; demoRole: string | null };

/** Starts a round at the visitor's demo table. A reason it can't, or null. */
export async function tryRound(me: Who): Promise<string | null> {
  if (!me.demoWorld || (me.demoRole !== "riley" && me.demoRole !== "sam")) return "Try a round is part of the demo.";
  const [camp] = await db
    .select({ id: campfireCampaigns.id, scene: campfireCampaigns.activeSceneId, combat: campfireCampaigns.combat })
    .from(campfireCampaigns)
    .innerJoin(campfireMembers, eq(campfireMembers.campaignId, campfireCampaigns.id))
    .where(and(eq(campfireMembers.userId, me.id), eq(campfireMembers.role, "gm")))
    .limit(1);
  if (!camp?.scene) return "Only the game master of the demo's table can start a round (that's Riley).";
  if ((await redis.set(`demo:round:${me.demoWorld}`, "1", { NX: true, EX: 45 })) !== "OK") return "A round is already going. Give it a moment.";
  noteDemoMilestone(me.demoWorld, "round");
  void playRound(me, camp.id, camp.scene, !!camp.combat).catch((err) => console.error("Try a round failed:", err));
  return null;
}

async function playRound(me: Who, campaignId: string, sceneId: string, fighting: boolean): Promise<void> {
  const [scene] = await db.select({ id: campfireScenes.id }).from(campfireScenes).where(eq(campfireScenes.id, sceneId));
  if (!scene) return;
  const tokens = await db
    .select({ id: campfireTokens.id, name: campfireTokens.name, characterId: campfireTokens.characterId })
    .from(campfireTokens)
    .where(and(eq(campfireTokens.sceneId, sceneId), isNotNull(campfireTokens.characterId)))
    .orderBy(asc(campfireTokens.name));
  const chars = tokens.length
    ? await db
        .select({ id: campfireCharacters.id, ownerId: campfireCharacters.ownerId, kind: campfireCharacters.kind, sheet: campfireCharacters.sheet })
        .from(campfireCharacters)
        .where(inArray(campfireCharacters.id, tokens.map((t) => t.characterId!)))
    : [];
  const charOf = (tokenId: string) => chars.find((c) => c.id === tokens.find((t) => t.id === tokenId)?.characterId);
  const lyra = tokens.find((t) => charOf(t.id)?.kind === "pc");
  const goblin = tokens.find((t) => charOf(t.id)?.kind === "npc");
  if (!lyra || !goblin) return;
  const lyraChar = charOf(lyra.id)!;
  const goblinChar = charOf(goblin.id)!;
  // Maya plays Lyra (her owner); only someone in this demo world.
  const [maya] = lyraChar.ownerId
    ? await db.select({ id: users.id, world: users.demoWorld }).from(users).where(eq(users.id, lyraChar.ownerId))
    : [];
  const attackFrom = (sheet: unknown) => {
    const s = sheet as Sheet5e | null;
    const a = s?.attacks?.[0];
    if (!s || !a) return null;
    const ex = attackExpressions(s, a);
    return { id: a.id, name: a.name, toHit: ex.toHit, damage: ex.damage, damageType: a.damageType, kind: a.kind };
  };
  const base = `/campfire/campaigns/${campaignId}`;
  const gm = me.id;
  // A fresh fight: end any old one, start with everyone on the map, roll initiative.
  if (fighting) await actAs(gm, "POST", `${base}/combat`, { op: "end" });
  await actAs(gm, "POST", `${base}/combat`, { op: "start" });
  await wait(900);
  await actAs(gm, "POST", `${base}/combat`, { op: "rollAll", rest: true });
  await wait(2500);
  // The goblin's turn: it attacks Lyra (the game master's monster, rolled by the server).
  const goblinAttack = attackFrom(goblinChar.sheet);
  if (goblinAttack) await actAs(gm, "POST", `${base}/attack`, { attackerTokenId: goblin.id, targetTokenId: lyra.id, attack: goblinAttack });
  await wait(3500);
  await actAs(gm, "POST", `${base}/combat`, { op: "next" });
  await wait(1500);
  // Lyra's turn: Maya swings back.
  const lyraAttack = attackFrom(lyraChar.sheet);
  if (maya?.world === me.demoWorld && lyraAttack) {
    await actAs(maya.id, "POST", `${base}/attack`, { attackerTokenId: lyra.id, targetTokenId: goblin.id, attack: lyraAttack });
  }
  await wait(3000);
  await actAs(gm, "POST", `${base}/combat`, { op: "next" });
}
