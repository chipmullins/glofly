import { useCallback, useEffect, useRef, useState } from 'react'
import type { TableInviteForMe, TableInviteJoined } from '@glofly/shared/campfire/invites'
import { pushDeepLink } from '../lib/deepLink'
import { homeApi } from './homeApi'
import { openCampfire } from './store'
import { FlameIcon } from './icons'
import { CfWindow } from './sheetBits'
import '../constellations/InviteCard.css'
import './campfire.css'
import './sheet.css'
import './home.css'

// A Campfire invite, opened: "Chip saved you a seat". Someone who just signed up from the link is
// already saying yes, so they go straight in; anyone else is asked first.

type State =
  | { kind: 'loading' }
  | { kind: 'ask'; p: TableInviteForMe }
  | { kind: 'busy'; p: TableInviteForMe | null }
  | { kind: 'done'; r: TableInviteJoined }
  | { kind: 'problem'; message: string }

export function TableInviteDialog({
  code,
  auto,
  onClose,
  onSessionExpired
}: {
  code: string
  /** They signed up from this invite */
  auto: boolean
  onClose: () => void
  onSessionExpired: () => void
}): React.JSX.Element {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const join = useCallback(
    async (p: TableInviteForMe | null): Promise<void> => {
      setState({ kind: 'busy', p })
      const r = await homeApi.join(code)
      if (r.ok) setState({ kind: 'done', r: r.data })
      else if (r.error === 'unauthorized') onSessionExpired()
      else setState({ kind: 'problem', message: r.message })
    },
    [code, onSessionExpired]
  )
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void homeApi.lookUp(code).then((r) => {
      if (!r.ok) {
        if (r.error === 'unauthorized') onSessionExpired()
        else setState({ kind: 'problem', message: r.message })
      } else if (auto || r.data.already) void join(r.data)
      else setState({ kind: 'ask', p: r.data })
    })
  }, [code, auto, join, onSessionExpired])

  const play = (r: TableInviteJoined): void => {
    if (r.place)
      openCampfire({
        home: { kind: r.place.kind, id: r.place.conversationId },
        callId: null,
        campaignId: r.campaignId,
        placeName: r.place.name
      })
    onClose()
  }

  return (
    <div className="cf-skin">
      <CfWindow label="Campfire invite" onClose={onClose} className="cfh-window cfh-seat">
        <span className="cfh-empty-fire" aria-hidden="true">
          <FlameIcon size={40} />
        </span>
        {(state.kind === 'loading' || state.kind === 'busy') && (
          <p role="status">
            {state.kind === 'busy' ? 'Pulling up a log for you…' : 'Opening the invite…'}
          </p>
        )}
        {state.kind === 'problem' && (
          <>
            <h2>That didn’t work</h2>
            <p role="alert">{state.message}</p>
            <button type="button" className="cf-ghost cfa-big" onClick={onClose}>
              OK
            </button>
          </>
        )}
        {state.kind === 'ask' && (
          <>
            <p>
              <b>{state.p.mine ? 'You' : state.p.by.displayName}</b>
              {state.p.mine ? ' made this invite' : ' saved you a seat'}
            </p>
            <h2>{state.p.name}</h2>
            {state.p.pitch && <p>{state.p.pitch}</p>}
            <p className="cf-sub">
              5e, {state.p.rules} rules · {state.p.people} at the table
              {state.p.nextSession
                ? ` · next session ${new Date(state.p.nextSession).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
                : ''}
            </p>
            {!state.p.mine && !state.p.inConstellation && (
              <p className="cf-sub">
                {state.p.asks
                  ? `${state.p.constellation ?? 'Its constellation'} lets people in one by one, so this asks to join.`
                  : state.p.constellation
                    ? `You’ll also join the constellation ${state.p.constellation}.`
                    : 'You’ll also join the party’s chat.'}
              </p>
            )}
            <button
              type="button"
              className="cf-primary cfa-big"
              autoFocus
              onClick={() => (state.p.mine ? onClose() : void join(state.p))}
            >
              {state.p.mine ? 'OK' : state.p.asks ? 'Ask to join' : 'Join the party'}
            </button>
            {!state.p.mine && (
              <button type="button" className="cf-link" onClick={onClose}>
                Not now
              </button>
            )}
          </>
        )}
        {state.kind === 'done' && state.r.status === 'asked' && (
          <>
            <h2>You’ve asked to join</h2>
            <p>
              Someone there will let you in. Your seat at {state.r.campaign} is saved, and it shows
              up under Campfire when you’re in.
            </p>
            <button type="button" className="cf-primary cfa-big" onClick={onClose}>
              OK
            </button>
          </>
        )}
        {state.kind === 'done' && state.r.status !== 'asked' && (
          <>
            <h2>{state.r.status === 'already' ? 'You’re already in' : 'You’re in'}</h2>
            {state.r.hidden ? (
              <p>
                You joined {state.r.place?.name}, but this table is only for some roles. Ask your
                game master for the role, then find it under Campfire.
              </p>
            ) : (
              <ul className="cfh-in">
                {state.r.place && state.r.place.name !== state.r.campaign && (
                  <li>
                    <b>{state.r.place.name}</b>
                    {state.r.place.kind === 'nebula' ? 'The constellation' : 'The party’s chat'}
                  </li>
                )}
                <li>
                  <b>{state.r.campaign}</b>
                  {state.r.place?.kind === 'chat'
                    ? 'Your seat at the table, and the party’s chat'
                    : 'Your seat at the table'}
                </li>
              </ul>
            )}
            {!state.r.hidden && (
              <button
                type="button"
                className="cf-primary cfa-big"
                autoFocus
                onClick={() => play(state.r)}
              >
                {state.r.status === 'already' ? 'Open the table' : 'Make your character'}
              </button>
            )}
            <button type="button" className="cf-link" onClick={onClose}>
              {state.r.hidden ? 'OK' : 'Look around first'}
            </button>
          </>
        )}
      </CfWindow>
    </div>
  )
}

const cache = new Map<string, { at: number; result: ReturnType<typeof homeApi.lookUp> }>()
/** A Campfire invite link in a chat: a card with the campaign's name and a way in. */
export function TableInviteCard({ code }: { code: string }): React.JSX.Element | null {
  const [p, setP] = useState<TableInviteForMe | 'dead' | null>(null)
  useEffect(() => {
    let live = true
    let hit = cache.get(code)
    if (!hit || Date.now() - hit.at > 5 * 60_000)
      cache.set(code, (hit = { at: Date.now(), result: homeApi.lookUp(code) }))
    void hit.result.then((r) => {
      // Only a dead link says so; anything else leaves just the link.
      if (live) setP(r.ok ? r.data : r.error === 'not_found' ? 'dead' : null)
    })
    return () => {
      live = false
    }
  }, [code])
  if (!p) return null
  if (p === 'dead')
    return (
      <div className="cx-ic-card cx-ic-card--dead" role="note">
        <span className="cx-ic-kicker">Campfire invite</span>
        <span className="cx-ic-dead">This invite has ended.</span>
      </div>
    )
  return (
    <div className="cf-skin cfh-chatcard">
      <FlameIcon size={26} />
      <span className="cfh-who">
        <span>Come play</span>
        <b>{p.name}</b>
        <span>
          {p.by.displayName} runs it · {p.people} at the table
        </span>
      </span>
      <button
        type="button"
        className="cf-primary"
        onClick={() => {
          cache.delete(code)
          pushDeepLink({ kind: 'table', code })
        }}
      >
        {p.already ? 'Open' : 'Join'}
      </button>
    </div>
  )
}
