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
import { flyHome } from './transition'
import { openDmDock, useDock } from './dock'
import { haptic } from './motion'
import { CountBadge, Face, GalaxyIcon, Glyph, HomeGlyph, N } from './ui'
import { VoiceBar } from './Voice'
import { startCommunity, useCommunity } from './communityTools'
import { useEffect } from 'react'
export { NIGHT_TAB_HEIGHT } from './ui'

// The tab bar inside Constellations (board 1/8a; 0.12.1 a floating dock): Home (the firefly) ·
// Constellations · Inbox · You. Home is the "portal": tap it to fly home, swipe up on it (or hold it) for your Glofly
// chats without leaving the night.

export type NightTab = 'constellations' | 'mentions' | 'you' | null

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
    Gesture.Tap().onEnd(() => runOnJS(flyHome)()),
  )

  const path = usePathname()
  const goTab = (tab: Exclude<NightTab, null>) => {
    // 0.7.1: inside a constellation, the Constellations tab takes you to the dashboard.
    if (tab === active && !(tab === 'constellations' && path !== '/constellations')) return
    haptic.select()
    if (tab === 'constellations') router.navigate('/constellations')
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
            accessibilityLabel={unread ? `Home, back to Glofly, ${unread} unread chats` : 'Home, back to Glofly'}
            accessibilityHint="Swipe up or hold for your Glofly chats"
            accessibilityActions={[{ name: 'activate' }, { name: 'longpress', label: 'Your Glofly chats' }]}
            onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'longpress' ? openDmDock() : flyHome())}
            style={{ width: 56, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: dockOpen ? 'rgba(255,179,71,0.16)' : 'transparent' }}
          >
            <HomeGlyph width={30} height={23} />
            {unread > 0 ? <CountBadge count={unread} ring="#2a1c17" style={{ position: 'absolute', right: 2, top: 2 }} /> : null}
          </View>
        </GestureDetector>
        <TabItem label="Constellations" on={active === 'constellations'} onPress={() => goTab('constellations')}>
          <GalaxyIcon size={24} color={active === 'constellations' ? N.amberInk : N.ink2} />
        </TabItem>
        <TabItem label="Inbox" on={active === 'mentions'} onPress={() => goTab('mentions')} badgeLabel={mentions ? `, ${mentions} new` : ''}>
          <Glyph name="inbox" size={24} color={active === 'mentions' ? N.amberInk : N.ink2} />
          {mentions > 0 && active !== 'mentions' ? <CountBadge count={mentions} mention ring="#2a1c17" style={{ position: 'absolute', right: -10, top: -10 }} /> : null}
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
      style={{ height: 52, minWidth: 54, paddingLeft: on ? 14 : 0, paddingRight: on ? 18 : 0, borderRadius: 26, backgroundColor: on ? N.amber : 'transparent', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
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
