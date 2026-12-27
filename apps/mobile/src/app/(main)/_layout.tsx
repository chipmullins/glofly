import { useEffect } from 'react'
import { WhatsNewHost } from '@/ui/WhatsNew'
import { View } from 'react-native'
import { Stack, usePathname } from 'expo-router'
import { useTheme } from '@/ui/theme'
import { startRealtime } from '@/api/realtime'
import { startPush } from '@/push'
import { startCalls } from '@/calls/controller'
import { startWatch } from '@/calls/watch'
import { startUpdates } from '@/lib/updates'
import { CallOverlay, WithCallStrip } from '@/calls/CallOverlay'
import { CallPip } from '@/calls/CallPip'
import { TeamNotice } from '@/ui/TeamNotice'
import { FriendAlert } from '@/ui/FriendAlert'
import '@/state/social'
import { LeftPane } from '@/ui/TwoPane'
import { useWide } from '@/lib/layout'
import Animated from 'react-native-reanimated'
import { startConstellations } from '@/state/constellations'
import { watchReduceMotion } from '@/constellations/motion'
import { NightOverlay, useHomeAwayStyle } from '@/constellations/transition'
import { HomeDock } from '@/constellations/HomeDock'
import { InvitePopup } from '@/constellations/InvitePopup'
import { WelcomeFlowHost } from '@/ui/WelcomeFlow'
import { startQuietHours } from '@/state/quiet'
import { startKeyCommands } from '@/lib/keys'
import { KeyShortcuts } from '@/ui/KeyShortcuts'
import { refreshFriendsLive, startFriendsLive } from '@/state/friendsLive'
import { startCampfire } from '@/campfire/store'
import { CampfireLitBanner, SeatNews } from '@/campfire/LitBanner'
import { openWaitingInvite } from '@/campfire/invite'

// Everything after signing in: the live connection, push notifications and calls start here.

export default function MainLayout() {
  const { c } = useTheme()
  // iPad: two panes on a wide screen (see lib/layout.ts). The Stack keeps the same place
  // in the tree either way, so turning the iPad or resizing it in Split View never loses where
  // you were. A call takes the whole screen.
  const wide = useWide()
  const path = usePathname()
  // The night side (Constellations) takes the whole screen, on iPad too.
  const night = path === '/constellations' || path.startsWith('/constellations/')
  // Campfire (the tabletop) takes the whole screen too, like a call.
  const table = path.startsWith('/campfire/')
  const homeAway = useHomeAwayStyle()
  useEffect(() => {
    watchReduceMotion()
    startConstellations()
    startRealtime()
    startPush()
    startCalls()
    startWatch()
    startUpdates()
    startQuietHours()
    startKeyCommands()
    startFriendsLive()
    startCampfire()
    void refreshFriendsLive()
    // Signed up or logged in from a Campfire invite: back to it.
    openWaitingInvite()
  }, [])
  return (
    <>
      <WithCallStrip>
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: c.bg }}>
          {wide ? (
            <Animated.View style={[{ display: path === '/call' || night || table ? 'none' : 'flex' }, homeAway]}>
              <LeftPane />
            </Animated.View>
          ) : null}
          <View style={{ flex: 1 }}>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: wide ? 'fade' : 'slide_from_right' }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="chat/[id]" options={wide ? { animation: 'none' } : undefined} />
              <Stack.Screen name="profile/[id]" options={{ presentation: 'transparentModal', animation: 'slide_from_bottom', contentStyle: { backgroundColor: 'transparent' } }} />
              <Stack.Screen name="call" options={{ animation: 'fade', contentStyle: { backgroundColor: '#120D0B' } }} />
              <Stack.Screen name="live/[id]" options={{ animation: 'fade', contentStyle: { backgroundColor: '#120D0B' } }} />
              <Stack.Screen name="campfire/[id]" options={{ animation: 'fade', contentStyle: { backgroundColor: '#140F0D' } }} />
              <Stack.Screen name="year" options={{ animation: 'fade', contentStyle: { backgroundColor: '#1A1030' } }} />
              {/* Over Glofly home (which stays drawn underneath for the trip back). */}
              <Stack.Screen name="constellations" options={{ presentation: 'transparentModal', animation: 'none', gestureEnabled: false, contentStyle: { backgroundColor: 'transparent' } }} />
            </Stack>
          </View>
        </View>
      </WithCallStrip>
      <HomeDock />
      <NightOverlay />
      <CallOverlay />
      <FriendAlert />
      <InvitePopup />
      <CampfireLitBanner />
      <SeatNews />
      {/* A brand-new account's three welcome steps, over everything but calls */}
      <WelcomeFlowHost />
      {/* what's new after an update */}
      <WhatsNewHost />
      <TeamNotice />
      {/* Keyboard shortcuts (iPad, tablets) and the shortcut sheet */}
      <KeyShortcuts />
      {/* Last, so the floating call window covers everything. */}
      <CallPip />
    </>
  )
}
