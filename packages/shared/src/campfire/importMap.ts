// Campfire 1.1: reading Universal VTT maps (.dd2vtt from Dungeondraft, .uvtt, .df2vtt from
// DungeonFog) in the app. Only shapes and numbers come out of here; the server checks them again
// (normalizeBuilt) and re-saves the picture like any uploaded map.

import { CAMPFIRE_LIMITS, type BuiltLight, type BuiltWall, type Point } from './types'
import { cutWalls } from './vision'

export const IMPORT_MAX_BYTES = 60 * 1024 * 1024
export const IMPORT_ACCEPT = '.dd2vtt,.uvtt,.df2vtt'
export const isMapFile = (name: string): boolean => /\.(dd2vtt|uvtt|df2vtt)$/i.test(name)

export type ImportedMap = {
  /** The picture, base64 without any data: prefix */
  image: string
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  /** Squares across and down, and px a square in the picture */
  cols: number
  rows: number
  cell: number
  /** In the picture's own px */
  walls: BuiltWall[]
  doors: BuiltWall[]
  lights: BuiltLight[]
  /** The file says it's dark */
  dark: boolean
  /** Walls or lights past the limits that were left out */
  dropped: number
}

type Rec = Record<string, unknown>
const rec = (x: unknown): Rec => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Rec) : {})
const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : NaN)
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

/** What kind of picture this is, by its first bytes (base64). */
function pictureKind(b64: string): ImportedMap['mime'] | null {
  if (b64.startsWith('iVBORw0KGgo')) return 'image/png'
  if (b64.startsWith('/9j/')) return 'image/jpeg'
  if (b64.startsWith('UklGR')) return 'image/webp'
  return null
}

/** A picture's size from its first bytes, without opening it (null: can't tell). */
export function pictureSize(b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return { width: v.getUint32(16), height: v.getUint32(20) }
    if (b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i + 9 < b.length && i < 4_000_000; ) {
        if (b[i] !== 0xff) return null
        const kind = b[i + 1]
        if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) return { width: v.getUint16(i + 7), height: v.getUint16(i + 5) }
        i += kind === 0xff ? 1 : 2 + v.getUint16(i + 2)
      }
      return null
    }
    if (b[0] === 0x52 && b[8] === 0x57) {
      const kind = String.fromCharCode(b[12], b[13], b[14], b[15])
      if (kind === 'VP8X') return { width: 1 + (v.getUint32(24, true) & 0xffffff), height: 1 + ((v.getUint32(26, true) >>> 8) & 0xffffff) }
      if (kind === 'VP8 ') return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff }
      if (kind === 'VP8L') {
        const n = v.getUint32(21, true)
        return { width: 1 + (n & 0x3fff), height: 1 + ((n >>> 14) & 0x3fff) }
      }
    }
  } catch {
    // Cut short: not a picture we know
  }
  return null
}
/** The biggest picture an app opens to scale it down (a small file can hold a huge one). */
export const IMPORT_MAX_PIXELS = 200_000_000

export function readMapFile(text: string): { ok: true; map: ImportedMap } | { ok: false; error: string } {
  const no = (error: string) => ({ ok: false as const, error })
  let file: Rec
  try {
    file = rec(JSON.parse(text))
  } catch {
    return no("That file couldn't be read. Export it again as Universal VTT.")
  }
  const res = rec(file.resolution)
  const size = rec(res.map_size)
  const origin = rec(res.map_origin)
  const cols = num(size.x)
  const rows = num(size.y)
  const cell = num(res.pixels_per_grid)
  if (!(cols > 0 && rows > 0 && cell > 0) || cols > 1000 || rows > 1000 || cell > 2000) return no("That file doesn't say how big its map is.")
  const image = typeof file.image === 'string' ? file.image.replace(/^data:[^,]*,/, '').trim() : ''
  const mime = pictureKind(image)
  if (!mime) return no("There's no map picture in that file. Turn on the picture when you export it.")
  const ox = num(origin.x) || 0
  const oy = num(origin.y) || 0
  // A little past the edges is fine (walls along the border); far away isn't part of this map.
  const point = (p: unknown): Point | null => {
    const o = rec(p)
    const x = num(o.x) - ox
    const y = num(o.y) - oy
    if (!(x >= -1 && y >= -1 && x <= cols + 1 && y <= rows + 1)) return null
    return [Math.round(x * cell * 10) / 10, Math.round(y * cell * 10) / 10]
  }
  let dropped = 0
  let walls: BuiltWall[] = []
  let id = 0
  // (Room is left for the pieces that doors cut walls into.)
  let segments = CAMPFIRE_LIMITS.wallSegments - 1500
  const addLine = (line: unknown): void => {
    let run: Point[] = []
    const flush = (): void => {
      // The map keeps up to 200 corners a wall: longer lines continue as another wall.
      for (let i = 0; i + 1 < run.length; i += 199) {
        const points = run.slice(i, i + 200)
        if (walls.length >= CAMPFIRE_LIMITS.wallPieces || points.length - 1 > segments) dropped++
        else {
          segments -= points.length - 1
          walls.push({ id: `iw${id++}`, points, line: true })
        }
      }
      run = []
    }
    for (const p of arr(line)) {
      const q = point(p)
      if (!q) flush()
      else if (!run.length || run[run.length - 1][0] !== q[0] || run[run.length - 1][1] !== q[1]) run.push(q)
    }
    flush()
  }
  for (const line of [...arr(file.line_of_sight), ...arr(file.objects_line_of_sight)]) addLine(line)
  const doors: BuiltWall[] = []
  for (const p of arr(file.portals)) {
    const o = rec(p)
    const ends = arr(o.bounds).map(point)
    const [a, b] = ends
    if (!a || !b || (a[0] === b[0] && a[1] === b[1])) continue
    if (doors.length >= 500) {
      dropped++
      continue
    }
    walls = cutWalls(walls, a, b, () => `iw${id++}`)
    doors.push({ id: `id${doors.length}`, points: [a, b], door: { state: o.closed === false ? 'open' : 'closed', playersOpen: true }, line: true })
  }
  const lights: BuiltLight[] = []
  for (const l of arr(file.lights)) {
    const o = rec(l)
    const at = point(o.position)
    const range = num(o.range)
    if (!at || !(range > 0)) continue
    if (lights.length >= CAMPFIRE_LIMITS.lights) {
      dropped++
      continue
    }
    // One reach in the file: dim to there, bright to half of it (5 ft a square).
    const dim = Math.min(600, Math.max(5, Math.round(range * 5)))
    const c = /^(?:[0-9a-f]{2})?([0-9a-f]{6})$/i.exec(String(o.color ?? '').replace('#', ''))
    lights.push({ id: `il${lights.length}`, x: at[0], y: at[1], bright: Math.round(dim / 2), dim, color: `#${(c?.[1] ?? 'ffb347').toLowerCase()}`, flicker: false, on: true })
  }
  const room = CAMPFIRE_LIMITS.wallPieces - doors.length
  if (walls.length > room) {
    dropped += walls.length - room
    walls = walls.slice(0, room)
  }
  if (!walls.length && !doors.length && !arr(file.line_of_sight).length && dropped) return no("That file's walls are outside its map.")
  const ambient = /^(?:[0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(rec(file.environment).ambient_light ?? ''))
  const light = ambient ? (parseInt(ambient[1], 16) + parseInt(ambient[2], 16) + parseInt(ambient[3], 16)) / 765 : 1
  return { ok: true, map: { image, mime, cols, rows, cell, walls, doors, lights, dark: light < 0.5, dropped } }
}

/** The map's pieces at another picture size (it's scaled down when it's too big to upload). */
export function scaleImport<T extends BuiltWall | BuiltLight>(list: T[], k: number): T[] {
  const n = (v: number): number => Math.round(v * k * 10) / 10
  return list.map((x) => ('points' in x ? { ...x, points: x.points.map(([a, b]): Point => [n(a), n(b)]) } : { ...x, x: n(x.x), y: n(x.y) }))
}
