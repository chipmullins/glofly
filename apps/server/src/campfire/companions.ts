import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  blankSheet,
  boxFeet,
  CAMPFIRE_LIMITS,
  canReact,
  COMPANIONS_EACH,
  initiativeBonus,
  isFamiliar,
  leavesReach,
  meleeAttacks,
  normalizeGrid,
  normalizeSheet,
  OPPORTUNITY_MS,
  reachOf,
  rulesOf,
  sizeCells,
  tokenCenter,
  withBonus,
  type CombatEntry,
  type HomebrewMonster,
  type Opportunity,
  type Point,
  type Sheet5e,
  type SummonRule,
  type TokenBar,
} from "@glofly/shared";
import { db } from "../db";
import { campfireCampaigns, campfireCharacters, campfireHomebrew, campfireMembers, campfireScenes, campfireTokens, users } from "../db/schema";
import { presentAt, sendCampfireLight } from "./live";
import { campaignRow, inHome, settingsOf, tableFor, type CampaignRow, type Table } from "./perms";
import { bad, cleanText, firstIssue, idParam, limiter, notFound, recordRoll, tableOr } from "./http";
import { PAUSED, pausedFor, setReaction } from "./roundB";
import { runAttack, serverRoll, sheetOf, sortEntries, visibilityFor } from "./play";
import { broadcast, charactersInfo, emitCharacter, emitCombat, emitToken, sceneRow, tokensOf, tokensWithScenes } from "./state";
import { characterOut, controls, shownName, tokenOut, tokenVisible, type CharacterInfo, type CharacterRow, type SceneRow, type TokenRow } from "./view";
import { gmsOf, linesOn, visionOf } from "./vision";
import { isSrdSlug, monsterBySlug, searchMonsters } from "./srd";

// Campfire 1.1: who's at the table, creatures players run beside their characters, and
// opportunity attacks.
//
//   GET    /campfire/campaigns/:id/people                    (GM) who's here and who was removed
//   GET    /campfire/campaigns/:id/companions/choices?q=     what this person may bring in
//   POST   /campfire/campaigns/:id/companions                { characterId, slug | homebrewId, name? }
//   DELETE /campfire/companions/:characterId                 sends it away (whoever runs it, or a GM)
//   POST   /campfire/campaigns/:id/companions/hand           { tokenId, userId | null } (GM) lets a player run it
//   POST   /campfire/homebrew/:id/stat-block                 { slug? | characterId? } (GM) a homebrew monster's stat block
//   POST   /campfire/campaigns/:id/opportunity/:oppId        { attackId, advantage? } | { pass: true }
//   live:  campfire:opportunity { opportunity }              only to whoever runs the creature that may attack

export const companionRouter = Router();
const changeLimiter = limiter("campfire:companions", 60, 60 * 1000, "That's a lot of changes. Wait a moment and try again.");
const readLimiter = limiter("campfire:companions:read", 120, 60 * 1000, "That's a lot at once. Wait a moment and try again.");

// ───────────── People at this table ─────────────

companionRouter.get("/campaigns/:id/people", readLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { gm: true });
  if (!t) return;
  const rows = await db
    .select({ userId: campfireMembers.userId, role: campfireMembers.role, removedAt: campfireMembers.removedAt, removedBy: campfireMembers.removedBy, username: users.username, displayName: users.displayName, avatarVersion: users.avatarVersion })
    .from(campfireMembers)
    .innerJoin(users, eq(users.id, campfireMembers.userId))
    .where(eq(campfireMembers.campaignId, t.campaign.id))
    .orderBy(asc(campfireMembers.joinedAt));
  const pcs = await db
    .select({ ownerId: campfireCharacters.ownerId, name: campfireCharacters.name })
    .from(campfireCharacters)
    .where(and(eq(campfireCharacters.campaignId, t.campaign.id), eq(campfireCharacters.kind, "pc"), isNotNull(campfireCharacters.ownerId)))
    .orderBy(asc(campfireCharacters.createdAt));
  const removers = [...new Set(rows.flatMap((r) => (r.removedBy ? [r.removedBy] : [])))];
  const names = new Map(removers.length ? (await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, removers))).map((u) => [u.id, u.name]) : []);
  const here = new Set(presentAt(t.campaign.id));
  // Still in the group or nebula: only they can be let back in (the others just aren't listed).
  const inPlace = new Set(await inHome(t.campaign, rows.map((r) => r.userId)));
  const people = [];
  const removed = [];
  for (const r of rows) {
    if (!inPlace.has(r.userId)) continue;
    const who = {
      user: { id: r.userId, username: r.username, displayName: r.displayName, avatarVersion: r.avatarVersion },
      characters: pcs.filter((c) => c.ownerId === r.userId).map((c) => c.name),
    };
    const table = await tableFor(t.campaign, r.userId);
    if (table) people.push({ ...who, role: table.role, here: here.has(r.userId), removable: !table.gm });
    else if (r.removedAt) removed.push({ ...who, removedAt: r.removedAt.toISOString(), removedBy: r.removedBy ? (names.get(r.removedBy) ?? null) : null });
  }
  res.json({ people, removed });
});

// ───────────── Stat blocks from anywhere (the compendium, homebrew) ─────────────

export type Block = { name: string; sheet: Sheet5e; srdMonster: string | null; portraitFileId: string | null; type: string; cr: number };

/** A creature's stat block, fresh (full HP, no conditions), or null when it isn't there. */
export async function statBlock(campaign: CampaignRow, from: { slug?: string; homebrewId?: string }, opts: { sharedOnly?: boolean } = {}): Promise<Block | null> {
  if (from.slug) {
    const m = monsterBySlug(from.slug, rulesOf(campaign.settings as { rules?: unknown }));
    return m ? { name: m.name, sheet: m.sheet, srdMonster: m.slug, portraitFileId: null, type: m.type, cr: m.cr } : null;
  }
  if (!from.homebrewId) return null;
  const [hb] = await db.select().from(campfireHomebrew).where(and(eq(campfireHomebrew.id, from.homebrewId), eq(campfireHomebrew.campaignId, campaign.id), eq(campfireHomebrew.kind, "monster")));
  if (!hb || (opts.sharedOnly && !hb.shared)) return null;
  const d = hb.data as HomebrewMonster;
  const [ch] = d.characterId ? await db.select().from(campfireCharacters).where(and(eq(campfireCharacters.id, d.characterId), eq(campfireCharacters.campaignId, campaign.id))) : [];
  const sheet = normalizeSheet(ch?.sheet ?? blankSheet());
  sheet.hp = { ...sheet.hp, current: sheet.hp.max, temp: 0 };
  sheet.conditions = [];
  sheet.concentration = null;
  sheet.monster ??= { cr: d.cr, xp: 0, type: d.type, alignment: "", senses: "", languages: "", traits: [], actions: [], legendary: [], reactions: [], conditionImmunities: [] };
  return { name: hb.name, sheet, srdMonster: ch?.srdMonster ?? null, portraitFileId: ch?.portraitFileId ?? null, type: d.type, cr: d.cr };
}

companionRouter.post("/homebrew/:id/stat-block", changeLimiter, async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const [hb] = id.success ? await db.select().from(campfireHomebrew).where(and(eq(campfireHomebrew.id, id.data), eq(campfireHomebrew.kind, "monster"))) : [];
  if (!hb) return notFound(res);
  const t = await tableOr(res, hb.campaignId, { gm: true });
  if (!t) return;
  const parsed = z.object({ slug: z.string().refine(isSrdSlug).optional(), characterId: z.uuid().optional() }).strict().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  let characterId = parsed.data.characterId;
  const data = hb.data as HomebrewMonster;
  if (characterId) {
    const [ch] = await db.select({ id: campfireCharacters.id }).from(campfireCharacters).where(and(eq(campfireCharacters.id, characterId), eq(campfireCharacters.campaignId, t.campaign.id), eq(campfireCharacters.kind, "npc")));
    if (!ch) return bad(res, "That stat block isn't in this campaign.");
  } else {
    const base = parsed.data.slug ? await statBlock(t.campaign, { slug: parsed.data.slug }) : await statBlock(t.campaign, { homebrewId: hb.id });
    if (!base) return bad(res, "That monster isn't in the compendium.");
    const sheet = base.sheet;
    if (sheet.monster) sheet.monster = { ...sheet.monster, cr: data.cr || base.cr, type: data.type || base.type };
    const row = await addCharacter(t.campaign, { ownerId: null, kind: "npc", name: hb.name, sheet, srdMonster: null });
    if (!row) return bad(res, TOO_MANY, 409);
    characterId = row.id;
    await emitCharacter(t.campaign, row.id);
  }
  await db.update(campfireHomebrew).set({ data: { ...data, characterId }, updatedAt: new Date() }).where(eq(campfireHomebrew.id, hb.id));
  res.json({ characterId });
});

const TOO_MANY = `A campaign can have up to ${CAMPFIRE_LIMITS.characters} characters.`;
type NewCharacter = typeof campfireCharacters.$inferInsert;
async function addCharacter(campaign: CampaignRow, values: Omit<NewCharacter, "campaignId">, mayAdd?: (tx: Pick<typeof db, "select">) => Promise<boolean>): Promise<CharacterRow | null> {
  return db.transaction(async (tx) => {
    await tx.select({ id: campfireCampaigns.id }).from(campfireCampaigns).where(eq(campfireCampaigns.id, campaign.id)).for("update");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(campfireCharacters).where(eq(campfireCharacters.campaignId, campaign.id));
    if (n >= CAMPFIRE_LIMITS.characters || (mayAdd && !(await mayAdd(tx)))) return null;
    const [row] = await tx.insert(campfireCharacters).values({ ...values, campaignId: campaign.id }).returning();
    return row;
  });
}

// ───────────── Familiars and summons ─────────────

const summonRule = (campaign: CampaignRow): SummonRule => settingsOf(campaign.settings).summons ?? "familiars";
const ONLY_GM = "In this campaign the game master brings creatures in. Ask them.";

companionRouter.get("/campaigns/:id/companions/choices", readLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id);
  if (!t) return;
  const rule = t.gm ? "any" : summonRule(t.campaign);
  if (rule === "gm") return res.json({ rule, monsters: [], homebrew: [] });
  const q = typeof req.query.q === "string" ? req.query.q.slice(0, 60) : "";
  const rules = rulesOf(t.campaign.settings as { rules?: unknown });
  const monsters = rule === "familiars" ? searchMonsters(q, 1000, rules).filter(isFamiliar) : searchMonsters(q, 50, rules);
  const brew = rule === "any" ? await db.select().from(campfireHomebrew).where(and(eq(campfireHomebrew.campaignId, t.campaign.id), eq(campfireHomebrew.kind, "monster"), ...(t.gm ? [] : [eq(campfireHomebrew.shared, true)]))).orderBy(asc(campfireHomebrew.name)) : [];
  const has = q.trim().toLowerCase();
  res.json({ rule, monsters, homebrew: brew.filter((h) => h.name.toLowerCase().includes(has)).map((h) => ({ id: h.id, name: h.name, cr: (h.data as HomebrewMonster).cr, type: (h.data as HomebrewMonster).type })) });
});

/** The free spot nearest a creature that it could step to (its own spot when there's none). */
function spotBeside(campaign: CampaignRow, scene: SceneRow, who: TokenRow, cells: number, taken: readonly TokenRow[]): { x: number; y: number } {
  const g = normalizeGrid(scene.grid);
  const s = g.size;
  const from = tokenCenter(who, g);
  const spots: { x: number; y: number; far: number }[] = [];
  for (let dy = -cells - 3; dy <= who.h + 3; dy++)
    for (let dx = -cells - 3; dx <= who.w + 3; dx++) {
      const x = who.x + dx * s;
      const y = who.y + dy * s;
      if (x < 0 || y < 0 || x + cells * s > scene.widthPx || y + cells * s > scene.heightPx) continue;
      const c = tokenCenter({ x, y, w: cells, h: cells }, g);
      spots.push({ x, y, far: Math.hypot(c[0] - from[0], c[1] - from[1]) });
    }
  spots.sort((a, b) => a.far - b.far);
  const free = (p: { x: number; y: number }) => !taken.some((k) => k.layer !== "map" && p.x < k.x + k.w * s - 2 && p.x + cells * s > k.x + 2 && p.y < k.y + k.h * s - 2 && p.y + cells * s > k.y + 2);
  const lines = linesOn(campaign, scene);
  const found = lines.counted(() => spots.find((p) => free(p) && lines.open(from, tokenCenter({ x: p.x, y: p.y, w: cells, h: cells }, g))));
  return found ? { x: found.x, y: found.y } : { x: who.x, y: who.y };
}

companionRouter.post("/campaigns/:id/companions", changeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { write: true, play: true });
  if (!t) return;
  const parsed = z
    .object({ characterId: z.uuid(), slug: z.string().refine(isSrdSlug, "Pick a creature.").optional(), homebrewId: z.uuid().optional(), name: cleanText(CAMPFIRE_LIMITS.characterName, "The name").optional() })
    .strict()
    .safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const d = parsed.data;
  const [pc] = await db.select().from(campfireCharacters).where(and(eq(campfireCharacters.id, d.characterId), eq(campfireCharacters.campaignId, t.campaign.id)));
  if (!pc || pc.kind !== "pc" || (!t.gm && pc.ownerId !== t.userId)) return bad(res, "Pick one of your characters.", 403);
  const rule = t.gm ? "any" : summonRule(t.campaign);
  if (rule === "gm") return bad(res, ONLY_GM, 403);
  if (rule === "familiars" && (d.homebrewId || !d.slug || !(await familiarSlug(t.campaign, d.slug)))) return bad(res, "Players can bring in familiars here. Ask your game master for anything else.", 403);
  const block = await statBlock(t.campaign, d.homebrewId ? { homebrewId: d.homebrewId } : { slug: d.slug }, { sharedOnly: !t.gm });
  if (!block) return bad(res, "Pick a creature.");
  const scene = t.campaign.activeSceneId ? await sceneRow(t.campaign.activeSceneId) : null;
  const here = scene ? await tokensOf(scene.id) : [];
  const master = here.find((k) => k.characterId === pc.id && k.layer !== "gm");
  if (!scene || !master) return bad(res, `${pc.name} isn't on the map yet.`, 409);
  if (here.length >= CAMPFIRE_LIMITS.tokensPerScene) return bad(res, `A scene can have up to ${CAMPFIRE_LIMITS.tokensPerScene} tokens.`, 409);
  // Where a player's lands says nothing about creatures they can't see. (Worked out before anything's
  // saved: a busy server may refuse it.)
  let known = here;
  if (!t.gm) {
    const vision = await visionOf(t.campaign, scene, [t], { mayRefuse: true });
    const chars = await charactersInfo(t.campaign.id);
    known = here.filter((k) => tokenVisible(k, scene, t, chars, vision));
  }
  const cells = sizeCells(block.sheet.size);
  const spot = spotBeside(t.campaign, scene, master, cells, known);
  let crowded = false;
  const row = await addCharacter(
    t.campaign,
    { ownerId: pc.ownerId, companionOf: pc.id, kind: "npc", name: d.name ?? block.name, sheet: { ...block.sheet, locked: true }, srdMonster: block.srdMonster, portraitFileId: block.portraitFileId },
    async (tx) => {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(campfireCharacters).where(eq(campfireCharacters.companionOf, pc.id));
      crowded = n >= COMPANIONS_EACH;
      return !crowded;
    },
  );
  if (!row) return bad(res, crowded ? `${pc.name} can have up to ${COMPANIONS_EACH} creatures at once. Send one away first.` : TOO_MANY, 409);
  const hp: TokenBar = { value: block.sheet.hp.current, max: block.sheet.hp.max, color: "#e0193a", show: "all" };
  const [token] = await db
    .insert(campfireTokens)
    .values({ sceneId: scene.id, layer: "tokens", characterId: row.id, name: row.name, imageFileId: row.portraitFileId, ...spot, w: cells, h: cells, bars: [hp, null, null], controlledBy: pc.ownerId ? [pc.ownerId] : [], z: master.z })
    .returning();
  await emitCharacter(t.campaign, row.id);
  await emitToken(t.campaign, scene, null, token);
  await joinFight(t, token, row.sheet as Sheet5e, master.id);
  res.status(201).json({ character: characterOut(row, t), token: tokenOut(token, t, await charactersInfo(t.campaign.id), settingsOf(t.campaign.settings)) });
});

async function familiarSlug(campaign: CampaignRow, slug: string): Promise<boolean> {
  const m = monsterBySlug(slug, rulesOf(campaign.settings as { rules?: unknown }));
  return !!m && isFamiliar(m);
}

/** A creature that turns up during its master's fight rolls initiative and takes its place. */
async function joinFight(t: Table, token: TokenRow, raw: Sheet5e, masterTokenId: string): Promise<void> {
  const now = await campaignRow(t.campaign.id);
  if (!now?.combat?.entries.some((e) => e.tokenId === masterTokenId)) return;
  const sheet = normalizeSheet(raw);
  const rolled = serverRoll(withBonus("1d20", initiativeBonus(sheet)), `${token.name}: initiative`);
  if (!rolled.ok) return;
  await recordRoll(t.campaign, { userId: t.userId, characterId: token.characterId, result: rolled.result, visibility: visibilityFor(t, "all") });
  const row = await db.transaction(async (tx) => {
    const [c] = await tx.select().from(campfireCampaigns).where(eq(campfireCampaigns.id, t.campaign.id)).for("update");
    if (!c?.combat || c.combat.entries.some((e) => e.tokenId === token.id)) return null;
    const entry: CombatEntry = { tokenId: token.id, name: token.name, init: rolled.result.total, dex: sheet.abilities.dex, hidden: false, player: true };
    // Whoever's turn it is keeps it.
    const current = c.combat.entries[c.combat.turn]?.tokenId;
    const entries = sortEntries([...c.combat.entries, entry]);
    const turn = Math.max(0, entries.findIndex((e) => e.tokenId === current));
    const [row] = await tx.update(campfireCampaigns).set({ combat: { ...c.combat, entries, turn } }).where(eq(campfireCampaigns.id, c.id)).returning();
    return row;
  });
  if (row) await emitCombat(row);
}

/** Takes creatures off the map, out of the turn order and out of the campaign. */
export async function sendAway(campaign: CampaignRow, characters: Pick<CharacterRow, "id" | "kind" | "ownerId">[]): Promise<void> {
  if (!characters.length) return;
  const ids = characters.map((c) => c.id);
  const gone = await db.select({ token: campfireTokens, scene: campfireScenes }).from(campfireTokens).innerJoin(campfireScenes, eq(campfireScenes.id, campfireTokens.sceneId)).where(inArray(campfireTokens.characterId, ids));
  const tokenIds = new Set(gone.map((g) => g.token.id));
  const fight = await db.transaction(async (tx) => {
    const [c] = await tx.select().from(campfireCampaigns).where(eq(campfireCampaigns.id, campaign.id)).for("update");
    if (tokenIds.size) await tx.delete(campfireTokens).where(inArray(campfireTokens.id, [...tokenIds]));
    await tx.delete(campfireCharacters).where(inArray(campfireCharacters.id, ids));
    if (!c?.combat?.entries.some((e) => tokenIds.has(e.tokenId))) return null;
    // On its own turn, the next one's up.
    const at = c.combat.turn;
    const entries = c.combat.entries.filter((e) => !tokenIds.has(e.tokenId));
    const before = c.combat.entries.slice(0, at).filter((e) => !tokenIds.has(e.tokenId)).length;
    const over = before >= entries.length && entries.length > 0;
    const [row] = await tx.update(campfireCampaigns).set({ combat: { ...c.combat, entries, turn: over ? 0 : before, round: c.combat.round + (over ? 1 : 0) } }).where(eq(campfireCampaigns.id, c.id)).returning();
    return row;
  });
  for (const g of gone) await emitToken(campaign, g.scene, g.token, null);
  for (const c of characters) await emitCharacter(campaign, c.id, { kind: c.kind, ownerId: c.ownerId });
  if (fight) await emitCombat(fight);
}

/** The creatures that follow a character (they go when it does). */
export const companionsOf = (characterId: string) => db.select({ id: campfireCharacters.id, kind: campfireCharacters.kind, ownerId: campfireCharacters.ownerId }).from(campfireCharacters).where(eq(campfireCharacters.companionOf, characterId));

companionRouter.delete("/companions/:id", changeLimiter, async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const [ch] = id.success ? await db.select().from(campfireCharacters).where(eq(campfireCharacters.id, id.data)) : [];
  if (!ch) return notFound(res);
  const t = await tableOr(res, ch.campaignId, { write: true, play: true });
  if (!t) return;
  if (!t.gm && ch.ownerId !== t.userId) return notFound(res);
  // Only creatures brought in this way: a handed-over NPC goes back to the game master instead.
  if (!ch.companionOf) return bad(res, "That isn't a summoned creature.", 409);
  await sendAway(t.campaign, [ch]);
  res.json({ ok: true });
});

companionRouter.post("/campaigns/:id/companions/hand", changeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { gm: true });
  if (!t) return;
  const parsed = z.object({ tokenId: z.uuid(), userId: z.uuid().nullable() }).strict().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const { tokenId, userId } = parsed.data;
  const [found] = await tokensWithScenes([tokenId]);
  if (!found || found.scene.campaignId !== t.campaign.id) return notFound(res);
  if (userId && !(await tableFor(t.campaign, userId))) return bad(res, "They aren't at this table.");
  let [ch] = found.token.characterId ? await db.select().from(campfireCharacters).where(eq(campfireCharacters.id, found.token.characterId)) : [];
  if (ch?.kind === "pc") return bad(res, "That's someone's character. Change its player on its sheet.", 409);
  // Two guards sharing one stat block: only this one changes hands, so it gets a stat block of its own.
  let shared = false;
  if (ch && userId) {
    const twins = await db.select({ id: campfireTokens.id }).from(campfireTokens).where(eq(campfireTokens.characterId, ch.id)).limit(2);
    if ((shared = twins.length > 1)) {
      const own = await addCharacter(t.campaign, { ownerId: null, kind: "npc", name: ch.name, sheet: ch.sheet, srdMonster: ch.srdMonster, portraitFileId: ch.portraitFileId });
      if (!own) return bad(res, TOO_MANY, 409);
      ch = own;
    }
  }
  if (ch) {
    // It keeps following the character of whoever runs it; back with the GM it's an NPC like any other.
    const [pc] = userId ? await db.select({ id: campfireCharacters.id }).from(campfireCharacters).where(and(eq(campfireCharacters.campaignId, t.campaign.id), eq(campfireCharacters.ownerId, userId), eq(campfireCharacters.kind, "pc"))).orderBy(asc(campfireCharacters.createdAt)).limit(1) : [];
    await db.update(campfireCharacters).set({ ownerId: userId, companionOf: ch.companionOf && pc ? pc.id : null, sheet: { ...normalizeSheet(ch.sheet), locked: !!userId }, updatedAt: new Date() }).where(eq(campfireCharacters.id, ch.id));
  }
  const [row] = await db.update(campfireTokens).set({ controlledBy: userId ? [userId] : [], ...(shared && ch ? { characterId: ch.id } : {}), ...(userId && found.token.layer === "gm" ? { layer: "tokens" } : {}), updatedAt: new Date() }).where(eq(campfireTokens.id, tokenId)).returning();
  // Whoever ran it stops having its sheet, whoever runs it now gets it.
  if (ch) {
    if (ch.ownerId && ch.ownerId !== userId) await broadcast(t.campaign, "campfire:character", (v) => (v.gm ? null : { op: "delete", characterId: ch.id }), [ch.ownerId]);
    await emitCharacter(t.campaign, ch.id);
  }
  await emitToken(t.campaign, found.scene, found.token, row);
  res.json(tokenOut(row, t, await charactersInfo(t.campaign.id), settingsOf(t.campaign.settings)));
});

// ───────────── Opportunity attacks ─────────────

type Held = { campaignId: string; reactor: string; mover: string; to: string[]; until: number };
const held = new Map<string, Held>();
const DEAF = ["blinded"];

const runners = (token: TokenRow, chars: CharacterInfo): string[] => {
  const owner = token.characterId ? chars.get(token.characterId)?.ownerId : null;
  return [...new Set([...token.controlledBy, ...(owner ? [owner] : [])])];
};

/**
 * A creature just moved on its own turn. Every creature on the other side whose reach it left, with
 * its reaction still to use, gets the chance to attack: whoever runs it is asked. Disengaging, being
 * moved on someone else's turn (a shove, a teleport by the game master) or being out of sight doesn't count.
 */
export async function watchForOpportunities(campaignId: string, scene: SceneRow, before: TokenRow, after: TokenRow, way: readonly Point[]): Promise<void> {
  const campaign = await campaignRow(campaignId);
  const combat = campaign?.combat;
  if (!campaign || !combat || combat.rolling || settingsOf(campaign.settings).opportunityAttacks === false) return;
  const turn = combat.entries[combat.turn];
  if (turn?.tokenId !== after.id || turn.disengaged) return;
  if (after.conditions.some((c) => c === "invisible" || c === "defeated")) return;
  const g = normalizeGrid(scene.grid);
  const half: Point = [(after.w * g.size) / 2, (after.h * g.size) / 2];
  // The way comes as the middle of the token; reach is counted from its corner.
  const corners: Point[] = [[before.x, before.y], ...way.map(([x, y]): Point => [x - half[0], y - half[1]]), [after.x, after.y]];
  // (A game master's path isn't checked for length when it's sent. Thinned out, it still ends where it does.)
  const every = Math.ceil(corners.length / 50);
  const walked = corners.filter((_, i) => i % every === 0 || i === corners.length - 1);
  const waiting = new Map(combat.entries.filter((e) => e.tokenId !== after.id && !e.reacted).map((e) => [e.tokenId, e]));
  const others = (await tokensOf(scene.id)).filter((k) => waiting.has(k.id) && k.layer !== "map");
  if (!others.length) return;
  const chars = await charactersInfo(campaign.id);
  const gms = await gmsOf(campaign, [after, ...others].flatMap((k) => runners(k, chars)));
  const party = (k: TokenRow) => chars.get(k.characterId ?? "")?.kind === "pc" || runners(k, chars).some((u) => !gms.has(u));
  const side = party(after);
  const here = new Set(presentAt(campaign.id));
  const lines = linesOn(campaign, scene);
  const mover = { x: before.x, y: before.y, w: after.w, h: after.h, elevation: after.elevation };
  for (const k of others) {
    if (party(k) === side || !canReact(waiting.get(k.id), k.conditions) || k.conditions.some((c) => DEAF.includes(c))) continue;
    const sheet = await sheetOf(k);
    if (sheet && sheet.hp.max > 0 && sheet.hp.current <= 0) continue;
    const reach = reachOf(sheet);
    const from = tokenCenter(k, g);
    const left = lines.counted(() => leavesReach(mover, walked, k, reach, g, (x, y) => lines.clear(from, [x + half[0], y + half[1]])));
    // Let everyone else's work in between: a hundred creatures may be watching.
    await new Promise((r) => setImmediate(r));
    if (!left) continue;
    // Whoever runs it, if they're here and saw the creature; otherwise the game masters.
    const last = { ...before, x: Math.round(left[0]), y: Math.round(left[1]) };
    const players = runners(k, chars).filter((u) => !gms.has(u) && here.has(u));
    const to: { userId: string; name: string }[] = [];
    if (players.length) {
      const viewers = players.map((userId) => ({ userId, gm: false }));
      const vision = await visionOf(campaign, scene, viewers, { peek: true });
      for (const v of viewers) if (tokenVisible(last, scene, v, chars, vision)) to.push({ userId: v.userId, name: shownName(after, v, chars) });
    } else for (const userId of await gmsHere(campaign, here)) to.push({ userId, name: after.name });
    if (!to.length) continue;
    const id = randomUUID();
    // A new chance for a creature replaces its older ones.
    for (const [key, h] of held) if (h.until < Date.now() || h.reactor === k.id) held.delete(key);
    if (held.size >= 5000) held.delete(held.keys().next().value!);
    held.set(id, { campaignId: campaign.id, reactor: k.id, mover: after.id, to: to.map((p) => p.userId), until: Date.now() + OPPORTUNITY_MS });
    for (const p of to) {
      const opportunity: Opportunity = { id, reactorTokenId: k.id, reactorName: k.name, moverTokenId: after.id, moverName: p.name, reach, attacks: meleeAttacks(sheet).slice(0, 8).map((a) => ({ id: a.id, name: a.name })) };
      sendCampfireLight(p.userId, campaign.id, "campfire:opportunity", { opportunity }, { event: "campfire:presence", payload: { present: presentAt(campaign.id) } });
    }
  }
}

async function gmsHere(campaign: CampaignRow, here: ReadonlySet<string>): Promise<string[]> {
  const out: string[] = [];
  for (const id of here) if ((await tableFor(campaign, id))?.gm) out.push(id);
  return out;
}

companionRouter.post("/campaigns/:id/opportunity/:opp", changeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { write: true, play: true });
  if (!t) return;
  const parsed = z.union([z.object({ pass: z.literal(true) }).strict(), z.object({ attackId: z.string().max(40), advantage: z.enum(["adv", "dis"]).nullable().optional() }).strict()]).safeParse(req.body);
  if (!parsed.success) return bad(res, "Pick an attack, or let it go.");
  const key = String(req.params.opp);
  const h = held.get(key);
  if (!h || h.campaignId !== t.campaign.id || !h.to.includes(t.userId) || h.until < Date.now()) return notFound(res, "That moment has passed.");
  if ("pass" in parsed.data) {
    held.delete(key);
    return res.json({ ok: true });
  }
  const { attackId, advantage } = parsed.data;
  const rows = await tokensWithScenes([h.reactor, h.mover]);
  const reactor = rows.find((r) => r.token.id === h.reactor)?.token;
  if (!reactor || rows.length < 2) return notFound(res, "That moment has passed.");
  const entry = t.campaign.combat?.entries.find((e) => e.tokenId === h.reactor);
  if (!canReact(entry, reactor.conditions)) return bad(res, `${reactor.name} has already used its reaction.`, 409);
  const attack = meleeAttacks(await sheetOf(reactor)).find((a) => a.id === attackId);
  if (!attack) return bad(res, "That attack isn't on its sheet.");
  // Sent twice at once, only the first one counts.
  if (!held.delete(key)) return notFound(res, "That moment has passed.");
  const used = await setReaction(t, reactor.id, true, { spend: true });
  if ("error" in used) return bad(res, used.error, used.status ?? 409);
  // To hit and damage come from the sheet; a GM's hidden creature rolls for the GM only.
  const out = await runAttack(t, { attackerTokenId: h.reactor, targetTokenId: h.mover, attack: { id: attack.id, name: attack.name, toHit: "1d20", damage: "1", damageType: attack.damageType, kind: "melee" }, advantage: advantage ?? null, ...(reactor.layer === "gm" ? { visibility: "gm" as const } : {}) }, [], { seen: true });
  if ("status" in out) {
    await setReaction(t, reactor.id, false);
    return bad(res, out.message, out.status, out.error);
  }
  res.json(out);
});
