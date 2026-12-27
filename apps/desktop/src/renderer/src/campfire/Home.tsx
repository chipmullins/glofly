import { useCallback, useEffect, useRef, useState } from 'react'
import type { MyCampaign, WaitingSeat } from '@glofly/shared/campfire/invites'
import { tableInviteCodeFrom } from '@glofly/shared/campfire/invites'
import { pushDeepLink } from '../lib/deepLink'
import { fileUrl } from './api'
import { homeApi, sitDown } from './homeApi'
import { openCampfire, useCampfireOpen } from './store'
import { Face, InvitePlayers } from './InvitePlayers'
import NewCampaign from './NewCampaign'
import { FlameIcon } from './icons'
import './campfire.css'
import './roundA.css'
import './sheet.css'
import './home.css'

// Campfire's own page (the button under "Free to hang"): every campaign I run or play in, in a
// constellation or just with my party, what's next, and starting a new one.

/** "in 2 days", "tomorrow", "in 3 hours", "now" */
function until(iso: string, now: number): string {
  const ms = new Date(iso).getTime() - now
  if (ms <= 0) return 'now'
  const min = Math.round(ms / 60_000)
  if (min < 60) return `in ${Math.max(1, min)} min`
  const days = Math.round(
    (new Date(iso).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000
  )
  if (days === 0) return `in ${Math.round(min / 60)} hr`
  return days === 1 ? 'tomorrow' : `in ${days} days`
}
const when = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
const played = (c: MyCampaign): string =>
  c.sessionsPlayed
    ? `${c.sessionsPlayed} session${c.sessionsPlayed === 1 ? '' : 's'} played`
    : 'Not started yet'

/** A campaign's picture, or a scene drawn in its own colors. */
function Art({ c }: { c: MyCampaign }): React.JSX.Element {
  if (c.bannerFileId) return <img className="cfh-art" src={fileUrl(c.bannerFileId)} alt="" />
  const hue = [...c.id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 360, 7)
  return (
    <span
      className="cfh-art"
      style={{
        background: `radial-gradient(ellipse at 74% 18%, hsl(${hue} 34% 36%), hsl(${hue} 32% 16%) 58%, #0f0b0a)`
      }}
    >
      <svg viewBox="0 0 400 120" preserveAspectRatio="xMaxYMax slice">
        <path d="M0 92 Q60 70 130 84 T260 76 T400 84 V120 H0z" fill={`hsl(${hue} 34% 8%)`} />
        <path d="M318 84V44l9-18 9 18v40zM341 82V58l6-12 6 12v24z" fill={`hsl(${hue} 30% 10%)`} />
        <rect x="325" y="50" width="4" height="8" fill="#ffc766" />
      </svg>
    </span>
  )
}

const Where = ({ c }: { c: MyCampaign }): React.JSX.Element => (
  <span className="cfh-where">
    {c.place.kind === 'nebula'
      ? `${c.place.name} · ${c.place.nebulaName}`
      : c.place.name === c.name
        ? 'Just the party'
        : c.place.name}
  </span>
)

export default function CampfireHome({
  meId,
  canStart,
  onStart
}: {
  meId: string
  /** Family-managed accounts play, but don't start or invite */
  canStart: boolean
  /** Start session: rings the party (or joins the voice nebula) and lights the table */
  onStart: (c: MyCampaign) => void
}): React.JSX.Element {
  const [list, setList] = useState<MyCampaign[] | null>(null)
  const [waiting, setWaiting] = useState<WaitingSeat[]>([])
  const [error, setError] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  const [inviting, setInviting] = useState<MyCampaign | null>(null)
  const [pasting, setPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  const [now, setNow] = useState(Date.now)
  const table = useCampfireOpen()

  const load = useCallback(async (): Promise<void> => {
    const r = await homeApi.mine()
    setNow(Date.now())
    if (!r.ok) return setError(r.message)
    setError(null)
    setList(r.data.campaigns)
    setWaiting(r.data.waiting)
  }, [])
  // Fresh when it opens, when I come back from a table, and when something happens at one.
  useEffect(() => {
    if (!table) void Promise.resolve().then(load)
  }, [table, load])
  const later = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const off = window.glofly.onEvent((e) => {
      const mine =
        (e.type === 'campfire' &&
          /^campfire:(joined|opened|closed|hub|state|members|removed)$/.test(e.name)) ||
        (e.type === 'connection' && e.connected)
      if (!mine) return
      if (later.current) clearTimeout(later.current)
      later.current = setTimeout(() => void load(), 400)
    })
    return () => {
      off()
      if (later.current) clearTimeout(later.current)
    }
  }, [load])

  // First: lit right now, then the soonest session, then whatever I touched last.
  const next =
    list?.find((c) => c.openInCallId) ??
    [...(list ?? [])]
      .filter((c) => c.nextSession)
      .sort((a, b) => a.nextSession!.startsAt.localeCompare(b.nextSession!.startsAt))[0] ??
    list?.[0]
  const rest = list?.filter((c) => c !== next) ?? []
  const code = tableInviteCodeFrom(pasted)
  const openPasted = (): void => {
    if (!code) return
    pushDeepLink({ kind: 'table', code })
    setPasting(false)
    setPasted('')
  }

  return (
    <div className="cf-skin cfh">
      <header className="cfh-head">
        <div>
          <h1>Campfire</h1>
          <p>Every campaign you run or play in.</p>
        </div>
        {canStart && (
          <button
            type="button"
            className="cf-ghost cfa-big"
            aria-expanded={pasting}
            onClick={() => setPasting((v) => !v)}
          >
            I have an invite
          </button>
        )}
        {canStart && (
          <button type="button" className="cf-primary cfa-big" onClick={() => setMaking(true)}>
            + New campaign
          </button>
        )}
      </header>
      {pasting && (
        <form
          className="cfh-paste"
          onSubmit={(e) => {
            e.preventDefault()
            openPasted()
          }}
        >
          <input
            autoFocus
            aria-label="Invite link"
            placeholder="Paste the link your game master sent"
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <button type="submit" className="cf-primary cfa-big" disabled={!code}>
            Open it
          </button>
          {pasted.trim() && !code && <span className="cf-sub">That isn’t a Campfire invite.</span>}
        </form>
      )}
      {error && (
        <p className="cf-error" role="alert">
          {error}{' '}
          <button type="button" className="cf-link" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!list && !error && <p className="cf-hint">Gathering your campaigns…</p>}
      {waiting.map((w) => (
        <p key={w.campaignId} className="cfh-warn" role="status">
          <b>Your seat at {w.name} is saved.</b> {w.placeName} lets people in one by one, so you’re
          waiting for a yes.
        </p>
      ))}
      {list && !list.length && (
        <section className="cfh-empty">
          <span className="cfh-empty-fire" aria-hidden="true">
            <FlameIcon size={44} />
          </span>
          <h2>Light your first campfire</h2>
          <p>
            Maps with fog of war, character sheets, dice and voice, all in one place. You don’t need
            a constellation, just friends to play with.
          </p>
          {canStart && (
            <button type="button" className="cf-primary cfa-big" onClick={() => setMaking(true)}>
              Start a campaign
            </button>
          )}
        </section>
      )}
      {next && (
        <section className="cfh-next" aria-label={next.name}>
          <Art c={next} />
          <div className="cfh-next-in">
            <div className="cfh-next-text">
              <span className="cfh-pills">
                {next.openInCallId ? (
                  <span className="cfh-pill cfh-pill--hot">Lit now</span>
                ) : (
                  next.nextSession && (
                    <span className="cfh-pill cfh-pill--hot">
                      Next session · {until(next.nextSession.startsAt, now)}
                    </span>
                  )
                )}
                <span className="cfh-pill">
                  {next.myRole === 'gm' ? 'You run this' : 'You play'}
                </span>
              </span>
              <h2>{next.name}</h2>
              <span className="cfh-line">
                {next.nextSession
                  ? `${when(next.nextSession.startsAt)}${next.nextSession.title ? ` · ${next.nextSession.title}` : ''} · ${next.nextSession.yes} going${next.nextSession.maybe ? `, ${next.nextSession.maybe} maybe` : ''}`
                  : next.pitch || played(next)}
              </span>
              <Where c={next} />
            </div>
            <div className="cfh-next-do">
              {next.myRole === 'gm' && canStart && (
                <button
                  type="button"
                  className="cf-ghost cfa-big"
                  onClick={() => setInviting(next)}
                >
                  Invite players
                </button>
              )}
              <button type="button" className="cf-ghost cfa-big" onClick={() => sitDown(next)}>
                {next.myRole === 'gm' ? 'Prep alone' : 'Open the table'}
              </button>
              {(next.myRole === 'gm' || next.openInCallId) && (
                <button type="button" className="cf-primary cfa-big" onClick={() => onStart(next)}>
                  <FlameIcon size={18} />
                  {next.openInCallId ? 'Join in' : 'Start session'}
                </button>
              )}
            </div>
          </div>
        </section>
      )}
      {rest.length > 0 && <h2 className="cfh-h2">Your other campaigns</h2>}
      <ul className="cfh-grid">
        {rest.map((c) => (
          <li key={c.id} className="cfh-card">
            <div className="cfh-card-top">
              <Art c={c} />
              <span className="cfh-pill">{c.myRole === 'gm' ? 'You run this' : 'You play'}</span>
              <h3>{c.name}</h3>
            </div>
            <div className="cfh-card-body">
              <Where c={c} />
              <span className="cfh-line">
                {c.openInCallId
                  ? 'Lit now'
                  : c.nextSession
                    ? `${when(c.nextSession.startsAt)}, ${until(c.nextSession.startsAt, now)}`
                    : c.myRole === 'player'
                      ? c.myCharacter
                        ? `You’re ${c.myCharacter.name}, ${c.myCharacter.line}`
                        : 'No character yet'
                      : played(c)}
              </span>
              <div className="cfh-card-foot">
                <span className="cfh-faces" title={`${c.peopleCount} at the table`}>
                  {c.people.map((p) => (
                    <Face key={p.id} user={p} size={28} />
                  ))}
                  {c.peopleCount > c.people.length && (
                    <span className="cf-sub">+{c.peopleCount - c.people.length}</span>
                  )}
                  <span className="cf-sr">{c.peopleCount} at the table</span>
                </span>
                {c.myRole === 'gm' && canStart && (
                  <button
                    type="button"
                    className="cf-ghost"
                    aria-label={`Invite players to ${c.name}`}
                    onClick={() => setInviting(c)}
                  >
                    Invite
                  </button>
                )}
                {(c.myRole === 'gm' || c.openInCallId) && (
                  <button
                    type="button"
                    className="cf-soft"
                    aria-label={`${c.openInCallId ? 'Join' : 'Start a session of'} ${c.name}`}
                    onClick={() => onStart(c)}
                  >
                    {c.openInCallId ? 'Join in' : 'Start'}
                  </button>
                )}
                <button
                  type="button"
                  className="cf-ghost"
                  aria-label={`Open ${c.name}`}
                  onClick={() => sitDown(c)}
                >
                  Open
                </button>
              </div>
            </div>
          </li>
        ))}
        {canStart && !!list?.length && (
          <li>
            <button type="button" className="cfh-card-new" onClick={() => setMaking(true)}>
              <span aria-hidden="true">+</span>
              <b>Light a new campfire</b>
              You don’t need a constellation, just friends to play with.
            </button>
          </li>
        )}
      </ul>
      {making && (
        <NewCampaign
          onClose={() => setMaking(false)}
          onMade={(id, home, placeName, fresh) => {
            setMaking(false)
            openCampfire({ home, callId: null, campaignId: id, placeName, fresh })
          }}
        />
      )}
      {inviting && (
        <InvitePlayers
          campaignId={inviting.id}
          campaignName={inviting.name}
          meId={meId}
          onClose={() => {
            setInviting(null)
            void load()
          }}
        />
      )}
    </div>
  )
}
