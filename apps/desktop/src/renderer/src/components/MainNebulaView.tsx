import { useEffect, useMemo, useState } from 'react'
import {
  ROLE_COLORS,
  type ConstellationDetail,
  type GroupSummary,
  type SignedInUser
} from '@glofly/shared'
import ChatView from './ChatView'
import ConfirmDialog from './ConfirmDialog'
import { api, can, outranks, topRole } from '../lib/constellations'
import { clearChat } from '../lib/tools'
import { ConstellationIcon } from '../constellations/bits'
import { EraserIcon } from './icons'
import type { NebulaRowInfo } from './SidebarSections'

// 0.12.0 (sidebar canvas board 4): a nebula opened from the main sidebar, in the main app's own
// light look: read, reply, react (the ChatView in its nebula mode). Voice, calls, threads and the
// rest stay in Constellations: "Open in Constellations". Its header ⋯ has "Clear for you".

type Props = {
  me: SignedInUser
  row: NebulaRowInfo
  presence: React.ComponentProps<typeof ChatView>['presence']
  now: number
  onViewProfile: React.ComponentProps<typeof ChatView>['onViewProfile']
  onSessionExpired: () => void
  onOpenInConstellations: () => void
  onRead: () => void
  onProblem: (message: string) => void
}

export default function MainNebulaView(props: Props): React.JSX.Element {
  const { me, row } = props
  const [c, setC] = useState<ConstellationDetail | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [version, setVersion] = useState(0)

  // (Keyed by nebula where it's used, so each one starts empty.)
  useEffect(() => {
    void api.get(row.constellation.id).then((r) => {
      if (r.ok) setC(r.data.constellation)
      else setProblem(r.message)
    })
  }, [row.constellation.id])

  const nebula = c?.nebulas.find((n) => n.id === row.nebula.id) ?? null
  const people = useMemo(() => new Map((c?.members ?? []).map((m) => [m.user.id, m.user])), [c])

  if (problem) return <p className="main-nebula-problem">{problem}</p>
  if (!c || !nebula) return <div className="main-nebula-loading" aria-busy="true" />

  const cantPost = c.me.timedOutUntil
    ? "You're timed out for now, so you can read but not post."
    : nebula.readOnly && !can(c, 'manageNebulas') && !can(c, 'deleteMessages')
      ? 'Only moderators can post here.'
      : (c.me.verification ?? null)
  const summary: GroupSummary = {
    id: nebula.conversationId,
    kind: 'group',
    partner: null,
    name: nebula.name,
    createdBy: null,
    partnerReadAt: null,
    members: c.members.map((m) => m.user).filter((u) => u.id !== me.id),
    memberCount: c.memberCount ?? c.members.length,
    canMessage: !cantPost,
    lastMessage: null,
    unreadCount: nebula.unreadCount,
    activityAt: new Date().toISOString(),
    pinnedAt: null,
    mutedUntil: null
  }
  const roleOf = (
    userId: string
  ): ReturnType<NonNullable<React.ComponentProps<typeof ChatView>['nebula']>['roleOf']> => {
    if (!people.has(userId)) return null
    const role = topRole(c, userId)
    if (role.kind === 'member') return null
    const colors = ROLE_COLORS[role.color] ?? ROLE_COLORS.gray
    return {
      name: role.name,
      light: colors.light,
      badgeBg: colors.badgeBg,
      badgeText: colors.badgeText
    }
  }

  return (
    <div className="main-nebula">
      <ChatView
        key={`${nebula.conversationId}:${version}`}
        me={me}
        conversation={summary}
        presence={props.presence}
        now={props.now}
        onRead={props.onRead}
        onViewProfile={props.onViewProfile}
        onGroupSettings={props.onOpenInConstellations}
        onTogglePin={() => undefined}
        onSessionExpired={props.onSessionExpired}
        onSearch={() => undefined}
        onMute={() => undefined}
        jumpRequest={null}
        nebula={{
          constellationId: c.id,
          name: nebula.name,
          topic: nebula.topic,
          sharedWith: nebula.sharedWith,
          cantPost,
          roleOf,
          canDelete: (senderId) =>
            can(c, 'deleteMessages') && (outranks(c, me.id, senderId) || !people.has(senderId)),
          membersOpen: false,
          onToggleMembers: props.onOpenInConstellations,
          voiceCards: [],
          headerExtra: (
            <span className="main-nebula-actions">
              <span className="main-nebula-crumb">
                <ConstellationIcon
                  id={c.id}
                  name={c.name}
                  color={c.color}
                  iconVersion={c.iconVersion}
                  className="main-nebula-icon"
                />
                {c.name}
              </span>
              <button
                type="button"
                className="main-nebula-open"
                onClick={props.onOpenInConstellations}
              >
                Open in Constellations
              </button>
              <span className="main-nebula-more">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="More"
                  aria-haspopup="menu"
                  aria-expanded={menu}
                  onClick={() => setMenu((v) => !v)}
                >
                  ⋯
                </button>
                {menu && (
                  <div role="menu" className="menu main-nebula-menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="menu-item menu-item--danger"
                      onClick={() => {
                        setMenu(false)
                        setClearing(true)
                      }}
                    >
                      <EraserIcon size={18} />
                      <span className="menu-item-text">
                        <span>Clear for you</span>
                        <span className="menu-item-sub">Everyone else keeps every message</span>
                      </span>
                    </button>
                  </div>
                )}
              </span>
            </span>
          )
        }}
      />
      {clearing && (
        <ConfirmDialog
          title={`Clear #${nebula.name} for you?`}
          message={`It’ll start empty for you, on all your devices. Everyone in ${c.name} still sees every message.`}
          confirmLabel="Clear"
          danger
          onConfirm={() => {
            setClearing(false)
            void clearChat.clear(nebula.conversationId).then((r) => {
              if (!r.ok) return props.onProblem(r.message ?? "Couldn't clear it. Try again.")
              setVersion((v) => v + 1)
            })
          }}
          onCancel={() => setClearing(false)}
        />
      )}
    </div>
  )
}
