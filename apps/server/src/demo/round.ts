import type { RequestHandler } from "express";
import { and, eq } from "drizzle-orm";
import { attackExpressions, type DemoSceneStep, type Sheet5e } from "@glofly/shared";
import { rateLimit } from "../rateLimit";
import { db } from "../db";
import { campfireCampaigns, campfireCharacters, campfireMembers, campfirePending, campfireTokens } from "../db/schema";
import { notePresence, presentAt, sendCampfireLight } from "../campfire/live";
import { campaignRow } from "../campfire/perms";
import { broadcast } from "../campfire/state";
import { redis } from "../redis";
import { actAs } from "./actAs";
import { CRYPT_DOOR, DOOR_ROWS, resetCrypt, SQ, WALL_X, type Cast, type Role } from "./crypt";
import { noteDemoMilestone } from "./visits";
import { loadWorld } from "./where";

// 1.1 the demo's Campfire scene (crypt.ts has the map). Things to try → Take me there opens the
// table and this plays, about a minute: first the map exactly as Maya's app gets it, walking up to
// a door in the dark; the door opens and two skeletons come into the torchlight; then the game
// master's view of the same moment, and a real fight by the 5e rules. Everybody acts through
// Campfire's own API (actAs.ts), so every rule, roll and filter is the real one and no die is
// fixed: whoever's turn it is moves and attacks, until a skeleton falls. The visitor is the game
// master and approves the damage; if they'd rather watch, it goes on by itself after a while.
// Short captions (campfire:demo) say what's going on, and what the server is doing about it.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const roundLimiter = rateLimit("demo:round", {
  windowMs: 10 * 60 * 1000,
  limit: 10,
  keyGenerator: (_req, res) => (res.locals.user as { id: string }).id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "too_many_requests", message: "That's a lot of rounds! Give the skeletons a minute." },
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
const lockKey = (world: string) => `demo:round:${world}`;

/** The demo table this visitor runs (Riley's). */
export async function demoCampaign(userId: string): Promise<{ id: string; home: string | null; name: string } | null> {
  const [camp] = await db
    .select({ id: campfireCampaigns.id, home: campfireCampaigns.homeConversationId, name: campfireCampaigns.name })
    .from(campfireCampaigns)
    .innerJoin(campfireMembers, eq(campfireMembers.campaignId, campfireCampaigns.id))
    .where(and(eq(campfireMembers.userId, userId), eq(campfireMembers.role, "gm")))
    .orderBy(campfireCampaigns.createdAt)
    .limit(1);
  return camp ?? null;
}

/** Starts the scene at the visitor's demo table. A reason it can't, or null. */
export async function tryRound(me: Who): Promise<string | null> {
  if (!me.demoWorld || (me.demoRole !== "riley" && me.demoRole !== "sam")) return "This scene is part of the demo.";
  const camp = await demoCampaign(me.id);
  const world = await loadWorld(me.demoWorld);
  const maya = world?.people.get("maya");
  const jordan = world?.people.get("jordan");
  if (!camp || !maya || !jordan) return "Only the game master of the demo's table can start this (that's Riley).";
  if ((await redis.set(lockKey(me.demoWorld), "1", { NX: true, EX: 150 })) !== "OK") return "The scene is already playing.";
  noteDemoMilestone(me.demoWorld, "round");
  // They asked from the table, so they're at it (their app's own first "I'm here" may still be on its way).
  notePresence(camp.id, me.id, "gm");
  void playScene(me.id, camp.id, maya, jordan)
    .catch((err) => console.error("The demo's Campfire scene failed:", err))
    .finally(() => void redis.del(lockKey(me.demoWorld!)).catch(() => undefined));
  return null;
}

/** The visitor left the table: no use playing on. */
class Gone extends Error {}

async function playScene(gm: string, campaignId: string, maya: string, jordan: string): Promise<void> {
  try {
    await play(gm, campaignId, maya, jordan);
  } catch (err) {
    if (!(err instanceof Gone)) throw err;
  }
}

async function play(gm: string, campaignId: string, maya: string, jordan: string): Promise<void> {
  const ready = await resetCrypt(campaignId, gm, { maya, jordan });
  if (!ready) return;
  const { sceneId, cast } = ready;
  const base = `/campfire/campaigns/${campaignId}`;
  // Maya and Jordan are at the table too.
  const here = () => Promise.all([maya, jordan].map((id) => actAs(id, "POST", `${base}/presence`, {})));
  const say = (step: DemoSceneStep) => {
    if (!presentAt(campaignId).includes(gm)) throw new Gone();
    sendCampfireLight(gm, campaignId, "campfire:demo", { step }, { event: "campfire:presence", payload: { present: presentAt(campaignId) } });
  };
  const move = (who: string, role: Role, to: readonly [number, number], path?: [number, number][]) =>
    actAs(who, "PATCH", `/campfire/tokens/${cast[role].token}`, { x: to[0] * SQ, y: to[1] * SQ, ...(path?.length ? { path: path.map(([x, y]) => [Math.round(x * SQ), Math.round(y * SQ)]) } : {}) });

  await here();
  const campaign = await campaignRow(campaignId);
  if (campaign) await broadcast(campaign, "campfire:state", () => ({ reason: "scene" }));
  await wait(1200);

  // ── Maya's screen ──
  say({ view: "player", as: maya, title: "This is Maya’s screen", text: "She plays Lyra, who carries the only torch. She sees what Lyra sees, and nothing else.", tech: "Walls, light and sight are worked out on the server for each player." });
  await wait(4200);
  await move(jordan, "bram", [8, 6]);
  await wait(450);
  await move(maya, "lyra", [6, 7]);
  await wait(450);
  await move(maya, "pip", [5, 6]);
  await wait(1700);
  await move(jordan, "bram", [10, 6]);
  await wait(450);
  await move(maya, "lyra", [9, 7]);
  await wait(450);
  await move(maya, "pip", [8, 5]);
  await wait(1800);
  await actAs(jordan, "POST", `/campfire/scenes/${sceneId}/doors/${CRYPT_DOOR}`, { state: "open" });
  say({ view: "player", as: maya, title: "The door opens", text: "A cold light at the far end, and a lot of dark in between.", tech: "The floor past the door reached her app just now, not before." });
  await wait(4500);
  await move(gm, "skeleton1", [15, 6]);
  await wait(900);
  await move(gm, "skeleton2", [16, 7]);
  say({ view: "player", as: maya, title: "Something was in there", text: "Two skeletons step into the torchlight.", tech: "They weren’t hidden on her screen. The server hadn’t sent them, so there was nothing to peek at." });
  await wait(6000);

  // ── The game master's ──
  say({ view: "gm", title: "Same moment, your screen", text: "You’re the game master, so you get all of it: every creature, every wall, even your private note by the chest.", tech: "One table, one live connection each, a different answer per person." });
  await wait(5000);
  await here();
  await actAs(gm, "POST", `${base}/combat`, { op: "start", tokenIds: Object.values(cast).filter((c) => c !== cast.pip).map((c) => c.token) });
  await wait(700);
  for (const [who, role] of [[maya, "lyra"], [jordan, "bram"]] as const) await actAs(who, "POST", `${base}/combat`, { op: "roll", tokenId: cast[role].token });
  await actAs(gm, "POST", `${base}/combat`, { op: "rollAll", rest: true });
  say({ view: "gm", title: "Roll for initiative", text: "When a hit lands, its damage waits for you: press Apply.", tech: "Dice are rolled on the server, so nobody’s app can cheat." });
  await wait(3200);
  await fight(gm, campaignId, cast, { maya, jordan }, say, move);
}

/** Each turn, whoever's up closes in and attacks, until a skeleton falls (or two rounds have gone). */
async function fight(
  gm: string,
  campaignId: string,
  cast: Cast,
  players: { maya: string; jordan: string },
  say: (s: DemoSceneStep) => void,
  move: (who: string, role: Role, to: readonly [number, number], path?: [number, number][]) => Promise<unknown>,
): Promise<void> {
  const base = `/campfire/campaigns/${campaignId}`;
  const roleOf = (tokenId: string) => (Object.keys(cast) as Role[]).find((r) => cast[r].token === tokenId);
  const bones = (r: Role) => r === "skeleton1" || r === "skeleton2";
  for (let turn = 0; turn < 9; turn++) {
    const combat = (await campaignRow(campaignId))?.combat;
    const up = combat && roleOf(combat.entries[combat.turn]?.tokenId ?? "");
    // The visitor ended the fight, or changed who's in it: it's theirs now.
    if (!combat || !up) return;
    const all = await state(cast);
    const foes = (Object.keys(cast) as Role[]).filter((r) => r !== "pip" && bones(r) !== bones(up) && all[r] && all[r]!.hp > 0);
    const me = all[up];
    if (me && me.hp > 0 && foes.length) {
      const far = (r: Role) => Math.hypot(all[r]!.x - me.x, all[r]!.y - me.y);
      const target = foes.sort((a, b) => far(a) - far(b))[0];
      const who = up === "lyra" ? players.maya : up === "bram" ? players.jordan : gm;
      const ranged = up === "lyra";
      if (!ranged && far(target) > 1.5) {
        const step = beside(me, all[target]!, Object.values(all).filter((x) => x !== undefined), up === "bram" || bones(up) ? 6 : 5);
        if (step) {
          await move(who, up, step.to, step.path);
          await wait(1100);
          Object.assign(me, { x: step.to[0], y: step.to[1] });
        }
      }
      const attack = attackOf(me.sheet, ranged ? "ranged" : "melee");
      const close = far(target) <= 1.5;
      if (attack && (ranged || close)) {
        const r = await actAs(who, "POST", `${base}/attack`, { attackerTokenId: cast[up].token, targetTokenId: cast[target].token, attack });
        const hit = r.json?.hit === true;
        if (hit) {
          await wait(500);
          say({ view: "gm", title: cap(`${label(up)} hits ${label(target)}`), text: "Press Apply to let the damage through. You could change it, or skip it.", tech: "It’s saved as pending until a game master decides. Two pressing at once only count once." });
          await approved(gm, campaignId, 9000);
        } else if (r.ok) {
          say({ view: "gm", title: cap(`${label(up)} misses ${label(target)}`), text: "These rolls are real, so nobody knows how this ends.", tech: "Dice use the server’s cryptographic randomness." });
          await wait(2600);
        }
      }
      const left = await state(cast);
      if (bones(target) && (left[target]?.hp ?? 0) <= 0) {
        await wait(900);
        say({ view: "gm", done: true, title: cap(`${label(target)} falls`), text: "The other one is yours. Drag it, attack with it, or look through Lyra’s eyes again.", tech: "Everything you do here is the real product, saved to Postgres and pushed live." });
        return;
      }
    }
    await wait(900);
    await actAs(gm, "POST", `${base}/combat`, { op: "next" });
    await wait(1200);
  }
  say({ view: "gm", done: true, title: "Your turn", text: "The skeletons are yours. Drag one, attack with it, or look through Lyra’s eyes again.", tech: "Everything you do here is the real product, saved to Postgres and pushed live." });
}

const label = (r: Role): string => ({ lyra: "Lyra", bram: "Bram", pip: "Pip", skeleton1: "the first skeleton", skeleton2: "the second skeleton" })[r];
const cap = (s: string): string => s.replace(/^./, (c) => c.toUpperCase());

type Standing = { x: number; y: number; hp: number; sheet: Sheet5e };
/** Where everyone is (in squares) and how they're doing. */
async function state(cast: Cast): Promise<Partial<Record<Role, Standing>>> {
  const out: Partial<Record<Role, Standing>> = {};
  for (const role of Object.keys(cast) as Role[]) {
    const [row] = await db
      .select({ x: campfireTokens.x, y: campfireTokens.y, sheet: campfireCharacters.sheet })
      .from(campfireTokens)
      .innerJoin(campfireCharacters, eq(campfireCharacters.id, campfireTokens.characterId))
      .where(eq(campfireTokens.id, cast[role].token));
    if (row) out[role] = { x: Math.round(row.x / SQ), y: Math.round(row.y / SQ), hp: (row.sheet as Sheet5e).hp.current, sheet: row.sheet as Sheet5e };
  }
  return out;
}

const floor = (x: number, y: number) => (x < WALL_X ? x >= 1 && y >= 3 && y < 11 : x < 25 && y >= 1 && y < 13);
const inHall = (x: number) => x < WALL_X;

/** The free square next to someone that's the shortest way off, through the door if it's between them. Exported for tests. */
export function beside(me: { x: number; y: number }, them: { x: number; y: number }, taken: { x: number; y: number }[], squares: number): { to: [number, number]; path: [number, number][] } | null {
  let best: { to: [number, number]; path: [number, number][]; far: number } | null = null;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const [x, y] = [them.x + dx, them.y + dy];
      if ((!dx && !dy) || !floor(x, y) || taken.some((t) => t !== me && t.x === x && t.y === y)) continue;
      // Beside each other through a wall doesn't count: both sides of it only meet at the door.
      if (inHall(x) !== inHall(them.x) && !(isDoorRow(y) && isDoorRow(them.y))) continue;
      const crossing = inHall(me.x) !== inHall(x);
      const row = Math.min(DOOR_ROWS[1], Math.max(DOOR_ROWS[0], y));
      const via: [number, number][] = crossing ? (inHall(me.x) ? [[WALL_X - 1, row], [WALL_X, row]] : [[WALL_X, row], [WALL_X - 1, row]]) : [];
      const stops: [number, number][] = [[me.x, me.y], ...via, [x, y]];
      let far = 0;
      for (let i = 1; i < stops.length; i++) far += Math.max(Math.abs(stops[i][0] - stops[i - 1][0]), Math.abs(stops[i][1] - stops[i - 1][1]));
      if (far <= squares && (!best || far < best.far)) best = { to: [x, y], path: via.map(([a, b]) => [a + 0.5, b + 0.5]), far };
    }
  return best && { to: best.to, path: best.path };
}
const isDoorRow = (y: number) => y >= DOOR_ROWS[0] && y <= DOOR_ROWS[1];

function attackOf(sheet: Sheet5e, kind: "melee" | "ranged") {
  const a = sheet.attacks.find((x) => x.kind === kind);
  if (!a) return null;
  const ex = attackExpressions(sheet, a);
  return { id: a.id, name: a.name, toHit: ex.toHit, damage: ex.damage, damageType: a.damageType, kind: a.kind };
}

/** Waits for the visitor to deal with the damage; after a while it goes through by itself. */
async function approved(gm: string, campaignId: string, ms: number): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    const waiting = await db.select({ id: campfirePending.id }).from(campfirePending).where(eq(campfirePending.campaignId, campaignId));
    if (!waiting.length) return;
    if (Date.now() > until) {
      for (const p of waiting) await actAs(gm, "POST", `/campfire/pending/${p.id}/apply`, {});
      return;
    }
    await wait(400);
  }
}
