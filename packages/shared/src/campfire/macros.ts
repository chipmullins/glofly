// Campfire 1.1: macros (steps that roll dice and read the sheet; never scripts), values from the
// sheet (@dex, @prof…), roll labels, and rollable tables with Glofly's own starter tables.

import { parseDice, inlineRolls, rollDice, type DiceRng } from './dice'
import { abilityMod, SKILL_IDS, spellSaveDc, sheetProf, totalLevel } from './rules5e'
import { ABILITIES, CAMPFIRE_LIMITS, type Ability, type MacroStep, type RollResult, type RollTable, type Sheet5e, type SkillId, type TableRollResult, type TableRow } from './types'

// ───────────── Values from the sheet ─────────────

export const SHEET_VALUES = [...ABILITIES, 'prof', 'level', 'spellmod', 'spelldc'] as const
type SheetValue = (typeof SHEET_VALUES)[number]
const VALUE = /@(str|dex|con|int|wis|cha|prof|level|spellmod|spelldc)\b/gi

export function sheetValue(sheet: Sheet5e, name: SheetValue): number {
  if (name === 'prof') return sheetProf(sheet)
  if (name === 'level') return Math.max(1, totalLevel(sheet))
  if (name === 'spellmod') return sheet.spellcasting.ability ? abilityMod(sheet.abilities[sheet.spellcasting.ability]) : 0
  if (name === 'spelldc') return spellSaveDc(sheet)
  return abilityMod(sheet.abilities[name])
}

/** "1d20 + @dex" → "1d20 + 4" ("1d20 - 1" for a penalty). Null: something with an @ isn't a sheet value. */
export function fillSheetValues(expr: string, sheet: Sheet5e | null): string | null {
  const out = expr.replace(/([+-]?)(\s*)@(str|dex|con|int|wis|cha|prof|level|spellmod|spelldc)\b/gi, (_m, sign: string, gap: string, name: string) => {
    const n = sheet ? sheetValue(sheet, name.toLowerCase() as SheetValue) : 0
    if (!sign) return `${gap}${n < 0 ? `(0${n})` : n}`
    const flip = n < 0
    return `${flip ? (sign === '+' ? '-' : '+') : sign}${gap}${Math.abs(n)}`
  })
  return out.includes('@') ? null : out
}

/** An expression with sheet values that would roll (checked with zeros). */
const rollable = (expr: string): boolean => {
  const filled = expr.replace(VALUE, '1')
  return !filled.includes('@') && parseDice(filled).ok
}

// ───────────── Roll labels ─────────────

/** "1d20+2 Perception" → the roll and its label (the longest start that is a roll). */
export function splitRollLabel(text: string): { expression: string; label: string | null } {
  const src = text.trim().slice(0, 200)
  if (parseDice(src).ok) return { expression: src, label: null }
  for (let i = src.length - 1; i > 0; i--) {
    if (!/\s/.test(src[i])) continue
    const rest = src.slice(i + 1)
    if (!/^[\p{L}"'(]/u.test(rest)) continue
    const head = src.slice(0, i).trim()
    if (/[-+*/(]$/.test(head) || !parseDice(head).ok) continue
    return { expression: head, label: rest.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) || null }
  }
  return { expression: src, label: null }
}

// ───────────── Macros ─────────────

const clean = (x: unknown, max: number): string => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** The steps, cleaned up, or what's wrong with them. */
export function normalizeMacroSteps(raw: unknown): { ok: true; steps: MacroStep[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || !raw.length) return { ok: false, error: 'Add at least one step.' }
  if (raw.length > CAMPFIRE_LIMITS.macroSteps) return { ok: false, error: `A macro can have up to ${CAMPFIRE_LIMITS.macroSteps} steps.` }
  const steps: MacroStep[] = []
  for (const [i, x] of raw.entries()) {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const no = (why: string) => ({ ok: false as const, error: `Step ${i + 1}: ${why}` })
    if (o.kind === 'attack') {
      if (typeof o.attackId !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(o.attackId)) return no('pick an attack.')
      steps.push({ kind: 'attack', attackId: o.attackId })
    } else if (o.kind === 'damage' || o.kind === 'roll') {
      const dice = clean(o.dice, 100)
      if (!dice || !rollable(dice)) return no('write dice like 1d6 or 1d20 + @dex.')
      if (o.kind === 'damage' && !steps.some((s) => s.kind === 'attack')) return no('extra damage goes after an attack.')
      steps.push({ kind: o.kind, dice, label: clean(o.label, 60) })
    } else if (o.kind === 'check') {
      if (!SKILL_IDS.includes(o.skill as SkillId) && !ABILITIES.includes(o.skill as Ability)) return no('pick a skill or ability.')
      steps.push({ kind: 'check', skill: o.skill as SkillId | Ability })
    } else if (o.kind === 'save') {
      if (!ABILITIES.includes(o.ability as Ability)) return no('pick a saving throw.')
      steps.push({ kind: 'save', ability: o.ability as Ability })
    } else if (o.kind === 'spell') {
      const name = clean(o.name, 80)
      const level = typeof o.level === 'number' ? Math.round(o.level) : -1
      if (!name || level < 0 || level > 9) return no('pick a spell and its level.')
      steps.push({ kind: 'spell', name, level })
    } else return no("that isn't something a macro can do.")
  }
  return { ok: true, steps }
}

/** Fills in a message's [[…]] rolls. Null: one of them isn't a roll. */
export function fillInline(text: string, sheet: Sheet5e | null, rng: DiceRng): { text: string; rolls: { expression: string; total: number }[] } | null {
  let out = ''
  let at = 0
  const rolls: { expression: string; total: number }[] = []
  for (const r of inlineRolls(text)) {
    const expr = fillSheetValues(r.expression, sheet)
    const parsed = expr === null ? null : parseDice(expr)
    if (!parsed?.ok) return null
    const total = rollDice(parsed.expr, rng).total
    rolls.push({ expression: r.expression, total })
    out += text.slice(at, r.start) + total
    at = r.end
  }
  return { text: out + text.slice(at), rolls }
}

// ───────────── Rollable tables ─────────────

/** The rows, cleaned up and in order, or what's wrong with them. */
export function normalizeTableRows(raw: unknown): { ok: true; rows: TableRow[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || !raw.length) return { ok: false, error: 'Add at least one row.' }
  if (raw.length > CAMPFIRE_LIMITS.tableRows) return { ok: false, error: `A table can have up to ${CAMPFIRE_LIMITS.tableRows} rows.` }
  const rows: TableRow[] = []
  for (const [i, x] of raw.entries()) {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const no = (why: string) => ({ ok: false as const, error: `Row ${i + 1}: ${why}` })
    const min = Math.round(Number(o.min))
    const max = Math.round(Number(o.max))
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min || max > 10_000) return no('its numbers need to go up, like 1–3.')
    const text = clean(o.text, 500)
    if (!text) return no('write a result.')
    if (inlineRolls(text).some((r) => !parseDice(r.expression).ok)) return no('dice inside a result look like [[1d4]].')
    const m = o.monster && typeof o.monster === 'object' ? (o.monster as Record<string, unknown>) : null
    const count = clean(m?.count, 40) || '1'
    if (m && (typeof m.slug !== 'string' || !/^[a-z0-9-]{1,80}$/.test(m.slug) || !parseDice(count).ok)) return no('pick the monster again.')
    if (o.table !== undefined && o.table !== null && (typeof o.table !== 'string' || !/^[0-9a-f-]{36}$/i.test(o.table))) return no('pick the table again.')
    rows.push({ min, max, text, ...(m ? { monster: { slug: m.slug as string, name: clean(m.name, 80) || 'Monster', count } } : {}), ...(o.table ? { table: o.table as string } : {}) })
  }
  rows.sort((a, b) => a.min - b.min)
  for (let i = 1; i < rows.length; i++) if (rows[i].min <= rows[i - 1].max) return { ok: false, error: `Two rows both cover ${rows[i].min}.` }
  return { ok: true, rows }
}

/** A pasted list, a row a line: "1-3 Nothing", "4. A ghoul", or just the results (numbered from 1). */
export function parseTableList(text: string): { dice: string; rows: TableRow[] } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, CAMPFIRE_LIMITS.tableRows)
  const rows: TableRow[] = []
  const numbered = lines.length > 0 && lines.every((l) => /^\d+(\s*[-–—]\s*\d+)?\s*[.):|\t ]\s*\S/.test(l))
  let next = 1
  for (const l of lines) {
    const m = numbered ? /^(\d+)(?:\s*[-–—]\s*(\d+))?\s*[.):|\t ]\s*(.+)$/.exec(l) : null
    const min = m ? Number(m[1]) || 100 : next
    const max = m?.[2] ? Number(m[2]) || 100 : min
    rows.push({ min, max: Math.max(min, max), text: (m ? m[3] : l).slice(0, 500) })
    next = Math.max(min, max) + 1
  }
  const top = rows.reduce((n, r) => Math.max(n, r.max), 2)
  return { dice: `1d${top}`, rows }
}

export const TABLE_DEPTH = 3
type Rollable = Pick<RollTable, 'id' | 'name' | 'dice' | 'rows'>

/** Rolls on a table and the tables its result leads to (at most 3 deep; a loop just stops). */
export function rollOnTable(table: Rollable, find: (id: string) => Rollable | undefined, rng: DiceRng): TableRollResult & { rolls: RollResult[] } {
  const steps: TableRollResult['steps'] = []
  const rolls: RollResult[] = []
  let at: Rollable | undefined = table
  for (let depth = 0; at && depth < TABLE_DEPTH; depth++) {
    const parsed = parseDice(at.dice)
    if (!parsed.ok) break
    const result = rollDice(parsed.expr, rng)
    rolls.push(result)
    const row: TableRow | undefined = at.rows.find((r) => result.total >= r.min && result.total <= r.max)
    const filled = row ? (fillInline(row.text, null, rng)?.text ?? row.text) : 'Nothing on this table for that number.'
    let monster: TableRollResult['steps'][number]['monster']
    if (row?.monster) {
      // "[[1d4]] skeletons" linked to 1d4 skeletons: the number in the text is how many appear.
      const same = inlineRolls(row.text).find((r) => r.expression.replace(/\s/g, '') === row.monster!.count.replace(/\s/g, ''))
      const inText = same ? Number(new RegExp(`^${escape(row.text.slice(0, same.start))}(\\d+)`).exec(filled)?.[1]) : NaN
      const c = parseDice(row.monster.count)
      const count = Number.isFinite(inText) ? inText : c.ok ? rollDice(c.expr, rng).total : 1
      monster = { slug: row.monster.slug, name: row.monster.name, count: Math.max(0, Math.min(20, count)) }
    }
    steps.push({ tableId: at.id, table: at.name, dice: at.dice, total: result.total, text: filled, ...(monster ? { monster } : {}) })
    at = row?.table ? find(row.table) : undefined
  }
  return { steps, rolls }
}
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "Goblin pockets: 3 copper and a bent key" */
export const tableRollText = (r: TableRollResult): string => r.steps.map((s) => `${s.table}: ${s.text}`).join(' → ')

/** `/table goblin pockets` in a chat: the table's name, or null when it isn't that command. */
export function tableCommand(text: string): string | null {
  const m = /^\/table\s+(\S[\s\S]*)$/i.exec(text.trim())
  return m ? m[1].trim().slice(0, 80) : null
}

/** A table by the name someone typed: exact first, then the only one that starts with or has it. */
export function findTable<T extends { name: string }>(tables: readonly T[], typed: string): T | null {
  const key = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const want = key(typed)
  if (!want) return null
  const exact = tables.find((t) => key(t.name) === want)
  if (exact) return exact
  for (const test of [(n: string) => n.startsWith(want), (n: string) => n.includes(want)]) {
    const some = tables.filter((t) => test(key(t.name)))
    if (some.length === 1) return some[0]
  }
  return null
}

const list = (id: string, name: string, lines: string[]): RollTable => ({
  id: `starter-${id}`,
  campaignId: '',
  name,
  dice: `1d${lines.length}`,
  rows: lines.map((text, i) => ({ min: i + 1, max: i + 1, text })),
  shared: false,
  updatedAt: ''
})

/** Starter tables, written for Glofly (the rules' free document has almost none). Copy one to change it. */
export const STARTER_TABLES: readonly RollTable[] = [
  list('taverns', 'Tavern names', ['The Sleepy Lantern', 'The Crooked Oar', 'Three Loud Geese', 'The Salted Boot', 'The Last Warm Hearth', 'The Moth and Candle', 'Old Bramble’s', 'The Tin Whistle', 'The Patient Fox', 'The Upside-Down Barrel', 'The Honest Thief', 'Widow Marrow’s Table', 'The Hollow Drum', 'The Blue Kettle', 'The Late Ferry', 'The Wandering Spoon', 'The Quiet Bell', 'The Ninth Step', 'The Thistle Crown', 'The Muddy Star']),
  list('names', 'Quick NPC names', ['Orla Finch', 'Bram Tolliver', 'Sefa Quill', 'Dunstan Reeve', 'Ilka Thorn', 'Marrow Pike', 'Tess Underhay', 'Corvin Ashby', 'Nell Farrow', 'Hob Wicker', 'Yara Stillwater', 'Pell Grimsby', 'Odile Marsh', 'Rook Hathersage', 'Wynn Calloway', 'Greta Holloway', 'Fenn Barrow', 'Isolde Crane', 'Tam Oakes', 'Lio Vance']),
  list('weather', 'Weather on the road', ['Clear and bright: you can see for miles', 'Low gray cloud, cool and still', 'A steady drizzle that finds every seam', 'Hard wind: hats, maps and small companions at risk', 'Thick fog until noon', 'A storm rolling in, [[1d4]] hours away']),
  list('trinkets', 'Trinkets in a pocket', ['A brass button stamped with an owl', 'Half of a love letter', 'A key too small for any lock', '[[2d6]] copper wrapped in a leaf', 'A wooden tooth', 'A map of a town that isn’t there', 'A candle stub that smells of oranges', 'A dried frog, neatly labeled “Gerald”', 'A ribbon tied in a knot no one can undo', 'A chess knight carved from bone', 'A pebble that is always warm', 'A shopping list ending in “and rope”', 'A cracked monocle', 'Three dice that never agree', 'A feather from no bird you know', 'A tiny jar of black sand', 'A thimble with a dent the shape of a tooth', 'A receipt for one (1) horse', 'A whistle that makes no sound', 'A coin with the same face on both sides']),
  list('dungeon', 'Something in the corridor', ['Dripping water, then silence', 'Fresh footprints that stop at a wall', 'A door left open a finger’s width', 'A cold draft with the smell of smoke', 'Scratches at knee height', 'A lantern, still lit, and no one near it', 'Someone has chalked the word BACK on the floor', 'A chain moving slightly', 'A child’s shoe, very old', 'Three knocks from the other side']),
  list('rumors', 'Rumors at the bar', ['The miller hasn’t slept in nine days, and says so proudly', 'Somebody is buying old bells and not haggling', 'The bridge toll is paid in secrets after dark', 'There’s a second cellar under the cellar', 'The new priest casts no shadow at noon', 'Wolves won’t cross the north field any more', 'The lord’s portrait has changed its expression', 'A ship came in with every lamp lit and nobody aboard'])
]
