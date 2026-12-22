import { ammoStack, attackExpressions, checkRange, isFullCharacter, needsBothHands, reachOfAttack, type ArmedAttack, type Character, type GridSettings, type Macro, type RollVisibility, type SheetAttack, type Token } from '@glofly/shared'
import { inform } from '@/ui/dialogs'
import { haptic } from '@/constellations/motion'
import { campfireApi } from './api'
import { upsertCharacter } from './store'

/** The next roll: twice, keeping the higher or the lower */
export type Adv = 'adv' | 'dis' | null
/** A monster the game master runs rolls for game masters only (players learn hit or miss). */
const secretly = (ch: Character) => (ch.kind === 'npc' && !ch.ownerId ? ({ visibility: 'gm' } as const) : {})
/** Who attacks, whom, and on what grid */
export type AttackAt = { attacker: Token | null; target: Token | null; grid: Pick<GridSettings, 'size' | 'feet'> }
/** Past normal range is disadvantage; with advantage they cancel out. */
const withRange = (adv: Adv, far: boolean): Adv => (far ? (adv === 'adv' ? null : 'dis') : adv)

// Rolling at the table: every die is rolled on the server (everyone sees the same number).

export async function rollAtTable(campaignId: string, expression: string, opts: { label?: string | null; characterId?: string | null; visibility?: RollVisibility } = {}): Promise<boolean> {
  haptic.light()
  const r = await campfireApi.roll(campaignId, { expression, label: opts.label ?? null, characterId: opts.characterId ?? null, visibility: opts.visibility ?? 'all' })
  if (!r.ok) {
    void inform("Couldn't roll", r.message)
    return false
  }
  return true
}

/**
 * An action from the sheet: with a target picked on the map, the server rolls to hit against its
 * AC (players learn hit or miss, never the AC) and then the damage. Without one, it's two plain
 * rolls (to hit, then damage) for the table to see.
 */
export async function takeAction(campaignId: string, ch: Character, attack: SheetAttack, attacker: Token | null, targetId: string | null, adv: Adv = null): Promise<void> {
  const ex = attackExpressions(ch.sheet, attack)
  if (attacker && targetId && targetId !== attacker.id) {
    haptic.medium()
    const r = await campfireApi.attack(campaignId, {
      attackerTokenId: attacker.id,
      targetTokenId: targetId,
      attack: { id: attack.id, name: attack.name, toHit: ex.toHit, damage: ex.damage, damageType: attack.damageType, kind: attack.kind },
      ...(adv ? { advantage: adv } : {}),
      ...secretly(ch),
    })
    if (!r.ok) void inform("Couldn't attack", r.message)
    return
  }
  if (!(await rollAtTable(campaignId, adv ? ex.toHit.replace('1d20', adv === 'adv' ? '2d20kh1' : '2d20kl1') : ex.toHit, { label: `${attack.name}: to hit`, characterId: ch.id, ...secretly(ch) }))) return
  await rollAtTable(campaignId, ex.damage, { label: `${attack.name}: damage`, characterId: ch.id, ...secretly(ch) })
}

/**
 * Tap a weapon, then the creature to attack. The range is
 * checked first (past normal range = disadvantage), a two-handed weapon needs the shield off, and
 * each shot uses one arrow / bolt / bullet when the sheet tracks them (the count shows on its row). With a target already picked,
 * it attacks at once; with no token on the map, it's two plain rolls. Returns the armed attack to
 * wait for a tap, or null when it's already done (or refused, with a message).
 */
export async function startAttack(
  campaignId: string,
  ch: Character,
  attack: SheetAttack,
  attacker: Token | null,
  target: Token | null,
  grid: Pick<GridSettings, 'size' | 'feet'>,
  say: (title: string, text: string) => void,
  adv: Adv = null,
): Promise<ArmedAttack | null> {
  const sheet = isFullCharacter(ch) && ch.kind !== 'npc' ? ch.sheet : null
  const label = attack.name.replace(/ \(two hands\)$/, '')
  if (sheet && needsBothHands(attack) && sheet.inventory.some((i) => i.equipped && i.kind === 'shield')) {
    say('Both hands needed', `${ch.name} has a shield equipped. Unequip it (Equipment) to use ${label} with both hands.`)
    return null
  }
  const ammo = sheet ? ammoStack(sheet.inventory, attack) : null
  if (ammo && ammo.qty <= 0) {
    say('Out of ammunition', `${ch.name} is out of ${ammo.name.toLowerCase()}.`)
    return null
  }
  if (!attacker) {
    await takeAction(campaignId, ch, attack, null, null, adv)
    return null
  }
  const ex = attackExpressions(ch.sheet, attack)
  const fire = async (t: Token, dis: boolean): Promise<void> => {
    haptic.medium()
    const how = withRange(adv, dis)
    const r = await campfireApi.attack(campaignId, {
      attackerTokenId: attacker.id,
      targetTokenId: t.id,
      attack: { id: attack.id, name: attack.name, toHit: ex.toHit, damage: ex.damage, damageType: attack.damageType, kind: attack.kind },
      ...(how ? { advantage: how } : {}),
      ...secretly(ch),
    })
    if (!r.ok) return void inform("Couldn't attack", r.message)
    if (!ammo) return
    // The sheet as it is now (it can change while the attack waits for its target).
    const fresh = await campfireApi.character(ch.id)
    const now = fresh.ok ? fresh.data : null
    if (!now || !isFullCharacter(now)) return
    const inventory = now.sheet.inventory.map((i) => (i.id === ammo.id ? { ...i, qty: Math.max(0, i.qty - 1) } : i))
    const saved = await campfireApi.saveCharacter(ch.id, { sheet: { ...now.sheet, inventory } })
    if (saved.ok) upsertCharacter(campaignId, saved.data)
    const left = inventory.find((i) => i.id === ammo.id)?.qty ?? 0
    // How many are left shows on the attack's row; only running out gets a message.
    if (!left) say(ammo.name, `That was the last of the ${ammo.name.toLowerCase()}.`)
  }
  const reach = reachOfAttack(attack)
  if (target && target.id !== attacker.id) {
    const c = checkRange(reach, attacker, target, grid, label)
    if (!c.ok) {
      say('Out of range', c.why.replace(/^Out of range: /, ''))
      return null
    }
    await fire(target, c.dis)
    return null
  }
  haptic.light()
  return { attackerId: attacker.id, name: label, reach, fire }
}

/**
 * A macro made on a computer. One with an attack waits for its target like any attack (and checks
 * the range); the rest run at once.
 */
export async function startMacro(m: Macro, ch: Character, at: AttackAt, adv: Adv, say: (title: string, text: string) => void): Promise<ArmedAttack | null> {
  const run = async (target: Token | null, how: Adv): Promise<void> => {
    haptic.medium()
    const r = await campfireApi.runMacro(m.id, { attackerTokenId: at.attacker?.id ?? null, targetTokenId: target?.id ?? null, advantage: how })
    if (!r.ok) say("Couldn't run that", r.message)
    else if (r.data.problem) say(m.name, r.data.problem)
  }
  const step = m.steps.find((x) => x.kind === 'attack')
  const attack = step ? ch.sheet.attacks.find((a) => a.id === step.attackId) : undefined
  if (!attack) {
    await run(at.target, adv)
    return null
  }
  const { attacker, target, grid } = at
  if (!attacker) {
    say(m.name, `${ch.name} isn't on the map yet.`)
    return null
  }
  const reach = reachOfAttack(attack)
  if (target && target.id !== attacker.id) {
    const c = checkRange(reach, attacker, target, grid, m.name)
    if (c.ok) await run(target, withRange(adv, c.dis))
    else say('Out of range', c.why.replace(/^Out of range: /, ''))
    return null
  }
  haptic.light()
  return { attackerId: attacker.id, name: m.name, reach, fire: (t, dis) => run(t, withRange(adv, dis)) }
}
