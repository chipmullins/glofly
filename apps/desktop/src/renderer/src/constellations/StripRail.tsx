import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  FOLDER_COLORS,
  railItems,
  railOrder,
  type ConstellationCard,
  type ConstellationFolder,
  type RailItem
} from '@glofly/shared'
import { api } from '../lib/constellations'
import { ConstellationIcon } from './bits'
import './StripRail.css'

// 0.12.0 (sidebar canvas boards 2 and 2b, approved Nov 28): the constellations on the rail.
// Drag one up or down to move it (a glowing line shows where), drop it on another to make a
// folder of the two, or on a folder to add it (the swirl). A closed folder shows up to four mini
// icons and adds up their news; opened, its constellations sit in a tinted strip under it.
// Right-click a folder: Rename, Folder color, Mark all as read, Mute folder, Ungroup. Order and
// folders are saved to the account (PUT /constellations/order + /constellations/folders), so
// every device shows the same rail. New constellations land at the bottom (the server).

type Props = {
  cards: ConstellationCard[]
  currentId: string
  onOpen: (id: string) => void
  onPreload: (id: string) => void
  onProblem: (message: string) => void
}

type Drag = { kind: 'one'; id: string; from: string | null } | { kind: 'folder'; id: string }
type Target = { index: number; mode: 'before' | 'after' | 'onto'; inFolder?: string } | null

const call = <T,>(
  method: 'GET' | 'PUT',
  path: string,
  body?: unknown
): ReturnType<typeof window.glofly.constellations.request<T>> =>
  window.glofly.constellations.request<T>(method, path, body)

const reduced = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function useFolders(): [ConstellationFolder[], (next: ConstellationFolder[]) => void] {
  const [folders, setFolders] = useState<ConstellationFolder[]>([])
  const load = useCallback(() => {
    void call<{ folders: ConstellationFolder[] }>('GET', '/constellations/folders').then(
      (r) => r.ok && setFolders(r.data.folders)
    )
  }, [])
  useEffect(() => {
    load()
    return window.glofly.onEvent((event) => {
      if (
        event.type === 'constellations:changed' ||
        (event.type === 'connection' && event.connected)
      )
        load()
    })
  }, [load])
  const save = useCallback((next: ConstellationFolder[]) => {
    setFolders(next)
    void call('PUT', '/constellations/folders', { folders: next }).then(() =>
      // 0.12.4: the main sidebar's bubbles show the same folders
      window.dispatchEvent(new Event('glofly:folders-changed'))
    )
  }, [])
  return [folders, save]
}

const newId = (): string => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export default function StripRail({
  cards,
  currentId,
  onOpen,
  onPreload,
  onProblem
}: Props): React.JSX.Element {
  const [folders, saveFolders] = useFolders()
  // Your drag shows at once; the server's order follows.
  const [order, setOrder] = useState<string[] | null>(null)
  // A fresh list from the server replaces my optimistic order.
  const [orderFor, setOrderFor] = useState(cards)
  if (orderFor !== cards) {
    setOrderFor(cards)
    setOrder(null)
  }
  const sorted = order
    ? [...cards].sort((a, b) => {
        const ia = order.indexOf(a.id)
        const ib = order.indexOf(b.id)
        return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib)
      })
    : cards
  const items = railItems(sorted, folders)
  const [drag, setDragState] = useState<Drag | null>(null)
  const [target, setTargetState] = useState<Target>(null)
  // The drop comes right after the last dragover, before React has re-rendered: read refs.
  const dragRef = useRef<Drag | null>(null)
  const targetRef = useRef<Target>(null)
  const setDrag = (d: Drag | null): void => {
    dragRef.current = d
    setDragState(d)
  }
  const setTarget = (t: Target): void => {
    targetRef.current = t
    setTargetState(t)
  }
  const [menu, setMenu] = useState<{ folder: ConstellationFolder; x: number; y: number } | null>(
    null
  )
  const [renaming, setRenaming] = useState<string | null>(null)
  const [swirl, setSwirl] = useState<{
    folderId: string
    card: ConstellationCard
    out?: boolean
  } | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [menu])

  /** Saves a new rail: its flat order and its folders. */
  function commit(next: RailItem<ConstellationCard>[]): void {
    const ids = railOrder(next)
    setOrder(ids)
    void api.order(ids).then((r) => !r.ok && onProblem(r.message))
    saveFolders(
      next.flatMap((i) =>
        i.kind === 'folder' ? [{ ...i.folder, ids: i.cards.map((c) => c.id) }] : []
      )
    )
  }

  /** The rail without the dragged thing (a folder left with one turns back into it). */
  function without(list: RailItem<ConstellationCard>[], d: Drag): RailItem<ConstellationCard>[] {
    if (d.kind === 'folder')
      return list.filter((i) => !(i.kind === 'folder' && i.folder.id === d.id))
    const out: RailItem<ConstellationCard>[] = []
    for (const i of list) {
      if (i.kind === 'one') {
        if (i.card.id !== d.id) out.push(i)
        continue
      }
      const left = i.cards.filter((c) => c.id !== d.id)
      if (left.length >= 2) out.push({ ...i, cards: left })
      else out.push(...left.map((c) => ({ kind: 'one' as const, card: c })))
    }
    return out
  }

  function drop(t: NonNullable<Target>): void {
    const d = dragRef.current
    setDrag(null)
    setTarget(null)
    if (!d) return
    const dragged =
      d.kind === 'folder'
        ? items.find((i) => i.kind === 'folder' && i.folder.id === d.id)
        : ({ kind: 'one', card: cards.find((c) => c.id === d.id)! } as RailItem<ConstellationCard>)
    if (!dragged || (dragged.kind === 'one' && !dragged.card)) return
    const anchor = items[t.index]
    let next = without(items, d)
    // Where the anchor ended up after taking the dragged one out.
    const at = anchor
      ? next.findIndex((i) =>
          anchor.kind === 'one'
            ? i.kind === 'one'
              ? i.card.id === anchor.card.id
              : i.cards.some((c) => c.id === anchor.card.id)
            : i.kind === 'folder' && i.folder.id === anchor.folder.id
        )
      : next.length
    if (t.inFolder && dragged.kind === 'one') {
      // Moving inside an open folder.
      next = next.map((i) => {
        if (i.kind !== 'folder' || i.folder.id !== t.inFolder) return i
        const cs = i.cards.filter((c) => c.id !== dragged.card.id)
        const k = Math.max(0, Math.min(cs.length, t.index))
        cs.splice(k, 0, dragged.card)
        return { ...i, cards: cs }
      })
      return commit(next)
    }
    if (t.mode === 'onto' && dragged.kind === 'one' && at >= 0) {
      const into = next[at]
      if (into.kind === 'folder') {
        next[at] = { ...into, cards: [...into.cards, dragged.card] }
        setSwirl({ folderId: into.folder.id, card: dragged.card })
      } else if (into.card.id !== dragged.card.id) {
        const folder: ConstellationFolder = {
          id: newId(),
          name: '',
          color: FOLDER_COLORS[0],
          ids: []
        }
        next[at] = { kind: 'folder', folder, cards: [into.card, dragged.card] }
        setSwirl({ folderId: folder.id, card: dragged.card })
      }
      return commit(next)
    }
    const pos = at < 0 ? next.length : t.mode === 'after' ? at + 1 : at
    next.splice(pos, 0, dragged)
    if (d.kind === 'one' && d.from)
      setSwirl({ folderId: d.from, card: (dragged as { card: ConstellationCard }).card, out: true })
    commit(next)
  }

  useEffect(() => {
    if (!swirl) return
    const t = setTimeout(() => setSwirl(null), reduced() ? 300 : 1400)
    return () => clearTimeout(t)
  }, [swirl])

  /** Where a drag over this tile would land: the top and bottom quarters move it, the middle drops onto it. */
  function overTile(e: React.DragEvent, index: number, canOnto: boolean, inFolder?: string): void {
    const drag = dragRef.current
    if (!drag) return
    e.preventDefault()
    const r = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - r.top) / r.height
    const mode: 'before' | 'after' | 'onto' =
      canOnto && y > 0.28 && y < 0.72 ? 'onto' : y < 0.5 ? 'before' : 'after'
    const t = targetRef.current
    if (!t || t.index !== index || t.mode !== mode || t.inFolder !== inFolder)
      setTarget({ index, mode, inFolder })
  }

  const tile = (
    card: ConstellationCard,
    size: 'big' | 'small',
    from: string | null,
    index: number,
    inFolder?: string
  ): React.JSX.Element => {
    const current = card.id === currentId
    const dot = !current && (card.mentionCount > 0 || card.unreadCount > 0)
    const mark =
      target && target.index === index && target.inFolder === inFolder ? target.mode : null
    return (
      <button
        key={card.id}
        type="button"
        draggable
        className={[
          'cx-strip-item',
          size === 'small' ? 'cx-strip-item--small' : '',
          current ? 'cx-strip-item--current' : '',
          mark ? `cx-rail-${mark}` : '',
          drag?.kind === 'one' && drag.id === card.id ? 'cx-rail-dragging' : '',
          swirl?.out && swirl.card.id === card.id ? 'cx-spiral-out' : ''
        ].join(' ')}
        aria-label={`${card.name}${current ? ' (open)' : ''}${card.mentionCount ? `, ${card.mentionCount} mentions` : card.unreadCount ? ', new messages' : ''}`}
        aria-current={current ? 'page' : undefined}
        title={card.name}
        onClick={() => onOpen(card.id)}
        onMouseEnter={() => !current && onPreload(card.id)}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/plain', card.name)
          setDrag({ kind: 'one', id: card.id, from })
        }}
        onDragEnd={() => {
          setDrag(null)
          setTarget(null)
        }}
        onDragOver={(e) =>
          overTile(
            e,
            index,
            !inFolder && dragRef.current?.kind === 'one' && dragRef.current.id !== card.id,
            inFolder
          )
        }
        onDrop={(e) => {
          e.preventDefault()
          if (targetRef.current) drop(targetRef.current)
        }}
      >
        <ConstellationIcon
          id={card.id}
          name={card.name}
          color={card.color}
          iconVersion={card.iconVersion}
          className="cx-strip-icon"
          style={
            card.color === 'ember' && !card.iconVersion
              ? { background: 'var(--cx-chip)', color: '#ffb347' }
              : undefined
          }
        />
        {dot && (
          <span
            className={card.mentionCount ? 'cx-strip-dot cx-strip-dot--mention' : 'cx-strip-dot'}
            aria-hidden="true"
          >
            {card.mentionCount || ''}
          </span>
        )}
      </button>
    )
  }

  return (
    <>
      {items.map((item, index) => {
        if (item.kind === 'one') return tile(item.card, 'big', null, index)
        const f = item.folder
        const news = item.cards.reduce(
          (n, c) => n + (c.id === currentId ? 0 : c.mentionCount || c.unreadCount),
          0
        )
        const mentions = item.cards.some((c) => c.mentionCount > 0 && c.id !== currentId)
        const name = f.name || item.cards.map((c) => c.name).join(', ')
        const mark = target && target.index === index && !target.inFolder ? target.mode : null
        const gulping = swirl && swirl.folderId === f.id && !swirl.out
        const toggle = (): void =>
          saveFolders(folders.map((x) => (x.id === f.id ? { ...x, open: !x.open } : x)))
        const head = (
          <button
            type="button"
            draggable
            className={[
              'cx-folder',
              f.open ? 'cx-folder--open' : '',
              mark ? `cx-rail-${mark}` : '',
              gulping ? 'cx-folder--gulp' : ''
            ].join(' ')}
            style={{ ['--folder' as string]: f.color }}
            data-folder-id={f.id}
            aria-label={`${name} folder, ${item.cards.length} constellations${news ? `, ${news} new` : ''}`}
            aria-expanded={!!f.open}
            title={name}
            onClick={toggle}
            onContextMenu={(e) => {
              e.preventDefault()
              setMenu({ folder: f, x: e.clientX, y: e.clientY })
            }}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', name)
              setDrag({ kind: 'folder', id: f.id })
            }}
            onDragEnd={() => {
              setDrag(null)
              setTarget(null)
            }}
            onDragOver={(e) => {
              const d = dragRef.current
              overTile(e, index, d?.kind === 'one' && !item.cards.some((c) => c.id === d.id))
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (targetRef.current) drop(targetRef.current)
            }}
          >
            {f.open ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 15l6-6 6 6" />
              </svg>
            ) : (
              <span className="cx-folder-grid" aria-hidden="true">
                {item.cards.slice(0, 4).map((c) => (
                  <ConstellationIcon
                    key={c.id}
                    id={c.id}
                    name={c.name}
                    color={c.color}
                    iconVersion={c.iconVersion}
                    className="cx-folder-mini"
                  />
                ))}
              </span>
            )}
            {!f.open && news > 0 && (
              <span
                className={mentions ? 'cx-strip-dot cx-strip-dot--mention' : 'cx-strip-dot'}
                aria-hidden="true"
              >
                {news > 99 ? '99+' : news}
              </span>
            )}
            {gulping && !reduced() && <SwirlArt card={swirl.card} folderId={f.id} />}
          </button>
        )
        if (renaming === f.id)
          return (
            <form
              key={f.id}
              className="cx-folder-rename"
              onSubmit={(e) => {
                e.preventDefault()
                const v = (new FormData(e.currentTarget).get('name') as string) ?? ''
                saveFolders(
                  folders.map((x) => (x.id === f.id ? { ...x, name: v.trim().slice(0, 40) } : x))
                )
                setRenaming(null)
              }}
            >
              <input
                name="name"
                aria-label="Folder name"
                defaultValue={f.name}
                autoFocus
                maxLength={40}
                onBlur={(e) => e.currentTarget.form?.requestSubmit()}
              />
            </form>
          )
        if (!f.open)
          return (
            <div key={f.id} className="cx-folder-wrap">
              {head}
            </div>
          )
        return (
          <div key={f.id} className="cx-folder-strip" style={{ ['--folder' as string]: f.color }}>
            {head}
            {item.cards.map((c, k) => tile(c, 'small', f.id, k, f.id))}
          </div>
        )
      })}
      {/* Dropping below the last one */}
      <div
        className={
          target && target.index === items.length ? 'cx-rail-end cx-rail-before' : 'cx-rail-end'
        }
        onDragOver={(e) => {
          if (!dragRef.current) return
          e.preventDefault()
          if (targetRef.current?.index !== items.length)
            setTarget({ index: items.length, mode: 'before' })
        }}
        onDrop={(e) => {
          e.preventDefault()
          drop({ index: items.length, mode: 'before' })
        }}
      />
      {menu && (
        <div
          role="menu"
          className="cx-menu cx-folder-menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="cx-menu-item"
            onClick={() => {
              setRenaming(menu.folder.id)
              setMenu(null)
            }}
          >
            Rename folder
          </button>
          <div className="cx-menu-item cx-folder-colors" role="group" aria-label="Folder color">
            Folder color
            <span className="cx-folder-swatches">
              {FOLDER_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  role="menuitemradio"
                  aria-checked={menu.folder.color === col}
                  aria-label={col}
                  className="cx-folder-swatch"
                  style={{ background: col }}
                  onClick={() => {
                    saveFolders(
                      folders.map((x) => (x.id === menu.folder.id ? { ...x, color: col } : x))
                    )
                    setMenu(null)
                  }}
                />
              ))}
            </span>
          </div>
          <button
            type="button"
            role="menuitem"
            className="cx-menu-item"
            onClick={() => {
              const ids = menu.folder.ids
              setMenu(null)
              void Promise.all(ids.map((id) => api.readAll(id)))
            }}
          >
            Mark all as read
          </button>
          {(() => {
            const inside = cards.filter((c) => menu.folder.ids.includes(c.id))
            const allMuted = inside.length > 0 && inside.every((c) => c.muted)
            return (
              <button
                type="button"
                role="menuitem"
                className="cx-menu-item"
                onClick={() => {
                  setMenu(null)
                  void Promise.all(
                    inside.map((c) =>
                      api.notifySettings(c.id, { mute: allMuted ? null : 'forever' })
                    )
                  )
                }}
              >
                {allMuted ? 'Unmute folder' : 'Mute folder'}
              </button>
            )
          })()}
          <span className="cx-menu-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="cx-menu-item"
            onClick={() => {
              const f = menu.folder
              setMenu(null)
              saveFolders(folders.filter((x) => x.id !== f.id))
            }}
          >
            Ungroup <span className="cx-menu-note">keeps the constellations</span>
          </button>
        </div>
      )}
    </>
  )
}

/** Board 2b: an accretion ring spins up, the constellation spirals in with star dust, the folder gulps. */
// 0.12.2: drawn over the whole window at the folder (a portal), so the rail's scrolling list
// doesn't clip the ring at its top or sides.
function SwirlArt({
  card,
  folderId
}: {
  card: ConstellationCard
  folderId: string
}): React.JSX.Element | null {
  // Kept centred on the folder while it plays (0.12.4): the rail re-flows in the same moment (the
  // dropped constellation leaves its old spot), so a single early measure put the swirl in the
  // wrong place, often off the folder entirely.
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    let frame = 0
    const until = performance.now() + 1600
    const follow = (): void => {
      const el = document.querySelector<HTMLElement>(`[data-folder-id="${CSS.escape(folderId)}"]`)
      const r = el?.getBoundingClientRect()
      if (r && ref.current) {
        ref.current.style.left = `${r.left + r.width / 2}px`
        ref.current.style.top = `${r.top + r.height / 2}px`
        ref.current.style.visibility = 'visible'
      }
      if (performance.now() < until) frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [folderId])
  return createPortal(
    <span
      ref={ref}
      className="cx-swirl cx-swirl--fixed"
      aria-hidden="true"
      style={{ visibility: 'hidden' }}
    >
      <span className="cx-swirl-disk" />
      <span className="cx-swirl-flash" />
      <span className="cx-swirl-spin">
        <ConstellationIcon
          id={card.id}
          name={card.name}
          color={card.color}
          iconVersion={card.iconVersion}
          className="cx-swirl-in"
        />
      </span>
      {[0, 1, 2].map((k) => (
        <span key={k} className="cx-swirl-spin" style={{ animationDelay: `${0.08 * (k + 1)}s` }}>
          <span
            className={`cx-swirl-dust cx-swirl-dust--${k}`}
            style={{ animationDelay: `${0.08 * (k + 1)}s` }}
          />
        </span>
      ))}
    </span>,
    document.body
  )
}
