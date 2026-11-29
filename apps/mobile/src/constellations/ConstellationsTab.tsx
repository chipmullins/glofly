import { useEffect, useRef } from 'react'
import { View } from 'react-native'
import { Directions, Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { Easing, cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated'
import { useCx } from '@/state/constellations'
import { Text } from '@/ui/kit'
import type { DockColors } from '@/ui/Dock'
import { flyIn } from './transition'
import { lastCxPlace, loadCxPlace, placePaths } from './nav'
import { isWideNow } from '@/lib/layout'
import { openHomeDock } from './HomeDock'
import { useReduceMotion } from './motion'
import { GalaxyIcon, N } from './ui'

// The Constellations tab: the galaxy with its glowing dot. It's the "portal": tap to fly into
// Constellations; swipe up on it (or hold it) for the nebula dock without leaving Glofly home.
// 0.12.1: an icon in the floating dock (ui/Dock.tsx), in the dock's colors.

export function ConstellationsTab({ colors }: { colors: DockColors }) {
  const ref = useRef<View>(null)
  const mentions = useCx((s) => s.mentionsUnread)
  const reduce = useReduceMotion((s) => s.on)
  const glow = useSharedValue(0)
  useEffect(() => {
    if (reduce) return
    glow.value = withRepeat(withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.ease) }), -1, true)
    return () => cancelAnimation(glow)
  }, [reduce, glow])
  const dot = useAnimatedStyle(() => ({ boxShadow: `0 0 ${6 + 8 * glow.value}px ${1 + 3 * glow.value}px rgba(255,179,71,${0.45 + 0.35 * glow.value})` }))

  useEffect(() => {
    void loadCxPlace()
  }, [])
  // 0.7.1: back to the nebula you had open last (a quick hop); the dashboard if there's none.
  const go = () => {
    // 0.12.3: the constellation you were last in; else your first one (Explore is the last tab now)
    const first = useCx.getState().cards[0]?.id
    const place = lastCxPlace() ?? (first ? { constellationId: first, nebulaId: null } : null)
    ref.current?.measureInWindow((x, y, w, h) => flyIn(w ? { x: x + w / 2, y: y + h / 2 } : null, place ? placePaths(place, isWideNow()) : undefined))
  }
  const gesture = Gesture.Race(
    Gesture.Fling()
      .direction(Directions.UP)
      .onEnd(() => runOnJS(openHomeDock)()),
    Gesture.LongPress()
      .minDuration(380)
      .onStart(() => runOnJS(openHomeDock)()),
    Gesture.Tap().onEnd(() => runOnJS(go)()),
  )
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={mentions ? `Constellations, ${mentions} ${mentions === 1 ? "mention" : "mentions"} of you` : 'Constellations'}
        accessibilityHint="Swipe up or hold for your constellations and pinned nebulas"
        accessibilityActions={[{ name: 'activate' }, { name: 'longpress', label: 'Nebula dock' }]}
        onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'longpress' ? openHomeDock() : go())}
        ref={ref}
        collapsable={false}
        style={{ width: 54, height: 52, alignItems: 'center', justifyContent: 'center' }}
      >
        <GalaxyIcon size={25} color={colors.icon} strokeWidth={1.6} />
        {mentions > 0 ? (
          <View style={{ position: 'absolute', right: 3, top: 3, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: N.violet, borderWidth: 2, borderColor: colors.badgeRing, alignItems: 'center', justifyContent: 'center' }}>
            <Text size={10} weight="bold" style={{ color: N.violetInk }}>
              @{mentions > 9 ? '9+' : mentions}
            </Text>
          </View>
        ) : (
          <Animated.View style={[{ position: 'absolute', right: 11, top: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: N.amber, borderWidth: 1.5, borderColor: colors.badgeRing }, dot]} />
        )}
      </View>
    </GestureDetector>
  )
}
