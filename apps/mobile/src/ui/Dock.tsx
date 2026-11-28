import { Pressable, View, type ViewStyle } from 'react-native'
import Animated, { Easing, LinearTransition } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon, type IconName } from './icons'
import { Text } from './kit'
import { useHighContrast, useTheme, type Colors } from './theme'
import { useReduceMotionOn } from './RowLife'

// 0.12.1 "cleaner phone layout" (canvas "Glofly cleaner phone layout", board E): the bottom tabs
// float as a dock. The open tab is a pill with its name; the others are icons. Its colors follow
// the theme: light = a deep-to-bright gradient of the accent with a light pill, dark = a dark tint
// of the accent with the accent itself as the pill, high contrast = solid. The night side has its
// own dark dock (constellations/NightTabBar.tsx) in the night sky's approved colors.

export type DockColors = { bg: string; image?: string; edge: string; pill: string; pillInk: string; icon: string; badgeRing: string }

export function dockColors(c: Colors, dark: boolean, high: boolean): DockColors {
  if (dark)
    return { bg: c.accentSoft, edge: high ? c.fieldLine : 'rgba(255,255,255,0.08)', pill: c.accent, pillInk: c.accentInk, icon: c.ink2, badgeRing: c.accentSoft }
  return {
    bg: c.accentText,
    image: high ? undefined : `linear-gradient(135deg, ${c.accentText} 0%, ${c.accentText} 35%, ${c.accent} 150%)`,
    edge: 'transparent',
    pill: c.bg,
    pillInk: c.accentText,
    icon: '#FFFFFF',
    badgeRing: c.accentText,
  }
}

export function useDockColors(): DockColors {
  const { c, dark } = useTheme()
  return dockColors(c, dark, useHighContrast())
}

/** The picked filter chip (Chats, Friends): the same deep accent as the dock. */
export function useChipColors(): { on: string; onInk: string; off: string; offInk: string; offLine: string } {
  const { c, dark } = useTheme()
  return dark
    ? { on: c.accent, onInk: c.accentInk, off: 'transparent', offInk: c.ink2, offLine: c.fieldLine }
    : { on: c.accentText, onInk: '#FFFFFF', off: c.bg, offInk: c.ink2, offLine: c.fieldLine }
}

const DOCK_HEIGHT = 64
const dockBottom = (insetBottom: number) => Math.max(insetBottom, 12) + 6

/** How much room a list needs at its end so its last row clears the dock. */
export function useDockSpace(): number {
  const insets = useSafeAreaInsets()
  return dockBottom(insets.bottom) + DOCK_HEIGHT + 16
}

const SLIDE = LinearTransition.duration(220).easing(Easing.bezier(0.2, 0.9, 0.3, 1))

/** The floating bar itself; children are DockTab (or anything 52 tall). */
export function Dock({ children, colors, label = 'Tabs', style, above }: { children: React.ReactNode; colors: DockColors; label?: string; style?: ViewStyle; above?: React.ReactNode }) {
  const insets = useSafeAreaInsets()
  return (
    <View pointerEvents="box-none" style={[{ position: 'absolute', left: 0, right: 0, bottom: dockBottom(insets.bottom), alignItems: 'center' }, style]}>
      {above}
      <View
        accessibilityRole="tablist"
        accessibilityLabel={label}
        style={
          {
            height: DOCK_HEIGHT,
            padding: 6,
            borderRadius: DOCK_HEIGHT / 2,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            backgroundColor: colors.bg,
            borderWidth: 1,
            borderColor: colors.edge,
            boxShadow: '0 10px 28px rgba(20,10,4,0.30)',
            ...(colors.image ? { experimental_backgroundImage: colors.image } : {}),
          } as ViewStyle
        }
      >
        {children}
      </View>
    </View>
  )
}

export function DockTab({ label, icon, glyph, on, badge = 0, colors, onPress }: { label: string; icon?: IconName; glyph?: React.ReactNode; on: boolean; badge?: number; colors: DockColors; onPress: () => void }) {
  const reduce = useReduceMotionOn()
  return (
    <Animated.View layout={reduce ? undefined : SLIDE}>
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={badge ? `${label}, ${badge} new` : label}
        onPress={onPress}
        hitSlop={2}
        style={{ height: 52, minWidth: 54, paddingLeft: on ? 16 : 0, paddingRight: on ? 20 : 0, borderRadius: 26, backgroundColor: on ? colors.pill : 'transparent', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
      >
        {glyph ?? (icon ? <Icon name={icon} size={23} color={on ? colors.pillInk : colors.icon} /> : null)}
        {on ? (
          <Text size={15} weight="bold" numberOfLines={1} style={{ color: colors.pillInk }}>
            {label}
          </Text>
        ) : null}
        {badge > 0 ? <DockBadge count={badge} ring={on ? colors.pill : colors.badgeRing} /> : null}
      </Pressable>
    </Animated.View>
  )
}

export function DockBadge({ count, ring, text }: { count: number; ring: string; text?: string }) {
  const { c } = useTheme()
  return (
    <View style={{ position: 'absolute', right: 4, top: 4, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: c.dnd, borderWidth: 2, borderColor: ring, alignItems: 'center', justifyContent: 'center' }}>
      <Text size={10} weight="bold" style={{ color: '#FFFFFF' }}>
        {text ?? (count > 99 ? '99+' : count)}
      </Text>
    </View>
  )
}
