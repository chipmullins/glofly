// Spell areas on the map: their shape, and who's inside. A creature is in the area when the middle
// of any square it stands on is.

import type { GridSettings, Point, Token } from './types'

export type AreaKind = 'circle' | 'cone' | 'line' | 'cube'
/** `from`: where it starts (a cone's or line's tip); `to`: the middle, or which way it points */
export type SpellArea = { kind: AreaKind; ft: number; from: Point; to: Point }
export const AREA_NAMES: Record<AreaKind, string> = { circle: 'Circle', cone: 'Cone', line: 'Line', cube: 'Cube' }

const px = (ft: number, grid: Pick<GridSettings, 'size' | 'feet'>): number => (ft / grid.feet) * grid.size

/** The corners of a cone, line or cube (a circle has none: use its radius). */
export function areaCorners(a: SpellArea, grid: Pick<GridSettings, 'size' | 'feet'>): Point[] {
  const len = px(a.ft, grid)
  if (a.kind === 'circle') return []
  if (a.kind === 'cube') {
    const [x, y] = a.to
    const h = len / 2
    return [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]
  }
  const dx = a.to[0] - a.from[0]
  const dy = a.to[1] - a.from[1]
  const d = Math.hypot(dx, dy)
  const [ux, uy] = d > 1 ? [dx / d, dy / d] : [1, 0]
  const at = (along: number, side: number): Point => [a.from[0] + ux * along - uy * side, a.from[1] + uy * along + ux * side]
  // A cone is as wide as it is long at its far end; a line is 5 ft wide.
  if (a.kind === 'cone') return [at(0, 0), at(len, len / 2), at(len, -len / 2)]
  const h = px(5, grid) / 2
  return [at(0, h), at(len, h), at(len, -h), at(0, -h)]
}
export const areaRadius = (a: SpellArea, grid: Pick<GridSettings, 'size' | 'feet'>): number => px(a.ft, grid)

function inside(p: Point, corners: Point[]): boolean {
  // Convex: on the same side of every edge (a hair of slack for points right on one).
  let side = 0
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i]
    const [bx, by] = corners[(i + 1) % corners.length]
    const c = (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax)
    if (Math.abs(c) < 1e-3 * Math.hypot(bx - ax, by - ay)) continue
    if (side && Math.sign(c) !== side) return false
    side = Math.sign(c)
  }
  return true
}

export function tokensInArea<T extends Pick<Token, 'x' | 'y' | 'w' | 'h'>>(tokens: T[], a: SpellArea, grid: Pick<GridSettings, 'size' | 'feet'>): T[] {
  const s = grid.size
  const corners = areaCorners(a, grid)
  const r = areaRadius(a, grid)
  const hit = (p: Point): boolean => (a.kind === 'circle' ? Math.hypot(p[0] - a.to[0], p[1] - a.to[1]) <= r + 0.01 : inside(p, corners))
  return tokens.filter((t) => {
    // Small creatures (under a square) count by their own middle.
    const cols = Math.max(1, Math.round(t.w))
    const rows = Math.max(1, Math.round(t.h))
    const sx = (t.w * s) / cols
    const sy = (t.h * s) / rows
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) if (hit([t.x + (i + 0.5) * sx, t.y + (j + 0.5) * sy])) return true
    return false
  })
}
