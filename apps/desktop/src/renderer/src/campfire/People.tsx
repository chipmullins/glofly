import { useState } from 'react'
import type { PublicUser } from '@glofly/shared/types'
import { AvatarFace } from '../components/Avatar'
import { colorsFor } from '../lib/avatarColors'
import { cf } from './api'
import { useCf } from './ctx'
import { CfWindow } from './sheetBits'
import { usePeople } from './usePeople'

// "People at this table" (board D_People): who's here and who they play, who was removed, by whom
// and when, and letting them back in. From the GM screen and the campaign hub.

function Face({ user, here }: { user: PublicUser; here?: boolean }): React.JSX.Element {
  const [bg, fg] = colorsFor(user.id)
  return (
    <span
      className={here ? 'cft-face cft-face--here' : 'cft-face'}
      style={{ background: bg, color: fg }}
      aria-hidden="true"
    >
      <AvatarFace id={user.id} name={user.displayName} avatarVersion={user.avatarVersion} />
    </span>
  )
}

export function PeopleWindow({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { t, say } = useCf()
  const { list, reload } = usePeople()
  const [asking, setAsking] = useState<string | null>(null)
  const spotlight = t.campaign.live?.spotlight
  const send = async (path: string, body: unknown): Promise<void> => {
    const r = await cf.post(`/campfire/campaigns/${t.campaign.id}/${path}`, body)
    if (!r.ok) return say(r.message)
    setAsking(null)
    reload()
  }
  return (
    <CfWindow label="People at this table" onClose={onClose} className="cft-people">
      <header className="cft-head">
        <h2 className="cf-h2">People at this table</h2>
        <button type="button" className="cf-ghost cf-small" onClick={onClose}>
          Close
        </button>
      </header>
      <h3 className="cft-key">At the table</h3>
      {!list && <p className="cf-hint">Looking who’s here…</p>}
      <ul className="cft-rows">
        {list?.people.map((p) => (
          <li key={p.user.id} className="cft-row">
            <Face user={p.user} here={p.here} />
            <span className="cft-who">
              <b>{p.user.displayName}</b>
              <span className="cf-sub">
                {[
                  p.role === 'gm'
                    ? p.user.id === t.campaign.createdBy
                      ? 'Game master · made this campaign'
                      : 'Game master'
                    : '',
                  p.characters.length ? `Playing ${p.characters.join(' and ')}` : '',
                  p.here ? '' : 'away'
                ]
                  .filter(Boolean)
                  .join(' · ') || 'No character yet'}
              </span>
            </span>
            {asking === p.user.id ? (
              <>
                <span className="cf-sub">Remove them from this table?</span>
                <button
                  type="button"
                  className="cf-danger cf-small"
                  onClick={() => void send(`members/${p.user.id}/remove`, { removed: true })}
                >
                  Remove
                </button>
                <button type="button" className="cf-ghost cf-small" onClick={() => setAsking(null)}>
                  Keep
                </button>
              </>
            ) : (
              <>
                {p.here && p.role === 'player' && (
                  <button
                    type="button"
                    aria-pressed={spotlight === p.user.id}
                    className={
                      spotlight === p.user.id
                        ? 'cf-ghost cf-small cf-ghost--on'
                        : 'cf-ghost cf-small'
                    }
                    onClick={() =>
                      void send('spotlight', {
                        userId: spotlight === p.user.id ? null : p.user.id
                      })
                    }
                  >
                    {spotlight === p.user.id ? 'In the spotlight' : 'Spotlight'}
                  </button>
                )}
                {p.removable && (
                  <button
                    type="button"
                    className="cf-ghost cf-small"
                    aria-label={`Remove ${p.user.displayName}`}
                    onClick={() => setAsking(p.user.id)}
                  >
                    Remove
                  </button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      {!!list?.removed.length && (
        <>
          <h3 className="cft-key">Removed</h3>
          <ul className="cft-rows">
            {list.removed.map((p) => (
              <li key={p.user.id} className="cft-row">
                <Face user={p.user} />
                <span className="cft-who">
                  <b>{p.user.displayName}</b>
                  <span className="cf-sub">
                    Removed on{' '}
                    {new Date(p.removedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric'
                    })}
                    {p.removedBy ? ` by ${p.removedBy}` : ''}
                    {p.characters.length
                      ? ` · their character ${p.characters.join(' and ')} is kept`
                      : ''}
                  </span>
                </span>
                <button
                  type="button"
                  className="cf-primary cf-small"
                  onClick={() => void send(`members/${p.user.id}/remove`, { removed: false })}
                >
                  Let them back in
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="cf-sub">
        People you removed can’t open this table or see its map, rolls or handouts. They stay in the
        call and the group. Letting them back in gives them their character again.
      </p>
    </CfWindow>
  )
}

/** The button that opens it, with how many were removed. */
export function PeopleButton({ className }: { className?: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const { list } = usePeople()
  const removed = list?.removed.length ?? 0
  return (
    <>
      <button type="button" className={className ?? 'cf-ghost'} onClick={() => setOpen(true)}>
        People
        {removed > 0 && <span className="cf-badge">{removed} removed</span>}
      </button>
      {open && <PeopleWindow onClose={() => setOpen(false)} />}
    </>
  )
}
