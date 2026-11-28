import type { ComponentProps } from 'react'
import type { Tabs } from 'expo-router'
import type { IconName } from './icons'
import { Dock, DockTab, useDockColors } from './Dock'
import { useStore } from '@/state/store'
import { unreadTotal } from '@/lib/chats'
import { usePaneTab, type PaneTab } from '@/lib/layout'
import { useCxAvailable } from '@/state/constellations'
import { ConstellationsTab } from '@/constellations/ConstellationsTab'
import { DockTip } from '@/constellations/DockTip'

type BottomTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0]

// The bottom navigation (0.12.1): a floating dock (ui/Dock.tsx) with Chats · Friends ·
// Constellations · Settings. Groups lives inside Friends now (its Friends / Groups /
// Constellations switch); the groups route stays for links and older places that open it.
// Constellations isn't a page here but the way into the night side (tap = fly in, hold or swipe up
// = the nebula dock). Restricted (family) accounts don't get it.

const TABS: Record<string, { label: string; icon: IconName }> = {
  chats: { label: 'Chats', icon: 'chatsLine' },
  friends: { label: 'Friends', icon: 'friends' },
  settings: { label: 'Settings', icon: 'gear' },
}

export function TabBar({ state, navigation }: BottomTabBarProps) {
  const setPaneTab = usePaneTab((s) => s.set)
  const active = state.routes[state.index]?.name
  return (
    <TabButtons
      names={state.routes.map((r) => r.name)}
      active={active === 'groups' ? 'friends' : active}
      onSelect={(name) => {
        const route = state.routes.find((r) => r.name === name)
        if (!route) return
        const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
        if ((name !== active || active === 'groups') && !event.defaultPrevented) {
          navigation.navigate(name)
          // Remembered for the iPad's two-pane layout (the window can widen any time).
          if (name in TABS) setPaneTab(name as PaneTab)
        }
      }}
    />
  )
}

/** iPad: the same dock at the bottom of the left pane, switching what the pane shows. */
export function PaneTabBar() {
  const tab = usePaneTab((s) => s.tab)
  const set = usePaneTab((s) => s.set)
  return <TabButtons names={Object.keys(TABS)} active={tab === 'groups' ? 'friends' : tab} onSelect={(name) => set(name as PaneTab)} />
}

function TabButtons({ names, active, onSelect }: { names: string[]; active: string | undefined; onSelect: (name: string) => void }) {
  const colors = useDockColors()
  const conversations = useStore((s) => s.conversations)
  const incoming = useStore((s) => s.friends.incoming.length)
  const all = Object.values(conversations)
  const constellations = useCxAvailable()
  const badges: Record<string, number> = {
    chats: unreadTotal(all),
    friends: incoming,
    settings: 0,
  }
  return (
    // 0.9.1: once, a tip above the dock about the Constellations tab's hold / swipe up (the nebula dock)
    <Dock colors={colors} above={constellations ? <DockTip /> : null}>
      {names.map((name) => {
        const tab = TABS[name]
        if (!tab) return null
        const button = <DockTab key={name} label={tab.label} icon={tab.icon} on={active === name} badge={badges[name] ?? 0} colors={colors} onPress={() => onSelect(name)} />
        if (name === 'settings' && constellations) return [<ConstellationsTab key="constellations" colors={colors} />, button]
        return button
      })}
    </Dock>
  )
}
