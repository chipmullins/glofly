// Campfire 1.1: reactions and opportunity attacks, and the creatures a player runs beside their
// character (familiars, summons, a wolf the party tamed).

import type { CombatEntry, GridSettings, Point, Sheet5e, SheetAttack } from './types'
import { hexSteps, hexAt } from './map'

// ───────────── Summons ─────────────

/** Who brings creatures in: players only familiars, players anything, or only the game master. */
export type SummonRule = 'familiars' | 'any' | 'gm'
export const SUMMON_RULES: readonly SummonRule[] = ['familiars', 'any', 'gm']
/** Creatures one player can run at a time (besides their characters) */
export const COMPANIONS_EACH = 8

/** What a familiar can look like beyond "a beast that's no threat" (both rule sets' names). */
const FAMILIARS = ['poisonous-snake', 'venomous-snake', 'octopus', 'imp', 'pseudodragon', 'quasit', 'sprite', 'sphinx-of-wonder']
export const isFamiliar = (m: { slug: string; type: string; cr: number }): boolean =>
  FAMILIARS.includes(m.slug) || (m.cr === 0 && /\bbeast\b/i.test(m.type))

// ───────────── Reactions and opportunity attacks ─────────────

/** Conditions that stop a creature from taking a reaction. */
export const NO_REACTION_CONDITIONS = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious', 'defeated'] as const
export const canReact = (entry: Pick<CombatEntry, 'reacted'> | undefined, conditions: readonly string[]): boolean =>
  !!entry && !entry.reacted && !conditions.some((c) => (NO_REACTION_CONDITIONS as readonly string[]).includes(c))

/** A creature's melee attacks (what an opportunity attack can be made with). */
export const meleeAttacks = (sheet: Pick<Sheet5e, 'attacks'> | null): SheetAttack[] => (sheet?.attacks ?? []).filter((a) => a.kind === 'melee')

type Box = { x: number; y: number; w: number; h: number; elevation?: number }

/** Feet between two creatures on the grid, from their nearest squares (next to each other: 5 ft). */
export function boxFeet(a: Box, b: Box, g: GridSettings): number {
  const per = g.feet > 0 ? g.feet : 5
  let cells: number
  if (g.type === 'hex') {
    const mid = (t: Box): Point => [t.x + (t.w * g.size) / 2, t.y + (t.h * g.size) / 2]
    const [p, q] = [mid(a), mid(b)]
    cells = Math.max(0, hexSteps(hexAt(p[0], p[1], g), hexAt(q[0], q[1], g)) - Math.floor((Math.max(a.w, a.h) - 1) / 2) - Math.floor((Math.max(b.w, b.h) - 1) / 2))
  } else {
    const gap = (p: number, ps: number, q: number, qs: number): number => Math.max(q - (p + ps * g.size), p - (q + qs * g.size)) / g.size
    // A quarter of a square of slack, for tokens that aren't snapped.
    const across = Math.max(gap(a.x, a.w, b.x, b.w), gap(a.y, a.h, b.y, b.h))
    cells = Math.max(0, Math.floor(across + 1.25))
  }
  return Math.max(cells * per, Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)))
}

/**
 * The last spot (top-left) where a creature moving along this way was within someone's reach
 * before it left. Null: it never left it (it stayed in, stayed out, or ended up in it). `clear`:
 * spots a wall keeps from the reactor don't count as within reach.
 */
export function leavesReach(mover: Box, way: readonly Point[], reactor: Box, reachFt: number, g: GridSettings, clear: (x: number, y: number) => boolean = () => true): Point | null {
  let last: Point | null = null
  const at = (x: number, y: number): boolean => boxFeet({ ...mover, x, y }, reactor, g) <= reachFt
  if (!way.length) return null
  if (at(way[0][0], way[0][1]) && clear(way[0][0], way[0][1])) last = way[0]
  for (let i = 1; i < way.length; i++) {
    const [ax, ay] = way[i - 1]
    const [bx, by] = way[i]
    const n = Math.min(400, Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (g.size / 2))))
    for (let k = 1; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n
      const y = ay + ((by - ay) * k) / n
      if (at(x, y)) {
        if (clear(x, y)) last = [x, y]
      }
      else if (last) return last
    }
  }
  return null
}

/** `campfire:opportunity`: a creature is leaving another's reach. Only whoever runs the reactor hears it. */
export type Opportunity = {
  id: string
  reactorTokenId: string
  reactorName: string
  moverTokenId: string
  moverName: string
  reach: number
  /** What it can be made with (the reactor's melee attacks) */
  attacks: { id: string; name: string }[]
}
/** How long someone has to decide */
export const OPPORTUNITY_MS = 60_000
