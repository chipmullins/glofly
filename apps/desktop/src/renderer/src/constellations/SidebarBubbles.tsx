import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  railItems,
  type ConstellationCard,
  type ConstellationFolder,
  type PinnedNebula
} from '@glofly/shared/constellations'
import type { ConstellationDetail, Nebula, SignedInUser } from '../../../preload/api-types'
import { api } from '../lib/constellations'
import { queueHop } from '../lib/hop'
import ContextMenu from '../components/ContextMenu'
import { ConstellationIcon } from './bits'
import { NebulaList, NebulaMini } from './HomeDock'
import type { CxPlace } from './phase'
import './SidebarBubbles.css'

// 0.12.1 (canvas "Glofly sidebar constellation bubbles", option A): every constellation you're in
// as a little bubble under the sidebar's Constellations heading. A click opens its side menu
// (the dock's nebula list, beside the sidebar); a text nebula there opens its chat beside the list
// (in its place in a narrow window), so you can reply without leaving home. Closing the chat goes
// back to the list. A bubble hops when its constellation gets news.
// Constellations pinned to the sidebar (0.9.3, up to 5) come first, then a thin divider; right-click
// a bubble to pin it to the front, move it, mark it read or mute it.

/** chat: the nebula whose chat is open beside the list (or in its place, in a narrow window) */
type Open = { id: string; chat: string | null; back: boolean }

const CHATTY = new Set(['text', 'announcement'])

export default function SidebarBubbles({
  me,
  cards,
  folders = [],
  pins,
  onPins,
  onEnter,
  onCardsChanged,
  onProblem,
  canHop
}: {
  me: SignedInUser
  cards: ConstellationCard[]
  /** 0.12.4: the rail's folders, shown here as folder bubbles that open in place */
  folders?: ConstellationFolder[]
  pins: PinnedNebula[]
  onPins: (pins: PinnedNebula[]) => void
  onEnter: (place: NonNullable<CxPlace>, from: HTMLElement | null) => void
  onCardsChanged: () => void
  onProblem: (message: string) => void
  /** Hops are off during Do not disturb / quiet hours (MainScreen knows) */
  canHop: () => boolean
}): React.JSX.Element | null {
  const [open, setOpen] = useState<Open | null>(null)
  const [closing, setClosing] = useState(false)
  const [menu, setMenu] = useState<{ card: ConstellationCard; x: number; y: number } | null>(null)
  // Folders opened in this row (this device only; the rail keeps its own open/closed)
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set())
  const [details, setDetails] = useState<Record<string, ConstellationDetail>>({})
  const [place, setPlace] = useState<{
    width: number
    left: number
    top: number
    arrow: number
  } | null>(null)
  const bubbles = useRef(new Map<string, HTMLButtonElement>())
  const panelRef = useRef<HTMLDivElement>(null)
  const pinnedIds = useMemo(() => new Set(pins.map((p) => p.nebula.id)), [pins])

  const loadDetail = useCallback((id: string) => {
    void api.get(id).then((r) => {
      if (r.ok) setDetails((map) => ({ ...map, [id]: r.data.constellation }))
    })
  }, [])

  // A bubble hops when its unread (or @you) count goes up, like a face on the dock.
  const lastCounts = useRef<Map<string, number> | null>(null)
  useEffect(() => {
    const next = new Map(cards.map((c) => [c.id, c.unreadCount + c.mentionCount]))
    const before = lastCounts.current
    lastCounts.current = next
    if (!before || !canHop()) return
    for (const c of cards) {
      if (open?.id === c.id) continue
      if ((next.get(c.id) ?? 0) > (before.get(c.id) ?? 0)) {
        queueHop(`cx:${c.id}`)
        // A closed folder holding it hops instead (0.12.4)
        const f = folders.find((x) => x.ids.includes(c.id))
        if (f) queueHop(`cxf:${f.id}`)
      }
    }
  }, [cards, folders, open?.id, canHop])

  // Keep the open constellation's nebulas fresh while its menu is up.
  useEffect(() => {
    if (!open) return
    loadDetail(open.id)
    const stop = window.glofly.onEvent((event) => {
      if (
        (event.type === 'constellation:activity' ||
          event.type === 'constellation:voice' ||
          event.type === 'constellations:changed') &&
        (!('constellationId' in event) || event.constellationId === open.id)
      )
        loadDetail(open.id)
    })
    return stop
  }, [open?.id, loadDetail]) // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback((): void => {
    if (!open || closing) return
    setClosing(true)
    window.setTimeout(() => {
      setOpen(null)
      setClosing(false)
    }, 160)
  }, [open, closing])

  // Beside the sidebar, its little arrow on the bubble; kept on screen.
  const position = useCallback((): void => {
    if (!open) return
    const b = bubbles.current.get(open.id)
    if (!b) return
    const r = b.getBoundingClientRect()
    const side = b.closest('aside')?.getBoundingClientRect()
    const h = Math.min(540, window.innerHeight - 140)
    const mid = r.top + r.height / 2
    const top = Math.max(12, Math.min(mid - 40, window.innerHeight - h - 12))
    setPlace({
      width: window.innerWidth,
      left: (side?.right ?? r.right) + 10,
      top,
      arrow: Math.max(18, Math.min(h - 18, mid - top))
    })
  }, [open])
  useLayoutEffect(() => {
    position()
    if (!open) return
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [open, position])

  // Click away or Escape closes it (Escape in a chat goes back to the list first).
  useEffect(() => {
    if (!open) return
    const down = (e: MouseEvent): void => {
      const t = e.target as Node
      if (panelRef.current?.contains(t)) return
      if ([...bubbles.current.values()].some((b) => b.contains(t))) return
      if ((t as HTMLElement).closest?.('.menu, .emoji-picker, .photo-viewer')) return
      close()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      if (open.chat) setOpen({ ...open, chat: null, back: true })
      else close()
    }
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
    }
  }, [open, close])

  async function togglePin(constellationId: string, nebula: { id: string }): Promise<void> {
    const r = pinnedIds.has(nebula.id)
      ? await api.unpin(constellationId, nebula.id)
      : await api.pin(constellationId, nebula.id)
    if (!r.ok) onProblem(r.message)
    else onPins(r.data.pins)
  }

  // Pinned to the sidebar (0.9.3 pins) come first, in their own order; then the rest.
  const pinnedCards = cards
    .filter((c) => c.sidebarPin !== null && c.sidebarPin !== undefined)
    .sort((a, b) => (a.sidebarPin ?? 0) - (b.sidebarPin ?? 0))
  // After the pinned ones: the rest as the rail shows them, folders included.
  const rest = railItems(
    cards.filter((c) => !pinnedCards.includes(c)),
    folders
  )

  async function act(run: Promise<{ ok: boolean; message?: string }>): Promise<void> {
    const r = await run
    if (!r.ok) onProblem(r.message ?? 'That didn’t work. Try again.')
    onCardsChanged()
  }
  function movePin(card: ConstellationCard, by: -1 | 1): void {
    const ids = pinnedCards.map((c) => c.id)
    const i = ids.indexOf(card.id)
    const j = i + by
    if (i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    void act(api.orderSidebarPins(ids))
  }

  function toggleFolder(id: string): void {
    setOpenFolders((set) => {
      const next = new Set(set)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function renderFolder(f: ConstellationFolder, inside: ConstellationCard[]): React.JSX.Element {
    const unread = inside.reduce((n, c) => n + c.unreadCount, 0)
    const mentions = inside.reduce((n, c) => n + c.mentionCount, 0)
    const name = f.name || inside.map((c) => c.name).join(', ')
    return (
      <span key={f.id} className="sb-bubble-slot" data-hop={`cxf:${f.id}`} data-hop-kind="full">
        <button
          type="button"
          className="sb-folder"
          style={{ ['--folder' as string]: f.color }}
          aria-label={`${name} folder, ${inside.length} constellations${mentions ? ', mentioned you' : unread ? `, ${unread} new` : ''}`}
          aria-expanded="false"
          title={name}
          onClick={() => toggleFolder(f.id)}
        >
          <span className="sb-folder-grid" aria-hidden="true">
            {inside.slice(0, 4).map((c) => (
              <ConstellationIcon
                key={c.id}
                id={c.id}
                name={c.name}
                color={c.color}
                iconVersion={c.iconVersion}
                className="sb-folder-mini"
              />
            ))}
          </span>
          {(mentions > 0 || unread > 0) && (
            <span className={mentions ? 'sb-badge sb-badge--at' : 'sb-badge'}>
              {mentions ? '@' : unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </span>
    )
  }

  function renderBubble(c: ConstellationCard, lastPin: boolean): React.JSX.Element {
    const on = open?.id === c.id && !closing
    const news =
      c.mentionCount > 0
        ? '@'
        : c.unreadCount > 0
          ? c.unreadCount > 99
            ? '99+'
            : String(c.unreadCount)
          : null
    return (
      <span
        key={c.id}
        className={lastPin ? 'sb-bubble-slot sb-bubble-slot--last-pin' : 'sb-bubble-slot'}
        data-hop={`cx:${c.id}`}
        data-hop-kind="full"
      >
        <button
          type="button"
          ref={(el) => {
            if (el) bubbles.current.set(c.id, el)
            else bubbles.current.delete(c.id)
          }}
          className={on ? 'sb-bubble sb-bubble--on' : 'sb-bubble'}
          aria-label={`${c.name}${c.mentionCount ? ', mentioned you' : c.unreadCount ? `, ${c.unreadCount} new` : ''}${c.voice ? `, ${c.voice.total} in voice` : ''}`}
          aria-expanded={on}
          aria-haspopup="menu"
          title={pinnedCards.includes(c) ? `${c.name} (pinned)` : c.name}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ card: c, x: e.clientX, y: e.clientY })
          }}
          onKeyDown={(e) => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({ card: c, x: r.left, y: r.bottom + 4 })
            }
          }}
          onClick={() => {
            if (on) return close()
            setClosing(false)
            setOpen({ id: c.id, chat: null, back: false })
          }}
        >
          <ConstellationIcon
            id={c.id}
            name={c.name}
            color={c.color}
            iconVersion={c.iconVersion}
            className="sb-bubble-icon"
          />
          {news && (
            <span className={c.mentionCount ? 'sb-badge sb-badge--at' : 'sb-badge'}>{news}</span>
          )}
          {c.voice && <span className="sb-voice" aria-hidden="true" />}
        </button>
      </span>
    )
  }

  if (!cards.length) return null
  const card = open ? cards.find((c) => c.id === open.id) : undefined
  const detail = open ? details[open.id] : undefined
  const chatId = open?.chat ?? null
  // The chat opens beside the list when the window has room (list 380 + chat 380 + gaps).
  const beside = !!place && place.width >= place.left + 380 + 12 + 380 + 12
  const fromEl = (id: string): HTMLElement | null => bubbles.current.get(id) ?? null

  return (
    <>
      <div className="sb-bubbles" aria-label="Your constellations">
        {pinnedCards.map((c, index) =>
          renderBubble(c, index === pinnedCards.length - 1 && rest.length > 0)
        )}
        {rest.map((item) =>
          item.kind === 'one' ? (
            renderBubble(item.card, false)
          ) : openFolders.has(item.folder.id) ? (
            <span
              key={item.folder.id}
              className="sb-folder-open"
              style={{ ['--folder' as string]: item.folder.color }}
            >
              <button
                type="button"
                className="sb-folder-close"
                aria-label={`Close the ${item.folder.name || 'folder'}`}
                aria-expanded="true"
                onClick={() => toggleFolder(item.folder.id)}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
              {item.cards.map((c) => renderBubble(c, false))}
            </span>
          ) : (
            renderFolder(item.folder, item.cards)
          )
        )}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={`${menu.card.name} options`}
          onClose={() => setMenu(null)}
        >
          {(() => {
            const c = menu.card
            const pinIndex = pinnedCards.findIndex((x) => x.id === c.id)
            const item = (label: string, run: () => void): React.JSX.Element => (
              <button
                key={label}
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  setMenu(null)
                  run()
                }}
              >
                {label}
              </button>
            )
            return [
              pinIndex >= 0
                ? item('Unpin from the front', () => void act(api.sidebarPin(c.id, false)))
                : item('Pin to the front', () => void act(api.sidebarPin(c.id, true))),
              pinIndex > 0 ? item('Move left', () => movePin(c, -1)) : null,
              pinIndex >= 0 && pinIndex < pinnedCards.length - 1
                ? item('Move right', () => movePin(c, 1))
                : null,
              item('Mark as read', () => void act(api.readAll(c.id))),
              item(
                c.muted ? 'Unmute' : 'Mute for 1 hour',
                () => void act(api.notifySettings(c.id, { mute: c.muted ? null : '1h' }))
              )
            ]
          })()}
        </ContextMenu>
      )}
      {open &&
        card &&
        place &&
        createPortal(
          <div
            ref={panelRef}
            className={['sb-fly', closing && 'sb-fly--closing', chatId && !beside && 'sb-fly--chat']
              .filter(Boolean)
              .join(' ')}
            style={{
              left: place.left,
              top: place.top,
              ['--sb-arrow' as string]: `${place.arrow}px`
            }}
          >
            <span className="sb-fly-arrow" aria-hidden="true" />
            {(beside || !chatId) && (
              <div className={open.back ? 'sb-fly-view sb-fly-view--back' : 'sb-fly-view'}>
                <NebulaList
                  card={card}
                  detail={detail}
                  place={{ left: 0, tail: 0 }}
                  pinnedIds={pinnedIds}
                  me={me}
                  onPick={(n: Nebula) => {
                    if (CHATTY.has(n.kind)) setOpen({ id: open.id, chat: n.id, back: false })
                    else {
                      close()
                      onEnter({ constellationId: open.id, nebulaId: n.id }, fromEl(open.id))
                    }
                  }}
                  onTogglePin={(n) => void togglePin(open.id, n)}
                  onOpenFull={() => {
                    close()
                    onEnter({ constellationId: open.id, nebulaId: null }, fromEl(open.id))
                  }}
                  onClose={close}
                />
              </div>
            )}
            {chatId && (
              <div key={chatId} className="sb-fly-view sb-fly-chat">
                <NebulaMini
                  opened={{ constellationId: open.id, nebulaId: chatId }}
                  detail={detail}
                  me={me}
                  pinned={pinnedIds.has(chatId)}
                  onTogglePin={(n) => void togglePin(open.id, n)}
                  onOpenFull={() => {
                    close()
                    onEnter({ constellationId: open.id, nebulaId: chatId }, fromEl(open.id))
                  }}
                  // Closing (or minimizing) the chat goes back to the constellation's list.
                  onMinimize={() => setOpen({ ...open, chat: null, back: true })}
                  onClose={() => setOpen({ ...open, chat: null, back: true })}
                  onRead={() => {
                    onCardsChanged()
                    loadDetail(open.id)
                  }}
                />
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
