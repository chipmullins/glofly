import { randomUUID } from "node:crypto";
import express, { Router } from "express";
import { z } from "zod";
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import {
  BACKUP_JSON_BYTES,
  BACKUP_VERSION,
  CAMPFIRE_LIMITS,
  DEFAULT_CAMPAIGN_SETTINGS,
  HOMEBREW_KINDS,
  HUB_LIMITS,
  isColor,
  isMapTheme,
  normalizeBuilt,
  normalizeFog,
  normalizeGrid,
  normalizeHomebrew,
  normalizeLighting,
  normalizeLoot,
  normalizeProgress,
  normalizeSheet,
  normalizeStats,
  normalizeTableRows,
  normalizeTokenLight,
  normalizeTokenVision,
  parseDice,
  tooManyWalls,
  type BackupScene,
  type BackupToken,
  type CampaignBackup,
  type HomebrewKind,
  type Token,
  type TokenBar,
} from "@glofly/shared";
import { db } from "../db";
import {
  campfireCampaigns,
  campfireCharacters,
  campfireFiles,
  campfireHandouts,
  campfireHomebrew,
  campfireJournal,
  campfireMembers,
  campfireQuests,
  campfireScenes,
  campfireSessions,
  campfireSounds,
  campfireTables,
  campfireTokens,
  campfireTracks,
} from "../db/schema";
import { storage } from "../storage";
import { homeFor, inHome, settingsOf, type CampaignRow, type Table } from "./perms";
import { bad, cleanText, firstIssue, limiter, me, tableOr } from "./http";
import { removeStored } from "./files";
import { ddbUrl } from "./content";
import { SOUND_MAX_SECONDS, SOUNDS_PER_CAMPAIGN } from "./roundB";
import { charactersInfo, broadcast, emitScene, tokensOf } from "./state";
import { campaignOut, sceneOut, type TokenRow } from "./view";
import { sceneTable, settingsInput } from "./routes";
import { visionOf } from "./vision";

// Campfire 1.1: a campaign as a file, a copy of a campaign, and a copy of a scene.
//
//   GET    /campfire/campaigns/:id/backup       (GM) campaign.json; the app adds the files it lists and zips them
//   POST   /campfire/campaigns/:id/restore      (GM, a new empty campaign) { backup, files: { old id: new id } }
//   POST   /campfire/campaigns/:id/duplicate    (GM) { name, fresh? } a copy in the same place
//   POST   /campfire/scenes/:id/duplicate       (GM) { name?, creatures? }
//
// Restoring trusts nothing in the file: pictures and music come in through the usual upload (checked
// and saved again), and every part of campaign.json goes through the same cleaning as when an app
// saves it. People named in it only count if they're in this campaign's place.

export const backupRouter = Router();
const readLimiter = limiter("campfire:backup", 20, 60 * 60 * 1000, "That's a lot of backups. Try again later.");
const makeLimiter = limiter("campfire:restore", 10, 60 * 60 * 1000, "That's a lot of new campaigns. Try again later.");
const changeLimiter = limiter("campfire:copy", 30, 60 * 1000, "That's a lot of copies. Wait a moment and try again.");

const tokenBackup = (k: TokenRow): BackupToken => ({
  layer: k.layer as Token["layer"],
  name: k.name,
  imageFileId: k.imageFileId,
  x: k.x,
  y: k.y,
  w: k.w,
  h: k.h,
  rotation: k.rotation,
  bars: k.bars,
  conditions: k.conditions,
  aura: k.aura,
  showName: k.showName,
  controlledBy: k.controlledBy,
  z: k.z,
  characterId: k.characterId,
  elevation: k.elevation,
  locked: k.locked,
  light: k.light,
  vision: k.vision,
});

/** Everything in a campaign. `fresh`: the adventure without the party (nobody's characters, sessions, loot or notes on what happened). */
export async function collectBackup(c: CampaignRow, fresh = false): Promise<CampaignBackup> {
  const of = eq;
  // Someone taken off the table doesn't get a seat, a character or a handout in the copy.
  const off = new Set((await db.select({ userId: campfireMembers.userId }).from(campfireMembers).where(and(eq(campfireMembers.campaignId, c.id), isNotNull(campfireMembers.removedAt)))).map((m) => m.userId));
  const still = (l: string[]) => l.filter((u) => !off.has(u));
  const characters = (await db.select().from(campfireCharacters).where(of(campfireCharacters.campaignId, c.id)).orderBy(asc(campfireCharacters.createdAt))).filter((ch) => !fresh || (ch.kind !== "pc" && !ch.ownerId));
  const kept = new Set(characters.map((ch) => ch.id));
  const scenes: BackupScene[] = [];
  for (const s of await db.select().from(campfireScenes).where(of(campfireScenes.campaignId, c.id)).orderBy(asc(campfireScenes.position), asc(campfireScenes.createdAt))) {
    const tokens = (await tokensOf(s.id)).filter((k) => !fresh || (!k.controlledBy.length && (!k.characterId || kept.has(k.characterId))));
    scenes.push({
      id: s.id,
      name: s.name,
      position: s.position,
      widthPx: s.widthPx,
      heightPx: s.heightPx,
      grid: normalizeGrid(s.grid),
      backgroundFileId: s.backgroundFileId,
      theme: s.theme,
      built: normalizeBuilt(s.built),
      // Starting afresh, what was revealed by hand is covered again.
      fog: fresh ? { ...normalizeFog(s.fog), revealed: [] } : normalizeFog(s.fog),
      lighting: normalizeLighting(s.lighting),
      musicTrackId: s.musicTrackId,
      tokens: tokens.map((k) => ({ ...tokenBackup(k), controlledBy: still(k.controlledBy) })),
    });
  }
  const homebrew = await db.select().from(campfireHomebrew).where(of(campfireHomebrew.campaignId, c.id)).orderBy(asc(campfireHomebrew.createdAt));
  const tables = await db.select().from(campfireTables).where(of(campfireTables.campaignId, c.id)).orderBy(asc(campfireTables.createdAt));
  const handouts = await db.select().from(campfireHandouts).where(of(campfireHandouts.campaignId, c.id)).orderBy(asc(campfireHandouts.createdAt));
  const tracks = await db.select().from(campfireTracks).where(of(campfireTracks.campaignId, c.id)).orderBy(asc(campfireTracks.createdAt));
  const sounds = await db.select().from(campfireSounds).where(of(campfireSounds.campaignId, c.id)).orderBy(asc(campfireSounds.createdAt));
  const sessions = fresh ? [] : await db.select().from(campfireSessions).where(of(campfireSessions.campaignId, c.id)).orderBy(asc(campfireSessions.number));
  const quests = await db.select().from(campfireQuests).where(of(campfireQuests.campaignId, c.id)).orderBy(asc(campfireQuests.sort), asc(campfireQuests.createdAt));
  const journal = await db.select().from(campfireJournal).where(of(campfireJournal.campaignId, c.id)).orderBy(asc(campfireJournal.createdAt));
  // Only files something here still uses.
  const used = new Set(
    [
      c.bannerFileId,
      ...characters.map((x) => x.portraitFileId),
      ...scenes.flatMap((s) => [s.backgroundFileId, ...s.tokens.map((k) => k.imageFileId)]),
      ...handouts.map((h) => h.imageFileId),
      ...tracks.map((x) => x.fileId),
      ...sounds.map((x) => x.fileId),
      ...journal.map((j) => j.pictureFileId),
    ].filter((x): x is string => !!x),
  );
  const files = (await db.select().from(campfireFiles).where(of(campfireFiles.campaignId, c.id))).filter((f) => used.has(f.id));
  return {
    glofly: "campaign",
    version: BACKUP_VERSION,
    savedAt: new Date().toISOString(),
    name: c.name,
    pitch: c.pitch,
    settings: settingsOf(c.settings),
    progress: c.progress && !fresh ? normalizeProgress(c.progress) : null,
    loot: c.loot && !fresh ? normalizeLoot(c.loot) : null,
    bannerFileId: c.bannerFileId,
    activeSceneId: c.activeSceneId,
    files: files.map((f) => ({ id: f.id, kind: f.kind as CampaignBackup["files"][number]["kind"], mime: f.mime, bytes: f.bytes })),
    scenes,
    characters: characters.map((x) => ({ id: x.id, ownerId: x.ownerId && off.has(x.ownerId) ? null : x.ownerId, companionOf: x.companionOf, kind: x.kind === "pc" ? "pc" : "npc", name: x.name, portraitFileId: x.portraitFileId, sheet: normalizeSheet(x.sheet), ddbUrl: x.ddbUrl, srdMonster: x.srdMonster })),
    homebrew: homebrew.map((h) => ({ id: h.id, kind: h.kind as HomebrewKind, name: h.name, data: h.data, shared: h.shared })),
    tables: tables.map((x) => ({ id: x.id, name: x.name, dice: x.dice, rows: x.rows, shared: x.shared })),
    handouts: handouts.map((h) => ({ title: h.title, body: h.body, imageFileId: h.imageFileId, shared: fresh ? "gm" : (h.shared as "all" | "gm" | "some"), sharedWith: fresh ? [] : still(h.sharedWith) })),
    tracks: tracks.map((x) => ({ id: x.id, fileId: x.fileId, title: x.title })),
    sounds: sounds.map((x) => ({ fileId: x.fileId, name: x.name })),
    sessions: sessions.map((s) => ({ number: s.number, title: s.title, startsAt: s.startsAt?.toISOString() ?? null, recap: s.recap, posted: !!s.recapPostedAt, before: s.before, stats: s.stats })),
    quests: quests.map((q) => ({ title: q.title, detail: q.detail, giver: q.giver, status: fresh ? "open" : (q.status as "open" | "done" | "failed"), hidden: q.hidden || fresh, sort: q.sort })),
    journal: journal.map((j) => ({ kind: j.kind as "npc", name: j.name, text: j.text, hidden: j.hidden || fresh, gmNotes: j.gmNotes, pictureFileId: j.pictureFileId })),
  };
}

backupRouter.get("/campaigns/:id/backup", readLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { gm: true });
  if (!t) return;
  res.setHeader("Cache-Control", "no-store");
  res.json(await collectBackup(t.campaign));
});

// ───────────── Putting one back ─────────────

const plain = (max: number) => z.preprocess((v) => (typeof v === "string" ? v : ""), z.string().transform((s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max)));
const long = (max: number) => z.preprocess((v) => (typeof v === "string" ? v : ""), z.string().transform((s) => s.replace(/\u0000/g, "").slice(0, max)));
const ref = z.uuid().nullable().catch(null);
const flag = z.boolean().catch(false);
const int = (lo: number, hi: number, def: number) => z.number().finite().transform((n) => Math.round(Math.min(hi, Math.max(lo, n)))).catch(def);
const bar = z
  .object({ value: z.number().int().min(-99_999).max(99_999).nullable(), max: z.number().int().min(0).max(99_999).nullable(), color: z.string().refine(isColor), show: z.enum(["all", "owner", "gm"]) })
  .nullable()
  .catch(null);
const tooMany = (what: string, n: number) => `That backup has more ${what} than a campaign can have (${n}).`;
const list = <T extends z.ZodType>(item: T, max: number, what: string) => z.array(item).max(max, tooMany(what, max)).default([]);

const tokenIn = z.object({
  layer: z.enum(["map", "tokens", "gm"]).catch("gm"),
  name: plain(CAMPFIRE_LIMITS.tokenName),
  imageFileId: ref,
  x: int(-100_000, 100_000, 0),
  y: int(-100_000, 100_000, 0),
  w: int(1, 20, 1),
  h: int(1, 20, 1),
  rotation: int(0, 359, 0),
  bars: z.array(bar).max(3).catch([]).transform((l) => [0, 1, 2].map((i) => (l[i] ?? null) as TokenBar | null)),
  conditions: z.array(z.string().regex(/^[a-z0-9-]{1,24}$/)).max(24).catch([]),
  aura: z.object({ radiusFt: z.number().min(0).max(1000), color: z.string().refine(isColor) }).nullable().catch(null),
  showName: z.boolean().catch(true),
  controlledBy: z.array(z.uuid()).max(20).catch([]),
  z: int(-10_000, 10_000, 0),
  characterId: ref,
  elevation: int(-1000, 10_000, 0),
  locked: flag,
  light: z.unknown().transform(normalizeTokenLight),
  vision: z.unknown().transform(normalizeTokenVision),
});

const L = CAMPFIRE_LIMITS;
const backupInput = z.object({
  glofly: z.literal("campaign", "That isn't a Campfire backup."),
  version: z.number().int().min(1).max(BACKUP_VERSION, "That backup is from a newer Glofly. Update first."),
  pitch: plain(HUB_LIMITS.pitch),
  settings: z.unknown(),
  progress: z.unknown(),
  loot: z.unknown(),
  bannerFileId: ref,
  activeSceneId: ref,
  scenes: list(
    z.object({
      id: z.uuid(),
      name: plain(L.sceneName),
      widthPx: int(100, 20_000, 2100),
      heightPx: int(100, 20_000, 1400),
      grid: z.unknown(),
      backgroundFileId: ref,
      theme: z.string().catch("stone"),
      built: z.unknown(),
      fog: z.unknown(),
      lighting: z.unknown(),
      musicTrackId: ref,
      tokens: list(tokenIn, L.tokensPerScene, "tokens in a scene"),
    }),
    L.scenesPerCampaign,
    "scenes",
  ),
  characters: list(
    z.object({
      id: z.uuid(),
      ownerId: ref,
      companionOf: ref,
      kind: z.enum(["pc", "npc"]).catch("npc"),
      name: plain(L.characterName),
      portraitFileId: ref,
      sheet: z.unknown(),
      ddbUrl: z.unknown().transform((v) => { const p = ddbUrl.safeParse(v ?? null); return p.success ? (p.data ?? null) : null; }),
      srdMonster: z.string().regex(/^[a-z0-9-]{1,80}$/).nullable().catch(null),
    }),
    L.characters,
    "characters",
  ),
  homebrew: list(z.object({ id: z.uuid(), kind: z.enum(HOMEBREW_KINDS as unknown as ["item", ...HomebrewKind[]]), name: plain(HUB_LIMITS.title), data: z.unknown(), shared: flag }), HUB_LIMITS.homebrew, "homebrew entries"),
  tables: list(z.object({ id: z.uuid(), name: plain(60), dice: z.string().max(40).refine((d) => parseDice(d).ok, "A table in that backup has dice that don't work."), rows: z.unknown(), shared: flag }), L.tables, "rollable tables"),
  handouts: list(z.object({ title: plain(L.handoutTitle), body: long(L.handoutBody), imageFileId: ref, shared: z.enum(["all", "gm", "some"]).catch("gm"), sharedWith: z.array(z.uuid()).max(100).catch([]) }), L.handouts, "handouts"),
  tracks: list(z.object({ id: z.uuid(), fileId: z.uuid(), title: plain(L.trackTitle) }), L.tracks, "music tracks"),
  sounds: list(z.object({ fileId: z.uuid(), name: plain(40) }), SOUNDS_PER_CAMPAIGN, "sounds"),
  sessions: list(z.object({ number: int(0, 9999, 1), title: plain(HUB_LIMITS.title), startsAt: z.iso.datetime().nullable().catch(null), recap: long(HUB_LIMITS.recap), posted: flag, before: flag, stats: z.unknown() }), HUB_LIMITS.sessions, "sessions"),
  quests: list(z.object({ title: plain(HUB_LIMITS.title), detail: long(2000), giver: plain(80), status: z.enum(["open", "done", "failed"]).catch("open"), hidden: flag, sort: int(0, 10_000, 0) }), HUB_LIMITS.quests, "quests"),
  journal: list(z.object({ kind: z.enum(["npc", "place", "item", "lore"]).catch("lore"), name: plain(HUB_LIMITS.title), text: long(HUB_LIMITS.text), hidden: z.boolean().catch(true), gmNotes: long(HUB_LIMITS.text), pictureFileId: ref }), HUB_LIMITS.journal, "journal entries"),
});
type BackupIn = z.infer<typeof backupInput>;

const SHEET_BYTES = 128 * 1024;

/** Problems that would only show halfway through saving, found first. */
function problemIn(b: BackupIn): string | null {
  const damaged = "That backup can't be read. It may be damaged.";
  for (const l of [b.scenes, b.characters, b.homebrew, b.tables, b.tracks]) if (new Set(l.map((x) => x.id)).size < l.length) return damaged;
  try {
    JSON.stringify(b);
  } catch {
    return damaged; // Nested so deep it can't be written down again.
  }
  for (const s of b.scenes) {
    const walls = tooManyWalls(s.built);
    if (walls) return `${s.name || "A scene"}: ${walls}`;
  }
  if (b.characters.some((c) => JSON.stringify(c.sheet ?? {}).length > SHEET_BYTES)) return "A character sheet in that backup is too big.";
  if (b.homebrew.some((h) => JSON.stringify(h.data ?? {}).length > 64_000)) return "A homebrew entry in that backup is too big.";
  return null;
}

/** Fills an empty campaign. `files`: which of its files each file in the backup became. */
async function applyBackup(t: Pick<Table, "campaign" | "userId">, b: BackupIn, files: Record<string, string>): Promise<{ row: CampaignRow } | { error: string; status: number }> {
  const c = t.campaign;
  const stored = new Map((await db.select().from(campfireFiles).where(eq(campfireFiles.campaignId, c.id))).map((f) => [f.id, f]));
  const file = (old: string | null, kinds: string[]): string | null => {
    const f = old && Object.hasOwn(files, old) ? stored.get(files[old]) : undefined;
    return f && kinds.includes(f.kind) ? f.id : null;
  };
  const PICTURES = ["handout", "map", "token", "portrait"];
  // People only count where they are: someone who isn't in this group or nebula isn't handed anything.
  const named = [...new Set([...b.characters.map((x) => x.ownerId), ...b.scenes.flatMap((s) => s.tokens.flatMap((k) => k.controlledBy)), ...b.handouts.flatMap((h) => h.sharedWith)].filter((x): x is string => !!x))].slice(0, 5000);
  const people = new Set(await inHome(c, named));
  const ids = (l: { id: string }[]) => new Map(l.map((x) => [x.id, randomUUID() as string]));
  const [sceneIds, charIds, brewIds, tableIds, trackIds] = [ids(b.scenes), ids(b.characters), ids(b.homebrew), ids(b.tables), ids(b.tracks)];
  const at = (m: Map<string, string>, id: string | null | undefined): string | null => (id ? (m.get(id) ?? null) : null);
  const settings = settingsInput.safeParse(b.settings);

  return db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(campfireCampaigns).where(and(eq(campfireCampaigns.id, c.id), isNull(campfireCampaigns.deletedAt))).for("update");
    if (!fresh) return { error: "That campaign isn't available.", status: 404 };
    if (!(await isEmpty(c.id, tx))) return { error: "Backups go into a new campaign, so nothing here gets overwritten.", status: 409 };
    const insertAll = async <R extends object>(rows: R[], put: (chunk: R[]) => Promise<unknown>) => {
      for (let i = 0; i < rows.length; i += 200) await put(rows.slice(i, i + 200));
    };
    const chars = b.characters.map((x) => {
      const sheet = normalizeSheet(x.sheet);
      sheet.inventory = sheet.inventory.map(({ homebrewId, ...i }) => ({ ...i, ...(at(brewIds, homebrewId) ? { homebrewId: at(brewIds, homebrewId)! } : {}) }));
      const ownerId = x.ownerId && people.has(x.ownerId) ? x.ownerId : x.kind === "pc" ? t.userId : null;
      return { id: charIds.get(x.id)!, campaignId: c.id, ownerId, kind: x.kind, name: x.name || "Someone", portraitFileId: file(x.portraitFileId, ["portrait", "token"]), sheet, ddbUrl: x.ddbUrl, srdMonster: x.srdMonster };
    });
    await insertAll(chars, (l) => tx.insert(campfireCharacters).values(l));
    for (const x of b.characters) {
      const master = b.characters.find((y) => y.id === x.companionOf && y.kind === "pc");
      if (master && x.kind === "npc") await tx.update(campfireCharacters).set({ companionOf: charIds.get(master.id)! }).where(eq(campfireCharacters.id, charIds.get(x.id)!));
    }
    const tracks = b.tracks.flatMap((x) => {
      const fileId = file(x.fileId, ["audio"]);
      return fileId ? [{ id: trackIds.get(x.id)!, campaignId: c.id, fileId, title: x.title || "Music", durationSec: stored.get(fileId)!.durationSec }] : [];
    });
    if (tracks.length) await tx.insert(campfireTracks).values(tracks);
    const trackIn = new Set(tracks.map((x) => x.id));
    for (const [i, s] of b.scenes.entries()) {
      const id = sceneIds.get(s.id)!;
      const track = at(trackIds, s.musicTrackId);
      await tx.insert(campfireScenes).values({
        id,
        campaignId: c.id,
        name: s.name || `Scene ${i + 1}`,
        position: i,
        widthPx: s.widthPx,
        heightPx: s.heightPx,
        grid: normalizeGrid(s.grid),
        theme: isMapTheme(s.theme) ? s.theme : "stone",
        built: normalizeBuilt(s.built),
        fog: normalizeFog(s.fog),
        lighting: normalizeLighting(s.lighting),
        backgroundFileId: file(s.backgroundFileId, ["map"]),
        musicTrackId: track && trackIn.has(track) ? track : null,
      });
      const tokens = s.tokens.map((k) => ({ ...k, sceneId: id, name: k.name || "Token", imageFileId: file(k.imageFileId, ["token", "portrait"]), characterId: at(charIds, k.characterId), controlledBy: k.controlledBy.filter((u) => people.has(u)) }));
      await insertAll(tokens, (l) => tx.insert(campfireTokens).values(l));
    }
    const brew = b.homebrew.flatMap((h) => {
      const data = normalizeHomebrew(h.kind, h.data ?? {}) as Record<string, unknown> | null;
      if (!data) return [];
      const { characterId, ...rest } = data;
      const linked = at(charIds, typeof characterId === "string" ? characterId : null);
      return [{ id: brewIds.get(h.id)!, campaignId: c.id, kind: h.kind, name: h.name || "Homebrew", data: (h.kind === "monster" && linked ? { ...rest, characterId: linked } : rest) as never, shared: h.shared, createdBy: t.userId }];
    });
    await insertAll(brew, (l) => tx.insert(campfireHomebrew).values(l));
    const tables = b.tables.flatMap((x) => {
      const rows = normalizeTableRows(x.rows);
      if (!rows.ok) return [];
      return [
        {
          id: tableIds.get(x.id)!,
          campaignId: c.id,
          name: x.name || "Table",
          dice: x.dice,
          shared: x.shared,
          createdBy: t.userId,
          rows: rows.rows.map(({ table, monster, ...r }) => ({
            ...r,
            ...(at(tableIds, table) ? { table: at(tableIds, table)! } : {}),
            // A row can place a homebrew monster by its id.
            ...(monster ? { monster: { ...monster, slug: brewIds.get(monster.slug) ?? monster.slug } } : {}),
          })),
        },
      ];
    });
    if (tables.length) await tx.insert(campfireTables).values(tables);
    if (b.handouts.length)
      await insertAll(
        b.handouts.map((h) => ({ campaignId: c.id, title: h.title || "Handout", body: h.body, imageFileId: file(h.imageFileId, PICTURES), shared: h.shared, sharedWith: h.shared === "some" ? h.sharedWith.filter((u) => people.has(u)) : [], createdBy: t.userId })),
        (l) => tx.insert(campfireHandouts).values(l),
      );
    const sounds = b.sounds.flatMap((x) => {
      const fileId = file(x.fileId, ["audio"]);
      const length = fileId ? stored.get(fileId)!.durationSec : null;
      return fileId && length && length <= SOUND_MAX_SECONDS ? [{ campaignId: c.id, fileId, name: x.name || "Sound" }] : [];
    });
    if (sounds.length) await tx.insert(campfireSounds).values(sounds);
    // (One "Before Campfire" at most; reminders for old dates are never sent again.)
    const firstBefore = b.sessions.findIndex((s) => s.before);
    await insertAll(
      b.sessions.map((s, i) => ({ campaignId: c.id, number: s.number, title: s.title, startsAt: s.startsAt ? new Date(s.startsAt) : null, recap: s.recap, recapPostedAt: s.posted ? new Date() : null, before: s.before && i === firstBefore, stats: s.stats ? normalizeStats(s.stats) : null, reminded: ["day", "soon"] })),
      (l) => tx.insert(campfireSessions).values(l),
    );
    await insertAll(b.quests.filter((q) => q.title).map((q) => ({ ...q, campaignId: c.id })), (l) => tx.insert(campfireQuests).values(l));
    await insertAll(b.journal.filter((j) => j.name).map(({ pictureFileId, ...j }) => ({ ...j, campaignId: c.id, pictureFileId: file(pictureFileId, PICTURES) })), (l) => tx.insert(campfireJournal).values(l));
    const loot = b.loot ? normalizeLoot(b.loot) : null;
    const [row] = await tx
      .update(campfireCampaigns)
      .set({
        pitch: b.pitch,
        settings: { ...DEFAULT_CAMPAIGN_SETTINGS, ...(settings.success ? settings.data : {}) },
        progress: b.progress ? normalizeProgress(b.progress) : null,
        loot: loot ? { ...loot, items: loot.items.map(({ homebrewId, ...i }) => ({ ...i, ...(at(brewIds, homebrewId) ? { homebrewId: at(brewIds, homebrewId)! } : {}) })) } : null,
        bannerFileId: file(b.bannerFileId, PICTURES),
        activeSceneId: at(sceneIds, b.activeSceneId) ?? sceneIds.get(b.scenes[0]?.id ?? "") ?? null,
        updatedAt: new Date(),
      })
      .where(eq(campfireCampaigns.id, c.id))
      .returning();
    return { row };
  });
}

/** Nothing made in it yet (files may be there: a restore uploads them first). */
export async function isEmpty(campaignId: string, q: Pick<typeof db, "select"> = db): Promise<boolean> {
  for (const table of [campfireScenes, campfireCharacters, campfireHomebrew, campfireTables, campfireHandouts, campfireTracks, campfireSounds, campfireSessions, campfireQuests, campfireJournal])
    if ((await q.select({ id: table.id }).from(table).where(eq(table.campaignId, campaignId)).limit(1)).length) return false;
  return true;
}

const bigJson = express.json({ limit: BACKUP_JSON_BYTES + 256 * 1024 });
let restoring = 0;
backupRouter.post(
  "/campaigns/:id/restore",
  makeLimiter,
  // Checked before the body is read, so only a game master of a new campaign can send this much.
  async (req, res, next) => {
    const t = await tableOr(res, req.params.id, { gm: true });
    if (!t) return;
    if (!(await isEmpty(t.campaign.id))) return bad(res, "Backups go into a new campaign, so nothing here gets overwritten.", 409);
    if (restoring >= 2) return bad(res, "Glofly is busy with other backups. Try again in a moment.", 503, "busy");
    res.locals.campfireTable = t;
    restoring++;
    res.once("close", () => restoring--);
    next();
  },
  bigJson,
  async (req, res) => {
    const t = res.locals.campfireTable as Table;
    const parsed = z.object({ backup: backupInput, files: z.record(z.uuid(), z.uuid()) }).safeParse(req.body);
    if (!parsed.success) return bad(res, readable(parsed.error));
    const problem = problemIn(parsed.data.backup);
    if (problem) return bad(res, problem, 413, "too_large");
    const out = await applyBackup(t, parsed.data.backup, parsed.data.files);
    if ("error" in out) return bad(res, out.error, out.status);
    await broadcast(out.row, "campfire:state", () => ({ reason: "restored" }));
    res.status(201).json(campaignOut(out.row, t));
  },
);

/** Our own messages as they are; anything else says where the file went wrong. */
function readable(e: z.ZodError): string {
  const i = e.issues[0];
  if (i && /backup/i.test(i.message)) return i.message;
  const where = i?.path.filter((p) => typeof p === "string" && p !== "backup").slice(0, 2).join(", ");
  return `That backup can't be read${where ? ` (${where})` : ""}. It may be damaged.`;
}

// ───────────── Copies ─────────────

backupRouter.post("/campaigns/:id/duplicate", makeLimiter, async (req, res) => {
  const t = await tableOr(res, req.params.id, { gm: true });
  if (!t) return;
  const parsed = z.object({ name: cleanText(CAMPFIRE_LIMITS.campaignName, "The name"), fresh: z.boolean().optional() }).strict().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const c = t.campaign;
  const place = c.homeConversationId ?? c.conversationId;
  const home = place ? await homeFor(c.homeConversationId ? "nebula" : "chat", place, me(res).id) : null;
  if (!home) return bad(res, "That place isn't available.", 404);
  if (!home.canCreate) return bad(res, home.why ?? "You can't start a campaign here.", 403, home.code ?? "forbidden");
  const backup = await collectBackup(c, parsed.data.fresh === true);
  const checked = backupInput.safeParse(backup);
  if (!checked.success) return bad(res, "This campaign can't be copied right now.", 409);
  const problem = problemIn(checked.data);
  if (problem) return bad(res, problem, 413, "too_large");
  const [row] = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"campfire:" + place}))`);
    const where = c.homeConversationId ? eq(campfireCampaigns.homeConversationId, place!) : eq(campfireCampaigns.conversationId, place!);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(campfireCampaigns).where(and(where, isNull(campfireCampaigns.deletedAt)));
    if (n >= CAMPFIRE_LIMITS.campaignsPerHome) return [];
    const rows = await tx
      .insert(campfireCampaigns)
      .values({ name: parsed.data.name, constellationId: c.constellationId, homeConversationId: c.homeConversationId, conversationId: c.conversationId, createdBy: t.userId, settings: { ...DEFAULT_CAMPAIGN_SETTINGS } })
      .returning();
    await tx.insert(campfireMembers).values({ campaignId: rows[0].id, userId: t.userId, role: "gm" });
    // Whoever was taken off this table stays off the copy.
    const off = await tx.select().from(campfireMembers).where(and(eq(campfireMembers.campaignId, c.id), isNotNull(campfireMembers.removedAt), ne(campfireMembers.userId, t.userId)));
    if (off.length) await tx.insert(campfireMembers).values(off.map((m) => ({ campaignId: rows[0].id, userId: m.userId, role: m.role, removedAt: m.removedAt, removedBy: m.removedBy }))).onConflictDoNothing();
    return rows;
  });
  if (!row) return bad(res, `A place can have up to ${CAMPFIRE_LIMITS.campaignsPerHome} campaigns.`, 409);
  const copied: string[] = [];
  try {
    const files: Record<string, string> = {};
    const from = backup.files.length ? await db.select().from(campfireFiles).where(inArray(campfireFiles.id, backup.files.map((f) => f.id))) : [];
    for (const f of from) {
      const id = randomUUID();
      const key = `campfire/${row.id}/${id}.${f.storageKey.split(".").pop()}`;
      if (!(await storage.copy(f.storageKey, key))) continue;
      copied.push(key);
      await db.insert(campfireFiles).values({ id, campaignId: row.id, kind: f.kind, storageKey: key, mime: f.mime, bytes: f.bytes, width: f.width, height: f.height, durationSec: f.durationSec, uploadedBy: t.userId });
      files[f.id] = id;
    }
    const out = await applyBackup({ campaign: row, userId: t.userId }, checked.data, files);
    if ("error" in out) throw new Error(out.error);
    // Game masters stay game masters (the copy is for the same table).
    const gms = await db.select({ userId: campfireMembers.userId }).from(campfireMembers).where(and(eq(campfireMembers.campaignId, c.id), eq(campfireMembers.role, "gm"), ne(campfireMembers.userId, t.userId)));
    if (gms.length) await db.insert(campfireMembers).values(gms.map((g) => ({ campaignId: row.id, userId: g.userId, role: "gm" }))).onConflictDoNothing();
    res.status(201).json(campaignOut(out.row, { role: "gm" }));
  } catch (err) {
    console.error("Campfire: copying a campaign failed:", err);
    await db.delete(campfireCampaigns).where(eq(campfireCampaigns.id, row.id)).catch(() => undefined);
    await removeStored(copied);
    bad(res, "The copy didn't work. Nothing was changed.", 500, "server_error");
  }
});

backupRouter.post("/scenes/:id/duplicate", changeLimiter, async (req, res) => {
  const found = await sceneTable(res, req.params.id, { gm: true });
  if (!found) return;
  const { t, scene } = found;
  const parsed = z.object({ name: cleanText(CAMPFIRE_LIMITS.sceneName, "The name").optional(), creatures: z.boolean().optional() }).strict().safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  const chars = await charactersInfo(t.campaign.id);
  // The map's own pictures always come along; the party never does (they're in one place at a time).
  const tokens = (await tokensOf(scene.id)).filter((k) => k.layer === "map" || (parsed.data.creatures !== false && !k.controlledBy.length && !chars.get(k.characterId ?? "")?.ownerId && chars.get(k.characterId ?? "")?.kind !== "pc"));
  const row = await db.transaction(async (tx) => {
    await tx.select({ id: campfireCampaigns.id }).from(campfireCampaigns).where(eq(campfireCampaigns.id, t.campaign.id)).for("update");
    const [{ n, last }] = await tx.select({ n: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${campfireScenes.position}), 0)::int` }).from(campfireScenes).where(eq(campfireScenes.campaignId, t.campaign.id));
    if (n >= CAMPFIRE_LIMITS.scenesPerCampaign) return `A campaign can have up to ${CAMPFIRE_LIMITS.scenesPerCampaign} scenes.`;
    // Each creature gets its own stat block, so hurting the copy doesn't hurt the first one.
    const from = [...new Set(tokens.flatMap((k) => (k.characterId ? [k.characterId] : [])))];
    const sheets = from.length ? await tx.select().from(campfireCharacters).where(inArray(campfireCharacters.id, from)) : [];
    const [{ had }] = await tx.select({ had: sql<number>`count(*)::int` }).from(campfireCharacters).where(eq(campfireCharacters.campaignId, t.campaign.id));
    if (had + sheets.length > CAMPFIRE_LIMITS.characters) return `A campaign can have up to ${CAMPFIRE_LIMITS.characters} characters. Copy the scene without its creatures instead.`;
    const now = new Map<string, string>();
    for (const ch of sheets) {
      const id = randomUUID();
      now.set(ch.id, id);
      await tx.insert(campfireCharacters).values({ id, campaignId: t.campaign.id, ownerId: null, kind: "npc", name: ch.name, portraitFileId: ch.portraitFileId, sheet: ch.sheet, srdMonster: ch.srdMonster });
    }
    const { id: _id, createdAt: _c, updatedAt: _u, ...same } = scene;
    const name = parsed.data.name ?? `${scene.name.slice(0, CAMPFIRE_LIMITS.sceneName - 7)} (copy)`;
    const [row] = await tx.insert(campfireScenes).values({ ...same, name, position: Math.min(1000, last + 1) }).returning();
    const copies = tokens.map((k) => ({ ...tokenBackup(k), sceneId: row.id, characterId: k.characterId ? (now.get(k.characterId) ?? null) : null, conditionTimers: k.conditionTimers }));
    for (let i = 0; i < copies.length; i += 200) await tx.insert(campfireTokens).values(copies.slice(i, i + 200));
    return row;
  });
  if (typeof row === "string") return bad(res, row, 409);
  await emitScene(t.campaign, "upsert", row.id);
  if (tokens.some((k) => k.characterId)) await broadcast(t.campaign, "campfire:state", (v) => (v.gm ? { reason: "scene" } : null));
  res.status(201).json(sceneOut(row, t, await visionOf(t.campaign, row, [t])));
});
