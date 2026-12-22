import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { Clipper, ClipType, PolyFillType, PolyType, type Path } from "clipper-lib";
import {
  boxSeen,
  builtLamps,
  exploredAt,
  exploredBytes,
  exploredGrid,
  exploredRuns,
  eyesAt,
  lamp,
  markSeen,
  moveIndex,
  normalizeBuilt,
  normalizeGrid,
  normalizeLighting,
  normalizeSheet,
  normalizeTokenVision,
  parseSenses,
  pathBlocked,
  pointInPolygon,
  pointSeen,
  pxPerFoot,
  shownToPlayers,
  sightIndex,
  tokenCenter,
  wallSegments,
  type BuiltMap,
  type BuiltWall,
  type DoorState,
  type ExploredGrid,
  type Eyes,
  type GridSettings,
  type Lamp,
  type Point,
  type SceneLighting,
  type SceneVisionView,
  type TokenVision,
  type VisionArea,
  type WallIndex,
} from "@glofly/shared";
import { db } from "../db";
import { campfireCharacters, campfireExplored, campfireTokens } from "../db/schema";
import { settingsOf, type CampaignRow } from "./perms";
import type { SceneRow, TokenRow, Viewer } from "./view";

// Campfire 1.1: what each player can see. Worked out only here, from the tokens as saved (a drag
// changes nobody's sight until it's dropped, so nobody can peek by dragging), and required by
// everything that sends a token or a scene (view.ts): forgetting it is a type error.
//
// A scene without lighting (null) behaves as before 1.1. Game masters see everything.

/** Pieces of a scene that only change when its map does. */
type World = { built: BuiltMap; forPlayers: BuiltMap; sight: WallIndex; move: WallIndex; lamps: Lamp[]; key: string; grid: GridSettings; perFoot: number };

const worlds = new Map<string, World>();
function worldOf(scene: SceneRow, los: boolean): World {
  const key = createHash("sha256").update(JSON.stringify([scene.id, los, scene.built, scene.grid, scene.widthPx, scene.heightPx])).digest("base64url");
  let w = worlds.get(key);
  if (!w) {
    const built = normalizeBuilt(scene.built);
    const grid = normalizeGrid(scene.grid);
    const segments = wallSegments(built);
    const sight = sightIndex(los ? segments.sight : [], scene.widthPx, scene.heightPx);
    const perFoot = pxPerFoot(grid);
    const lights = (built.lights ?? []).filter((l) => !l.layer || !built.layers?.some((x) => x.id === l.layer && x.hidden));
    w = { built, forPlayers: shownToPlayers(built), sight, move: moveIndex(segments.move, scene.widthPx, scene.heightPx), lamps: builtLamps(lights, sight, perFoot), key, grid, perFoot };
    if (worlds.size >= 32) worlds.delete(worlds.keys().next().value!);
    worlds.set(key, w);
  } else {
    // Recently used last.
    worlds.delete(key);
    worlds.set(key, w);
  }
  return w;
}

// Sight and light polygons are kept while nothing that shapes them changes.
const eyeCache = new Map<string, Eyes>();
const lampCache = new Map<string, Lamp>();
function kept<T>(cache: Map<string, T>, key: string, make: () => T): T {
  let v = cache.get(key);
  if (!v) {
    v = make();
    if (cache.size >= 1000) cache.delete(cache.keys().next().value!);
    cache.set(key, v);
  }
  return v;
}

/** What a player remembers of a scene. */
type Memory = { grid: string; bits: Uint8Array; doors: Record<string, string> };
const memories = new Map<string, Memory>();
const memoryKey = (sceneId: string, userId: string) => `${sceneId}:${userId}`;

type Sees = { eyes: Eyes[]; key: string; bits: Uint8Array; doors: Record<string, string> };

export type SceneVision = {
  sceneId: string;
  lighting: SceneLighting | null;
  /** Can this viewer see this token where it is now? (Its own rules, like "it's mine", are in view.ts.) */
  seesToken(t: Pick<TokenRow, "x" | "y" | "w" | "h">, v: Viewer): boolean;
  /** The built map as this viewer may have it (before the painted fog) */
  built(v: Viewer): BuiltMap;
  /** What apps draw (null: no lighting here, or a game master) */
  view(v: Viewer): SceneVisionView | null;
  /** Changes whenever what this viewer sees might */
  key(v: Viewer): string;
  /** Is a door in this viewer's sight right now? */
  seesWall(w: BuiltWall, v: Viewer): boolean;
};

/** Spots just off both sides of a wall, along its length (a wall itself blocks the line to it). */
function besideWall(w: Pick<BuiltWall, "points">, step: number): Point[] {
  const out: Point[] = [];
  for (let i = 1; i < w.points.length && out.length < 800; i++) {
    const [ax, ay] = w.points[i - 1];
    const [bx, by] = w.points[i];
    const len = Math.hypot(bx - ax, by - ay);
    if (!len) continue;
    const nx = (-(by - ay) / len) * 2;
    const ny = ((bx - ax) / len) * 2;
    const n = Math.min(100, Math.max(1, Math.ceil(len / step)));
    for (let k = 0; k < n; k++) {
      const x = ax + ((bx - ax) * (k + 0.5)) / n;
      const y = ay + ((by - ay) * (k + 0.5)) / n;
      out.push([x + nx, y + ny], [x - nx, y - ny]);
    }
  }
  return out;
}

/** Is any explored square (its middle), or any spot well inside the piece, both in the piece and explored? */
function areaExplored(poly: Point[], bits: Uint8Array, g: ExploredGrid): boolean {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let i = 1; i < 6; i++)
    for (let j = 1; j < 6; j++) {
      const p: Point = [x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * j) / 6];
      if (exploredAt(bits, g, p) && pointInPolygon(p, poly)) return true;
    }
  const c0 = Math.max(0, Math.floor((x0 - g.offsetX) / g.cell));
  const c1 = Math.min(g.cols - 1, Math.floor((x1 - g.offsetX) / g.cell));
  const r0 = Math.max(0, Math.floor((y0 - g.offsetY) / g.cell));
  const r1 = Math.min(g.rows - 1, Math.floor((y1 - g.offsetY) / g.cell));
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const p: Point = [g.offsetX + (c + 0.5) * g.cell, g.offsetY + (r + 0.5) * g.cell];
      if (exploredAt(bits, g, p) && pointInPolygon(p, poly)) return true;
    }
  return false;
}

/** A rectangle's corners, turned about its middle. */
function turned(o: { x: number; y: number; w: number; h: number; rotation: number }): Point[] {
  const a = (o.rotation * Math.PI) / 180;
  const [cx, cy, cos, sin] = [o.x + o.w / 2, o.y + o.h / 2, Math.cos(a), Math.sin(a)];
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => {
    const dx = (i * o.w) / 2;
    const dy = (j * o.h) / 2;
    return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
  });
}

function builtSeen(world: World, bits: Uint8Array, g: ExploredGrid, doors: Record<string, string>): BuiltMap {
  const b = world.forPlayers;
  return {
    floors: b.floors.filter((f) => areaExplored(f.points, bits, g)),
    walls: b.walls
      .filter((w) => besideWall(w, g.cell / 2).some((p) => exploredAt(bits, g, p)))
      // A door out of sight is as they last saw it.
      .map((w) => (w.door ? { ...w, door: { ...w.door, state: (doors[w.id] as DoorState | undefined) ?? "closed" } } : w)),
    objects: b.objects.filter((o) => areaExplored(turned(o), bits, g)),
    notes: [],
    ...(b.terrain?.length ? { terrain: b.terrain.filter((t) => areaExplored(t.points, bits, g)) } : {}),
  };
}

// ───────────── Shapes for drawing ─────────────

const SCALE = 10;
const toPath = (pts: readonly Point[]): Path => pts.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
function clip(type: number, a: Path[], b: Path[]): Path[] {
  if (!a.length) return [];
  if (!b.length && type !== ClipType.ctUnion) return type === ClipType.ctDifference ? a : [];
  const c = new Clipper();
  c.AddPaths(a, PolyType.ptSubject, true);
  if (b.length) c.AddPaths(b, PolyType.ptClip, true);
  const out: Path[] = [];
  c.Execute(type, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return out;
}
const union = (paths: Path[]): Path[] => (paths.length > 1 ? clip(ClipType.ctUnion, paths, []) : paths);
const overlap = (a: Path[], b: Path[]): Path[] => clip(ClipType.ctIntersection, a, b);
const toArea = (paths: Path[]): VisionArea =>
  Clipper.CleanPolygons(paths, 1.5)
    .filter((p) => p.length >= 3)
    .map((p) => p.map((q) => [q.X / SCALE, q.Y / SCALE] as Point));
const circle = ([x, y]: Point, r: number): Path =>
  Array.from({ length: 72 }, (_, i) => ({ X: Math.round((x + Math.cos((i * Math.PI) / 36) * r) * SCALE), Y: Math.round((y + Math.sin((i * Math.PI) / 36) * r) * SCALE) }));

function shapesFor(eyes: Eyes[], mode: SceneLighting["mode"], lamps: Lamp[]): SceneVisionView["shapes"] {
  const bright: Path[] = [];
  const dim: Path[] = [];
  const dark: Path[] = [];
  const open = eyes.filter((e) => !e.blinded);
  const sightOf = new Map(eyes.map((e) => [e, toPath(e.sight.points)] as const));
  const all = union(open.map((e) => sightOf.get(e)!));
  if (mode === "daylight") bright.push(...all);
  else {
    if (mode === "dim") dim.push(...all);
    const near = lamps.filter((l) => l.dim > 0);
    bright.push(...overlap(all, union(near.filter((l) => l.bright > 0).flatMap((l) => overlap([toPath(l.sight.points)], [circle(l.at, l.bright)])))));
    if (mode === "dark") dim.push(...overlap(all, union(near.flatMap((l) => overlap([toPath(l.sight.points)], [circle(l.at, l.dim)])))));
  }
  for (const e of eyes) {
    const reach = e.blinded ? e.blindsight : mode === "dark" ? Math.max(e.darkvision, e.blindsight) : 0;
    if (reach > 0) dark.push(...overlap([sightOf.get(e)!], [circle(e.at, reach)]));
    if (!e.blinded && e.truesight > 0 && mode !== "daylight") bright.push(...overlap([sightOf.get(e)!], [circle(e.at, e.truesight)]));
  }
  return { bright: toArea(union(bright)), dim: toArea(union(dim)), dark: toArea(union(dark)) };
}

// ───────────── Working it out ─────────────

const OPEN: Omit<SceneVision, "sceneId" | "built"> = { lighting: null, seesToken: () => true, view: () => null, key: () => "", seesWall: () => true };

type Loaded = { tokens: TokenRow[]; people: Map<string, { kind: string; ownerId: string | null; senses: TokenVision; blinded: boolean }> };

async function loadEyes(scene: SceneRow): Promise<Loaded> {
  const tokens = await db.select().from(campfireTokens).where(eq(campfireTokens.sceneId, scene.id));
  const ids = [...new Set(tokens.map((t) => t.characterId).filter((x): x is string => !!x))];
  const rows = ids.length
    ? await db.select({ id: campfireCharacters.id, kind: campfireCharacters.kind, ownerId: campfireCharacters.ownerId, sheet: campfireCharacters.sheet }).from(campfireCharacters).where(inArray(campfireCharacters.id, ids))
    : [];
  const people: Loaded["people"] = new Map();
  for (const r of rows) {
    const sheet = normalizeSheet(r.sheet);
    people.set(r.id, { kind: r.kind, ownerId: r.ownerId, senses: parseSenses(sheet.senses || sheet.monster?.senses), blinded: sheet.conditions.includes("blinded") });
  }
  return { tokens, people };
}

/**
 * What these people see on a scene. For players it also notes newly explored squares and the
 * doors in sight. `peek`: only look (a game master's "See as" must not explore for the player).
 */
export async function visionOf(campaign: CampaignRow, scene: SceneRow, viewers: readonly Viewer[], opts: { peek?: boolean } = {}): Promise<SceneVision> {
  const lighting = normalizeLighting(scene.lighting);
  if (!lighting) return { ...OPEN, sceneId: scene.id, built: () => shownToPlayers(normalizeBuilt(scene.built)) };
  const world = worldOf(scene, lighting.los);
  const g = exploredGrid(scene.widthPx, scene.heightPx, world.grid);
  const gridKey = [g.cell, g.cols, g.rows, g.offsetX, g.offsetY].join(":");
  const players = viewers.filter((v) => !v.gm);
  const seen = new Map<string, Sees>();
  let lamps = world.lamps;
  const views = new Map<string, SceneVisionView>();
  if (players.length) {
    const { tokens, people } = await loadEyes(scene);
    const center = (t: TokenRow) => tokenCenter(t, world.grid);
    // Lights carried by creatures the game master hid don't give them away.
    const carried = tokens
      .filter((t) => t.light && t.layer !== "gm")
      .map((t) => {
        const at = center(t);
        const l = t.light!;
        return kept(lampCache, `${world.key}|${at}|${l.bright}|${l.dim}|${l.color}`, () => lamp(t.id, at, l.bright, l.dim, l.color, world.sight, world.perFoot));
      });
    lamps = [...world.lamps, ...carried];
    const lampKey = createHash("sha256").update(JSON.stringify(carried.map((l) => [l.at, l.bright, l.dim, l.color]))).digest("base64url");
    const playedBy = (t: TokenRow, userId: string) => t.controlledBy.includes(userId) || (!!t.characterId && people.get(t.characterId)?.ownerId === userId);
    const isParty = (t: TokenRow) => t.controlledBy.length > 0 || (!!t.characterId && people.get(t.characterId)?.kind === "pc");
    const awake = tokens.filter((t) => t.layer !== "gm");
    const party = settingsOf(campaign.settings).partyVision === "party";
    const eyesOf = (t: TokenRow): [string, Eyes] => {
      const who = t.characterId ? people.get(t.characterId) : undefined;
      const senses = normalizeTokenVision(t.vision) ?? who?.senses ?? { darkvision: 0, blindsight: 0, truesight: 0 };
      const blinded = t.conditions.includes("blinded") || !!who?.blinded;
      const at = center(t);
      const key = `${world.key}|${at}|${senses.darkvision}|${senses.blindsight}|${senses.truesight}|${blinded}`;
      return [key, kept(eyeCache, key, () => eyesAt(at, senses, blinded, world.sight, world.perFoot))];
    };
    const missing = players.filter((p) => !memories.has(memoryKey(scene.id, p.userId))).map((p) => p.userId);
    if (missing.length) {
      const rows = await db.select().from(campfireExplored).where(and(eq(campfireExplored.sceneId, scene.id), inArray(campfireExplored.userId, missing)));
      for (const userId of missing) {
        const row = rows.find((r) => r.userId === userId);
        // Someone else may have loaded it while we waited: theirs is newer.
        if (memories.has(memoryKey(scene.id, userId))) continue;
        if (memories.size >= 2000) memories.delete(memories.keys().next().value!);
        memories.set(memoryKey(scene.id, userId), row ? { grid: row.grid, bits: new Uint8Array(row.bits), doors: { ...row.doors } } : { grid: gridKey, bits: new Uint8Array(exploredBytes(g)), doors: {} });
      }
    }
    for (const p of players) {
      const mine = awake.filter((t) => playedBy(t, p.userId));
      // Someone without a token here (watching, or their character fell) follows the party.
      const from = party || !mine.length ? awake.filter((t) => isParty(t) || playedBy(t, p.userId)) : mine;
      const pairs = from.map(eyesOf);
      const eyes = pairs.map(([, e]) => e);
      const known = memories.get(memoryKey(scene.id, p.userId));
      const usable = known && known.grid === gridKey && known.bits.length === exploredBytes(g);
      const fresh = (): Memory => ({ grid: gridKey, bits: new Uint8Array(exploredBytes(g)), doors: {} });
      let memory = usable ? known : fresh();
      if (opts.peek) memory = { ...memory, bits: memory.bits.slice(), doors: { ...memory.doors } };
      const now = lighting.remember ? memory.bits : new Uint8Array(exploredBytes(g));
      let changed = markSeen(now, g, eyes, lighting.mode, lamps);
      const doors = lighting.remember ? memory.doors : {};
      for (const w of world.forPlayers.walls) {
        if (!w.door || doors[w.id] === w.door.state) continue;
        if (!besideWall(w, g.cell / 2).some((q) => pointSeen(q, eyes, lighting.mode, lamps) !== null)) continue;
        doors[w.id] = w.door.state;
        changed = true;
      }
      if (lighting.remember && !opts.peek) {
        if (!usable) memories.set(memoryKey(scene.id, p.userId), memory);
        if (changed) await saveMemory(scene.id, p.userId, memory);
      }
      const key = createHash("sha256")
        .update(JSON.stringify([world.key, lampKey, lighting, pairs.map(([k]) => k).sort(), doors]))
        .update(now)
        .digest("base64url");
      seen.set(p.userId, { eyes, key, bits: now, doors });
    }
  }
  const nothing: BuiltMap = { floors: [], walls: [], objects: [], notes: [] };
  const maps = new Map<string, BuiltMap>();
  return {
    sceneId: scene.id,
    lighting,
    seesToken(t, v) {
      if (v.gm) return true;
      const s = seen.get(v.userId);
      return !!s && boxSeen(t.x, t.y, t.w * world.grid.size, t.h * world.grid.size, s.eyes, lighting.mode, lamps);
    },
    built(v) {
      const s = seen.get(v.userId);
      // Not worked out for this person: nothing, never everything.
      if (!s) return nothing;
      let b = maps.get(v.userId);
      if (!b) maps.set(v.userId, (b = builtSeen(world, s.bits, g, s.doors)));
      return b;
    },
    view(v) {
      const s = v.gm ? undefined : seen.get(v.userId);
      if (!s) return null;
      let out = views.get(v.userId);
      if (!out) {
        out = {
          sceneId: scene.id,
          shapes: shapesFor(s.eyes, lighting.mode, lamps),
          explored: { cell: g.cell, offsetX: g.offsetX, offsetY: g.offsetY, runs: exploredRuns(s.bits, g) },
          glows: lighting.mode === "daylight" ? [] : lamps.filter((l) => pointSeen(l.at, s.eyes, lighting.mode, lamps) !== null).map((l) => ({ x: l.at[0], y: l.at[1], radius: l.dim, color: l.color, flicker: world.built.lights?.some((x) => x.id === l.id && x.flicker) ?? false })),
        };
        views.set(v.userId, out);
      }
      return out;
    },
    key: (v) => (v.gm ? "" : (seen.get(v.userId)?.key ?? "none")),
    seesWall(w, v) {
      if (v.gm) return true;
      const s = seen.get(v.userId);
      return !!s && besideWall(w, g.cell / 2).some((q) => pointSeen(q, s.eyes, lighting.mode, lamps) !== null);
    },
  };
}

async function saveMemory(sceneId: string, userId: string, m: Memory): Promise<void> {
  const values = { grid: m.grid, bits: Buffer.from(m.bits), doors: { ...m.doors }, updatedAt: new Date() };
  await db
    .insert(campfireExplored)
    .values({ sceneId, userId, ...values })
    .onConflictDoUpdate({ target: [campfireExplored.sceneId, campfireExplored.userId], set: values })
    // The scene (or the person) was deleted meanwhile: nothing to remember.
    .catch((err: unknown) => {
      const code = (err as { code?: string; cause?: { code?: string } })?.cause?.code ?? (err as { code?: string })?.code;
      if (code !== "23503") throw err;
    });
}

/** "Forget explored areas": everyone starts this scene afresh. */
export async function forgetExplored(sceneId: string): Promise<void> {
  for (const key of memories.keys()) if (key.startsWith(sceneId + ":")) memories.delete(key);
  await db.delete(campfireExplored).where(eq(campfireExplored.sceneId, sceneId));
}

/** Do walls or closed doors stop this move? Scenes without lighting never do. */
export function moveBlocked(scene: SceneRow, points: readonly Point[]): boolean {
  const lighting = normalizeLighting(scene.lighting);
  return !!lighting && pathBlocked(worldOf(scene, lighting.los).move, points);
}
