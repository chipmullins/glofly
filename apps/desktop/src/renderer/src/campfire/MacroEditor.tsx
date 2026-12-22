import { useState } from 'react'
import type { Ability, Character, Macro, MacroStep, SkillId } from '@glofly/shared/campfire/types'
import { ABILITIES, ABILITY_NAMES } from '@glofly/shared/campfire/types'
import { SKILL_IDS, SKILLS } from '@glofly/shared/campfire/rules5e'
import { sheetValue } from '@glofly/shared/campfire/macros'
import { cf } from './api'
import type { MacroRun } from './QuickBar'

// Making or changing a macro (board C_QuickRoll): steps in order, an optional message, and who sees
// the rolls. Macros only roll dice and read the sheet; there's nothing here to script.

const KINDS: { id: MacroStep['kind']; label: string }[] = [
  { id: 'attack', label: 'Attack with' },
  { id: 'damage', label: 'On a hit, add' },
  { id: 'roll', label: 'Roll' },
  { id: 'check', label: 'Check' },
  { id: 'save', label: 'Saving throw' },
  { id: 'spell', label: 'Cast' }
]

export default function MacroEditor({
  ch,
  macro,
  tokenId,
  targetId,
  onClose,
  say
}: {
  ch: Character
  macro: Macro | null
  tokenId: string | null
  targetId: string | null
  onClose: (changed: boolean) => void
  say: (m: string) => void
}): React.JSX.Element {
  const { attacks, spellcasting } = ch.sheet
  const spells = spellcasting.spells
  const fresh = (kind: MacroStep['kind']): MacroStep => {
    switch (kind) {
      case 'attack':
        return { kind, attackId: attacks[0]?.id ?? '' }
      case 'damage':
        return { kind, dice: '1d6', label: '' }
      case 'roll':
        return { kind, dice: '1d20 + @dex', label: '' }
      case 'check':
        return { kind, skill: 'perception' }
      case 'save':
        return { kind, ability: 'dex' }
      case 'spell':
        return { kind, name: spells[0]?.name ?? '', level: spells[0]?.level ?? 0 }
    }
  }
  const [name, setName] = useState(macro?.name ?? '')
  const [steps, setSteps] = useState<MacroStep[]>(
    macro?.steps ?? [fresh(attacks.length ? 'attack' : 'roll')]
  )
  const [message, setMessage] = useState(macro?.message ?? '')
  const [visibility, setVisibility] = useState<'all' | 'gm'>(macro?.visibility ?? 'all')
  const [pinned, setPinned] = useState(macro?.pinned ?? true)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (i: number, s: MacroStep): void => setSteps(steps.map((x, k) => (k === i ? s : x)))
  const body = { name: name.trim() || 'Macro', characterId: ch.id, steps, message, visibility }
  const base = `/campfire/campaigns/${ch.campaignId}/macros`

  const save = async (): Promise<void> => {
    if (!name.trim()) return setProblem('Give it a name.')
    setBusy(true)
    const r = macro
      ? await cf.patch(`/campfire/macros/${macro.id}`, { ...body, pinned })
      : await cf.post(base, { ...body, pinned })
    setBusy(false)
    if (!r.ok) return setProblem(r.message)
    onClose(true)
  }
  const test = async (): Promise<void> => {
    setProblem(null)
    const r = await cf.post<MacroRun>(`${base}/try`, {
      ...body,
      visibility: 'gm',
      attackerTokenId: tokenId,
      targetTokenId: targetId
    })
    if (!r.ok) setProblem(r.message)
    else say(r.data.problem ?? 'Rolled. It went to the game master only.')
  }
  const values = ([...ABILITIES, 'prof', 'level'] as const).map(
    (v) => `@${v} = ${sheetValue(ch.sheet, v)}`
  )
  return (
    <div className="cf-modal-back">
      <div className="cf-macro" role="dialog" aria-modal="true" aria-label="Macro">
        <div className="cf-doorcard-head">
          <h2 className="cf-h3">{macro ? 'Edit macro' : 'New macro'}</h2>
          <button type="button" className="cf-ghost cf-small" onClick={() => onClose(false)}>
            Close
          </button>
        </div>
        <label className="cf-field">
          Name
          <input
            autoFocus
            value={name}
            maxLength={40}
            placeholder="Sneaky shot"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <ol className="cf-steps" aria-label="Steps, run in order">
          {steps.map((s, i) => (
            <li key={i}>
              <select
                aria-label={`Step ${i + 1}`}
                value={s.kind}
                onChange={(e) => set(i, fresh(e.target.value as MacroStep['kind']))}
              >
                {KINDS.filter(
                  (k) =>
                    (k.id !== 'attack' || attacks.length) &&
                    (k.id !== 'spell' || spells.length) &&
                    (k.id !== 'damage' || steps.slice(0, i).some((x) => x.kind === 'attack'))
                ).map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
              {s.kind === 'attack' && (
                <select
                  aria-label="Attack"
                  value={s.attackId}
                  onChange={(e) => set(i, { ...s, attackId: e.target.value })}
                >
                  {!attacks.some((a) => a.id === s.attackId) && (
                    <option value={s.attackId}>Gone from the sheet</option>
                  )}
                  {attacks.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}
              {(s.kind === 'damage' || s.kind === 'roll') && (
                <>
                  <input
                    aria-label="Dice"
                    value={s.dice}
                    maxLength={100}
                    onChange={(e) => set(i, { ...s, dice: e.target.value })}
                  />
                  <input
                    aria-label="What it's for"
                    placeholder={s.kind === 'damage' ? 'Hunter’s Mark' : 'for Stealth'}
                    value={s.label}
                    maxLength={60}
                    onChange={(e) => set(i, { ...s, label: e.target.value })}
                  />
                </>
              )}
              {s.kind === 'check' && (
                <select
                  aria-label="Skill or ability"
                  value={s.skill}
                  onChange={(e) => set(i, { ...s, skill: e.target.value as SkillId | Ability })}
                >
                  {SKILL_IDS.map((k) => (
                    <option key={k} value={k}>
                      {SKILLS[k].name}
                    </option>
                  ))}
                  {ABILITIES.map((a) => (
                    <option key={a} value={a}>
                      {ABILITY_NAMES[a]}
                    </option>
                  ))}
                </select>
              )}
              {s.kind === 'save' && (
                <select
                  aria-label="Saving throw"
                  value={s.ability}
                  onChange={(e) => set(i, { ...s, ability: e.target.value as Ability })}
                >
                  {ABILITIES.map((a) => (
                    <option key={a} value={a}>
                      {ABILITY_NAMES[a]}
                    </option>
                  ))}
                </select>
              )}
              {s.kind === 'spell' && (
                <>
                  <select
                    aria-label="Spell"
                    value={s.name}
                    onChange={(e) =>
                      set(i, {
                        ...s,
                        name: e.target.value,
                        level: spells.find((x) => x.name === e.target.value)?.level ?? 0
                      })
                    }
                  >
                    {spells.map((x) => (
                      <option key={x.name} value={x.name}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                  {s.level > 0 && (
                    <select
                      aria-label="Slot level"
                      value={s.level}
                      onChange={(e) => set(i, { ...s, level: Number(e.target.value) })}
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9]
                        .filter((n) => n >= (spells.find((x) => x.name === s.name)?.level ?? 1))
                        .map((n) => (
                          <option key={n} value={n}>
                            Level {n} slot
                          </option>
                        ))}
                    </select>
                  )}
                </>
              )}
              {steps.length > 1 && (
                <button
                  type="button"
                  className="cf-ghost cf-small"
                  aria-label={`Remove step ${i + 1}`}
                  onClick={() => setSteps(steps.filter((_, k) => k !== i))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ol>
        {steps.length < 10 && (
          <button
            type="button"
            className="cf-ghost cf-small"
            onClick={() =>
              setSteps([
                ...steps,
                fresh(steps[steps.length - 1]?.kind === 'attack' ? 'damage' : 'roll')
              ])
            }
          >
            Add a step
          </button>
        )}
        <label className="cf-field">
          Message (optional)
          <input
            value={message}
            maxLength={300}
            placeholder={`${ch.name} looses an arrow from the shadows`}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        <p className="cf-sub">
          {values.join(' · ')}. They come from {ch.name}&apos;s sheet and follow it. Roll inside the
          message with [[1d20 + @dex]].
        </p>
        <div className="cf-lswitch">
          <label className="cf-field cf-field--row">
            Who sees the rolls
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as 'all' | 'gm')}
            >
              <option value="all">Everyone</option>
              <option value="gm">Game master only</option>
            </select>
          </label>
          <label className="cf-field cf-field--row">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            Show on my quick bar
          </label>
        </div>
        {problem && (
          <p className="cf-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="cf-seg">
          <button type="button" className="cf-primary" disabled={busy} onClick={() => void save()}>
            Save macro
          </button>
          <button type="button" className="cf-ghost" onClick={() => void test()}>
            Test roll
          </button>
          {macro && (
            <button
              type="button"
              className="cf-ghost"
              onClick={async () => {
                const r = await cf.del(`/campfire/macros/${macro.id}`)
                if (r.ok) onClose(true)
                else setProblem(r.message)
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
