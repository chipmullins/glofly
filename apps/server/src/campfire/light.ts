import { Router } from "express";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import {
  CAMPFIRE_LIMITS,
  fogPointCount,
  normalizeFog,
  normalizeLighting,
  tokenCenter,
  abilityMod,
  DOOR_REACH_FT,
  doorDistanceFt,
  LIGHT_PRESETS,
  lightsOn,
  normalizeBuilt,
  normalizeGrid,
  normalizeSheet,
  parseDice,
  pieceHidden,
  profBonus,
  rollDice,
  skillBonus,
  totalLevel,
  withBonus,
  type BuiltMap,
  type BuiltWall,
  type DoorState,
  type Sheet5e,
} from "@glofly/shared";
import { db } from "../db";
import { campfireCharacters, campfireMembers, campfireRequests, campfireScenes, campfireTokens } from "../db/schema";
import { bad, firstIssue, idParam, limiter, notFound, recordRoll, rollSlot, serverRng, tableOr, TOO_MANY_ROLLS } from "./http";
import { broadcast, charactersInfo, emitFog, emitRequests, emitToken, refreshSight, requestsOf, tokensOf } from "./state";
import { sceneTable, tokenTable } from "./routes";
import { controls, sceneOut, tokenOut, tokenVisible, type SceneRow, type TokenRow, type Viewer } from "./view";
import { settingsOf, tableFor, type Table } from "./perms";
import { forgetExplored, reachesDoor, revealRoom, visionOf } from "./vision";

// Campfire 1.1: doors, lights and "See as a player". What anyone sees is worked out in vision.ts.
//
//   POST   /campfire/scenes/:id/doors/:wallId           { state }          GMs any door; players next to one they may open
//   POST   /campfire/scenes/:id/doors/:wallId/request   { tokenId, kind }  a player asks to pick or force a locked door
//   POST   /campfire/requests/:id/dc  { dc } (GM)  ·  POST …/roll (whoever asked)  ·  DELETE /campfire/requests/:id
//   POST   /campfire/scenes/:id/lights/:lightId         { on }             (GM)
//   POST   /campfire/tokens/:id/light                   { preset | null }  a carried light, from what's on the sheet
//   GET    /campfire/scenes/:id/view-as/:userId         what a player sees (GM; explores nothing for them)
//   POST   /campfire/scenes/:id/reveal-room { x, y }     the room around a spot, for every player (GM)
//   POST   /campfire/scenes/:id/forget                  everyone's explored areas start afresh (GM)

export const lightRouter = Router();

const actLimiter = limiter("campfire:doors", 120, 60 * 1000, "That's a lot at once. Wait a moment and try again.");
const pieceId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

/** Changes a scene's saved map under its row lock (null: the change didn't apply). */
async function changeMap(sceneId: string, change: (b: BuiltMap) => boolean): Promise<SceneRow | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(campfireScenes).where(eq(campfireScenes.id, sceneId)).for("update");
    if (!row) return null;
    const built = normalizeBuilt(row.built);
    if (!change(built)) return null;
    const [out] = await tx.update(campfireScenes).set({ built, updatedAt: new Date() }).where(eq(campfireScenes.id, sceneId)).returning();
    return out;
  });
}

const doorOf = (scene: SceneRow, wallId: string): { built: BuiltMap; wall: BuiltWall & { door: NonNullable<BuiltWall["door"]> } } | null => {
  const built = normalizeBuilt(scene.built);
  const wall = built.walls.find((w) => w.id === wallId);
  return wall?.door ? { built, wall: { ...wall, door: wall.door } } : null;
};

/**
 * A door a player may know about and reach: in their sight, not secret or hidden, and within 5 ft of
 * one of their tokens. Everything else answers the same "not available", so it can't be probed.
 */
async function doorFor(t: Table, scene: SceneRow, wallId: string, tokenId?: string): Promise<{ wall: NonNullable<ReturnType<typeof doorOf>>["wall"]; token: TokenRow | null } | "far" | null> {
  const found = doorOf(scene, wallId);
  if (!found) return null;
  const { wall, built } = found;
  if (t.gm) return { wall, token: null };
  if ((wall.door.secret && wall.door.state !== "open") || pieceHidden(wall, built.layers)) return null;
  const vision = await visionOf(t.campaign, scene, [t], { mayRefuse: true });
  if (!vision.lighting || !vision.seesWall(wall, t) || !sceneOut(scene, t, vision).built.walls.some((w) => w.id === wallId)) return null;
  const grid = normalizeGrid(scene.grid);
  const chars = await charactersInfo(t.campaign.id);
  const near = (await tokensOf(scene.id)).filter((tk) => (!tokenId || tk.id === tokenId) && tk.layer !== "gm" && controls(tk, t.userId, chars) && doorDistanceFt(tk, wall.points, grid) <= DOOR_REACH_FT + 0.01);
  const token = near.slice(0, 20).find((tk) => reachesDoor(scene, tokenCenter(tk, grid), wall));
  return token ? { wall, token } : "far";
}
const NO_DOOR = "That door isn't available.";
const TOO_FAR = "Move next to the door first.";

lightRouter.post("/scenes/:id/doors/:wallId", actLimiter, async (req, res) => {
  const found = await sceneTable(res, req.params.id, { write: true });
  if (!found) return;
  const t = await tableOr(res, found.t.campaign.id, { write: true, play: true });
  if (!t) return;
  const wallId = pieceId.safeParse(req.params.wallId);
  const state = z.enum(["open", "closed", "locked"]).safeParse(req.body?.state);
  if (!wallId.success || !state.success) return bad(res, "Open, close or lock it?");
  const door = await doorFor(t, found.scene, wallId.data);
  if (!door) return notFound(res, NO_DOOR);
  if (door === "far") return bad(res, TOO_FAR, 403, "too_far");
  if (!t.gm) {
    if (state.data === "locked") return bad(res, "Only the game master can lock doors.", 403);
    if (door.wall.door.state === "locked") return bad(res, "It's locked.", 403, "locked");
    if (!door.wall.door.playersOpen) return bad(res, "The game master opens this door.", 403);
  }
  const row = await setDoor(found.scene.id, wallId.data, state.data, t.gm);
  if (!row) return bad(res, "It's locked.", 409, "locked");
  await emitFog(t.campaign, row);
  // An unlocked door has nothing left to ask about.
  if (state.data !== "locked") {
    const done = await db.delete(campfireRequests).where(and(eq(campfireRequests.sceneId, found.scene.id), eq(campfireRequests.wallId, wallId.data))).returning({ id: campfireRequests.id });
    if (done.length) await emitRequests(t.campaign);
  }
  res.json({ ok: true, state: state.data });
});

const setDoor = (sceneId: string, wallId: string, state: DoorState, gm: boolean) =>
  changeMap(sceneId, (b) => {
    const w = b.walls.find((x) => x.id === wallId);
    // The game master may have just locked it.
    if (!w?.door || (!gm && w.door.state === "locked")) return false;
    w.door = { ...w.door, state };
    return true;
  });

lightRouter.post("/scenes/:id/lights/:lightId", actLimiter, async (req, res) => {
  const found = await sceneTable(res, req.params.id, { gm: true });
  if (!found) return;
  const lightId = pieceId.safeParse(req.params.lightId);
  const on = z.boolean().safeParse(req.body?.on);
  if (!lightId.success || !on.success) return bad(res, "On or off?");
  const row = await changeMap(found.scene.id, (b) => {
    const l = b.lights?.find((x) => x.id === lightId.data);
    if (!l) return false;
    l.on = on.data;
    return true;
  });
  if (!row) return notFound(res);
  await emitFog(found.t.campaign, row);
  res.json({ ok: true, on: on.data });
});

// ───────────── Locked doors ─────────────

lightRouter.post("/scenes/:id/doors/:wallId/request", actLimiter, async (req, res) => {
  const found = await sceneTable(res, req.params.id, { write: true });
  if (!found) return;
  const t = await tableOr(res, found.t.campaign.id, { write: true, play: true });
  if (!t) return;
  const wallId = pieceId.safeParse(req.params.wallId);
  const parsed = z.object({ tokenId: z.uuid(), kind: z.enum(["pick", "force"]) }).strict().safeParse(req.body);
  if (!wallId.success || !parsed.success) return bad(res, "Pick the lock, or force it?");
  if (t.gm) return bad(res, "You can open it yourself.", 409);
  const door = await doorFor(t, found.scene, wallId.data, parsed.data.tokenId);
  if (!door) return notFound(res, NO_DOOR);
  if (door === "far") return bad(res, TOO_FAR, 403, "too_far");
  if (door.wall.door.state !== "locked") return bad(res, "It isn't locked.", 409);
  // One request per character and door: asking again replaces an answered one.
  await db
    .insert(campfireRequests)
    .values({ campaignId: t.campaign.id, sceneId: found.scene.id, tokenId: parsed.data.tokenId, wallId: wallId.data, kind: parsed.data.kind, createdBy: t.userId })
    .onConflictDoUpdate({
      target: [campfireRequests.tokenId, campfireRequests.wallId],
      set: { kind: parsed.data.kind, dc: null, total: null, createdBy: t.userId, createdAt: new Date() },
      setWhere: sql`${campfireRequests.total} is not null or ${campfireRequests.dc} is null`,
    });
  await emitRequests(t.campaign);
  res.status(201).json({ requests: (await requestsOf(t.campaign))(t) });
});

async function requestTable(res: Parameters<typeof tableOr>[0], id: unknown, opts: Parameters<typeof tableOr>[2]) {
  const rid = idParam.safeParse(id);
  const [row] = rid.success ? await db.select().from(campfireRequests).where(eq(campfireRequests.id, rid.data)) : [];
  if (!row) {
    notFound(res, "That request is already done.");
    return null;
  }
  const t = await tableOr(res, row.campaignId, opts);
  if (!t) return null;
  if (!t.gm && row.createdBy !== t.userId) {
    notFound(res, "That request is already done.");
    return null;
  }
  return { t, row };
}

lightRouter.post("/requests/:id/dc", actLimiter, async (req, res) => {
  const found = await requestTable(res, req.params.id, { gm: true });
  if (!found) return;
  const dc = z.number().int().min(1).max(40).safeParse(req.body?.dc);
  if (!dc.success) return bad(res, "A DC is a number from 1 to 40.");
  await db.update(campfireRequests).set({ dc: dc.data, total: null }).where(eq(campfireRequests.id, found.row.id));
  await emitRequests(found.t.campaign);
  res.json({ ok: true });
});

/** Picking a lock: Dexterity, with proficiency when thieves' tools are written on the sheet. */
function pickBonus(sheet: Sheet5e): number {
  const tools = /thieves['’]?s?\s+tools/i;
  const has = sheet.features.some((f) => tools.test(f.name) || tools.test(f.text)) || sheet.inventory.some((i) => tools.test(i.name)) || sheet.classes.some((c) => /^rogue$/i.test(c.name));
  return abilityMod(sheet.abilities.dex) + (has ? (sheet.profOverride ?? profBonus(totalLevel(sheet))) : 0);
}

lightRouter.post("/requests/:id/roll", actLimiter, async (req, res) => {
  const found = await requestTable(res, req.params.id, { write: true, play: true });
  if (!found) return;
  const { t, row } = found;
  if (row.createdBy !== t.userId) return bad(res, "Whoever asked rolls for it.", 403);
  if (row.dc === null) return bad(res, "Wait for the game master to set how hard it is.", 409);
  if (!(await rollSlot(t.userId))) return bad(res, TOO_MANY_ROLLS, 429, "too_many_requests");
  const [token] = await db.select().from(campfireTokens).where(eq(campfireTokens.id, row.tokenId));
  const [ch] = token?.characterId ? await db.select().from(campfireCharacters).where(eq(campfireCharacters.id, token.characterId)) : [];
  if (!token || !controls(token, t.userId, await charactersInfo(t.campaign.id))) return bad(res, "That token isn't yours.", 403);
  const sheet = ch ? normalizeSheet(ch.sheet) : null;
  const bonus = !sheet ? 0 : row.kind === "pick" ? pickBonus(sheet) : skillBonus(sheet, "athletics");
  const parsed = parseDice(withBonus("1d20", bonus));
  if (!parsed.ok) return bad(res, parsed.error);
  const result = rollDice(parsed.expr, serverRng);
  result.label = row.kind === "pick" ? "Pick the lock" : "Force the door (Athletics)";
  // Taken once, even if Roll is pressed twice at the same moment.
  const [taken] = await db
    .update(campfireRequests)
    .set({ total: result.total })
    .where(and(eq(campfireRequests.id, row.id), sql`${campfireRequests.total} is null`))
    .returning();
  if (!taken) return bad(res, "You already rolled for this.", 409);
  const visibility = settingsOf(t.campaign.settings).diceVisibility === "gm" ? "gm" : "all";
  const roll = await recordRoll(t.campaign, { userId: t.userId, characterId: ch?.id ?? null, result, visibility });
  await emitRequests(t.campaign);
  res.json({ roll });
});

lightRouter.delete("/requests/:id", actLimiter, async (req, res) => {
  const found = await requestTable(res, req.params.id, { write: true });
  if (!found) return;
  await db.delete(campfireRequests).where(eq(campfireRequests.id, found.row.id));
  await emitRequests(found.t.campaign);
  res.json({ ok: true });
});

// ───────────── Carried lights ─────────────

lightRouter.post("/tokens/:id/light", actLimiter, async (req, res) => {
  const found = await tokenTable(res, req.params.id, { write: true, play: true });
  if (!found) return;
  const { t, scene, token, chars } = found;
  if (!t.gm && !controls(token, t.userId, chars)) return bad(res, "That token isn't yours.", 403);
  const parsed = z.object({ preset: z.enum(LIGHT_PRESETS.map((p) => p.id) as [string, ...string[]]).nullable() }).strict().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const preset = LIGHT_PRESETS.find((p) => p.id === parsed.data.preset);
  if (!t.gm) {
    if (token.light?.from === "gm") return bad(res, "The game master set this light.", 403);
    if (preset) {
      const [ch] = token.characterId ? await db.select({ sheet: campfireCharacters.sheet }).from(campfireCharacters).where(eq(campfireCharacters.id, token.characterId)) : [];
      if (!ch || !lightsOn(normalizeSheet(ch.sheet)).includes(preset.id)) return bad(res, `There's no ${preset.name.toLowerCase()} on this character's sheet.`, 403);
    }
  }
  const light = preset ? { bright: preset.bright, dim: preset.dim, color: preset.color, from: t.gm ? ("gm" as const) : ("sheet" as const) } : null;
  const [row] = await db.update(campfireTokens).set({ light, updatedAt: new Date() }).where(eq(campfireTokens.id, token.id)).returning();
  if (!row) return notFound(res);
  await emitToken(t.campaign, scene, token, row);
  res.json(tokenOut(row, t, chars, settingsOf(t.campaign.settings)));
});

// ───────────── For the game master ─────────────

lightRouter.get("/scenes/:id/view-as/:userId", actLimiter, async (req, res) => {
  const found = await sceneTable(res, req.params.id, { gm: true });
  if (!found) return;
  const userId = idParam.safeParse(req.params.userId);
  const them = userId.success ? await tableFor(found.t.campaign, userId.data) : null;
  if (!them) return notFound(res, "They aren't at this table.");
  if (them.gm) return bad(res, "Game masters see everything.", 409);
  const v: Viewer = { userId: them.userId, gm: false };
  const vision = await visionOf(found.t.campaign, found.scene, [v], { peek: true, mayRefuse: true });
  const chars = await charactersInfo(found.t.campaign.id);
  const settings = settingsOf(found.t.campaign.settings);
  const tokens = (await tokensOf(found.scene.id)).filter((tk) => tokenVisible(tk, found.scene, v, chars, vision)).map((tk) => tokenOut(tk, v, chars, settings));
  res.json({ scene: sceneOut(found.scene, v, vision), tokens, vision: vision.view(v) });
});

lightRouter.post("/scenes/:id/forget", actLimiter, async (req, res) => {
  const found = await sceneTable(res, req.params.id, { gm: true });
  if (!found) return;
  await forgetExplored(found.scene.id);
  await emitFog(found.t.campaign, found.scene);
  await broadcast(found.t.campaign, "campfire:notice", (v) => (v.gm ? { text: "Explored areas forgotten" } : null));
  await refreshSight(found.t.campaign);
  res.json({ ok: true });
});

const roomLimiter = limiter("campfire:room", 20, 60 * 1000, "That's a lot of rooms at once. Wait a moment.");
lightRouter.post("/scenes/:id/reveal-room", roomLimiter, async (req, res) => {
  const found = await sceneTable(res, req.params.id, { gm: true });
  if (!found) return;
  const { t, scene } = found;
  const spot = z.number().finite().min(-100_000).max(100_000);
  const parsed = z.object({ x: spot, y: spot }).strict().safeParse(req.body);
  if (!parsed.success) return bad(res, "Click inside the room.");
  const lighting = normalizeLighting(scene.lighting);
  const fog = normalizeFog(scene.fog);
  if (lighting && !lighting.remember && !fog.enabled) return bad(res, "Turn on “Remember explored areas” first, so players keep the room on their map.", 409);
  if (!lighting && !fog.enabled) return bad(res, "Players already see this whole map.", 409);
  const members = await db.select({ userId: campfireMembers.userId }).from(campfireMembers).where(eq(campfireMembers.campaignId, t.campaign.id));
  const players: string[] = [];
  for (const m of members) if ((await tableFor(t.campaign, m.userId))?.role === "player") players.push(m.userId);
  const room = await revealRoom(t.campaign, scene, [parsed.data.x, parsed.data.y], players, (n) => !fog.enabled || (fog.revealed.length + n <= CAMPFIRE_LIMITS.fogShapes && fogPointCount(fog) + n * 2 <= CAMPFIRE_LIMITS.fogPoints));
  if (!room) return bad(res, "That isn't closed in by walls, so it isn't a room. Reveal area can uncover any part of the map.", 409);
  if (room === "full") return bad(res, "This scene's fog has too many pieces. Reset the fog and reveal it again.", 409);
  let row: SceneRow = scene;
  if (fog.enabled) {
    const id = Date.now().toString(36);
    fog.revealed.push(...room.rects.map((points, i) => ({ id: `r${id}${i}`, kind: "rect" as const, points })));
    [row] = await db.update(campfireScenes).set({ fog, updatedAt: new Date() }).where(eq(campfireScenes.id, scene.id)).returning();
  }
  await emitFog(t.campaign, row);
  await refreshSight(t.campaign);
  res.json({ ok: true });
});
