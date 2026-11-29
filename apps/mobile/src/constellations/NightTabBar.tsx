import { Pressable, View } from 'react-native'
import { router, usePathname } from 'expo-router'
import { Directions, Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { unreadTotal } from '@/lib/chats'
import { useSession } from '@/state/session'
import { useStore } from '@/state/store'
import { useCx } from '@/state/constellations'
import { Text } from '@/ui/kit'
import { openDmDock, useDock } from './dock'
import { haptic } from './motion'
import { lastCxPlace } from './nav'
import { CountBadge, Face, GalaxyIcon, Glyph, HomeGlyph, N } from './ui'
import { VoiceBar } from './Voice'
import { startCommunity, useCommunity } from './communityTools'
import { useEffect } from 'react'
export { NIGHT_TAB_HEIGHT } from './ui'

// The tab bar inside Constellations (0.12.3, canvas "Glofly cleaner phone layout" row G): the
// firefly · Constellations · Activity · Explore · You. The firefly opens your Glofly chats (a sheet
// with "Open Glofly" in it); the way all the way home is that button or the firefly at the start of
// a constellation's top row. Constellations = the constellation you were last in; Explore = all of
// yours, joining, creating and the directory (the old dashboard); Activity = the old Inbox.

export type NightTab = 'constellations' | 'mentions' | 'explore' | 'you' | null

export function NightTabBar({ active }: { active: NightTab }) {
  const insets = useSafeAreaInsets()
  const me = useSession((s) => s.user)
  const unread = useStore((s) => unreadTotal(Object.values(s.conversations)))
  // 0.8.0: the Inbox (mentions, replies, events, join requests) on the old Mentions tab
  const mentions = useCommunity((s) => s.inbox?.all) ?? useCx.getState().mentionsUnread
  useEffect(() => startCommunity(), [])
  const dockOpen = useDock((s) => s.dm !== null)

  const homeGesture = Gesture.Race(
    Gesture.Fling()
      .direction(Directions.UP)
      .onEnd(() => runOnJS(openDmDock)()),
    Gesture.LongPress()
      .minDuration(380)
      .onStart(() => runOnJS(openDmDock)()),
    Gesture.Tap().onEnd(() => runOnJS(openDmDock)()),
  )

  const path = usePathname()
  const goTab = (tab: Exclude<NightTab, null>) => {
    if (tab === active && !(tab === 'constellations' && path.split('/').length > 3)) return
    haptic.select()
    if (tab === 'constellations') {
      // The constellation you were last in (or the first one); Explore when you're in none yet.
      const place = lastCxPlace()
      const id = place?.constellationId ?? useCx.getState().cards[0]?.id
      if (id) router.navigate({ pathname: '/constellations/[cid]', params: { cid: id } })
      else router.navigate('/constellations')
    } else if (tab === 'explore') router.navigate('/constellations')
    else router.navigate(tab === 'mentions' ? '/constellations/mentions' : '/constellations/you')
  }

  // 0.12.1: a floating dock like Glofly home's (ui/Dock.tsx), in the night sky's own colors: the
  // bar keeps its place at the bottom (so nothing moves), the pill floats in it.
  return (
    <View style={{ paddingTop: 4, paddingHorizontal: 12, paddingBottom: Math.max(insets.bottom, 12) + 6, alignItems: 'center' }}>
      <VoiceBar />
      <View
        accessibilityRole="tablist"
        style={{ height: 64, padding: 6, gap: 4, borderRadius: 32, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(42,28,23,0.94)', borderWidth: 1, borderColor: N.edge, boxShadow: '0 10px 30px rgba(0,0,0,0.55), 0 0 22px rgba(255,165,74,0.12)' }}
      >
        <GestureDetector gesture={homeGesture}>
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={unread ? `Your Glofly chats, ${unread} unread` : 'Your Glofly chats'}
            accessibilityHint="Opens your chats over this screen"
            onAccessibilityTap={() => openDmDock()}
            style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: dockOpen ? 'rgba(255,179,71,0.16)' : 'transparent' }}
          >
            <HomeGlyph width={30} height={23} />
            {unread > 0 ? <CountBadge count={unread} ring="#2a1c17" style={{ position: 'absolute', right: 2, top: 2 }} /> : null}
          </View>
        </GestureDetector>
        <TabItem label="Constellations" on={active === 'constellations'} onPress={() => goTab('constellations')}>
          <GalaxyIcon size={24} color={active === 'constellations' ? N.amberInk : N.ink2} />
        </TabItem>
        <TabItem label="Activity" on={active === 'mentions'} onPress={() => goTab('mentions')} badgeLabel={mentions ? `, ${mentions} new` : ''}>
          <Glyph name="activity" size={24} color={active === 'mentions' ? N.amberInk : N.ink2} />
          {mentions > 0 && active !== 'mentions' ? <CountBadge count={mentions} mention ring="#2a1c17" style={{ position: 'absolute', right: -10, top: -10 }} /> : null}
        </TabItem>
        <TabItem label="Explore" on={active === 'explore'} onPress={() => goTab('explore')}>
          <Glyph name="compass" size={24} color={active === 'explore' ? N.amberInk : N.ink2} />
        </TabItem>
        <TabItem label="You" on={active === 'you'} onPress={() => goTab('you')}>
          {me ? <Face user={me} size={26} me /> : null}
        </TabItem>
      </View>
    </View>
  )
}

function TabItem({ label, on, onPress, children, badgeLabel = '' }: { label: string; on: boolean; onPress: () => void; children: React.ReactNode; badgeLabel?: string }) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${label}${badgeLabel}`}
      onPress={onPress}
      style={{ height: 52, minWidth: 50, paddingLeft: on ? 12 : 0, paddingRight: on ? 16 : 0, borderRadius: 26, backgroundColor: on ? N.amber : 'transparent', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
    >
      <View>{children}</View>
      {on ? (
        <Text size={15} weight="bold" numberOfLines={1} style={{ color: N.amberInk }}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  )
}
