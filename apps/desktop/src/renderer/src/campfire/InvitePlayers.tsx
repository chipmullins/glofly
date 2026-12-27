import { useCallback, useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import type { PublicUser } from '@glofly/shared/types'
import {
  TABLE_INVITE_DAYS,
  TABLE_INVITE_DEFAULT,
  TABLE_INVITE_USES_MAX,
  tableInviteMessage,
  tableInviteText,
  tableInviteUrl,
  type TableInviteInfo
} from '@glofly/shared/campfire/invites'
import { AvatarFace } from '../components/Avatar'
import { colorsFor } from '../lib/avatarColors'
import type { ApiResult } from '../../../preload/api-types'
import { homeApi } from './homeApi'
import { CfWindow } from './sheetBits'
import './home.css'

// "Invite players": one link (or a QR code to scan across the table) that signs someone up, puts
// them in the campaign's constellation or party, and sits them down. The same panel is the window
// on the Campfire page and in the hub, and step 3 of the campaign setup.

export function Face({ user, size = 34 }: { user: PublicUser; size?: number }): React.JSX.Element {
  const [bg, fg] = colorsFor(user.id)
  return (
    <span
      className="cfh-face"
      style={{ background: bg, color: fg, width: size, height: size, fontSize: size * 0.42 }}
      aria-hidden="true"
    >
      <AvatarFace id={user.id} name={user.displayName} avatarVersion={user.avatarVersion} />
    </span>
  )
}

function Qr({ text }: { text: string }): React.JSX.Element | null {
  const code = useMemo(() => {
    try {
      return QRCode.create(text, { errorCorrectionLevel: 'M' })
    } catch {
      return null
    }
  }, [text])
  if (!code) return null
  const n = code.modules.size
  let d = ''
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) if (code.modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`
  return (
    <span className="cfh-qr">
      <svg
        viewBox={`0 0 ${n} ${n}`}
        role="img"
        aria-label="QR code for the invite link"
        shapeRendering="crispEdges"
      >
        <path d={d} fill="#1c1210" />
      </svg>
    </span>
  )
}

const dayName = (d: number): string => (d === 1 ? '1 day' : `${d} days`)
const USES = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, TABLE_INVITE_USES_MAX]

export function InvitePanel({
  campaignId,
  campaignName,
  meId
}: {
  campaignId: string
  campaignName: string
  meId: string
}): React.JSX.Element {
  const [info, setInfo] = useState<TableInviteInfo | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [friends, setFriends] = useState<PublicUser[]>([])
  const [sent, setSent] = useState<Record<string, 'sending' | 'sent'>>({})
  const [more, setMore] = useState(false)

  const run = useCallback(async (p: Promise<ApiResult<TableInviteInfo>>): Promise<void> => {
    setBusy(true)
    const r = await p
    setBusy(false)
    if (!r.ok) return setProblem(r.message)
    setProblem(null)
    setInfo(r.data)
  }, [])

  useEffect(() => {
    let live = true
    const load = (): void =>
      void homeApi.invite(campaignId).then((r) => {
        if (!live) return
        if (r.ok) setInfo(r.data)
        else setProblem(r.message)
      })
    load()
    void window.glofly.friends.list().then((r) => live && r.ok && setFriends(r.data.friends))
    // Someone came in while this is open: they show up.
    const off = window.glofly.onEvent((e) => {
      if (
        e.type === 'campfire' &&
        e.data.campaignId === campaignId &&
        (e.name === 'campfire:joined' || e.name === 'campfire:character')
      )
        load()
    })
    return () => {
      live = false
      off()
    }
  }, [campaignId])

  if (!info)
    return problem ? (
      <p className="cf-error" role="alert">
        {problem}
      </p>
    ) : (
      <p className="cf-hint">Getting the invite…</p>
    )

  const { invite, place, membersOnly, roleGate, joined } = info
  const usedUp = !!invite && invite.uses >= invite.maxUses
  const fields = invite
    ? { days: invite.days, maxUses: invite.maxUses, roleId: invite.role?.id ?? null }
    : { ...TABLE_INVITE_DEFAULT, roleId: null }
  const fresh = (): Promise<void> => run(homeApi.makeInvite(campaignId, fields))
  const copy = async (): Promise<void> => {
    if (!invite) return
    try {
      await navigator.clipboard.writeText(tableInviteUrl(invite.code))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setProblem('Couldn’t copy it. Select the link and copy it by hand.')
    }
  }
  const sendTo = async (f: PublicUser): Promise<void> => {
    if (!invite) return
    setSent((s) => ({ ...s, [f.id]: 'sending' }))
    const chat = await window.glofly.conversations.openDm(f.id)
    const r = chat.ok
      ? await window.glofly.conversations.send(
          chat.data.id,
          tableInviteMessage(campaignName, invite.code)
        )
      : chat
    setSent((s) => {
      const now = { ...s }
      if (r.ok) now[f.id] = 'sent'
      else delete now[f.id]
      return now
    })
    if (!r.ok) setProblem(r.message)
  }
  const inAlready = new Set(joined.map((j) => j.user.id))
  const asking = friends.filter((f) => f.id !== meId && !inAlready.has(f.id))
  const shown = more ? asking : asking.slice(0, 5)
  const nebula = place.kind === 'nebula'

  return (
    <div className="cfh-invite">
      <div className="cfh-invite-main">
        {problem && (
          <p className="cf-error" role="alert">
            {problem}
          </p>
        )}
        {!invite ? (
          <div className="cfh-invite-none">
            <p>
              One link does it all, even for people who’ve never used Glofly. It works for{' '}
              {dayName(TABLE_INVITE_DEFAULT.days)} and {TABLE_INVITE_DEFAULT.maxUses} people unless
              you change it.
            </p>
            <button
              type="button"
              className="cf-primary cfa-big"
              disabled={busy}
              onClick={() => void fresh()}
            >
              Make an invite link
            </button>
          </div>
        ) : (
          <>
            <div className="cfh-link-row">
              <input
                readOnly
                aria-label="Invite link"
                value={tableInviteText(invite.code)}
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                className="cf-primary cfa-big"
                disabled={usedUp}
                onClick={() => void copy()}
              >
                {copied ? 'Copied ✓' : 'Copy link'}
              </button>
            </div>
            <div className={`cfh-what${usedUp ? ' cfh-what--off' : ''}`}>
              <Qr text={tableInviteUrl(invite.code)} />
              <div>
                <b>Whoever uses it:</b>
                <ol>
                  <li>
                    <b>{membersOnly ? 'Signs in' : 'Makes an account'}</b>
                    <span>
                      {membersOnly
                        ? `it only works for people already in ${place.name}`
                        : 'or signs in to the one they have'}
                    </span>
                  </li>
                  {!membersOnly && (
                    <li>
                      <b>Joins {place.name}</b>
                      <span>
                        {nebula ? 'the constellation' : 'the party’s group chat'}
                        {invite.role ? `, as ${invite.role.name}` : ''}
                      </span>
                    </li>
                  )}
                  <li>
                    <b>Sits down at {campaignName}</b>
                    <span>as a player, ready to make a character</span>
                  </li>
                </ol>
              </div>
            </div>
            {usedUp && (
              <p className="cfh-warn" role="status">
                All {invite.maxUses} seats on this link are used. Raise the number, or make a new
                link.
              </p>
            )}
            <div className="cfh-two">
              <label className="cf-field">
                <span>Stops working after</span>
                <select
                  value={invite.days}
                  disabled={busy}
                  onChange={(e) =>
                    void run(homeApi.changeInvite(campaignId, { days: Number(e.target.value) }))
                  }
                >
                  {TABLE_INVITE_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {dayName(d)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="cf-field">
                <span>How many people</span>
                <select
                  value={invite.maxUses}
                  disabled={busy}
                  onChange={(e) =>
                    void run(homeApi.changeInvite(campaignId, { maxUses: Number(e.target.value) }))
                  }
                >
                  {[...new Set([...USES, invite.maxUses])]
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? '1 person' : `${n} people`}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </>
        )}
        {roleGate && !membersOnly && (
          <div className="cfh-warn" role="note">
            <b>
              Only {roleGate.names.join(' and ') || 'some roles'} can see {place.nebulaName}
            </b>
            {roleGate.canGive.length ? (
              <label className="cf-field">
                <span>New players join without it, so pick a role for the link to give them.</span>
                <select
                  value={invite?.role?.id ?? ''}
                  disabled={busy || !invite}
                  onChange={(e) =>
                    void run(homeApi.changeInvite(campaignId, { roleId: e.target.value || null }))
                  }
                >
                  <option value="">Don’t give a role</option>
                  {roleGate.canGive.map((r) => (
                    <option key={r.id} value={r.id}>
                      Give {r.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span>
                New players will join and not see this table until someone gives them the role.
              </span>
            )}
          </div>
        )}
        {membersOnly && (
          <p className="cfh-warn" role="note">
            Your role can’t invite new people to {place.name}, so this link is for people already in
            it. An admin can give you “Invite people”.
          </p>
        )}
        {invite && (
          <div className="cfh-invite-foot">
            <span className="cf-sub">
              {invite.uses} of {invite.maxUses} used · ends{' '}
              {new Date(invite.expiresAt).toLocaleDateString(undefined, {
                weekday: 'short',
                month: 'short',
                day: 'numeric'
              })}
            </span>
            <button
              type="button"
              className="cf-ghost"
              disabled={busy}
              title="The old link stops working"
              onClick={() => void fresh()}
            >
              Make a new link
            </button>
            <button
              type="button"
              className="cf-danger-ghost"
              disabled={busy}
              onClick={() => void run(homeApi.endInvite(campaignId))}
            >
              Turn off
            </button>
          </div>
        )}
      </div>
      <div className="cfh-invite-side">
        {invite && !usedUp && asking.length > 0 && (
          <section aria-labelledby="cfh-friends">
            <h3 id="cfh-friends">Send it to a friend</h3>
            <ul>
              {shown.map((f) => (
                <li key={f.id}>
                  <Face user={f} />
                  <span className="cfh-who">
                    <b>{f.displayName}</b>
                    <span>@{f.username}</span>
                  </span>
                  {sent[f.id] === 'sent' ? (
                    <span className="cfh-good">Sent ✓</span>
                  ) : (
                    <button
                      type="button"
                      className="cf-ghost"
                      aria-label={`Send the invite to ${f.displayName}`}
                      disabled={!!sent[f.id]}
                      onClick={() => void sendTo(f)}
                    >
                      Send
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!more && asking.length > shown.length && (
              <button type="button" className="cf-link" onClick={() => setMore(true)}>
                All {asking.length} friends
              </button>
            )}
          </section>
        )}
        <section aria-labelledby="cfh-joined">
          <h3 id="cfh-joined">Joined from an invite</h3>
          {joined.length ? (
            <ul>
              {joined.map((j) => (
                <li key={j.user.id}>
                  <Face user={j.user} />
                  <span className="cfh-who">
                    <b>{j.user.displayName}</b>
                    <span>
                      {j.waiting
                        ? `Waiting to be let into ${place.name}`
                        : j.character
                          ? `Plays ${j.character}`
                          : 'No character yet'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cf-hint">Nobody yet. They’ll show up here as they join.</p>
          )}
        </section>
      </div>
    </div>
  )
}

export function InvitePlayers({
  onClose,
  ...rest
}: {
  campaignId: string
  campaignName: string
  meId: string
  onClose: () => void
}): React.JSX.Element {
  return (
    <CfWindow label="Invite players" onClose={onClose} className="cfh-window">
      <header className="cfh-window-head">
        <h2>Invite players to {rest.campaignName}</h2>
        <button type="button" className="cf-x" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <InvitePanel {...rest} />
    </CfWindow>
  )
}
