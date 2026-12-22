import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { BuiltMap, BuiltWall, CampaignMember, CharacterView, DoorRequest, TableState } from "@glofly/shared";
import { db } from "../db";
import {
  campfireCharacters,
  campfireHandouts,
  campfireMembers,
  campfirePending,
  campfireRequests,
  campfireRolls,
  campfireScenes,
  campfireTokens,
  campfireTracks,
  users,
} from "../db/schema";
import { campaignRow, recordedGms, rolesAt, settingsOf, type CampaignRow, type Table } from "./perms";
import { currentSeq, presentAt, sendCampfire, sendCampfireLight } from "./live";
import { visionOf, type SceneVision } from "./vision";
import {
  campaignOut,
  characterOut,
  charInfo,
  combatOut,
  handoutSummary,
  handoutVisible,
  pendingOut,
  rollOut,
  sceneOut,
  shownName,
  tokenOut,
  tokenVisible,
  trackOut,
  type CharacterInfo,
  type SceneRow,
  type TokenRow,
  type Viewer,
} from "./view";

// Loading a table for one viewer, and sending live events to everyone at it, each filtered for
// its recipient. Events go to the people at the table (presence) and the campaign's GMs.

const viewerOf = (t: Table): Viewer => ({ userId: t.userId, gm: t.gm });

// Who gets a campaign's events, re-checked every few seconds (so someone who loses access, like
// leaving the group, stops hearing about it at once or within 5 s).
const AUDIENCE_MS = 5000;
const audiences = new Map<string, { at: number; viewers: Viewer[] }>();
export const forgetAudience = (campaignId: string) => audiences.delete(campaignId);

export async function audienceOf(campaign: CampaignRow): Promise<Viewer[]> {
  const cached = audiences.get(campaign.id);
  if (cached && Date.now() - cached.at < AUDIENCE_MS) return cached.viewers;
  const ids = [...new Set([...presentAt(campaign.id), ...(await recordedGms(campaign))])];
  const roles = await rolesAt(campaign, ids);
  // GMs only hear about a table while they can be at it; players only while they're at it.
  const present = new Set(presentAt(campaign.id));
  const viewers = [...roles]
    .filter(([id, role]) => role === "gm" || present.has(id))
    .map(([userId, role]) => ({ userId, gm: role === "gm" }));
  audiences.set(campaign.id, { at: Date.now(), viewers });
  return viewers;
}

/**
 * Sends an event to everyone at a table, built for each recipient (null: they get nothing).
 * `only`: just these people (still checked against who can be there).
 */
export async function broadcast(
  campaign: CampaignRow,
  event: string,
  build: (viewer: Viewer) => Record<string, unknown> | null,
  only?: string[],
): Promise<void> {
  for (const viewer of await audienceOf(campaign)) {
    if (only && !only.includes(viewer.userId)) continue;
    const payload = build(viewer);
    if (payload) sendCampfire(viewer.userId, campaign.id, event, payload);
  }
}

export async function charactersInfo(campaignId: string): Promise<CharacterInfo> {
  return charInfo(
    await db
      .select({ id: campfireCharacters.id, kind: campfireCharacters.kind, ownerId: campfireCharacters.ownerId })
      .from(campfireCharacters)
      .where(eq(campfireCharacters.campaignId, campaignId)),
  );
}

export async function sceneRow(sceneId: string): Promise<SceneRow | null> {
  const [row] = await db.select().from(campfireScenes).where(eq(campfireScenes.id, sceneId));
  return row ?? null;
}

export async function tokensOf(sceneId: string): Promise<TokenRow[]> {
  return db.select().from(campfireTokens).where(eq(campfireTokens.sceneId, sceneId)).orderBy(asc(campfireTokens.z), asc(campfireTokens.createdAt));
}

/** Players only get events about the scene everyone is on; GMs about every scene. */
const seesScene = (campaign: CampaignRow, sceneId: string, viewer: Viewer) => viewer.gm || campaign.activeSceneId === sceneId;

// ───────────── Lit scenes: what each player's apps have now ─────────────
//
// On a scene with lighting, one creature's step can change what a player sees of everything. So the
// server keeps, per player, what it last sent them (tokens, map pieces, and the key of their
// sight), and sends either one token, or their whole new view. No record (they just opened the
// table, or the server restarted): the whole view. Changes to one scene go out in order.

type Sent = { key: string; tokens: Set<string>; pieces: Map<string, string> };
const sent = new Map<string, Sent>();
const sentKey = (sceneId: string, userId: string) => `${sceneId}:${userId}`;
/** Their app loaded the table again: the next change sends their whole view. */
export const forgetSent = (sceneId: string, userId: string): void => void sent.delete(sentKey(sceneId, userId));
function noteSent(sceneId: string, userId: string, value: Sent): void {
  if (sent.size >= 5000) sent.delete(sent.keys().next().value!);
  sent.set(sentKey(sceneId, userId), value);
}

const queues = new Map<string, Promise<unknown>>();
/** One at a time per scene, in order (each reads what's saved when its turn comes). */
function inOrder(sceneId: string, work: () => Promise<void>): Promise<void> {
  const next = (queues.get(sceneId) ?? Promise.resolve()).catch(() => undefined).then(work);
  queues.set(sceneId, next);
  void next.catch(() => undefined).then(() => {
    if (queues.get(sceneId) === next) queues.delete(sceneId);
  });
  return next;
}

const LISTS = ["floors", "walls", "objects", "terrain"] as const;
type Piece = { id: string };
const pieceMark = (list: string, p: Piece) => (list === "walls" ? ((p as BuiltWall).door?.state ?? "wall") : "");
const piecesOf = (built: BuiltMap): Map<string, string> => new Map(LISTS.flatMap((l) => ((built[l] ?? []) as Piece[]).map((p) => [`${l}:${p.id}`, pieceMark(l, p)] as const)));
/** The pieces (and doors that changed) that weren't sent yet. */
const newPieces = (built: BuiltMap, had: Map<string, string>): BuiltMap => {
  const fresh = <T extends Piece>(l: string, list: T[]): T[] => list.filter((p) => had.get(`${l}:${p.id}`) !== pieceMark(l, p));
  return { floors: fresh("floors", built.floors), walls: fresh("walls", built.walls), objects: fresh("objects", built.objects), notes: [], ...(built.terrain ? { terrain: fresh("terrain", built.terrain) } : {}) };
};

/** The scene as it's saved right now, if it still is and has lighting. */
async function litScene(sceneId: string): Promise<SceneRow | null> {
  const scene = await sceneRow(sceneId);
  return scene?.lighting ? scene : null;
}

/** A change on a lit scene (a token's, or null/null: something else that shapes sight, like a door). */
/** The newest drag of each token: older ones still waiting have nothing left to show. */
const drags = new Map<string, number>();
let dragCount = 0;

async function emitLit(campaignId: string, sceneId: string, before: TokenRow | null, after: TokenRow | null, exceptUserId?: string): Promise<void> {
  const campaign = await campaignRow(campaignId);
  const scene = await litScene(sceneId);
  if (!campaign || !scene) return;
  const viewers = (await audienceOf(campaign)).filter((v) => seesScene(campaign, scene.id, v));
  const vision = await visionOf(campaign, scene, viewers);
  const chars = await charactersInfo(campaign.id);
  const settings = settingsOf(campaign.settings);
  // A drag isn't saved: everyone else's view has the token where it's being dragged.
  const saved = await tokensOf(scene.id);
  const dragging = !!exceptUserId && !!after;
  const tokens = dragging ? saved.map((t) => (t.id === after!.id ? { ...t, x: after!.x, y: after!.y } : t)) : saved;
  const now = after ? (tokens.find((t) => t.id === after.id) ?? null) : null;
  const orderChanged: string[] = [];
  for (const v of viewers) {
    if (v.userId === exceptUserId) continue;
    if (v.gm) {
      if (now) sendCampfire(v.userId, campaign.id, "campfire:token", { op: "upsert", token: tokenOut(now, v, chars, settings) });
      else if (before) sendCampfire(v.userId, campaign.id, "campfire:token", { op: "delete", tokenId: before.id, sceneId: scene.id });
      continue;
    }
    const had = sent.get(sentKey(scene.id, v.userId));
    const key = vision.key(v);
    if (!had || had.key !== key) {
      const visible = tokens.filter((t) => tokenVisible(t, scene, v, chars, vision));
      const out = sceneOut(scene, v, vision);
      const replace = !had || !vision.lighting?.remember;
      const list = visible.map((t) => tokenOut(t, v, chars, settings));
      const ids = new Set(visible.map((t) => t.id));
      if (!had || ids.size !== had.tokens.size || [...ids].some((id) => !had.tokens.has(id))) orderChanged.push(v.userId);
      noteSent(scene.id, v.userId, { key, tokens: ids, pieces: piecesOf(out.built) });
      sendCampfireLight(
        v.userId,
        campaign.id,
        "campfire:vision",
        { sceneId: scene.id, vision: vision.view(v), tokens: list, built: replace ? out.built : newPieces(out.built, had!.pieces), replace },
        // Older apps don't draw the dark, but they never get what's in it either.
        { event: "campfire:fog", payload: { sceneId: scene.id, fog: out.fog, built: out.built, tokens: list } },
      );
      continue;
    }
    if (now && tokenVisible(now, scene, v, chars, vision)) {
      if (!had.tokens.has(now.id)) orderChanged.push(v.userId);
      had.tokens.add(now.id);
      sendCampfire(v.userId, campaign.id, "campfire:token", { op: "upsert", token: tokenOut(now, v, chars, settings) });
    } else {
      const id = (now ?? before)?.id;
      if (!id || !had.tokens.delete(id)) continue;
      orderChanged.push(v.userId);
      sendCampfire(v.userId, campaign.id, "campfire:token", { op: "delete", tokenId: id, sceneId: scene.id });
    }
  }
  // The turn order lists only creatures they can see.
  if (campaign.combat && orderChanged.length) await emitCombat(campaign, orderChanged);
}

/**
 * A token changed (before → after; null = it didn't exist / it's gone). Each viewer gets an
 * upsert if they can see it now, a delete if they could before and can't now (moved into fog,
 * hidden, deleted), and nothing otherwise.
 */
export async function emitToken(
  campaign: CampaignRow,
  scene: SceneRow,
  before: TokenRow | null,
  after: TokenRow | null,
  /** Not to this person (a live drag isn't sent back to whoever is dragging) */
  exceptUserId?: string,
): Promise<void> {
  if (scene.lighting) {
    const id = (after ?? before)?.id;
    const n = ++dragCount;
    // (A drop makes the drags before it out of date too.)
    if (id) {
      if (drags.size > 5000) drags.clear();
      drags.set(id, n);
    }
    return inOrder(scene.id, async () => {
      if (exceptUserId && id && (drags.get(id) ?? n) !== n) return;
      await emitLit(campaign.id, scene.id, before, after, exceptUserId);
    });
  }
  const chars = await charactersInfo(campaign.id);
  const settings = settingsOf(campaign.settings);
  const vision = await visionOf(campaign, scene, []);
  await broadcast(campaign, "campfire:token", (v) => {
    if (v.userId === exceptUserId) return null;
    if (!seesScene(campaign, scene.id, v)) return null;
    const was = !!before && tokenVisible(before, scene, v, chars, vision);
    const is = !!after && tokenVisible(after, scene, v, chars, vision);
    if (is) return { op: "upsert", token: tokenOut(after!, v, chars, settings) };
    if (was) return { op: "delete", tokenId: (before ?? after)!.id, sceneId: scene.id };
    return null;
  });
}

/** Something that shapes sight may have changed (a sheet's senses, a condition): whoever sees differently now hears. */
export async function refreshSight(campaign: CampaignRow): Promise<void> {
  const sceneId = campaign.activeSceneId;
  if (!sceneId || !(await litScene(sceneId))) return;
  await inOrder(sceneId, () => emitLit(campaign.id, sceneId, null, null));
}

/** The fog changed (or the built map, or the lighting): everyone gets the fog, the map pieces and the tokens they can now see. */
export async function emitFog(campaign: CampaignRow, changed: Pick<SceneRow, "id">): Promise<void> {
  await inOrder(changed.id, async () => {
    const scene = await sceneRow(changed.id);
    if (!scene) return;
    const chars = await charactersInfo(campaign.id);
    const settings = settingsOf(campaign.settings);
    const tokens = await tokensOf(scene.id);
    const viewers = (await audienceOf(campaign)).filter((v) => seesScene(campaign, scene.id, v));
    const vision = await visionOf(campaign, scene, viewers);
    const loaded = new Set(viewers.map((v) => v.userId));
    await broadcast(campaign, "campfire:fog", (v) => {
      if (!seesScene(campaign, scene.id, v) || !loaded.has(v.userId)) return null;
      const out = sceneOut(scene, v, vision);
      const visible = tokens.filter((t) => tokenVisible(t, scene, v, chars, vision));
      if (vision.lighting && !v.gm) noteSent(scene.id, v.userId, { key: vision.key(v), tokens: new Set(visible.map((t) => t.id)), pieces: piecesOf(out.built) });
      return { sceneId: scene.id, fog: out.fog, built: out.built, lighting: out.lighting, vision: vision.view(v), tokens: visible.map((t) => tokenOut(t, v, chars, settings)) };
    });
  });
  if (campaign.combat && changed.id === campaign.activeSceneId) await emitCombat(campaign);
}

export async function sceneList(campaign: CampaignRow) {
  const rows = await db
    .select({ id: campfireScenes.id, name: campfireScenes.name, position: campfireScenes.position })
    .from(campfireScenes)
    .where(eq(campfireScenes.campaignId, campaign.id))
    .orderBy(asc(campfireScenes.position), asc(campfireScenes.createdAt));
  return rows.map((r) => ({ ...r, active: r.id === campaign.activeSceneId }));
}

/** A scene changed, was activated or deleted. Players hear only about the active one (and the list). */
export async function emitScene(campaign: CampaignRow, op: "upsert" | "activate" | "delete", sceneId: string): Promise<void> {
  const fresh = (await campaignRow(campaign.id)) ?? campaign;
  const scene = op === "delete" ? null : await sceneRow(sceneId);
  const allScenes = await sceneList(fresh);
  const chars = op === "activate" ? await charactersInfo(fresh.id) : null;
  const tokens = op === "activate" && scene ? await tokensOf(scene.id) : [];
  const settings = settingsOf(fresh.settings);
  const viewers = await audienceOf(fresh);
  const vision = scene ? await visionOf(fresh, scene, viewers.filter((v) => seesScene(fresh, scene.id, v))) : null;
  await broadcast(fresh, "campfire:scene", (v) => {
    const visible = !!scene && seesScene(fresh, scene.id, v);
    if (!v.gm && op === "upsert" && !visible) return null;
    if (scene) forgetSent(scene.id, v.userId);
    return {
      op,
      sceneId,
      scene: visible ? sceneOut(scene!, v, vision!) : null,
      ...(visible ? { vision: vision!.view(v) } : {}),
      scenes: v.gm ? allScenes : allScenes.filter((s) => s.active),
      ...(op === "activate" && visible ? { tokens: tokens.filter((t) => tokenVisible(t, scene!, v, chars!, vision!)).map((t) => tokenOut(t, v, chars!, settings)) } : {}),
    };
  });
}

/** A character changed: the owner and GMs get it all, other players a PC's public part. */
export async function emitCharacter(
  campaign: CampaignRow,
  characterId: string,
  /** For a delete: what it was, so only people who could see it hear it's gone. */
  gone?: { kind: string; ownerId: string | null },
): Promise<void> {
  const [row] = await db.select().from(campfireCharacters).where(eq(campfireCharacters.id, characterId));
  await broadcast(campaign, "campfire:character", (v) => {
    if (!row) return v.gm || !gone || gone.kind === "pc" || gone.ownerId === v.userId ? { op: "delete", characterId } : null;
    const out = characterOut(row, v);
    return out ? { op: "upsert", character: out } : null;
  });
  // Its senses, or being blinded, may have changed.
  await refreshSight(campaign);
}

export async function emitCombat(campaign: CampaignRow, only?: string[]): Promise<void> {
  const fresh = (await campaignRow(campaign.id)) ?? campaign;
  const viewers = (await audienceOf(fresh)).filter((v) => !only || only.includes(v.userId));
  const visible = await visibleTokenIdsFor(fresh, viewers);
  const known = new Set(viewers.map((v) => v.userId));
  await broadcast(fresh, "campfire:combat", (v) => (known.has(v.userId) ? { combat: combatOut(fresh.combat, v, visible(v)) } : null), only);
}

/** Per viewer, which tokens of the active scene they can see (for the turn order). */
export async function visibleTokenIdsFor(campaign: CampaignRow, viewers: readonly Viewer[]): Promise<(v: Viewer) => Map<string, string>> {
  const scene = campaign.activeSceneId ? await sceneRow(campaign.activeSceneId) : null;
  const tokens = scene ? await tokensOf(scene.id) : [];
  const chars = await charactersInfo(campaign.id);
  const vision = scene ? await visionOf(campaign, scene, viewers) : null;
  // Turn order entries may be tokens on any scene: GMs see all of them anyway.
  return (v) => new Map(scene ? tokens.filter((t) => tokenVisible(t, scene, v, chars, vision!)).map((t) => [t.id, shownName(t, v, chars)]) : []);
}

export async function emitPending(campaign: CampaignRow): Promise<void> {
  const rows = await db.select().from(campfirePending).where(eq(campfirePending.campaignId, campaign.id)).orderBy(asc(campfirePending.createdAt));
  const pending = rows.map(pendingOut);
  await broadcast(campaign, "campfire:pending", (v) => (v.gm ? { pending } : null));
}

/** Locked-door requests: every one for GMs, a player's own for them. */
export async function requestsOf(campaign: CampaignRow): Promise<(v: Viewer) => DoorRequest[]> {
  const rows = await db.select().from(campfireRequests).where(eq(campfireRequests.campaignId, campaign.id)).orderBy(asc(campfireRequests.createdAt));
  const all = rows.map((r) => ({ id: r.id, campaignId: r.campaignId, sceneId: r.sceneId, tokenId: r.tokenId, wallId: r.wallId, kind: r.kind as DoorRequest["kind"], dc: r.dc, total: r.total, createdBy: r.createdBy, createdAt: r.createdAt.toISOString() }));
  // Players aren't told the DC, only that they may roll (0 stands for "set").
  return (v) => (v.gm ? all : all.filter((r) => r.createdBy === v.userId).map((r) => ({ ...r, dc: r.dc === null ? null : 0 })));
}
export async function emitRequests(campaign: CampaignRow): Promise<void> {
  const requests = await requestsOf(campaign);
  // Older apps don't know this event, but its number must not look like a gap to them.
  for (const v of await audienceOf(campaign)) sendCampfireLight(v.userId, campaign.id, "campfire:requests", { requests: requests(v) }, { event: "campfire:presence", payload: { present: presentAt(campaign.id) } });
}

export async function membersOf(campaign: CampaignRow): Promise<CampaignMember[]> {
  const rows = await db
    .select({ userId: campfireMembers.userId, role: campfireMembers.role, username: users.username, displayName: users.displayName, avatarVersion: users.avatarVersion })
    .from(campfireMembers)
    .innerJoin(users, eq(users.id, campfireMembers.userId))
    .where(eq(campfireMembers.campaignId, campaign.id))
    .orderBy(asc(campfireMembers.joinedAt));
  const roles = await rolesAt(campaign, rows.map((r) => r.userId));
  return rows
    .filter((r) => roles.has(r.userId))
    .map((r) => ({
      userId: r.userId,
      role: roles.get(r.userId)!,
      user: { id: r.userId, username: r.username, displayName: r.displayName, avatarVersion: r.avatarVersion },
    }));
}

export const ROLL_PAGE = 100;

/** The newest rolls this viewer may see (before a time, for history pages). */
/** 100 at a time (the table opens with the newest 100; "Show older rolls" pages back). */
export async function rollsFor(campaignId: string, v: Viewer, before: Date | null = null, limit = ROLL_PAGE) {
  return db
    .select()
    .from(campfireRolls)
    .where(
      and(
        eq(campfireRolls.campaignId, campaignId),
        before ? lt(campfireRolls.createdAt, before) : undefined,
        v.gm
          ? undefined
          : or(
              eq(campfireRolls.visibility, "all"),
              eq(campfireRolls.userId, v.userId),
              and(eq(campfireRolls.visibility, "whisper"), sql`${v.userId}::uuid = any(${campfireRolls.whisperTo})`),
            ),
      ),
    )
    .orderBy(desc(campfireRolls.createdAt))
    .limit(limit);
}

/** GET /campfire/campaigns/:id: the whole table for one viewer. */
export async function tableState(t: Table): Promise<TableState> {
  const v = viewerOf(t);
  const c = t.campaign;
  const scene = c.activeSceneId ? await sceneRow(c.activeSceneId) : null;
  const chars = await db.select().from(campfireCharacters).where(eq(campfireCharacters.campaignId, c.id)).orderBy(asc(campfireCharacters.createdAt));
  const info = charInfo(chars);
  const settings = settingsOf(c.settings);
  const vision = scene ? await visionOf(c, scene, [v], { mayRefuse: true }) : null;
  // Read before what's sent below: a change meanwhile sends them their whole view again.
  const seq = currentSeq(c.id, t.userId);
  if (scene) forgetSent(scene.id, t.userId);
  const tokens = scene ? (await tokensOf(scene.id)).filter((tk) => tokenVisible(tk, scene, v, info, vision!)) : [];
  const rolls = await rollsFor(c.id, v);
  const handouts = await db.select().from(campfireHandouts).where(eq(campfireHandouts.campaignId, c.id)).orderBy(asc(campfireHandouts.createdAt));
  const tracks = await db.select().from(campfireTracks).where(eq(campfireTracks.campaignId, c.id)).orderBy(asc(campfireTracks.createdAt));
  const pending = t.gm ? await db.select().from(campfirePending).where(eq(campfirePending.campaignId, c.id)).orderBy(asc(campfirePending.createdAt)) : [];
  const scenes = await sceneList(c);
  return {
    campaign: { ...campaignOut(c, t), canDelete: c.createdBy === t.userId || t.admin },
    myRole: t.role,
    seq,
    members: await membersOf(c),
    scenes: t.gm ? scenes : scenes.filter((s) => s.active),
    scene: scene ? sceneOut(scene, v, vision!) : null,
    vision: vision?.view(v) ?? null,
    requests: (await requestsOf(c))(v),
    tokens: tokens.map((tk) => tokenOut(tk, v, info, settings)),
    characters: chars.map((ch) => characterOut(ch, v)).filter((x): x is CharacterView => !!x),
    combat: combatOut(c.combat, v, new Map(tokens.map((tk) => [tk.id, shownName(tk, v, info)]))),
    music: c.music,
    pending: pending.map(pendingOut),
    rolls: rolls.map(rollOut),
    handouts: handouts.filter((h) => handoutVisible(h, v)).map(handoutSummary),
    tracks: tracks.map(trackOut),
    present: presentAt(c.id),
    serverNow: Date.now(),
  };
}

/** Tokens of several ids, with their scenes (for attacks and the turn order). */
export async function tokensWithScenes(ids: string[]): Promise<{ token: TokenRow; scene: SceneRow }[]> {
  if (!ids.length) return [];
  const rows = await db
    .select({ token: campfireTokens, scene: campfireScenes })
    .from(campfireTokens)
    .innerJoin(campfireScenes, eq(campfireScenes.id, campfireTokens.sceneId))
    .where(inArray(campfireTokens.id, ids));
  return rows;
}

