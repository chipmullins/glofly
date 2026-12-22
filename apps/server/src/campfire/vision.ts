import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { Clipper, ClipType, PolyFillType, PolyType, type Path } from "clipper-lib";
import {
  boxSeen,
  builtLamps,
  crossesWall,
  exploredAt,
  exploredBytes,
  exploredGrid,
  exploredRuns,
  EYE_WORK,
  isFogged,
  eyesAt,
  lamp,
  LAMPS_WORK,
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
import { rolesAt, settingsOf, type CampaignRow } from "./perms";
import { fogOf, type SceneRow, type TokenRow, type Viewer } from "./view";

// Campfire 1.1: what each player can see. Worked out only here, from the tokens as saved (a drag
// changes nobody's sight until it's dropped, so nobody can peek by dragging), and required by
// everything that sends a token or a scene (view.ts): forgetting it is a type error.
//
// A scene without lighting (null) behaves as before 1.1. Game masters see everything.

/** Pieces of a scene that only change when its map does. */
type World = { built: BuiltMap; forPlayers: BuiltMap; shown: Map<string, BuiltWall>; doors: Map<string, KnownDoor>; sight: WallIndex; move: WallIndex; lamps: Lamp[]; key: string; grid: GridSettings; perFoot: number };

/** Doors as players may know them: a closed secret one is a wall (or, over a picture, nothing). */
type KnownDoor = { state: DoorState | "wall"; wall: BuiltWall; secret: boolean; playersOpen: boolean; spots: Point[] };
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
    const forPlayers = shownToPlayers(built);
    const shown = new Map(forPlayers.walls.map((x) => [x.id, x]));
    const hidden = (x: BuiltWall) => !!x.hidden || (!!x.layer && !!built.layers?.some((l) => l.id === x.layer && l.hidden));
    const g = exploredGrid(scene.widthPx, scene.heightPx, grid);
    const doors: World["doors"] = new Map();
    for (const x of built.walls) {
      if (!x.door || hidden(x)) continue;
      const secret = x.door.secret === true;
      doors.set(x.id, { state: secret && x.door.state !== "open" ? "wall" : x.door.state, wall: shown.get(x.id) ?? x, secret, playersOpen: x.door.playersOpen === true, spots: doorSpots(x, g.cell) });
    }
    w = { built, forPlayers, shown, doors, sight, move: moveIndex(segments.move, scene.widthPx, scene.heightPx), lamps: builtLamps(lights, sight, perFoot), key, grid, perFoot };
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
// Kept by how much they weigh (corners), not how many there are: one on a busy map is 1,000 times a
// plain one. The least recently used goes first.
class Kept<T> {
  private readonly map = new Map<string, { v: T; weight: number }>();
  private total = 0;
  constructor(private readonly most: number) {}
  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit.v;
  }
  set(key: string, v: T, weight: number): void {
    if (weight > this.most || this.map.has(key)) return;
    this.map.set(key, { v, weight });
    this.total += weight;
    for (const [k, x] of this.map) {
      if (this.total <= this.most) break;
      this.map.delete(k);
      this.total -= x.weight;
    }
  }
}
const eyeCache = new Kept<Eyes>(400_000);
const lampCache = new Kept<Lamp>(200_000);
const shapeCache = new Kept<SceneVisionView["shapes"]>(200_000);
const litCache = new Kept<{ bright: Path[]; dim: Path[] }>(200_000);
/** "Forget explored areas" counts up: work that started before it isn't saved after it. */
const forgotten = new Map<string, number>();

/**
 * Everyone shares this server, so sight may take so much of its time: for the tables one person made,
 * a few seconds at once, then about a seventh; for all tables together, about a third. Past that a
 * table's updates wait their turn, one at a time, and past a queue they're refused. When everyone
 * together is over, tables that have hardly used any still go first. (A normal table never gets near.)
 */
const BURST_MS = 4000;
const SHARE = 0.15;
const SHARE_ALL = 0.35;
const QUEUE = 60;
type Bucket = { left: number; at: number };
const spent = new Map<string, Bucket>();
const everyone: Bucket = { left: BURST_MS, at: 0 };
function fill(b: Bucket, share: number): Bucket {
  const now = performance.now();
  b.left = Math.min(BURST_MS, b.left + (now - b.at) * share);
  b.at = now;
  return b;
}
function bucketOf(owner: string): Bucket {
  let b = spent.get(owner);
  if (!b) {
    // Full ones are the same as new ones.
    if (spent.size > 2000) for (const [k, x] of spent) if (fill(x, SHARE).left >= BURST_MS) spent.delete(k);
    spent.set(owner, (b = { left: BURST_MS, at: performance.now() }));
  }
  return fill(b, SHARE);
}
const ownerOf = (c: CampaignRow): string => c.createdBy ?? c.id;
const mayGo = (owner: string): boolean => {
  const own = bucketOf(owner).left;
  return own > 0 && (fill(everyone, SHARE_ALL).left > 0 || own > BURST_MS * 0.75);
};
/** Passes running at once across the server: each reads from the database, which everything else needs too. */
const AT_ONCE = 4;
type Line = { running: boolean; first: (() => Promise<void>)[]; later: (() => Promise<void>)[] };
const lines = new Map<string, Line>();
let running = 0;
let wake: ReturnType<typeof setTimeout> | null = null;
export class TooBusy extends Error {
  readonly status = 429;
  /** Shown to the person (index.ts) */
  readonly say = "This table's map is too much for now. Try again in a moment.";
}
function next(): void {
  let held = false;
  for (const [owner, line] of [...lines]) {
    if (running >= AT_ONCE) return;
    if (line.running) continue;
    if (!mayGo(owner)) {
      held = true;
      continue;
    }
    const job = line.first.shift() ?? line.later.shift();
    if (!job) {
      lines.delete(owner);
      continue;
    }
    // To the back: every table gets its go.
    lines.delete(owner);
    lines.set(owner, line);
    line.running = true;
    running++;
    void job().finally(() => {
      line.running = false;
      running--;
      if (!line.first.length && !line.later.length) lines.delete(owner);
      next();
    });
  }
  if (held && !wake)
    wake = setTimeout(() => {
      wake = null;
      next();
    }, 50);
}
/**
 * Runs one pass of sight work, one at a time for the tables one person made. What was already saved
 * must reach everyone, so live updates go first and are never refused; reads and checks (`mayRefuse`)
 * are, once too many wait.
 */
function inTurn<T>(owner: string, mayRefuse: boolean, work: () => Promise<T>): Promise<T> {
  let line = lines.get(owner);
  if (!line) lines.set(owner, (line = { running: false, first: [], later: [] }));
  if (mayRefuse && line.later.length >= QUEUE) return Promise.reject(new TooBusy("Campfire: too much sight work waiting"));
  const { first, later } = line;
  return new Promise<T>((resolve, reject) => {
    (mayRefuse ? later : first).push(() => work().then(resolve, reject));
    next();
  });
}
let timing = false;
function timed<T>(owner: string, work: () => T): T {
  if (timing) return work();
  timing = true;
  const from = performance.now();
  try {
    return work();
  } finally {
    timing = false;
    const took = performance.now() - from;
    bucketOf(owner).left -= took;
    fill(everyone, SHARE_ALL).left -= took;
  }
}

/** Which of these people are game masters here (asked again after a few seconds). */
const gmCache = new Map<string, { at: number; gms: Set<string> }>();
export async function gmsOf(campaign: CampaignRow, userIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds)].sort();
  if (!ids.length) return new Set();
  const key = `${campaign.id}:${ids.join()}`;
  const hit = gmCache.get(key);
  if (hit && performance.now() - hit.at < 5000) return hit.gms;
  const roles = await rolesAt(campaign, ids);
  const gms = new Set(ids.filter((id) => roles.get(id) === "gm"));
  if (gmCache.size > 1000) gmCache.clear();
  gmCache.set(key, { at: performance.now(), gms });
  return gms;
}

/** What a player remembers of a scene. */
type Memory = { grid: string; bits: Uint8Array; doors: Record<string, string> };
const memories = new Map<string, Memory>();
const memoryKey = (sceneId: string, userId: string) => `${sceneId}:${userId}`;

/** Creatures one player looks through at most. */
const EYES = 24;
type Sees = { eyes: Eyes[]; eyeKey: string; key: string; bits: Uint8Array; doors: Record<string, string> };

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
  /** Has this viewer seen this spot (or the square next to it)? */
  knows(p: Point, v: Viewer): boolean;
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

/**
 * A door as this player last saw it: opening or closing one out of their sight changes nothing on
 * their map, and a secret one stays a wall (or nothing, over a picture) until they see it open.
 */
function knownDoor(d: KnownDoor, last: string | undefined, bits: Uint8Array, g: ExploredGrid): BuiltWall[] {
  if (!d.spots.some((p) => exploredAt(bits, g, p))) return [];
  const state = last ?? (d.secret ? "wall" : "closed");
  const { door: _d, ...plain } = d.wall;
  if (state === "wall") return d.wall.line ? [] : [plain];
  return [{ ...plain, door: { state: state as DoorState, ...(d.playersOpen ? { playersOpen: true as const } : {}) } }];
}

/** A few of the spots beside a door, spread along it. */
function doorSpots(w: Pick<BuiltWall, "points">, cell: number): Point[] {
  const all = besideWall(w, cell / 2);
  // In pairs: both sides of the same spot.
  const every = Math.max(1, Math.ceil(all.length / 24));
  return all.filter((_, i) => (i >> 1) % every === 0);
}

function builtSeen(world: World, bits: Uint8Array, g: ExploredGrid, doors: Record<string, string>): BuiltMap {
  const b = world.forPlayers;
  return {
    floors: b.floors.filter((f) => areaExplored(f.points, bits, g)),
    // In the map's own order: a door's place in the list mustn't tell it from a wall.
    walls: world.built.walls.flatMap((x) => {
      const door = world.doors.get(x.id);
      if (door) return knownDoor(door, doors[x.id], bits, g);
      const w = world.shown.get(x.id);
      return w && besideWall(w, g.cell / 2).some((p) => exploredAt(bits, g, p)) ? [w] : [];
    }),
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

/**
 * Corners one drawing may have before it's made simpler. Only what apps draw: what's sent or not is
 * always worked out exactly.
 */
const CORNERS = 12_000;
const LAMP_CORNERS = 6_000;
const corners = (paths: Path[]): number => paths.reduce((n, p) => n + p.length, 0);
function simpler(paths: Path[], most = CORNERS): Path[] {
  for (const by of [1.5, 6, 20, 60]) {
    const out = Clipper.CleanPolygons(paths, by * SCALE).filter((p) => p.length >= 3);
    if (corners(out) <= most) return out;
  }
  // Still too much: every so many corners.
  const step = Math.ceil(corners(paths) / most);
  return paths.map((p) => p.filter((_, i) => i % step === 0)).filter((p) => p.length >= 3);
}
/** What a lamp lights within `reach` (its light is a star shape, so its corners just come closer). */
function lit(l: Lamp, reach: number): Path {
  const [ox, oy] = l.at;
  return toPath(
    l.sight.points.map(([x, y]): Point => {
      const d = Math.hypot(x - ox, y - oy);
      return d <= reach ? [x, y] : [ox + ((x - ox) * reach) / d, oy + ((y - oy) * reach) / d];
    }),
  );
}
function litBy(lamps: Lamp[]): { bright: Path[]; dim: Path[] } {
  const near = lamps.filter((l) => l.dim > 0);
  return { bright: union(simpler(near.filter((l) => l.bright > 0).map((l) => lit(l, l.bright)), LAMP_CORNERS)), dim: union(simpler(near.map((l) => lit(l, l.dim)), LAMP_CORNERS)) };
}

function shapesFor(eyes: Eyes[], mode: SceneLighting["mode"], light: () => { bright: Path[]; dim: Path[] }): SceneVisionView["shapes"] {
  const bright: Path[] = [];
  const dim: Path[] = [];
  const dark: Path[] = [];
  const outlines = eyes.map((e) => simpler([toPath(e.sight.points)]));
  const all = union(simpler(eyes.flatMap((e, i) => (e.blinded ? [] : outlines[i]))));
  if (mode === "daylight") bright.push(...all);
  else {
    if (mode === "dim") dim.push(...all);
    if (all.length) {
      const l = light();
      bright.push(...overlap(all, l.bright));
      if (mode === "dark") dim.push(...overlap(all, l.dim));
    }
  }
  eyes.forEach((e, i) => {
    const reach = e.blinded ? e.blindsight : mode === "dark" ? Math.max(e.darkvision, e.blindsight) : 0;
    if (reach > 0) dark.push(...overlap(outlines[i], [circle(e.at, reach)]));
    if (!e.blinded && e.truesight > 0 && mode !== "daylight") bright.push(...overlap(outlines[i], [circle(e.at, e.truesight)]));
  });
  return { bright: toArea(union(bright)), dim: toArea(union(dim)), dark: toArea(union(dark)) };
}

// ───────────── Working it out ─────────────

const OPEN: Omit<SceneVision, "sceneId" | "built"> = { lighting: null, seesToken: () => true, view: () => null, key: () => "", knows: () => true, seesWall: () => true };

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
export async function visionOf(campaign: CampaignRow, scene: SceneRow, viewers: readonly Viewer[], opts: { peek?: boolean; mayRefuse?: boolean } = {}): Promise<SceneVision> {
  return normalizeLighting(scene.lighting) ? inTurn(ownerOf(campaign), opts.mayRefuse === true, () => workOut(campaign, scene, viewers, opts)) : workOut(campaign, scene, viewers, opts);
}

async function workOut(campaign: CampaignRow, scene: SceneRow, viewers: readonly Viewer[], opts: { peek?: boolean }): Promise<SceneVision> {
  const owner = ownerOf(campaign);
  const lighting = normalizeLighting(scene.lighting);
  if (!lighting) return { ...OPEN, sceneId: scene.id, built: () => shownToPlayers(normalizeBuilt(scene.built)) };
  const world = timed(owner, () => worldOf(scene, lighting.los));
  const g = exploredGrid(scene.widthPx, scene.heightPx, world.grid);
  const gridKey = [g.cell, g.cols, g.rows, g.offsetX, g.offsetY].join(":");
  const players = viewers.filter((v) => !v.gm);
  const since = forgotten.get(scene.id) ?? 0;
  const fog = fogOf(scene);
  const seen = new Map<string, Sees>();
  let lamps = world.lamps;
  let lampKey = "";
  /** Something was cut short only because this pass had much to do: nothing of it is kept. */
  let short = false;
  const views = new Map<string, SceneVisionView>();
  if (players.length) {
    const { tokens, people } = await loadEyes(scene);
    const center = (t: TokenRow) => tokenCenter(t, world.grid);
    const isPc = (t: TokenRow) => !!t.characterId && people.get(t.characterId)?.kind === "pc";
    // A monster a game master runs isn't one of the party (its eyes and torch aren't theirs).
    const gms = await gmsOf(campaign, tokens.filter((t) => !isPc(t)).flatMap((t) => t.controlledBy));
    const isParty = (t: TokenRow) => isPc(t) || t.controlledBy.some((u) => !gms.has(u));
    const work = { left: LAMPS_WORK };
    // Lights carried by creatures the game master hid (or fogged) don't give them away.
    const carried = tokens
      .filter((t) => t.light && t.layer !== "gm" && (isParty(t) || !isFogged(fog, center(t))))
      .map((t) => {
        const at = center(t);
        const l = t.light!;
        const key = `${world.key}|${at}|${l.bright}|${l.dim}|${l.color}`;
        let made = lampCache.get(key);
        if (!made) {
          made = timed(owner, () => lamp(t.id, at, l.bright, l.dim, l.color, world.sight, world.perFoot, work));
          if (work.left > 0) lampCache.set(key, made, made.sight.points.length + 20);
          else short = true;
        }
        return made;
      });
    lamps = [...world.lamps, ...carried];
    lampKey = createHash("sha256").update(JSON.stringify(carried.map((l) => [l.at, l.bright, l.dim, l.color]))).digest("base64url");
    const playedBy = (t: TokenRow, userId: string) => t.controlledBy.includes(userId) || (!!t.characterId && people.get(t.characterId)?.ownerId === userId);
    const awake = tokens.filter((t) => t.layer !== "gm");
    const party = settingsOf(campaign.settings).partyVision === "party";
    const eyeWork = { left: EYE_WORK * 6 };
    const eyesOf = (t: TokenRow): [string, Eyes] => {
      const who = t.characterId ? people.get(t.characterId) : undefined;
      const senses = normalizeTokenVision(t.vision) ?? who?.senses ?? { darkvision: 0, blindsight: 0, truesight: 0 };
      const blinded = t.conditions.includes("blinded") || !!who?.blinded;
      const at = center(t);
      const key = `${world.key}|${at}|${senses.darkvision}|${senses.blindsight}|${senses.truesight}|${blinded}`;
      let made = eyeCache.get(key);
      if (!made) {
        // Everyone's new sight together may take so much; past it, the rest see nothing this time.
        const w = { left: Math.min(EYE_WORK, eyeWork.left) };
        const had = w.left;
        made = timed(owner, () => eyesAt(at, senses, blinded, world.sight, world.perFoot, w));
        eyeWork.left -= had - Math.max(0, w.left);
        if (w.left > 0 || had === EYE_WORK) eyeCache.set(key, made, made.sight.points.length + 20);
        else short = true;
      }
      return [key, made];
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
      // (Their own first; past this many, the rest add nothing.)
      const pairs = [...from].sort((a, b) => Number(playedBy(b, p.userId)) - Number(playedBy(a, p.userId))).slice(0, EYES).map(eyesOf);
      const eyes = pairs.map(([, e]) => e);
      const known = memories.get(memoryKey(scene.id, p.userId));
      const usable = known && known.grid === gridKey && known.bits.length === exploredBytes(g);
      const fresh = (): Memory => ({ grid: gridKey, bits: new Uint8Array(exploredBytes(g)), doors: {} });
      let memory = usable ? known : fresh();
      if (opts.peek) memory = { ...memory, bits: memory.bits.slice(), doors: { ...memory.doors } };
      const now = lighting.remember ? memory.bits : new Uint8Array(exploredBytes(g));
      let changed = timed(owner, () => markSeen(now, g, eyes, lighting.mode, lamps));
      const doors = lighting.remember ? memory.doors : {};
      timed(owner, () => {
        for (const { wall: w, state, spots } of world.doors.values()) {
          if ((doors[w.id] ?? (state === "wall" ? "wall" : undefined)) === state) continue;
          if (!spots.some((q) => pointSeen(q, eyes, lighting.mode, lamps) !== null)) continue;
          doors[w.id] = state;
          changed = true;
        }
      });
      if (lighting.remember && !opts.peek && (forgotten.get(scene.id) ?? 0) === since) {
        if (!usable) memories.set(memoryKey(scene.id, p.userId), memory);
        if (changed) await saveMemory(scene.id, p.userId, memory);
      }
      const eyeKey = createHash("sha256").update(JSON.stringify([world.key, lampKey, lighting.mode, pairs.map(([k]) => k).sort()])).digest("base64url");
      const key = createHash("sha256")
        .update(JSON.stringify([eyeKey, lighting, doors]))
        .update(now)
        .digest("base64url");
      seen.set(p.userId, { eyes, eyeKey, key, bits: now, doors });
    }
  }
  const light = (): { bright: Path[]; dim: Path[] } => {
    const key = `${world.key}|${lampKey}`;
    let l = litCache.get(key);
    if (!l) {
      l = litBy(lamps);
      if (!short) litCache.set(key, l, corners(l.bright) + corners(l.dim) + 20);
    }
    return l;
  };
  const shapesOf = (s: Sees): SceneVisionView["shapes"] => {
    let shapes = shapeCache.get(s.eyeKey);
    if (!shapes) {
      shapes = timed(owner, () => shapesFor(s.eyes, lighting.mode, light));
      if (!short) shapeCache.set(s.eyeKey, shapes, [shapes.bright, shapes.dim, shapes.dark].flat().reduce((n, p) => n + p.length, 20));
    }
    return shapes;
  };
  const nothing: BuiltMap = { floors: [], walls: [], objects: [], notes: [] };
  const maps = new Map<string, BuiltMap>();
  return {
    sceneId: scene.id,
    lighting,
    seesToken(t, v) {
      if (v.gm) return true;
      const s = seen.get(v.userId);
      return !!s && timed(owner, () => boxSeen(t.x, t.y, t.w * world.grid.size, t.h * world.grid.size, s.eyes, lighting.mode, lamps));
    },
    built(v) {
      const s = seen.get(v.userId);
      // Not worked out for this person: nothing, never everything.
      if (!s) return nothing;
      let b = maps.get(v.userId);
      if (!b) maps.set(v.userId, (b = timed(owner, () => builtSeen(world, s.bits, g, s.doors))));
      return b;
    },
    view(v) {
      const s = v.gm ? undefined : seen.get(v.userId);
      if (!s) return null;
      let out = views.get(v.userId);
      if (!out) {
        out = timed(owner, () => ({
          sceneId: scene.id,
          shapes: shapesOf(s),
          explored: { cell: g.cell, offsetX: g.offsetX, offsetY: g.offsetY, runs: exploredRuns(s.bits, g) },
          glows: lighting.mode === "daylight" ? [] : lamps.filter((l) => !isFogged(fog, l.at) && pointSeen(l.at, s.eyes, lighting.mode, lamps) !== null).map((l) => ({ x: l.at[0], y: l.at[1], radius: l.dim, color: l.color, flicker: world.built.lights?.some((x) => x.id === l.id && x.flicker) ?? false })),
        }));
        views.set(v.userId, out);
      }
      return out;
    },
    key: (v) => (v.gm ? "" : (seen.get(v.userId)?.key ?? "none")),
    knows([x, y], v) {
      if (v.gm) return true;
      const s = seen.get(v.userId);
      if (!s) return false;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (exploredAt(s.bits, g, [x + i * g.cell, y + j * g.cell])) return true;
      return false;
    },
    seesWall(w, v) {
      if (v.gm) return true;
      const s = seen.get(v.userId);
      return !!s && timed(owner, () => (world.doors.get(w.id)?.spots ?? doorSpots(w, g.cell)).some((q) => pointSeen(q, s.eyes, lighting.mode, lamps) !== null));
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
  if (forgotten.size > 5000) forgotten.clear();
  forgotten.set(sceneId, (forgotten.get(sceneId) ?? 0) + 1);
  for (const key of memories.keys()) if (key.startsWith(sceneId + ":")) memories.delete(key);
  await db.delete(campfireExplored).where(eq(campfireExplored.sceneId, sceneId));
}

/**
 * May a player's token go this way? Walls and closed doors stop it, and so does leaving the map
 * (which would go round every wall). The answer must not tell what's out of sight, so the way there
 * is checked first by what the player already knows: once it goes into parts they haven't seen it
 * can't come back out, and it can't wander far from where it ends up ("roundabout"). Scenes without
 * lighting never stop a move.
 */
export async function playerMoveBlocked(campaign: CampaignRow, scene: SceneRow, v: Viewer, points: readonly Point[]): Promise<"blocked" | "roundabout" | null> {
  const lighting = normalizeLighting(scene.lighting);
  if (!lighting) return null;
  // (Where it stands doesn't count: the game master may have put it past the edge.)
  if (points.slice(1).some(([x, y]) => x < 0 || y < 0 || x > scene.widthPx || y > scene.heightPx)) return "blocked";
  const vision = await visionOf(campaign, scene, [v], { mayRefuse: true });
  return timed(ownerOf(campaign), () => {
    const world = worldOf(scene, lighting.los);
    const cell = world.grid.size;
    const step = Math.max(cell / 2, Math.max(scene.widthPx, scene.heightPx) / 500);
    const direct = Math.hypot(points.at(-1)![0] - points[0][0], points.at(-1)![1] - points[0][1]);
    let total = 0;
    for (let i = 1; i < points.length; i++) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (total > direct * 3 + cell * 10) return "roundabout";
    // Where the way last left what they know, and how far it goes from there.
    let left: Point | null = null;
    let unknown = 0;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      const len = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.ceil(len / step));
      for (let k = 1; k <= n; k++) {
        const p: Point = [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
        if (!vision.knows(p, v)) {
          left ??= p;
          unknown += len / n;
        } else if (left) return "roundabout";
      }
    }
    if (left && unknown > Math.hypot(points.at(-1)![0] - left[0], points.at(-1)![1] - left[1]) * 1.5 + cell * 2) return "roundabout";
    return pathBlocked(world.move, points) ? "blocked" : null;
  });
}

/** Can someone standing there reach this door (nothing else in between)? */
export function reachesDoor(scene: SceneRow, from: Point, door: BuiltWall): boolean {
  const world = worldOf(scene, normalizeLighting(scene.lighting)?.los ?? true);
  // (Spots 2 px off the door: the door itself is never crossed on the near side.)
  return besideWall(door, world.grid.size / 4).some((p) => !crossesWall(world.move, from, p));
}

/**
 * Straight lines on a map, for work that asks about many: `clear` (nothing blocks sight; closed doors
 * and walls do) and `open` (nothing stops walking it). Get it once and keep it: finding the map is the
 * slow part. Wrap the work in `counted`, so it comes out of the table's share of the server's time.
 */
export function linesOn(campaign: CampaignRow, scene: SceneRow): { clear: (a: Point, b: Point) => boolean; open: (a: Point, b: Point) => boolean; counted: <T>(work: () => T) => T } {
  const owner = ownerOf(campaign);
  const world = timed(owner, () => worldOf(scene, true));
  const lit = !!normalizeLighting(scene.lighting);
  return {
    clear: (a, b) => !lit || !crossesWall(world.sight, a, b),
    open: (a, b) => !crossesWall(world.move, a, b),
    counted: (work) => timed(owner, work),
  };
}

/**
 * "Reveal a room": the squares around a spot that walls and doors (open ones too) close in, marked
 * as explored for these players. Null: it runs to the edge of the map, so it isn't a room.
 * `rects` cover the same squares, for a scene that also has painted fog; when they don't `fit` there,
 * nothing is saved ("full").
 */
export async function revealRoom(campaign: CampaignRow, scene: SceneRow, at: Point, userIds: string[], fit: (pieces: number) => boolean): Promise<{ rects: [Point, Point][] } | "full" | null> {
  const lighting = normalizeLighting(scene.lighting);
  const world = worldOf(scene, true);
  const g = exploredGrid(scene.widthPx, scene.heightPx, world.grid);
  const gridKey = `${g.cell}:${g.cols}:${g.rows}:${g.offsetX}:${g.offsetY}`;
  const start = [Math.floor((at[0] - g.offsetX) / g.cell), Math.floor((at[1] - g.offsetY) / g.cell)];
  if (start[0] < 0 || start[1] < 0 || start[0] >= g.cols || start[1] >= g.rows) return null;
  const inside = timed(ownerOf(campaign), () => {
    const shut = world.built.walls.map((w) => (w.door ? { ...w, door: { ...w.door, state: "closed" as const } } : w));
    const walls = moveIndex(wallSegments({ ...world.built, walls: shut }).move, scene.widthPx, scene.heightPx);
    const mid = (c: number, r: number): Point => [g.offsetX + (c + 0.5) * g.cell, g.offsetY + (r + 0.5) * g.cell];
    const found = new Uint8Array(g.cols * g.rows);
    const todo: [number, number][] = [[start[0], start[1]]];
    found[start[1] * g.cols + start[0]] = 1;
    while (todo.length) {
      const [c, r] = todo.pop()!;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [nc, nr] = [c + dc, r + dr];
        // (The first square is judged from the spot itself, which may be off its middle.)
        if (nc < 0 || nr < 0 || nc >= g.cols || nr >= g.rows) return null;
        if (found[nr * g.cols + nc] || crossesWall(walls, mid(c, r), mid(nc, nr))) continue;
        found[nr * g.cols + nc] = 1;
        todo.push([nc, nr]);
      }
    }
    return found;
  });
  if (!inside) return null;
  // Rows of squares, joined downwards while they line up.
  const rects: { c0: number; c1: number; r0: number; r1: number }[] = [];
  const newest = new Map<string, (typeof rects)[number]>();
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) {
      if (!inside[r * g.cols + c]) continue;
      const c0 = c;
      while (c + 1 < g.cols && inside[r * g.cols + c + 1]) c++;
      const above = newest.get(`${c0}:${c}`);
      if (above?.r1 === r - 1) above.r1 = r;
      else {
        const x = { c0, c1: c, r0: r, r1: r };
        rects.push(x);
        newest.set(`${c0}:${c}`, x);
      }
    }
  if (!fit(rects.length)) return "full";
  if (lighting?.remember) {
    const since = forgotten.get(scene.id) ?? 0;
    const missing = userIds.filter((u) => !memories.has(memoryKey(scene.id, u)));
    const rows = missing.length ? await db.select().from(campfireExplored).where(and(eq(campfireExplored.sceneId, scene.id), inArray(campfireExplored.userId, missing))) : [];
    for (const userId of userIds) {
      const key = memoryKey(scene.id, userId);
      const row = rows.find((x) => x.userId === userId);
      const had = memories.get(key) ?? (row ? { grid: row.grid, bits: new Uint8Array(row.bits), doors: { ...row.doors } } : null);
      const memory = had && had.grid === gridKey && had.bits.length === exploredBytes(g) ? had : { grid: gridKey, bits: new Uint8Array(exploredBytes(g)), doors: {} };
      for (let i = 0; i < inside.length; i++) if (inside[i]) memory.bits[i >> 3] |= 1 << (i & 7);
      // The room's doors, the way they are now (a secret one still looks like a wall).
      for (const { wall, state, spots } of world.doors.values()) if (spots.some(([x, y]) => inside[Math.floor((y - g.offsetY) / g.cell) * g.cols + Math.floor((x - g.offsetX) / g.cell)])) memory.doors[wall.id] = state;
      if ((forgotten.get(scene.id) ?? 0) !== since) return null;
      memories.set(key, memory);
      await saveMemory(scene.id, userId, memory);
    }
  }
  const corner = (c: number, r: number): Point => [Math.round(g.offsetX + c * g.cell), Math.round(g.offsetY + r * g.cell)];
  return { rects: rects.map((x) => [corner(x.c0, x.r0), corner(x.c1 + 1, x.r1 + 1)]) };
}
