import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AttackResult,
  Character,
  Macro,
  SheetAttack,
  SkillId
} from '@glofly/shared/campfire/types'
import { isFullCharacter } from '@glofly/shared/campfire/types'
import {
  attackExpressions,
  attackToHit,
  SKILL_IDS,
  SKILLS,
  skillBonus,
  withBonus
} from '@glofly/shared/campfire/rules5e'
import { cf } from './api'
import { signed, useCf } from './ctx'
import { Icon } from './icons'
import MacroEditor from './MacroEditor'

// The quick-roll bar under the map (board C_QuickRoll): the character's attacks, prepared spells and
// best skills to start with, then their macros. Click rolls normally, Shift with advantage, Ctrl
// with disadvantage, right-click shows the choices; 1 to 9 press the first nine. What's on the bar
// and its order are kept on this device, per character.

type Adv = 'adv' | 'dis' | null
type Item = {
  key: string
  name: string
  detail: string
  run: (adv: Adv, gmOnly?: boolean) => Promise<void>
  macro?: Macro
}
type Saved = { order: string[]; off: string[] }

const load = (id: string): Saved => {
  try {
    const x = JSON.parse(localStorage.getItem(`cf-quick:${id}`) ?? '') as Saved
    if (Array.isArray(x.order) && Array.isArray(x.off)) return x
  } catch {
    // Nothing saved yet (or storage is off): the starting bar
  }
  return { order: [], off: [] }
}

export type MacroRun = {
  attacks: AttackResult[]
  message: string | null
  problem: string | null
}

export function QuickBar({ hidden }: { hidden: boolean }): React.JSX.Element | null {
  const { t, me, isGm, say, tokenOf, targetId, selectedId } = useCf()
  // Game masters roll for the creature they have selected.
  const picked = isGm && selectedId ? t.tokens.find((k) => k.id === selectedId) : undefined
  const ch = t.characters.find((c): c is Character =>
    isFullCharacter(c)
      ? isGm
        ? c.id === picked?.characterId
        : c.ownerId === me.id && c.kind === 'pc'
      : false
  )
  const [macros, setMacros] = useState<Macro[]>([])
  const [editing, setEditing] = useState<Macro | 'new' | null>(null)
  const campaignId = t.campaign.id
  const reload = useCallback(
    () =>
      void cf
        .get<{ macros: Macro[] }>(`/campfire/campaigns/${campaignId}/macros`)
        .then((r) => r.ok && setMacros(r.data.macros)),
    [campaignId]
  )
  useEffect(reload, [reload])
  if (!ch || hidden) return null
  const token = isGm ? (picked ?? null) : tokenOf(ch.id)
  return (
    <>
      <Bar
        key={ch.id}
        ch={ch}
        tokenId={token?.id ?? null}
        targetId={targetId}
        macros={macros.filter((m) => m.pinned && (!m.characterId || m.characterId === ch.id))}
        onEdit={setEditing}
      />
      {editing && (
        <MacroEditor
          ch={ch}
          macro={editing === 'new' ? null : editing}
          tokenId={token?.id ?? null}
          targetId={targetId}
          onClose={(changed) => {
            setEditing(null)
            if (changed) reload()
          }}
          say={say}
        />
      )}
    </>
  )
}

function Bar({
  ch,
  tokenId,
  targetId,
  macros,
  onEdit
}: {
  ch: Character
  tokenId: string | null
  targetId: string | null
  macros: Macro[]
  onEdit: (m: Macro | 'new') => void
}): React.JSX.Element {
  const { t, say, attackWith, isGm } = useCf()
  const [saved, setSaved] = useState<Saved>(() => load(ch.id))
  const [menu, setMenu] = useState<{ key: string; x: number } | null>(null)
  const [dragKey, setDragKey] = useState<string | null>(null)
  const sheet = ch.sheet
  const campaignId = t.campaign.id
  const npc = ch.kind === 'npc'
  const keep = (next: Saved): void => {
    setSaved(next)
    try {
      localStorage.setItem(`cf-quick:${ch.id}`, JSON.stringify(next))
    } catch {
      // Storage is off: the bar still works for now
    }
  }

  const rollPlain = async (expression: string, label: string, gmOnly?: boolean): Promise<void> => {
    const r = await cf.post(`/campfire/campaigns/${campaignId}/rolls`, {
      expression,
      label: `${ch.name}: ${label}`.slice(0, 100),
      characterId: ch.id,
      visibility: gmOnly || npc ? 'gm' : 'all'
    })
    if (!r.ok) say(r.message)
  }
  const d20 = (adv: Adv): string => (adv === 'adv' ? '2d20kh1' : adv === 'dis' ? '2d20kl1' : '1d20')

  const attack =
    (a: SheetAttack) =>
    async (adv: Adv, gmOnly?: boolean): Promise<void> => {
      const ex = attackExpressions(sheet, a)
      const token = t.tokens.find((k) => k.id === tokenId) ?? null
      await attackWith(
        token,
        a,
        async (target, far) => {
          // Long range and advantage cancel out.
          const both = far && adv === 'adv' ? null : far ? 'dis' : adv
          const r = await cf.post<AttackResult>(`/campfire/campaigns/${campaignId}/attack`, {
            attackerTokenId: token!.id,
            targetTokenId: target.id,
            attack: {
              id: a.id,
              name: a.name,
              toHit: ex.toHit,
              damage: ex.damage,
              damageType: a.damageType,
              kind: a.kind
            },
            ...(both ? { advantage: both } : {}),
            ...(gmOnly || npc ? { visibility: 'gm' } : {})
          })
          if (!r.ok) say(r.message)
          else if (!r.data.hit) say(`${a.name} misses ${target.name || 'the target'}.`)
          else if (!r.data.pending && !r.data.applied && !isGm)
            say(`${r.data.crit ? 'Critical hit! ' : 'Hit! '}The game master applies the damage.`)
        },
        async () => {
          await rollPlain(ex.toHit.replace('1d20', d20(adv)), `${a.name} to hit`, gmOnly)
          await rollPlain(ex.damage, `${a.name} damage`, gmOnly)
        }
      )
    }

  const runSteps =
    (path: string, body: Record<string, unknown>, target = targetId) =>
    async (adv: Adv): Promise<void> => {
      const r = await cf.post<MacroRun>(path, {
        ...body,
        attackerTokenId: tokenId,
        targetTokenId: target,
        advantage: adv
      })
      if (!r.ok) say(r.message)
      else if (r.data.problem) say(r.data.problem)
    }
  // A macro with an attack waits for its target like any attack does (and checks the range).
  const runMacro =
    (m: Macro) =>
    async (adv: Adv): Promise<void> => {
      const path = `/campfire/macros/${m.id}/run`
      const step = m.steps.find((x) => x.kind === 'attack')
      const a = step && sheet.attacks.find((x) => x.id === step.attackId)
      if (!a) return runSteps(path, {})(adv)
      await attackWith(
        t.tokens.find((k) => k.id === tokenId) ?? null,
        a,
        (target, far) =>
          runSteps(path, {}, target.id)(far && adv === 'adv' ? null : far ? 'dis' : adv),
        async () => say(`Put ${ch.name} on the map first.`)
      )
    }

  const best = [...SKILL_IDS]
    .filter((s) => (sheet.skills[s] ?? 0) > 0)
    .sort((a, b) => skillBonus(sheet, b) - skillBonus(sheet, a))
    .slice(0, 2)
  const skills: SkillId[] = best.length ? best : ['perception']
  const items: Item[] = [
    ...sheet.attacks.slice(0, 6).map((a) => ({
      key: `a:${a.id}`,
      name: a.name,
      detail: signed(attackToHit(sheet, a)),
      run: attack(a)
    })),
    ...sheet.spellcasting.spells
      .filter((s) => s.roll && (s.prepared || s.level === 0))
      .slice(0, 6)
      .map((s) => ({
        key: `s:${s.name}`,
        name: s.name,
        detail: s.level ? `level ${s.level}` : 'cantrip',
        run: runSteps(`/campfire/campaigns/${campaignId}/macros/try`, {
          name: s.name.slice(0, 40),
          characterId: ch.id,
          steps: [{ kind: 'spell', name: s.name, level: s.level }],
          visibility: npc ? 'gm' : 'all'
        })
      })),
    ...skills.map((s) => ({
      key: `k:${s}`,
      name: SKILLS[s].name,
      detail: signed(skillBonus(sheet, s)),
      run: (adv: Adv, gmOnly?: boolean) =>
        rollPlain(withBonus(d20(adv), skillBonus(sheet, s)), SKILLS[s].name, gmOnly)
    })),
    ...macros.map((m) => ({
      key: `m:${m.id}`,
      name: m.name,
      detail: 'macro',
      macro: m,
      run: runMacro(m)
    }))
  ]
  const place = (k: string): number => {
    const i = saved.order.indexOf(k)
    return i < 0 ? 1000 : i
  }
  const shown = items
    .filter((i) => !saved.off.includes(i.key))
    .map((i, n) => ({ i, n }))
    .sort((a, b) => place(a.i.key) - place(b.i.key) || a.n - b.n)
    .map((x) => x.i)
  const offCount = items.filter((i) => saved.off.includes(i.key)).length

  // 1 to 9, while nothing is being typed and no dialog is open.
  const latest = useRef(shown)
  useEffect(() => {
    latest.current = shown
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || e.altKey || e.metaKey) return
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return
      // (Campfire itself is a dialog: only ones over the table count.)
      if (document.querySelector('.cf-layer [aria-modal="true"], dialog[open]')) return
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)
      const item = m ? latest.current[Number(m[1]) - 1] : undefined
      if (!item) return
      e.preventDefault()
      void item.run(e.shiftKey ? 'adv' : e.ctrlKey ? 'dis' : null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!menu) return
    const close = (e: Event): void => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (!(e.target as Element)?.closest?.('.cf-quickmenu')) setMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [menu])

  const drop = (onto: string): void => {
    if (!dragKey || dragKey === onto) return
    const keys = shown.map((i) => i.key).filter((k) => k !== dragKey)
    keys.splice(keys.indexOf(onto), 0, dragKey)
    keep({ ...saved, order: keys })
  }
  const choices = (i: Item): [string, () => unknown][] => [
    ['Roll normally', () => i.run(null)],
    ['With advantage', () => i.run('adv')],
    ['With disadvantage', () => i.run('dis')],
    ...(i.macro || i.key.startsWith('s:')
      ? []
      : ([['Only the game master sees it', () => i.run(null, true)]] as [string, () => unknown][])),
    ...(i.macro ? ([['Edit macro', () => onEdit(i.macro!)]] as [string, () => unknown][]) : []),
    ['Remove from quick bar', () => keep({ ...saved, off: [...saved.off, i.key].slice(-200) })]
  ]
  const open = menu ? shown.find((i) => i.key === menu.key) : undefined
  return (
    <div className="cf-quick" role="toolbar" aria-label={`Quick rolls for ${ch.name}`}>
      {shown.map((i, n) => (
        <button
          key={i.key}
          type="button"
          className={i.macro ? 'cf-quickitem cf-quickitem--macro' : 'cf-quickitem'}
          draggable
          onDragStart={() => setDragKey(i.key)}
          onDragEnd={() => setDragKey(null)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => drop(i.key)}
          title={`${i.name}: click to roll, Shift for advantage, Ctrl for disadvantage${n < 9 ? `, or press ${n + 1}` : ''}`}
          onClick={(e) => void i.run(e.shiftKey ? 'adv' : e.ctrlKey || e.metaKey ? 'dis' : null)}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ key: i.key, x: e.currentTarget.offsetLeft })
          }}
        >
          <b>{i.name}</b>
          <span>{i.detail}</span>
        </button>
      ))}
      <button
        type="button"
        className="cf-quickitem cf-quickitem--new"
        onClick={() => onEdit('new')}
      >
        <Icon name="dice" size={16} />
        New macro
      </button>
      {offCount > 0 && (
        <button
          type="button"
          className="cf-ghost cf-small"
          onClick={() => keep({ ...saved, off: [] })}
        >
          Show {offCount} removed
        </button>
      )}
      {open && menu && (
        <div className="cf-quickmenu" role="menu" aria-label={open.name} style={{ left: menu.x }}>
          {choices(open).map(([label, go]) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null)
                void go()
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
