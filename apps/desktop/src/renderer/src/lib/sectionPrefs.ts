import { useEffect, useState } from 'react'

// 0.12.0 (sidebar canvas board 4): which main-sidebar sections are folded or hidden, and what the
// Constellations section shows. Kept on this device (components/SidebarSections.tsx draws them).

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
      ? {
          closed: raw.closed ?? {},
          hidden: raw.hidden ?? {},
          cxShow: raw.cxShow === 'news' ? 'news' : 'mentions'
        }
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
