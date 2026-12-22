// Campfire Round C: line of sight, lights and what a character can see. Pure helpers.
// The server works out every player's sight with these (apps only draw what they're sent), and
// checks moves against walls with the same math.

import { hexCenter, pieceHidden } from './map'
import { LIGHTING_DEFAULT, type BuiltLight, type BuiltMap, type BuiltWall, type GridSettings, type Point, type SceneLighting, type Sheet5e, type TokenLight, type TokenVision } from './types'

// ───────────── Walls ─────────────

/** A straight piece of wall: x1, y1, x2, y2 */
export type Segment = [number, number, number, number]

/** Straight pieces once walls are split where they cross (past it, crossings stay unsplit). */
const MAX_SEGMENTS = 20_000
/** Pairs of walls checked for crossings (a scene with everything in one spot stops there). */
const MAX_PAIRS = 1_500_000

/**
 * How much work one sight may take, counted in walls looked at. A normal map uses a small part of
 * it; a map made to be slow runs out, and what's left stays unseen (never the other way round).
 */
export type Work = { left: number }
export const EYE_WORK = 8_000_000
export const LAMP_WORK = 600_000
export const LAMPS_WORK = 24_000_000

/**
 * What stops sight and what stops movement. Walls and closed or locked doors stop both, windows
 * and invisible walls only movement, open doors nothing. Pieces the game master hid do nothing.
 */
export function wallSegments(built: Pick<BuiltMap, 'walls' | 'layers'>): { sight: Segment[]; move: Segment[] } {
  const sight: Segment[] = []
  const move: Segment[] = []
  for (const w of built.walls) {
    if (pieceHidden(w, built.layers)) continue
    if (w.door?.state === 'open') continue
    const seesThrough = !w.door && (w.kind === 'window' || w.kind === 'invisible')
    for (let i = 1; i < w.points.length; i++) {
      const [ax, ay] = w.points[i - 1]
      const [bx, by] = w.points[i]
      if (ax === bx && ay === by) continue
      const s: Segment = [ax, ay, bx, by]
      move.push(s)
      if (!seesThrough) sight.push(s)
    }
  }
  return { sight, move }
}

/** Where two pieces properly meet, as a share of the way along each (null: they don't). */
function meet(a: Segment, b: Segment): [number, number] | null {
  const rx = a[2] - a[0]
  const ry = a[3] - a[1]
  const sx = b[2] - b[0]
  const sy = b[3] - b[1]
  const d = rx * sy - ry * sx
  if (Math.abs(d) < 1e-9) return null
  const qx = b[0] - a[0]
  const qy = b[1] - a[1]
  const t = (qx * sy - qy * sx) / d
  const u = (qx * ry - qy * rx) / d
  return t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? [t, u] : null
}

/** Segments in square buckets, so a ray only looks at the walls near it. */
export type WallIndex = {
  segments: Segment[]
  cell: number
  cols: number
  rows: number
  x0: number
  y0: number
  buckets: Int32Array[]
  width: number
  height: number
}

/** Sight reaches a little past the map's edges, so tokens on the border still see. */
const MARGIN = 4

const EMPTY = new Int32Array(0)

/** Calls `visit` for every bucket a segment touches (its box, narrowed row by row). */
function eachBucket(s: Segment, ix: Pick<WallIndex, 'cell' | 'cols' | 'rows' | 'x0' | 'y0'>, visit: (k: number) => void): void {
  const { cell, cols, rows, x0, y0 } = ix
  const pad = 0.5
  const top = Math.max(0, Math.floor((Math.min(s[1], s[3]) - pad - y0) / cell))
  const bottom = Math.min(rows - 1, Math.floor((Math.max(s[1], s[3]) + pad - y0) / cell))
  const dy = s[3] - s[1]
  for (let r = top; r <= bottom; r++) {
    let lo = Math.min(s[0], s[2])
    let hi = Math.max(s[0], s[2])
    if (Math.abs(dy) > 1e-9) {
      const ya = y0 + r * cell - pad
      const yb = ya + cell + 2 * pad
      const xa = s[0] + ((ya - s[1]) / dy) * (s[2] - s[0])
      const xb = s[0] + ((yb - s[1]) / dy) * (s[2] - s[0])
      lo = Math.max(lo, Math.min(xa, xb))
      hi = Math.min(hi, Math.max(xa, xb))
    }
    const left = Math.max(0, Math.floor((lo - pad - x0) / cell))
    const right = Math.min(cols - 1, Math.floor((hi + pad - x0) / cell))
    for (let c = left; c <= right; c++) visit(r * cols + c)
  }
}

function bucketed(segments: Segment[], width: number, height: number, cell: number): WallIndex {
  const x0 = -MARGIN
  const y0 = -MARGIN
  const cols = Math.max(1, Math.ceil((width + 2 * MARGIN) / cell))
  const rows = Math.max(1, Math.ceil((height + 2 * MARGIN) / cell))
  const lists: number[][] = []
  const at = { cell, cols, rows, x0, y0 }
  segments.forEach((s, i) => eachBucket(s, at, (k) => (lists[k] ??= []).push(i)))
  const buckets: Int32Array[] = []
  for (let k = 0; k < cols * rows; k++) buckets.push(lists[k] ? Int32Array.from(lists[k]) : EMPTY)
  return { segments, cell, cols, rows, x0, y0, buckets, width, height }
}

/** Buckets of about 48 a side at most (a ray crosses few, and each holds few walls). */
const bucketSize = (width: number, height: number): number => Math.max(40, Math.max(width, height) / 48)

/** The part of a wall on the map (null: all of it is outside), so where it meets the edge is a corner too. */
function clipped(s: Segment, width: number, height: number): Segment | null {
  const [x, y, x2, y2] = s
  const dx = x2 - x
  const dy = y2 - y
  let t0 = 0
  let t1 = 1
  for (const [p, q] of [[-dx, x + MARGIN], [dx, width + MARGIN - x], [-dy, y + MARGIN], [dy, height + MARGIN - y]]) {
    if (p === 0) {
      if (q < 0) return null
    } else if (p < 0) t0 = Math.max(t0, q / p)
    else t1 = Math.min(t1, q / p)
  }
  if (t0 >= t1) return null
  return t0 === 0 && t1 === 1 ? s : [x + dx * t0, y + dy * t0, x + dx * t1, y + dy * t1]
}

/** The index sight uses: walls are first split where they cross, so every corner is a real corner. */
export function sightIndex(all: Segment[], width: number, height: number): WallIndex {
  const segments = all.map((s) => clipped(s, width, height)).filter((s): s is Segment => !!s)
  const cell = bucketSize(width, height)
  const rough = bucketed(segments, width, height, cell)
  const cuts: number[][] = segments.map(() => [])
  let total = segments.length
  const seen = new Set<number>()
  let pairs = 0
  for (const bucket of rough.buckets) {
    for (let i = 0; i < bucket.length && total < MAX_SEGMENTS && pairs < MAX_PAIRS; i++)
      for (let j = i + 1; j < bucket.length && total < MAX_SEGMENTS && pairs < MAX_PAIRS; j++) {
        pairs++
        const a = Math.min(bucket[i], bucket[j])
        const b = Math.max(bucket[i], bucket[j])
        const key = a * segments.length + b
        if (seen.has(key)) continue
        seen.add(key)
        const m = meet(segments[a], segments[b])
        if (!m) continue
        if (m[0] > 1e-6 && m[0] < 1 - 1e-6) (cuts[a].push(m[0]), total++)
        if (m[1] > 1e-6 && m[1] < 1 - 1e-6) (cuts[b].push(m[1]), total++)
      }
  }
  const out: Segment[] = []
  segments.forEach((s, i) => {
    if (!cuts[i].length) return void out.push(s)
    const ts = [0, ...cuts[i].sort((p, q) => p - q), 1]
    for (let k = 1; k < ts.length; k++) {
      if (ts[k] - ts[k - 1] < 1e-9) continue
      const p = (t: number): [number, number] => [s[0] + (s[2] - s[0]) * t, s[1] + (s[3] - s[1]) * t]
      out.push([...p(ts[k - 1]), ...p(ts[k])])
    }
  })
  return bucketed(out, width, height, cell)
}

export const moveIndex = (segments: Segment[], width: number, height: number): WallIndex => bucketed(segments, width, height, bucketSize(width, height))

/** Does a straight step from a to b touch a wall? */
export function crossesWall(ix: WallIndex, a: Point, b: Point): boolean {
  if (!ix.segments.length || (a[0] === b[0] && a[1] === b[1])) return false
  const step: Segment = [a[0], a[1], b[0], b[1]]
  let hit = false
  eachBucket(step, ix, (k) => {
    if (hit) return
    for (const i of ix.buckets[k]) {
      const m = meet(step, ix.segments[i])
      // Already standing on a wall (a token dropped there by the game master) may step off it.
      if (m && m[0] > 1e-6) return void (hit = true)
    }
  })
  return hit
}

/** Does this path (its start, turns and end) go through a wall or a closed door? */
export function pathBlocked(ix: WallIndex, points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) if (crossesWall(ix, points[i - 1], points[i])) return true
  return false
}

// ───────────── Sight ─────────────

/** What can be seen from a spot: a star-shaped polygon, its corners in order of angle. */
export type Sight = { origin: Point; radius: number; points: Point[]; angles: Float64Array; /** Ran out of work: less is seen than there is */ cut?: true }

/** How far a ray goes before a wall (or `max`). */
function castRay(ix: WallIndex, ox: number, oy: number, dx: number, dy: number, max: number, work: Work): number {
  const { cell, cols, rows, x0, y0, buckets, segments } = ix
  // Leave at the map's edge.
  let limit = max
  if (dx > 1e-12) limit = Math.min(limit, (ix.width + MARGIN - ox) / dx)
  else if (dx < -1e-12) limit = Math.min(limit, (x0 - ox) / dx)
  if (dy > 1e-12) limit = Math.min(limit, (ix.height + MARGIN - oy) / dy)
  else if (dy < -1e-12) limit = Math.min(limit, (y0 - oy) / dy)
  if (limit <= 0) return 0
  let c = Math.min(cols - 1, Math.max(0, Math.floor((ox - x0) / cell)))
  let r = Math.min(rows - 1, Math.max(0, Math.floor((oy - y0) / cell)))
  const sc = dx > 0 ? 1 : -1
  const sr = dy > 0 ? 1 : -1
  const stepX = Math.abs(dx) > 1e-12 ? cell / Math.abs(dx) : Infinity
  const stepY = Math.abs(dy) > 1e-12 ? cell / Math.abs(dy) : Infinity
  let nextX = Math.abs(dx) > 1e-12 ? (x0 + (c + (dx > 0 ? 1 : 0)) * cell - ox) / dx : Infinity
  let nextY = Math.abs(dy) > 1e-12 ? (y0 + (r + (dy > 0 ? 1 : 0)) * cell - oy) / dy : Infinity
  let best = limit
  for (;;) {
    const bucket = buckets[r * cols + c]
    work.left -= bucket.length + 1
    if (work.left < 0) return 0
    for (let i = 0; i < bucket.length; i++) {
      const s = segments[bucket[i]]
      const ex = s[2] - s[0]
      const ey = s[3] - s[1]
      const d = dx * ey - dy * ex
      if (d < 1e-12 && d > -1e-12) continue
      const qx = s[0] - ox
      const qy = s[1] - oy
      const t = (qx * ey - qy * ex) / d
      if (t < 1e-6 || t >= best) continue
      const u = (qx * dy - qy * dx) / d
      if (u >= -1e-9 && u <= 1 + 1e-9) best = t
    }
    const leave = nextX < nextY ? nextX : nextY
    if (leave >= best) return best
    if (nextX < nextY) {
      c += sc
      nextX += stepX
      if (c < 0 || c >= cols) return best
    } else {
      r += sr
      nextY += stepY
      if (r < 0 || r >= rows) return best
    }
  }
}

const EPS = 1e-4
/** Rays all round, so a circle of light looks round and an empty map still has a shape. */
const ROUND = 72

/** The visibility polygon from a spot, up to `radius` px (Infinity: to the map's edge). */
export function visibility(origin: Point, ix: WallIndex, radius = Infinity, work: Work = { left: EYE_WORK }): Sight {
  if (work.left <= 0) return { origin, radius, points: [], angles: new Float64Array(0), cut: true }
  const [ox, oy] = origin
  const max = Math.min(radius, Math.hypot(ix.width, ix.height) + 4 * MARGIN)
  const angles: number[] = []
  const seen = new Set<number>()
  const corner = (x: number, y: number): void => {
    const dx = x - ox
    const dy = y - oy
    if (dx * dx + dy * dy > max * max) return
    const a = Math.atan2(dy, dx)
    const key = Math.round(a * 1e6)
    if (seen.has(key)) return
    seen.add(key)
    angles.push(a - EPS, a + EPS)
  }
  // Only walls in buckets within reach can matter.
  const c0 = Math.max(0, Math.floor((ox - max - ix.x0) / ix.cell))
  const c1 = Math.min(ix.cols - 1, Math.floor((ox + max - ix.x0) / ix.cell))
  const r0 = Math.max(0, Math.floor((oy - max - ix.y0) / ix.cell))
  const r1 = Math.min(ix.rows - 1, Math.floor((oy + max - ix.y0) / ix.cell))
  const done = new Uint8Array(ix.segments.length)
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++)
      for (const i of ix.buckets[r * ix.cols + c]) {
        if (done[i]) continue
        done[i] = 1
        const s = ix.segments[i]
        corner(s[0], s[1])
        corner(s[2], s[3])
        if (Number.isFinite(radius)) {
          // Where the wall leaves the circle, so its shadow's edge is exact.
          const ex = s[2] - s[0]
          const ey = s[3] - s[1]
          const fx = s[0] - ox
          const fy = s[1] - oy
          const A = ex * ex + ey * ey
          const B = 2 * (fx * ex + fy * ey)
          const D = B * B - 4 * A * (fx * fx + fy * fy - max * max)
          if (D > 0) for (const t of [(-B - Math.sqrt(D)) / (2 * A), (-B + Math.sqrt(D)) / (2 * A)]) if (t > 0 && t < 1) angles.push(Math.atan2(fy + ey * t, fx + ex * t))
        }
      }
  // Sorting them all and casting a ray to each is most of the work.
  work.left -= angles.length * 8
  for (let i = 0; i < ROUND; i++) angles.push(-Math.PI + (2 * Math.PI * i) / ROUND)
  if (!Number.isFinite(radius))
    for (const [x, y] of [[ix.x0, ix.y0], [ix.width + MARGIN, ix.y0], [ix.width + MARGIN, ix.height + MARGIN], [ix.x0, ix.height + MARGIN]]) angles.push(Math.atan2(y - oy, x - ox))
  const sorted = Float64Array.from(angles, (a) => (a > Math.PI ? a - 2 * Math.PI : a <= -Math.PI ? a + 2 * Math.PI : a)).sort()
  const points: Point[] = []
  const kept: number[] = []
  for (const a of sorted) {
    if (kept.length && a - kept[kept.length - 1] < 1e-9) continue
    const dx = Math.cos(a)
    const dy = Math.sin(a)
    const d = work.left > 0 ? castRay(ix, ox, oy, dx, dy, max, work) : 0
    if (work.left <= 0) {
      // Out of time: nothing is seen from here on round.
      points.push([ox, oy], [ox, oy])
      kept.push(a, Math.max(a + 1e-9, sorted[sorted.length - 1]))
      break
    }
    points.push([ox + dx * d, oy + dy * d])
    kept.push(a)
  }
  return { origin, radius, points, angles: Float64Array.from(kept), ...(work.left <= 0 ? { cut: true as const } : {}) }
}

/** Is this point inside a sight polygon? (Found by its angle: a few steps, however many corners.) */
export function sees(sight: Sight, p: Point): boolean {
  const [ox, oy] = sight.origin
  const dx = p[0] - ox
  const dy = p[1] - oy
  if (dx * dx + dy * dy > sight.radius * sight.radius) return false
  const n = sight.angles.length
  if (n < 3) return false
  const a = Math.atan2(dy, dx)
  let lo = 0
  let hi = n
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (sight.angles[mid] <= a) lo = mid + 1
    else hi = mid
  }
  const A = sight.points[(lo - 1 + n) % n]
  const B = sight.points[lo % n]
  // A corner at the origin itself: sight was cut short there (out of work), so nothing is seen.
  if ((A[0] === ox && A[1] === oy) || (B[0] === ox && B[1] === oy)) return false
  // On the origin's side of the edge A→B (corners run in order of growing angle).
  return (B[0] - A[0]) * (p[1] - A[1]) - (B[1] - A[1]) * (p[0] - A[0]) >= -1e-6
}

// ───────────── Lights ─────────────

/** A light on the map, with its reach in px. */
export type Lamp = { id: string; at: Point; bright: number; dim: number; color: string; sight: Sight }

export const pxPerFoot = (g: Pick<GridSettings, 'size' | 'feet'>): number => g.size / (g.feet > 0 ? g.feet : 5)

export function lamp(id: string, at: Point, brightFt: number, dimFt: number, color: string, ix: WallIndex, perFoot: number, all: Work = { left: LAMPS_WORK }): Lamp {
  const bright = Math.max(0, brightFt) * perFoot
  const dim = Math.max(brightFt, dimFt, 0) * perFoot
  const work = { left: Math.min(LAMP_WORK, all.left) }
  const had = work.left
  const sight = visibility(at, ix, Math.max(1, dim), work)
  all.left -= had - Math.max(0, work.left)
  return { id, at, bright, dim, color, sight }
}

export const builtLamps = (lights: readonly BuiltLight[] | undefined, ix: WallIndex, perFoot: number): Lamp[] => {
  const all: Work = { left: LAMPS_WORK }
  return (lights ?? []).filter((l) => l.on && !l.hidden && Math.max(l.bright, l.dim) > 0).map((l) => lamp(l.id, [l.x, l.y], l.bright, l.dim, l.color, ix, perFoot, all))
}

// ───────────── What a creature can see ─────────────

export const NO_SENSES: TokenVision = { darkvision: 0, blindsight: 0, truesight: 0 }

/** "Darkvision 60 ft., blindsight 10 ft., passive Perception 14" → feet of each. Tremorsense counts as blindsight. */
export function parseSenses(text: string | null | undefined): TokenVision {
  const find = (name: string): number => {
    let best = 0
    for (const m of String(text ?? '').slice(0, 2000).matchAll(new RegExp(`${name}\\D{0,12}(\\d{1,4})`, 'gi'))) best = Math.max(best, Number(m[1]))
    return Math.min(1000, best)
  }
  return { darkvision: find('darkvision'), blindsight: Math.max(find('blindsight'), find('tremorsense')), truesight: find('truesight') }
}

/** One creature's eyes: where they are, how far they see without light, and their line of sight. */
export type Eyes = { at: Point; darkvision: number; blindsight: number; truesight: number; blinded: boolean; sight: Sight }

/** `los` off: walls don't stop sight (light and darkness still count). */
export function eyesAt(at: Point, senses: TokenVision, blinded: boolean, walls: WallIndex, perFoot: number, work?: Work): Eyes {
  return { at, darkvision: senses.darkvision * perFoot, blindsight: senses.blindsight * perFoot, truesight: senses.truesight * perFoot, blinded, sight: visibility(at, walls, Infinity, work) }
}

/** How well a point is seen: 'bright', 'dim', 'dark' (darkvision: shades of gray), or null (not at all). */
export type Seen = 'bright' | 'dim' | 'dark' | null
const RANK = { bright: 3, dim: 2, dark: 1 } as const

function lightAt(p: Point, mode: SceneLighting['mode'], lamps: readonly Lamp[]): 'bright' | 'dim' | null {
  if (mode === 'daylight') return 'bright'
  let best: 'bright' | 'dim' | null = mode === 'dim' ? 'dim' : null
  for (const l of lamps) {
    const d = (p[0] - l.at[0]) ** 2 + (p[1] - l.at[1]) ** 2
    if (d > l.dim * l.dim) continue
    const bright = d <= l.bright * l.bright
    if (!bright && best === 'dim') continue
    if (!sees(l.sight, p)) continue
    if (bright) return 'bright'
    best = 'dim'
  }
  return best
}

export function pointSeen(p: Point, eyes: readonly Eyes[], mode: SceneLighting['mode'], lamps: readonly Lamp[]): Seen {
  let best: Seen = null
  let light: 'bright' | 'dim' | null | undefined
  for (const e of eyes) {
    const d = (p[0] - e.at[0]) ** 2 + (p[1] - e.at[1]) ** 2
    if (!sees(e.sight, p)) continue
    let how: Seen = null
    if (e.blinded) how = d <= e.blindsight ** 2 ? 'dark' : null
    else if (d <= e.truesight ** 2) how = 'bright'
    else {
      light = light === undefined ? lightAt(p, mode, lamps) : light
      how = light
      if (!how && (d <= e.darkvision ** 2 || d <= e.blindsight ** 2)) how = 'dark'
    }
    if (how && (!best || RANK[how] > RANK[best])) best = how
    if (best === 'bright') return best
  }
  return best
}

/** A creature is seen when its middle, or any of four points well inside it, is. */
export function boxSeen(x: number, y: number, w: number, h: number, eyes: readonly Eyes[], mode: SceneLighting['mode'], lamps: readonly Lamp[]): boolean {
  if (!eyes.length) return false
  const spots: Point[] = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]
  return spots.some(([a, b]) => pointSeen([x + w * a, y + h * b], eyes, mode, lamps) !== null)
}

// ───────────── Explored areas ─────────────

/** The squares explored areas are kept in: the grid's, or bigger ones on huge maps (at most 256 a side). */
export type ExploredGrid = { cell: number; cols: number; rows: number; offsetX: number; offsetY: number }

export function exploredGrid(width: number, height: number, g: Pick<GridSettings, 'size' | 'offsetX' | 'offsetY'>): ExploredGrid {
  const cell = Math.max(g.size, Math.ceil(Math.max(width, height) / 254))
  // Start at or before the map's corner, in step with the grid.
  const start = (o: number): number => {
    const m = ((o % cell) + cell) % cell
    return m === 0 ? 0 : m - cell
  }
  const offsetX = start(g.offsetX)
  const offsetY = start(g.offsetY)
  return { cell, offsetX, offsetY, cols: Math.ceil((width - offsetX) / cell), rows: Math.ceil((height - offsetY) / cell) }
}

export const exploredBytes = (g: ExploredGrid): number => Math.ceil((g.cols * g.rows) / 8)
export const isExplored = (bits: Uint8Array, i: number): boolean => (bits[i >> 3] & (1 << (i & 7))) !== 0

/** Marks every square whose middle is seen. True when something new was. */
export function markSeen(bits: Uint8Array, g: ExploredGrid, eyes: readonly Eyes[], mode: SceneLighting['mode'], lamps: readonly Lamp[]): boolean {
  let changed = false
  for (let r = 0; r < g.rows; r++)
    for (let c = 0; c < g.cols; c++) {
      const i = r * g.cols + c
      if (isExplored(bits, i)) continue
      const p: Point = [g.offsetX + (c + 0.5) * g.cell, g.offsetY + (r + 0.5) * g.cell]
      if (pointSeen(p, eyes, mode, lamps) === null) continue
      bits[i >> 3] |= 1 << (i & 7)
      changed = true
    }
  return changed
}

/** Is this spot in a square that has been explored? */
export function exploredAt(bits: Uint8Array, g: ExploredGrid, p: Point): boolean {
  const c = Math.floor((p[0] - g.offsetX) / g.cell)
  const r = Math.floor((p[1] - g.offsetY) / g.cell)
  return c >= 0 && r >= 0 && c < g.cols && r < g.rows && isExplored(bits, r * g.cols + c)
}

/** Explored squares as rows of runs, [row, first column, how many], which apps draw as rectangles. */
export function exploredRuns(bits: Uint8Array, g: ExploredGrid): [number, number, number][] {
  const out: [number, number, number][] = []
  for (let r = 0; r < g.rows; r++) {
    let from = -1
    for (let c = 0; c <= g.cols; c++) {
      const on = c < g.cols && isExplored(bits, r * g.cols + c)
      if (on && from < 0) from = c
      if (!on && from >= 0) {
        out.push([r, from, c - from])
        from = -1
      }
    }
  }
  return out
}

// ───────────── Doors ─────────────

/**
 * Makes room for a door or window from a to b: walls running along that line lose that stretch
 * (a door drawn on a wall would otherwise open onto the wall). Doors and windows aren't cut.
 */
export function cutWalls(walls: readonly BuiltWall[], a: Point, b: Point, newId: () => string): BuiltWall[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  if (!len) return [...walls]
  const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
  const along = (p: Point): number => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy
  const off = (p: Point): number => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux)
  const out: BuiltWall[] = []
  for (const w of walls) {
    if (w.door || w.kind === 'window') {
      out.push(w)
      continue
    }
    const parts: Point[][] = [[w.points[0]]]
    let cut = false
    for (let i = 1; i < w.points.length; i++) {
      const p = w.points[i - 1]
      const q = w.points[i]
      const [tp, tq] = [along(p), along(q)]
      const [lo, hi] = [Math.max(0, Math.min(tp, tq)), Math.min(len, Math.max(tp, tq))]
      if (off(p) > 2 || off(q) > 2 || hi - lo < 1) {
        parts[parts.length - 1].push(q)
        continue
      }
      cut = true
      const [first, last] = tp < tq ? [lo, hi] : [hi, lo]
      const at = (t: number): Point => [Math.round((a[0] + ux * t) * 10) / 10, Math.round((a[1] + uy * t) * 10) / 10]
      parts[parts.length - 1].push(at(first))
      parts.push([at(last), q])
    }
    if (!cut) {
      out.push(w)
      continue
    }
    const kept = parts.map((pts) => pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) >= 1)).filter((pts) => pts.length > 1)
    kept.forEach((points, i) => out.push({ ...w, id: i ? newId() : w.id, points }))
  }
  return out
}

/** Feet from a token's nearest edge to a door (its nearest point). */
export function doorDistanceFt(box: { x: number; y: number; w: number; h: number }, door: readonly Point[], g: Pick<GridSettings, 'size' | 'feet'>): number {
  const [x0, y0, x1, y1] = [box.x, box.y, box.x + box.w * g.size, box.y + box.h * g.size]
  let best = Infinity
  const at = (px: number, py: number): void => {
    best = Math.min(best, Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1)))
  }
  for (let i = 1; i < door.length; i++) {
    const [ax, ay] = door[i - 1]
    const [bx, by] = door[i]
    const n = Math.min(200, Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 5)))
    for (let k = 0; k <= n; k++) at(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n)
  }
  return best / pxPerFoot(g)
}

/**
 * Using a door takes standing in the square next to it ("within 5 feet"). Measured from the token's
 * edge, so an empty square in between (5 ft) is already too far.
 */
export const DOOR_REACH_FT = 2.5

/** A path without the points in the middle of its straight parts. */
export function straightPath(pts: readonly Point[]): Point[] {
  return pts.filter((q, i) => {
    const a = pts[i - 1]
    const b = pts[i + 1]
    return !a || !b || (q[0] - a[0]) * (b[1] - a[1]) !== (q[1] - a[1]) * (b[0] - a[0])
  })
}

/** Newly discovered map pieces, and doors that changed, added to what an app already has. */
export function addPieces(had: BuiltMap, more: BuiltMap): BuiltMap {
  const join = <T extends { id: string }>(a: T[], b: T[] | undefined): T[] => {
    if (!b?.length) return a
    const next = new Map(b.map((x) => [x.id, x]))
    const known = new Set(a.map((x) => x.id))
    return [...a.map((x) => next.get(x.id) ?? x), ...b.filter((x) => !known.has(x.id))]
  }
  return {
    ...had,
    floors: join(had.floors, more.floors),
    walls: join(had.walls, more.walls),
    objects: join(had.objects, more.objects),
    ...(more.terrain?.length ? { terrain: join(had.terrain ?? [], more.terrain) } : {})
  }
}

/** Which lights a character can make: torches and lanterns they carry, the Light spell they know. */
export function lightsOn(sheet: Pick<Sheet5e, 'inventory' | 'spellcasting'>): (typeof LIGHT_PRESETS)[number]['id'][] {
  const item = (re: RegExp): boolean => sheet.inventory.some((i) => i.qty > 0 && re.test(i.name))
  const out: (typeof LIGHT_PRESETS)[number]['id'][] = []
  if (item(/torch/i)) out.push('torch')
  if (item(/lantern/i)) out.push('lantern')
  if (item(/^(?!.*lantern).*lamp/i)) out.push('lamp')
  if (item(/candle/i)) out.push('candle')
  if (sheet.spellcasting.spells.some((s) => /^(light|continual flame)$/i.test(s.name.trim()))) out.push('magic')
  return out
}

// ───────────── Cleaning up ─────────────

const num = (x: unknown, lo: number, hi: number, def: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : def)
const rec = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})

/** A scene's lighting, or null (a scene from before lighting: only the fog the game master painted). */
export function normalizeLighting(raw: unknown): SceneLighting | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = rec(raw)
  return {
    mode: o.mode === 'dim' || o.mode === 'dark' ? o.mode : 'daylight',
    los: o.los !== false,
    remember: typeof o.remember === 'boolean' ? o.remember : LIGHTING_DEFAULT.remember
  }
}

export function normalizeTokenLight(raw: unknown): TokenLight | null {
  if (!raw || typeof raw !== 'object') return null
  const o = rec(raw)
  const bright = Math.round(num(o.bright, 0, 300, 0))
  const dim = Math.round(num(o.dim, 0, 600, 0))
  if (!bright && !dim) return null
  return { bright, dim: Math.max(bright, dim), color: typeof o.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : '#ffb347', from: o.from === 'gm' ? 'gm' : 'sheet' }
}

export function normalizeTokenVision(raw: unknown): TokenVision | null {
  if (!raw || typeof raw !== 'object') return null
  const o = rec(raw)
  const ft = (x: unknown): number => Math.round(num(x, 0, 1000, 0))
  return { darkvision: ft(o.darkvision), blindsight: ft(o.blindsight), truesight: ft(o.truesight) }
}

/** Ready-made lights (5e's own reaches), for the lights tool and for torches carried by characters. */
export const LIGHT_PRESETS = [
  { id: 'candle', name: 'Candle', bright: 5, dim: 10, color: '#ffc46b', flicker: true },
  { id: 'torch', name: 'Torch', bright: 20, dim: 40, color: '#ffb347', flicker: true },
  { id: 'lamp', name: 'Lamp', bright: 15, dim: 45, color: '#ffd08a', flicker: false },
  { id: 'lantern', name: 'Hooded lantern', bright: 30, dim: 60, color: '#ffd08a', flicker: false },
  { id: 'magic', name: 'Light spell', bright: 20, dim: 40, color: '#dfe9ff', flicker: false },
  { id: 'campfire', name: 'Campfire', bright: 20, dim: 40, color: '#ff9340', flicker: true }
] as const

/** The middle of the square or hex under a point (lights snap to it). */
export function cellMiddle(p: Point, g: GridSettings): Point {
  if (g.type === 'hex') {
    const row = Math.round((p[1] - g.offsetY - g.size / Math.sqrt(3)) / (0.75 * ((g.size * 2) / Math.sqrt(3))))
    return hexCenter(Math.round((p[0] - g.offsetX - g.size / 2 - (row % 2 !== 0 ? g.size / 2 : 0)) / g.size), row, g)
  }
  return [g.offsetX + (Math.floor((p[0] - g.offsetX) / g.size) + 0.5) * g.size, g.offsetY + (Math.floor((p[1] - g.offsetY) / g.size) + 0.5) * g.size]
}
