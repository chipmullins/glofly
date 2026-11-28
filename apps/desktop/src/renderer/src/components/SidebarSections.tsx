import { useEffect, useState } from 'react'
import type { PinnedNebula } from '@glofly/shared'
import { ConstellationIcon } from '../constellations/bits'
import { MoreIcon } from './icons'

// 0.12.0 (sidebar canvas board 4): the main sidebar has three sections: Pinned (chats and nebulas
// you pin), Constellations (nebulas grouped under their constellation) and Chats. Click a
// section's name to fold it (folded, it still says how much is new); its ⋯ hides it ("Show hidden
// sections" brings it back). The Constellations ⋯ also picks "Pinned + mentions" or "Everything
// with news". All kept on this device.

export type SectionKey = 'pinned' | 'cx' | 'chats'
export type SectionPrefs = {
  closed: Partial<Record<SectionKey, boolean>>
  hidden: Partial<Record<SectionKey, boolean>>
  cxShow: 'mentions' | 'news'
}
const KEY = 'glofly.sidebarSections'
const DEFAULT: SectionPrefs = { closed: {}, hidden: {}, cxShow: 'mentions' }

function load(): SectionPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SectionPrefs> | null
    return raw
      ? { closed: raw.closed ?? {}, hidden: raw.hidden ?? {}, cxShow: raw.cxShow === 'news' ? 'news' : 'mentions' }
      : DEFAULT
  } catch {
    return DEFAULT
  }
}

export function useSectionPrefs(): [SectionPrefs, (p: SectionPrefs) => void] {
  const [prefs, setPrefs] = useState<SectionPrefs>(load)
  useEffect(() => {
    const on = (e: StorageEvent): void => {
      if (e.key === KEY) setPrefs(load())
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])
  return [
    prefs,
    (p) => {
      setPrefs(p)
      try {
        localStorage.setItem(KEY, JSON.stringify(p))
      } catch {
        // storage off: just for now
      }
    }
  ]
}

export const SECTION_LABEL: Record<SectionKey, string> = {
  pinned: 'Pinned',
  cx: 'Constellations',
  chats: 'Chats'
}

/** A section's name (fold), how much is new when folded, its ⋯ menu and any buttons. */
export function SectionHead({
  section,
  prefs,
  onPrefs,
  news,
  actions
}: {
  section: SectionKey
  prefs: SectionPrefs
  onPrefs: (p: SectionPrefs) => void
  news: number
  actions?: React.ReactNode
}): React.JSX.Element {
  const [menu, setMenu] = useState(false)
  const open = !prefs.closed[section]
  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menu])
  return (
    <div className="section-head section-head--fold">
      <button
        type="button"
        className="section-fold"
        aria-expanded={open}
        onClick={() => onPrefs({ ...prefs, closed: { ...prefs.closed, [section]: open } })}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          aria-hidden="true"
          style={{ transform: open ? 'none' : 'rotate(-90deg)', transition: 'transform 150ms' }}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
        {SECTION_LABEL[section]}
        {!open && news > 0 && <span className="section-news">{news > 99 ? '99+' : news} new</span>}
      </button>
      <span className="section-head-actions">
        {actions}
        <span className="section-more-wrap" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="icon-button icon-button--small"
            aria-label={`${SECTION_LABEL[section]} options`}
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((v) => !v)}
          >
            <MoreIcon size={16} />
          </button>
          {menu && (
            <div role="menu" className="menu section-menu">
              {section === 'cx' && (
                <>
                  {(['mentions', 'news'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="menuitemradio"
                      aria-checked={prefs.cxShow === v}
                      className="menu-item"
                      onClick={() => {
                        onPrefs({ ...prefs, cxShow: v })
                        setMenu(false)
                      }}
                    >
                      <span className="section-check" aria-hidden="true">
                        {prefs.cxShow === v ? '✓' : ''}
                      </span>
                      {v === 'mentions' ? 'Show: Pinned + mentions' : 'Show: Everything with news'}
                    </button>
                  ))}
                  <div className="menu-divider" role="separator" />
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => {
                  onPrefs({ ...prefs, hidden: { ...prefs.hidden, [section]: true } })
                  setMenu(false)
                }}
              >
                Hide {SECTION_LABEL[section]} from the sidebar
              </button>
            </div>
          )}
        </span>
      </span>
    </div>
  )
}

export function ShowHidden({ prefs, onPrefs }: { prefs: SectionPrefs; onPrefs: (p: SectionPrefs) => void }): React.JSX.Element | null {
  const hidden = (Object.keys(prefs.hidden) as SectionKey[]).filter((k) => prefs.hidden[k])
  if (!hidden.length) return null
  return (
    <button type="button" className="section-show-hidden" onClick={() => onPrefs({ ...prefs, hidden: {} })}>
      Show hidden sections ({hidden.length})
    </button>
  )
}

/** One nebula row (in Pinned, or under its constellation). */
export type NebulaRowInfo = {
  constellation: { id: string; name: string; color: PinnedNebula['color']; iconVersion: string | null }
  nebula: { id: string; name: string; conversationId: string; unreadCount: number; mentionCount: number; kind?: string }
  line: string | null
}

export function NebulaRow({
  row,
  active,
  withConstellation,
  onOpen
}: {
  row: NebulaRowInfo
  active: boolean
  withConstellation: boolean
  onOpen: () => void
}): React.JSX.Element {
  const n = row.nebula
  const badge = n.mentionCount > 0 ? '@' : n.unreadCount > 0 ? String(n.unreadCount > 99 ? '99+' : n.unreadCount) : ''
  return (
    <button
      type="button"
      className={[
        'dm-row',
        'nebula-row',
        withConstellation ? '' : 'nebula-row--under',
        active ? 'dm-row--active' : '',
        n.unreadCount > 0 || n.mentionCount > 0 ? 'nebula-row--news' : ''
      ].join(' ')}
      aria-current={active ? 'page' : undefined}
      aria-label={`#${n.name} in ${row.constellation.name}${n.mentionCount ? ', mentions you' : n.unreadCount ? `, ${n.unreadCount} new` : ''}`}
      onClick={onOpen}
    >
      {withConstellation ? (
        <ConstellationIcon
          id={row.constellation.id}
          name={row.constellation.name}
          color={row.constellation.color}
          iconVersion={row.constellation.iconVersion}
          className="nebula-row-icon"
        />
      ) : (
        <span className="nebula-row-hash" aria-hidden="true">
          #
        </span>
      )}
      <span className="dm-text">
        <span className={n.unreadCount > 0 || n.mentionCount > 0 || active ? 'dm-name dm-name--strong' : 'dm-name'}>{withConstellation ? `#${n.name}` : n.name}</span>
        {withConstellation && (
          <span className="dm-preview">
            {row.constellation.name}
            {row.line ? ` · ${row.line}` : ''}
          </span>
        )}
      </span>
      {badge && <span className={n.mentionCount ? 'nebula-badge nebula-badge--mention' : 'nebula-badge'}>{badge}</span>}
    </button>
  )
}

/** The Constellations section's rows: grouped under their constellation. */
export function NebulaGroups({
  rows,
  activeConversationId,
  onOpen
}: {
  rows: NebulaRowInfo[]
  activeConversationId: string | null
  onOpen: (row: NebulaRowInfo) => void
}): React.JSX.Element {
  const groups: { c: NebulaRowInfo['constellation']; rows: NebulaRowInfo[] }[] = []
  for (const r of rows) {
    const g = groups.find((x) => x.c.id === r.constellation.id)
    if (g) g.rows.push(r)
    else groups.push({ c: r.constellation, rows: [r] })
  }
  return (
    <nav aria-label="Constellation chats" className="dm-list nebula-groups">
      {groups.map((g) => (
        <div key={g.c.id} className="nebula-group">
          <div className="nebula-group-head">
            <ConstellationIcon id={g.c.id} name={g.c.name} color={g.c.color} iconVersion={g.c.iconVersion} className="nebula-group-icon" />
            <span>{g.c.name}</span>
          </div>
          {g.rows.map((r) => (
            <NebulaRow
              key={r.nebula.id}
              row={r}
              active={activeConversationId === r.nebula.conversationId}
              withConstellation={false}
              onOpen={() => onOpen(r)}
            />
          ))}
        </div>
      ))}
    </nav>
  )
}
