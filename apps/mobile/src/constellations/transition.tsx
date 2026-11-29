import { useEffect } from 'react'
import { StyleSheet, View, useWindowDimensions } from 'react-native'
import { router, type Href } from 'expo-router'
import Animated, { Easing, makeMutable, useAnimatedStyle, withDelay, withTiming } from 'react-native-reanimated'
import { create } from 'zustand'
import { StarField, Swarm } from './sky'
import { haptic, reduceMotion } from './motion'
import { quickHop } from './nav'

// The starry swipe into Constellations and the firefly swarm home, at the approved desktop timings
// sized for a phone (board 1 / 1b of the "Glofly 2.0 Mobile" canvas):
//
//   In:   a circle of night grows from the tab (950 ms) while Chats slides left and fades (800 ms);
//         112 stars warp in (each from 220 pt right, stretched ×10, settling in 1100 ms, delays
//         0–380 ms); the content rises 18 pt and fades in from 1050 ms (650 ms).
//   Home: (0.12.3, like the desktop) the night closes back into a circle at the button you tapped
//         (460 ms on a quick hop; from 250 ms over 800 ms with the swarm on a first trip) while
//         Chats settles in underneath (a small scale-up and fade, no slide, no blur).
//   Haptics: a light tap on press, a soft thud as the dashboard lands. Reduce Motion: instant.

export type NightPhase = 'home' | 'in' | 'night' | 'out'

type NightState = {
  phase: NightPhase
  /** 0.12.3: where the night closes into on the way home (the button you tapped) */
  closeAt?: { x: number; y: number } | null
  /** 0.7.1: this trip is a quick hop (no warp, no swarm) */
  quick?: boolean
  /** Where the circle grows from (the tab), in window points */
  origin: { x: number; y: number }
}

export const useNight = create<NightState>(() => ({ phase: 'home', origin: { x: 0, y: 0 } }))

// The animation's values (shared with the UI thread).
/** 0 = Glofly home as normal, 1 = slid away to the left */
export const homeAway = makeMutable(0)
/** The circle of night: 0 → 1 */
const circle = makeMutable(0)
/** ms since the stars started warping (≥ 1500 = settled) */
export const warpClock = makeMutable(1500)
/** The night side's content: 0 = 18 pt low and clear, 1 = in place */
export const contentIn = makeMutable(1)
/** 0 = the night in place, 1 = slid away right (on the way home) */
export const nightAway = makeMutable(0)
/** ms since the swarm set off */
const swarmClock = makeMutable(0)
/** The night side has drawn its first frame (the circle can go) */
const nightReady = makeMutable(1)
/** The window's width (the slides are 30% of it) */
const screenW = makeMutable(390)
/** 0.12.3: the night closing back into its circle on the way home: 0 = open, 1 = closed */
const nightClose = makeMutable(0)
/** 0.12.3: Glofly home settles in (a small scale and fade, no slide) instead of sliding back */
const homeSettle = makeMutable(0)

const EASE_AWAY = Easing.bezier(0.5, 0, 0.75, 0)
const EASE_BACK = Easing.bezier(0.2, 0.7, 0.2, 1)
const EASE_CIRCLE = Easing.bezier(0.22, 0.7, 0.2, 1)
const EASE_CLOSE = Easing.bezier(0.55, 0, 0.35, 1)

let timers: ReturnType<typeof setTimeout>[] = []
const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms))
const clearTimers = () => {
  timers.forEach(clearTimeout)
  timers = []
}

/** Pops the whole night side off (set by its layout: the main stack's "back"). */
let exitNight: (() => void) | null = null
export function registerNightExit(fn: (() => void) | null) {
  exitNight = fn
}

const go = (target: Href | Href[]) => {
  const list = Array.isArray(target) ? target : [target]
  list.forEach((h, i) => (i === 0 ? router.push(h) : setTimeout(() => router.push(h), 40 * i)))
}

/**
 * Fly into Constellations from `origin` (the tab's middle), landing on the dashboard, or on
 * `target` (a constellation, then a nebula). Already up there: just go to the target.
 */
export function flyIn(origin: { x: number; y: number } | null, target?: Href | Href[], opts: { quick?: boolean } = {}) {
  // 0.7.1: quick whenever you're in a constellation already; the full swipe until you are.
  opts = { quick: opts.quick ?? quickHop() }
  const { phase } = useNight.getState()
  if (phase === 'night' || phase === 'in') {
    if (target) go(target)
    return
  }
  if (phase === 'out') return
  clearTimers()
  haptic.light()
  const landing: Href[] = target ? (Array.isArray(target) ? target : [target]) : ['/constellations']
  if (reduceMotion()) {
    homeAway.value = 1
    contentIn.value = 1
    warpClock.value = 1500
    nightAway.value = 0
    useNight.setState({ phase: 'night' })
    go(landing)
    return
  }
  useNight.setState({ phase: 'in', origin: origin ?? useNight.getState().origin, quick: !!opts.quick })
  nightReady.value = 0
  nightAway.value = 0
  circle.value = 0
  homeAway.value = 0
  warpClock.value = 0
  contentIn.value = 0
  if (opts.quick) {
    // 0.7.1: the quick hop (you're in a constellation already): the same circle and slide in
    // about a third of the time, the stars already settled.
    warpClock.value = 1500
    homeAway.value = withTiming(1, { duration: 320, easing: EASE_AWAY })
    circle.value = withTiming(1, { duration: 380, easing: EASE_CIRCLE })
    contentIn.value = withDelay(380, withTiming(1, { duration: 240, easing: Easing.out(Easing.ease) }))
    later(() => {
      useNight.setState({ phase: 'night' })
      go(landing)
    }, 380)
    later(() => haptic.soft(), 420)
    return
  }
  homeAway.value = withTiming(1, { duration: 800, easing: EASE_AWAY })
  circle.value = withTiming(1, { duration: 950, easing: EASE_CIRCLE })
  warpClock.value = withTiming(1500, { duration: 1500, easing: Easing.linear })
  contentIn.value = withDelay(1050, withTiming(1, { duration: 650, easing: Easing.out(Easing.ease) }))
  // The night side opens under the full circle, so nothing pops in at the edges.
  later(() => {
    useNight.setState({ phase: 'night' })
    go(landing)
  }, 950)
  later(() => haptic.soft(), 1050)
}

/** The night side drew its first frame: the circle (with the same stars) can go. */
export function nightMounted() {
  nightReady.value = 1
}

/** Back to Glofly home with the swarm; `then` runs once home is showing (open a chat, say). */
export function flyHome(then?: () => void, opts: { quick?: boolean; from?: { x: number; y: number } | null } = {}) {
  const from = opts.from ?? null
  opts = { quick: opts.quick ?? quickHop() }
  const { phase } = useNight.getState()
  if (phase !== 'night') return
  clearTimers()
  haptic.light()
  if (reduceMotion()) {
    exitNight?.()
    homeAway.value = 0
    nightAway.value = 0
    useNight.setState({ phase: 'home' })
    if (then) setTimeout(then, 60)
    return
  }
  // 0.12.3: the night closes into a circle at the button you tapped (else where it opened from)
  // while Glofly settles in underneath; mirrors the way in, like the desktop.
  homeSettle.value = 1
  nightClose.value = 0
  if (opts.quick) {
    useNight.setState({ phase: 'out', quick: true, closeAt: from })
    nightClose.value = withTiming(1, { duration: 460, easing: EASE_CLOSE })
    homeAway.value = withTiming(0, { duration: 460, easing: EASE_BACK })
    later(() => {
      exitNight?.()
      if (then) setTimeout(then, 40)
    }, 480)
    later(() => {
      nightClose.value = 0
      homeSettle.value = 0
      useNight.setState({ phase: 'home', quick: false, closeAt: null })
    }, 560)
    return
  }
  useNight.setState({ phase: 'out', quick: false, closeAt: from })
  swarmClock.value = 0
  swarmClock.value = withTiming(2100, { duration: 2100, easing: Easing.linear })
  nightClose.value = withDelay(250, withTiming(1, { duration: 800, easing: EASE_CLOSE }))
  homeAway.value = withDelay(250, withTiming(0, { duration: 800, easing: EASE_BACK }))
  later(() => {
    exitNight?.()
    if (then) setTimeout(then, 60)
  }, 1080)
  later(() => {
    nightClose.value = 0
    homeSettle.value = 0
    useNight.setState({ phase: 'home', closeAt: null })
  }, 2100)
}

/** Left without the swarm (signed out, or the night side closed some other way). */
export function nightGone() {
  clearTimers()
  homeAway.value = 0
  nightAway.value = 0
  nightClose.value = 0
  homeSettle.value = 0
  contentIn.value = 1
  warpClock.value = 1500
  nightReady.value = 1
  useNight.setState({ phase: 'home' })
}

// ---- Styles the screens use ----

/** Glofly home: slides left and fades while the night is up. */
export function useHomeAwayStyle() {
  return useAnimatedStyle(() => {
    const a = homeAway.value
    if (a <= 0) return { opacity: 1, transform: [] }
    // On the way home (0.12.3): settle in from a little smaller and dimmer, no slide.
    if (homeSettle.value > 0) return { opacity: 1 - 0.45 * a, transform: [{ scale: 1 - 0.03 * a }] }
    return { opacity: 1 - a, transform: [{ translateX: -0.3 * screenW.value * a }, { scale: 1 - 0.06 * a }] }
  })
}

/** The night side: slides right and fades on the way home. */
export function useNightAwayStyle() {
  return useAnimatedStyle(() => {
    const a = nightAway.value
    if (a <= 0) return { opacity: 1, transform: [] }
    return { opacity: 1 - a, transform: [{ translateX: 0.3 * screenW.value * a }, { scale: 1 - 0.06 * a }] }
  })
}

/** Content on the first night screen: rises 18 pt and fades in. */
export function useContentInStyle() {
  return useAnimatedStyle(() => ({ opacity: contentIn.value, transform: [{ translateY: 18 * (1 - contentIn.value) }] }))
}

/**
 * 0.12.3: the night side, clipped to a circle that closes into the button you tapped on the way
 * home. Open (nightClose 0) it's simply full screen; the inner view stays put so nothing inside moves.
 */
export function NightClip({ children }: { children: React.ReactNode }) {
  const { width, height } = useWindowDimensions()
  const closeAt = useNight((s) => s.closeAt)
  const origin = useNight((s) => s.origin)
  const ox = closeAt?.x ?? (origin.x || width * 0.5)
  const oy = closeAt?.y ?? (origin.y || height - 50)
  const full = Math.hypot(Math.max(ox, width - ox), Math.max(oy, height - oy)) + 20
  const outer = useAnimatedStyle(() => {
    const k = nightClose.value
    if (k <= 0) return { left: 0, top: 0, width, height, borderRadius: 0 }
    const r = Math.max(0.5, full * (1 - k))
    return { left: ox - r, top: oy - r, width: r * 2, height: r * 2, borderRadius: r }
  })
  const inner = useAnimatedStyle(() => {
    const k = nightClose.value
    if (k <= 0) return { left: 0, top: 0 }
    const r = Math.max(0.5, full * (1 - k))
    return { left: -(ox - r), top: -(oy - r) }
  })
  return (
    <View style={{ flex: 1 }}>
      <Animated.View style={[{ position: 'absolute', overflow: 'hidden' }, outer]}>
        <Animated.View style={[{ position: 'absolute', width, height }, inner]}>{children}</Animated.View>
      </Animated.View>
    </View>
  )
}

// ---- The overlay (over everything, in the main layout) ----

function Circle() {
  const { width, height } = useWindowDimensions()
  const origin = useNight((s) => s.origin)
  const ox = origin.x || width * 0.72
  const oy = origin.y || height - 50
  // Big enough to cover the farthest corner.
  const full = Math.hypot(Math.max(ox, width - ox), Math.max(oy, height - oy)) + 20
  const outer = useAnimatedStyle(() => {
    const r = Math.max(0.5, full * circle.value)
    return { left: ox - r, top: oy - r, width: r * 2, height: r * 2, borderRadius: r, opacity: nightReady.value >= 1 ? 0 : 1 }
  })
  const inner = useAnimatedStyle(() => {
    const r = Math.max(0.5, full * circle.value)
    return { left: -(ox - r), top: -(oy - r) }
  })
  return (
    <Animated.View style={[{ position: 'absolute', overflow: 'hidden', backgroundColor: '#120c0a' }, outer]} pointerEvents="none">
      <Animated.View style={[{ position: 'absolute', width, height }, inner]}>
        <StarField clock={warpClock} />
      </Animated.View>
    </Animated.View>
  )
}

/** The circle of night on the way in, the swarm on the way home. */
export function NightOverlay() {
  const phase = useNight((s) => s.phase)
  const quick = useNight((s) => !!s.quick)
  const { width } = useWindowDimensions()
  useEffect(() => {
    screenW.value = width
  }, [width])
  // Safety: never leave the circle up if the night side didn't report in.
  useEffect(() => {
    if (phase !== 'night') return
    const t = setTimeout(nightMounted, 900)
    return () => clearTimeout(t)
  }, [phase])
  if (phase === 'in' || phase === 'night') {
    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Circle />
      </View>
    )
  }
  if (phase === 'out' && quick) return null
  if (phase === 'out') {
    return (
      <View style={[StyleSheet.absoluteFill, { zIndex: 40 }]} pointerEvents="none">
        <Swarm start={swarmClock} />
      </View>
    )
  }
  return null
}
