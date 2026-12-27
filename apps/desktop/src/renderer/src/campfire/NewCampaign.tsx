import { useEffect, useState } from 'react'
import type { CampfirePlaces } from '@glofly/shared/campfire/invites'
import type { RulesSet } from '@glofly/shared/campfire/rulesData'
import type { CampaignHome } from '@glofly/shared/campfire/types'
import { homeApi } from './homeApi'
import { RestoreBackup } from './KeepCampaign'
import { CfWindow } from './sheetBits'

// New campaign, from the Campfire page: just my party (its own group chat and calls, no
// constellation needed) or one of my constellations. Either way the same five setup steps follow
// at the table: name and picture, rules, invites, first scene, first session.

type Where = 'party' | 'constellation'

export default function NewCampaign({
  onClose,
  onMade
}: {
  onClose: () => void
  onMade: (id: string, home: CampaignHome, placeName: string, fresh: boolean) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [where, setWhere] = useState<Where>('party')
  const [rules, setRules] = useState<RulesSet>('2024')
  const [places, setPlaces] = useState<CampfirePlaces['constellations'] | null>(null)
  const [cid, setCid] = useState('')
  const [room, setRoom] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void homeApi.places().then((r) => setPlaces(r.ok ? r.data.constellations : []))
  }, [])

  const c = places?.find((p) => p.id === cid) ?? places?.[0]
  const free = c?.nebulas.filter((n) => !n.full) ?? []
  const nebula = free.find((n) => n.conversationId === room) ?? free[0]
  const ready = where === 'party' || !!nebula
  const home: CampaignHome | 'party' =
    where === 'constellation' && nebula ? { kind: 'nebula', id: nebula.conversationId } : 'party'
  const placeName = (own: string): string =>
    where === 'constellation' && c && nebula ? `${c.name} · ${nebula.name}` : own

  const create = async (): Promise<void> => {
    const n = name.trim()
    if (!n || !ready || busy) return
    setBusy(true)
    const r =
      where === 'constellation' && nebula
        ? await homeApi.startIn(nebula.conversationId, n, rules)
        : await homeApi.startParty(n, rules)
    setBusy(false)
    if (!r.ok) return setError(r.message)
    onMade(r.data.id, r.data.home, placeName(r.data.name), true)
  }

  return (
    <CfWindow label="New campaign" onClose={onClose} className="cfh-window cfh-new">
      <header className="cfh-window-head">
        <h2>New campaign</h2>
        <button type="button" className="cf-x" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <form
        className="cfh-new-body"
        onSubmit={(e) => {
          e.preventDefault()
          void create()
        }}
      >
        {error && (
          <p className="cf-error" role="alert">
            {error}
          </p>
        )}
        <label className="cf-field">
          <span>Campaign name</span>
          <input
            autoFocus
            value={name}
            maxLength={60}
            placeholder="The Sunken Crypt"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <fieldset>
          <legend>Who’s it for?</legend>
          <div className="cfa-two">
            <label className={`cfa-radio-card${where === 'party' ? ' cfa-radio-card--on' : ''}`}>
              <input
                type="radio"
                name="cfh-where"
                checked={where === 'party'}
                onChange={() => setWhere('party')}
              />
              <span>
                <b>Just my party</b>
                <span>
                  Up to 25 people, with their own group chat and calls. Nothing else to set up.
                </span>
              </span>
            </label>
            <label
              className={`cfa-radio-card${where === 'constellation' ? ' cfa-radio-card--on' : ''}`}
            >
              <input
                type="radio"
                name="cfh-where"
                checked={where === 'constellation'}
                disabled={!places?.length}
                onChange={() => setWhere('constellation')}
              />
              <span>
                <b>A constellation</b>
                <span>
                  {places && !places.length
                    ? 'You need one where you can run Campfire games.'
                    : 'Lives in one of your constellations. People there can find it and join in.'}
                </span>
              </span>
            </label>
          </div>
        </fieldset>
        {where === 'constellation' && c && (
          <div className="cfa-two">
            <label className="cf-field">
              <span>Constellation</span>
              <select value={c.id} onChange={(e) => setCid(e.target.value)}>
                {places!.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            {free.length ? (
              <label className="cf-field">
                <span>Voice nebula to play in</span>
                <select value={nebula?.conversationId} onChange={(e) => setRoom(e.target.value)}>
                  {free.map((n) => (
                    <option key={n.conversationId} value={n.conversationId}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="cfh-warn" role="status">
                {c.nebulas.length
                  ? 'Its voice nebulas are full of campaigns. Add another one first.'
                  : `${c.name} needs a voice nebula to play in. Add one first.`}
              </p>
            )}
          </div>
        )}
        <fieldset>
          <legend>Rules</legend>
          <div className="cfa-seg" role="radiogroup" aria-label="Rules">
            {(['2024', '2014'] as const).map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={rules === r}
                className={rules === r ? 'cfa-seg-on' : ''}
                onClick={() => setRules(r)}
              >
                5e, {r}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="cfh-new-foot">
          <span className="cf-sub">
            Next: a picture and pitch, how the table runs, invites, your first scene and session.
          </span>
          <button
            type="submit"
            className="cf-primary cfa-big"
            disabled={busy || !name.trim() || !ready}
          >
            {busy ? 'Starting…' : 'Create campaign'}
          </button>
        </div>
      </form>
      <div className="cfh-restore">
        <RestoreBackup
          home={home}
          onMade={(id, at, own) => onMade(id, at, placeName(own), false)}
        />
      </div>
    </CfWindow>
  )
}
