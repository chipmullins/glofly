import { useEffect, useState } from 'react'
import {
  isFullCharacter,
  type Character,
  type CombatView,
  type SrdMonsterSummary,
  type Token
} from '@glofly/shared/campfire/types'
import { crLabel, hpState } from '@glofly/shared/campfire/rules5e'
import type { Opportunity } from '@glofly/shared/campfire/companions'
import { playSound } from '../lib/sounds'
import { cf } from './api'
import { useCf } from './ctx'
import { CfWindow, Portrait } from './sheetBits'

// 1.1: the creatures a player runs beside their character (a familiar, a summon, a wolf the party
// tamed), and opportunity attacks: Glofly notices when a creature walks out of reach and asks
// whoever may strike.

type Choices = {
  rule: 'familiars' | 'any' | 'gm'
  monsters: SrdMonsterSummary[]
  homebrew: { id: string; name: string; cr: number; type: string }[]
}

/** On a character's sheet: their creatures, and calling a new one. */
export function CompanionsCard({ ch }: { ch: Character }): React.JSX.Element | null {
  const { t, isGm, say, ctl, openStatBlock, setSelectedId, tokenOf } = useCf()
  const [calling, setCalling] = useState(false)
  const rule = t.campaign.settings.summons ?? 'familiars'
  const mine = t.characters.filter(
    (c): c is Character => c.companionOf === ch.id && isFullCharacter(c)
  )
  if (!mine.length && !isGm && rule === 'gm') return null
  return (
    <section className="cft-companions" aria-label="Familiars and summons">
      <div className="cf-panel-head">
        <h3 className="cf-h3">Familiars and summons</h3>
        {(isGm || rule !== 'gm') && (
          <button type="button" className="cf-soft cf-small" onClick={() => setCalling(true)}>
            {!isGm && rule === 'familiars' ? 'Call a familiar' : 'Bring one in'}
          </button>
        )}
      </div>
      {mine.map((c) => {
        const tk = tokenOf(c.id)
        const hp = c.sheet.hp
        return (
          <div key={c.id} className="cft-row cft-row--tight">
            <Portrait ch={c} size={34} />
            <button
              type="button"
              className="cft-who"
              title="Open its stat block"
              onClick={() => {
                if (tk) setSelectedId(tk.id)
                openStatBlock({ characterId: c.id })
              }}
            >
              <b>{c.name}</b>
              <span
                className={`cf-sub${hpState(hp.current, hp.max) === 'healthy' ? '' : ' cfb-bad'}`}
              >
                {hp.current} / {hp.max} HP · AC {c.sheet.ac}
              </span>
            </button>
            <button
              type="button"
              className="cf-ghost cf-small"
              onClick={async () => {
                const r = await cf.del(`/campfire/companions/${c.id}`)
                if (!r.ok) return say(r.message)
                ctl.update((s) => ({
                  ...s,
                  characters: s.characters.filter((x) => x.id !== c.id),
                  tokens: s.tokens.filter((x) => x.characterId !== c.id)
                }))
                say(`${c.name} is gone.`)
              }}
            >
              Send away
            </button>
          </div>
        )
      })}
      {!mine.length && (
        <p className="cf-hint">
          A creature you bring in appears beside {ch.name}. You move it, it attacks from its stat
          block, and it joins the fight you’re in.
        </p>
      )}
      {calling && <SummonWindow ch={ch} onClose={() => setCalling(false)} />}
    </section>
  )
}

function SummonWindow({ ch, onClose }: { ch: Character; onClose: () => void }): React.JSX.Element {
  const { t, say, ctl, setSelectedId } = useCf()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Choices | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const id = t.campaign.id
  useEffect(() => {
    let on = true
    const timer = window.setTimeout(
      () =>
        void cf
          .get<Choices>(
            `/campfire/campaigns/${id}/companions/choices?q=${encodeURIComponent(q.trim())}`
          )
          .then((r) => {
            if (!on) return
            if (r.ok) setFound(r.data)
            else say(r.message)
          }),
      q ? 200 : 0
    )
    return () => {
      on = false
      window.clearTimeout(timer)
    }
  }, [q, id, say])
  const bring = async (what: { slug: string } | { homebrewId: string }): Promise<void> => {
    setBusy(true)
    const r = await cf.post<{ character: Character; token: Token }>(
      `/campfire/campaigns/${id}/companions`,
      { characterId: ch.id, ...what, ...(name.trim() ? { name: name.trim() } : {}) }
    )
    setBusy(false)
    if (!r.ok) return say(r.message)
    const { character, token } = r.data
    ctl.update((s) => ({
      ...s,
      characters: s.characters.some((c) => c.id === character.id)
        ? s.characters
        : [...s.characters, character]
    }))
    ctl.upsertToken(token)
    setSelectedId(token.id)
    say(`${character.name} appears beside ${ch.name}.`)
    onClose()
  }
  const rows = [
    ...(found?.homebrew ?? []).map((m) => ({ key: m.id, ...m, what: { homebrewId: m.id } })),
    ...(found?.monsters ?? []).map((m) => ({ key: m.slug, ...m, what: { slug: m.slug } }))
  ]
  return (
    <CfWindow label="Bring in a creature" onClose={onClose} className="cft-people">
      <header className="cft-head">
        <h2 className="cf-h2">
          {found?.rule === 'familiars' ? 'Call a familiar' : 'Bring in a creature'}
        </h2>
        <button type="button" className="cf-ghost cf-small" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="cft-two">
        <label className="cf-field">
          <span>Its name (optional)</span>
          <input
            value={name}
            maxLength={60}
            placeholder="Pip"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="cf-field">
          <span>Find a creature</span>
          <input
            type="search"
            value={q}
            placeholder={found?.rule === 'familiars' ? 'owl, cat, raven…' : 'wolf, skeleton…'}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
      </div>
      <ul className="cft-pick">
        {rows.slice(0, 60).map((m) => (
          <li key={m.key}>
            <button type="button" disabled={busy} onClick={() => void bring(m.what)}>
              <b>{m.name}</b>
              <span className="cf-sub">
                CR {crLabel(m.cr)} · {m.type}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {found && !rows.length && <p className="cf-hint">Nothing by that name.</p>}
      {found?.rule === 'familiars' && (
        <p className="cf-sub">
          Your game master can let players bring in any creature (Campaign settings), or hand one
          over from the map.
        </p>
      )}
    </CfWindow>
  )
}

/** "The goblin is leaving your reach": strike, or let it go. One at a time, for a minute each. */
export function OpportunityPrompt(): React.JSX.Element | null {
  const { t, ctl, say, isGm } = useCf()
  const [busy, setBusy] = useState(false)
  const o = ctl.opportunities[0] as Opportunity | undefined
  const id = o?.id
  useEffect(() => {
    if (id) playSound('friendRequest')
  }, [id])
  if (!o) return null
  const answer = async (body: Record<string, unknown>): Promise<void> => {
    setBusy(true)
    const r = await cf.post<{ hit?: boolean; crit?: boolean }>(
      `/campfire/campaigns/${t.campaign.id}/opportunity/${o.id}`,
      body
    )
    setBusy(false)
    ctl.dropOpportunity(o.id)
    if (!r.ok) return say(r.message)
    if ('attackId' in body)
      say(
        r.data.hit
          ? `${r.data.crit ? 'Critical hit!' : 'Hit!'}${isGm ? '' : ' The game master applies the damage.'}`
          : `${o.reactorName} misses.`
      )
  }
  const mover = o.moverName || 'A creature'
  return (
    <div
      className="cf-init-prompt cft-opportunity"
      role="alertdialog"
      aria-label="Opportunity attack"
    >
      <b>
        {mover} is leaving {o.reactorName}’s reach
      </b>
      <span>Strike as it goes? It uses {o.reactorName}’s reaction until its next turn.</span>
      <div className="cf-row-buttons">
        {o.attacks.map((a) => (
          <button
            key={a.id}
            type="button"
            className="cf-primary"
            disabled={busy}
            onClick={() => void answer({ attackId: a.id })}
          >
            {a.name}
          </button>
        ))}
        <button
          type="button"
          className="cf-ghost"
          disabled={busy}
          onClick={() => void answer({ pass: true })}
        >
          Let it go
        </button>
      </div>
      {ctl.opportunities.length > 1 && (
        <span className="cf-sub">{ctl.opportunities.length - 1} more after this</span>
      )}
    </div>
  )
}

/** A creature's reaction in the turn order: lit while it has one, tap to use it or give it back. */
export function ReactionDot({
  tokenId,
  name,
  used,
  mayChange
}: {
  tokenId: string
  name: string
  used: boolean
  mayChange: boolean
}): React.JSX.Element | null {
  const { t, ctl, say } = useCf()
  const label = used ? 'reaction used' : 'reaction ready'
  if (!mayChange)
    return used ? (
      <span className="cft-react cft-react--used" title={`${name}: ${label}`}>
        <Bolt />
        <span className="cf-sr">{label}</span>
      </span>
    ) : null
  return (
    <button
      type="button"
      className={used ? 'cft-react cft-react--used' : 'cft-react'}
      aria-pressed={used}
      aria-label={`${name}: ${label}`}
      title={used ? 'Reaction used. Click to give it back' : 'Reaction ready. Click when it’s used'}
      onClick={async () => {
        const r = await cf.post<{ combat: CombatView | null }>(
          `/campfire/campaigns/${t.campaign.id}/combat`,
          { op: 'reaction', tokenId, used: !used }
        )
        if (!r.ok) say(r.message)
        else ctl.update((s) => ({ ...s, combat: r.data.combat }))
      }}
    >
      <Bolt />
    </button>
  )
}

const Bolt = (): React.JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
  </svg>
)
