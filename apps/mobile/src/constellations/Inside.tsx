import { useRef, useState } from 'react'
import { Pressable, ScrollView, View, type View as RNView } from 'react-native'
import { useCall } from '@/calls/controller'
import { InVoiceCount, StackedFaces, TalkingFace, useTalking, VOICE_LIST_MAX } from './feel'
import { CONSTELLATION_THEME, SETTINGS_PERMISSIONS, stageLine, voiceLine, type ConstellationCard, type ConstellationDetail, type Nebula, type PublicUser, type VoiceNebulaState } from '@glofly/shared'
import { useStore } from '@/state/store'
import { useCx } from '@/state/constellations'
import { unreadTotal } from '@/lib/chats'
import { firstName } from '@/lib/format'
import { Icon } from '@/ui/icons'
import { Text } from '@/ui/kit'
import { measure } from './ContextMenu'
import { BannerArt } from './community'
import { haptic } from './motion'
import { nebulaMenu } from './nebulaActions'
import { can, gateLabel, isQuiet, sectionsOf } from './roles'
import { BannerStars, ConstellationIcon, hexA, CountBadge, HomeGlyph, GalaxyIcon, Live, N, SpeakerGlyph, StarGlyph } from './ui'
import { Megaphone } from './Stage'
import { DiscordVoice } from './DiscordVoice'

// Inside a constellation (canvas board 4, and the iPad board): the icon strip to switch
// constellations, the banner, and the categories with their nebulas.

/** Category sections you folded, per constellation (kept while Glofly is open). */
const folded = new Map<string, Set<string>>()

/** Your constellations in dashboard order (plus this one, if it isn't on the dashboard yet). */
export function useStripList(c: ConstellationDetail | null): Pick<ConstellationCard, 'id' | 'name' | 'color' | 'iconVersion' | 'unreadCount' | 'mentionCount'>[] {
  const cards = useCx((s) => s.cards)
  if (!c || cards.some((x) => x.id === c.id)) return cards
  return [{ id: c.id, name: c.name, color: c.color, iconVersion: c.iconVersion, unreadCount: 0, mentionCount: 0 }, ...cards]
}

/** The row of constellation icons at the top of a constellation home (swipe sideways too). */
export function IconStrip({ current, onPick, onAdd, onHome }: { current: string; onPick: (id: string) => void; onAdd: () => void; onHome?: (at: { x: number; y: number }) => void }) {
  const c = useCx((s) => s.details[current]) ?? null
  const list = useStripList(c)
  const homeCount = useStore((s) => unreadTotal(Object.values(s.conversations)))
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 10, gap: 10, alignItems: 'center' }}>
      {/* 0.12.3 (row G): the firefly first: one tap back to Glofly (the night closes into it) */}
      {onHome ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Back to Glofly${homeCount ? `, ${homeCount} unread chats` : ''}`}
            onPress={(e) => onHome({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY })}
            hitSlop={2}
            style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: N.raised, borderWidth: 1, borderColor: N.edge, alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 16px rgba(255,165,74,0.25)' }}
          >
            <HomeGlyph width={28} height={22} />
            <CountBadge count={homeCount} ring={N.bg} style={{ position: 'absolute', right: -4, top: -4 }} />
          </Pressable>
          <View style={{ width: 1.5, height: 26, borderRadius: 1, backgroundColor: N.line }} />
        </>
      ) : null}
      {list.map((x) => {
        const on = x.id === current
        return (
          <Pressable
            key={x.id}
            accessibilityRole="button"
            accessibilityLabel={`${x.name}${on ? ', open now' : ''}${x.mentionCount ? `, ${x.mentionCount} mentions` : x.unreadCount ? ', new messages' : ''}`}
            accessibilityState={{ selected: on }}
            onPress={() => !on && onPick(x.id)}
            hitSlop={2}
          >
            <ConstellationIcon c={x} size={on ? 46 : 42} radius={on ? 15 : 14} ring={on} />
            {!on && (x.mentionCount || x.unreadCount) ? (
              <CountBadge count={x.mentionCount || x.unreadCount} mention={!!x.mentionCount} style={{ position: 'absolute', right: -4, top: -4 }} />
            ) : null}
          </Pressable>
        )
      })}
      <Pressable accessibilityRole="button" accessibilityLabel="Create or join a constellation" onPress={onAdd} style={{ width: 42, height: 42, borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed', borderColor: N.edge2, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="plus" size={18} color={N.muted} strokeWidth={2.2} />
      </Pressable>
    </ScrollView>
  )
}

/** iPad: the strip down the left (Home, all constellations, then each one). */
export function SideStrip({ current, homeCount, onHome, onHomeHold, onAll, onPick, onAdd }: { current: string; homeCount: number; onHome: () => void; onHomeHold: () => void; onAll: () => void; onPick: (id: string) => void; onAdd: () => void }) {
  const c = useCx((s) => s.details[current]) ?? null
  const list = useStripList(c)
  return (
    <View style={{ width: 80, backgroundColor: N.strip, borderRightWidth: 1, borderRightColor: N.card2 }}>
      <ScrollView contentContainerStyle={{ paddingTop: 18, paddingBottom: 24, alignItems: 'center', gap: 12 }} showsVerticalScrollIndicator={false}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Glofly home${homeCount ? `, ${homeCount} unread` : ''}`} accessibilityHint="Hold for your Glofly chats" accessibilityActions={[{ name: 'activate' }, { name: 'longpress', label: 'Your Glofly chats' }]} onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'longpress' ? onHomeHold() : onHome())} onPress={onHome} onLongPress={onHomeHold} delayLongPress={380} style={{ alignItems: 'center', gap: 4 }}>
          <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: N.raised, borderWidth: 1, borderColor: N.edge, alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 16px rgba(255,165,74,0.25)' }}>
            <HomeGlyph />
            <CountBadge count={homeCount} ring={N.strip} style={{ position: 'absolute', right: -4, top: -4 }} />
          </View>
          <Text size={11} weight="bold" style={{ color: N.tag }}>
            Home
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="All constellations" onPress={onAll} style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: N.card, alignItems: 'center', justifyContent: 'center' }}>
          <GalaxyIcon size={24} />
        </Pressable>
        <View style={{ width: 32, height: 2, borderRadius: 1, backgroundColor: N.line }} />
        {list.map((x) => {
          const on = x.id === current
          return (
            <Pressable key={x.id} accessibilityRole="button" accessibilityLabel={`${x.name}${on ? ', open now' : ''}${x.mentionCount ? `, ${x.mentionCount} mentions` : ''}`} accessibilityState={{ selected: on }} onPress={() => !on && onPick(x.id)}>
              <ConstellationIcon c={x} size={48} radius={16} ring={on} />
              {!on && (x.mentionCount || x.unreadCount) ? <CountBadge count={x.mentionCount || x.unreadCount} mention={!!x.mentionCount} ring={N.strip} style={{ position: 'absolute', right: -4, top: -4 }} /> : null}
            </Pressable>
          )
        })}
        <Pressable accessibilityRole="button" accessibilityLabel="Create or join a constellation" onPress={onAdd} style={{ width: 48, height: 48, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: N.edge2, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="plus" size={18} color={N.muted} strokeWidth={2.2} />
        </Pressable>
      </ScrollView>
    </View>
  )
}

/**
 * 0.12.3 (row G): one compact card instead of the tall banner with the icon hanging off it: the
 * icon, name and who's online, with Invite and Manage/Options as round buttons. The banner photo
 * (or the constellation's color) shows softly behind.
 */
export function ConstellationBanner({ c, width, onInvite, onSettings }: { c: ConstellationDetail; width: number; onInvite: (() => void) | null; onSettings: () => void }) {
  const t = CONSTELLATION_THEME[c.color] ?? CONSTELLATION_THEME.ember
  const online = c.members.filter((m) => m.status !== 'offline').length
  const manage = SETTINGS_PERMISSIONS.some((p) => can(c, p))
  const count = c.memberCount ?? c.members.length
  return (
    <View
      style={
        {
          marginHorizontal: 16,
          marginTop: 2,
          borderRadius: 20,
          overflow: 'hidden',
          backgroundColor: N.card,
          borderWidth: 1,
          borderColor: hexA(t.accent, 0.3),
          experimental_backgroundImage: `linear-gradient(135deg, ${hexA(t.accent, 0.3)} 0%, rgba(28,18,16,0.92) 62%)`,
        } as object
      }
    >
      {c.bannerVersion ? (
        <View style={{ position: 'absolute', inset: 0, opacity: 0.28 } as object} pointerEvents="none">
          <BannerArt c={c} width={width - 32} height={80} />
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}>
        <ConstellationIcon c={c} size={48} radius={15} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text display size={21} numberOfLines={1} accessibilityRole="header">
            {c.name}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {online > 0 ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: N.online }} /> : null}
            <Text size={13} numberOfLines={1} style={{ color: N.ink2 }}>
              <Text size={13} style={{ color: N.greenText }}>{online} online</Text> · {count.toLocaleString('en-US')} {count === 1 ? 'member' : 'members'}
            </Text>
          </View>
        </View>
        {onInvite ? <BannerButton label="Invite people" icon="addPerson" onPress={onInvite} /> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${manage ? 'Manage' : 'Options for'} ${c.name}`}
          onPress={onSettings}
          hitSlop={4}
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(18,12,10,0.6)', borderWidth: 1, borderColor: 'rgba(255,179,71,0.45)', alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="sliders" size={17} color="#ffd38f" />
        </Pressable>
      </View>
    </View>
  )
}

function BannerButton({ label, icon, onPress }: { label: string; icon: 'addPerson'; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(18,12,10,0.6)', borderWidth: 1, borderColor: N.edge, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={18} color={N.ink} />
    </Pressable>
  )
}

/** iPad: the smaller banner at the top of the sidebar (name and count on it). */
export function SideBanner({ c }: { c: ConstellationDetail }) {
  const t = CONSTELLATION_THEME[c.color] ?? CONSTELLATION_THEME.ember
  const online = c.members.filter((m) => m.status !== 'offline').length
  return (
    <View style={{ marginHorizontal: 12, height: 92, borderRadius: 18, backgroundColor: t.banner, overflow: 'hidden' }}>
      {c.bannerVersion || (c.accent && c.accent !== 'gold') ? (
        <View style={{ position: 'absolute', inset: 0, opacity: 0.85 } as object}>
          <BannerArt c={c} width={276} height={92} />
        </View>
      ) : (
        <BannerStars id={c.id} color={c.color} width={276} />
      )}
      <Text display size={21} numberOfLines={1} style={{ position: 'absolute', left: 16, right: 90, bottom: 12 }} accessibilityRole="header">
        {c.name}
      </Text>
      <Text size={12} style={{ position: 'absolute', right: 14, bottom: 15, color: N.ink2 }}>
        {(c.memberCount ?? c.members.length).toLocaleString('en-US')} · <Text size={12} style={{ color: N.greenText }}>{online} on</Text>
      </Text>
    </View>
  )
}

type ListProps = {
  c: ConstellationDetail
  onOpen: (n: Nebula) => void
  /** iPad: the open nebula (highlighted) and the denser rows */
  selected?: string | null
  dense?: boolean
}

/** Categories → nebulas. Hold a nebula for its menu. */
export function NebulaList({ c, onOpen, selected, dense }: ListProps) {
  const [, redraw] = useState(0)
  const fold = folded.get(c.id) ?? new Set<string>()
  const people = useStore((s) => s.people)
  const toggle = (id: string) => {
    const next = new Set(fold)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    folded.set(c.id, next)
    haptic.select()
    redraw((x) => x + 1)
  }
  const sections = sectionsOf(c)
  if (!c.nebulas.length) {
    return (
      <View style={{ padding: 24, alignItems: 'center' }}>
        <Text size={14} style={{ color: N.muted, textAlign: 'center' }}>
          No nebulas yet.
        </Text>
      </View>
    )
  }
  return (
    <View style={{ gap: 2 }}>
      {sections.map((s, si) => {
        const closed = fold.has(s.id)
        const hasNews = s.nebulas.some((n) => n.unreadCount || n.mentionCount)
        return (
          <View key={s.id} style={{ gap: 2 }}>
            {s.name ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${s.name}, ${closed ? 'folded' : 'open'}${closed && hasNews ? ', new messages inside' : ''}`}
                accessibilityHint={closed ? 'Shows its nebulas' : 'Hides its nebulas'}
                onPress={() => toggle(s.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: dense ? 10 : 12, paddingTop: si === 0 ? 8 : 12, paddingBottom: 4, minHeight: 32 }}
              >
                <View style={{ transform: [{ rotate: closed ? '-90deg' : '0deg' }] }}>
                  <Icon name="chevronDown" size={12} color={N.muted} strokeWidth={2.6} />
                </View>
                <Text size={dense ? 11 : 12} weight="bold" style={{ color: N.muted, letterSpacing: 0.96, textTransform: 'uppercase', flexShrink: 1 }} numberOfLines={1}>
                  {s.name}
                </Text>
                {/* 0.8.0: role-only category (only people who manage nebulas get the setting) */}
                {c.categories.find((x) => x.id === s.id)?.visibility === 'roles' ? (
                  <View accessible accessibilityLabel={`Only ${gateLabel(c, c.categories.find((x) => x.id === s.id)?.roleIds)}`}>
                    <Icon name="lock" size={11} color="#c9a47e" />
                  </View>
                ) : null}
                <View style={{ flex: 1 }} />
                {closed && hasNews ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: N.orange }} /> : null}
              </Pressable>
            ) : null}
            {closed
              ? null
              : s.nebulas.map((n) =>
                  n.kind === 'voice' ? (
                    <VoiceRow key={n.id} c={c} n={n} voice={c.voice.find((v) => v.nebulaId === n.id) ?? null} people={people} onOpen={onOpen} selected={selected === n.id} dense={dense} />
                  ) : (
                    <TextRow key={n.id} c={c} n={n} onOpen={onOpen} selected={selected === n.id} dense={dense} />
                  ),
                )}
          </View>
        )
      })}
    </View>
  )
}

/** 0.8.0: the lock badge with the role, for people who manage nebulas (RoleNebulas board). */
function LockBadge({ label }: { label: string }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 120, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: '#2b1f1a' }}>
      <Icon name="lock" size={10} color="#e3c39f" />
      <Text size={11} weight="bold" numberOfLines={1} style={{ color: '#e3c39f', flexShrink: 1 }}>
        {label}
      </Text>
    </View>
  )
}

function useHold(c: ConstellationDetail, n: Nebula, preview: () => React.ReactNode) {
  const ref = useRef<RNView>(null)
  const hold = async () => {
    const at = await measure(ref.current)
    if (at) void nebulaMenu(c, n, at, preview())
  }
  return { ref, hold }
}

/** The lifted copy of a nebula row in its menu. */
function Lifted({ n }: { n: Nebula }) {
  return (
    <View style={{ height: 52, paddingHorizontal: 14, borderRadius: 14, backgroundColor: N.raised, borderWidth: 1, borderColor: N.edge2, flexDirection: 'row', alignItems: 'center', gap: 10, boxShadow: '0 16px 40px rgba(0,0,0,0.6)' }}>
      {n.kind === 'voice' ? <SpeakerGlyph size={16} color={N.amber} /> : <StarGlyph size={16} color={N.amber} />}
      <Text size={16} weight="bold" numberOfLines={1} style={{ flex: 1 }}>
        {n.name}
      </Text>
      {n.mentionCount ? (
        <Text size={11} weight="bold" style={{ color: N.violetText }}>
          @{n.mentionCount}
        </Text>
      ) : n.unreadCount ? (
        <CountBadge count={n.unreadCount} ring={N.raised} />
      ) : null}
    </View>
  )
}

function TextRow({ c, n, onOpen, selected, dense }: { c: ConstellationDetail; n: Nebula; onOpen: (n: Nebula) => void; selected?: boolean; dense?: boolean }) {
  const { ref, hold } = useHold(c, n, () => <Lifted n={n} />)
  const unread = n.unreadCount > 0 || n.mentionCount > 0
  const quiet = isQuiet(n)
  const bright = unread && !quiet
  // Communities round 2: a live stage (board 3c)
  const live = n.kind === 'stage' ? (c.stages?.find((x) => x.nebulaId === n.id) ?? null) : null
  const label = `${n.name}${n.kind === 'stage' ? `, stage${live ? `, live, ${stageLine(live)}` : ''}` : ''}${n.mentionCount ? `, ${n.mentionCount} ${n.mentionCount === 1 ? 'mention' : 'mentions'} of you` : n.unreadCount ? `, ${n.unreadCount} new` : ''}${n.readOnly ? ', read only' : ''}${quiet ? ', muted' : ''}${n.visibility === 'roles' ? `, only ${gateLabel(c, n.roleIds)}` : ''}`
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Hold for notifications and pinning"
      accessibilityState={{ selected: !!selected }}
      onPress={() => onOpen(n)}
      onLongPress={() => void hold()}
      delayLongPress={350}
      style={({ pressed }) => ({
        height: live ? (dense ? 48 : 52) : dense ? 40 : 44,
        paddingHorizontal: dense ? 10 : 12,
        borderRadius: dense ? 10 : 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: selected ? N.raised : pressed ? N.card2 : bright && !dense ? N.card2 : 'transparent',
      })}
    >
      {n.kind === 'forum' ? (
        <Text size={dense ? 13 : 15} style={{ color: bright || selected ? N.amber : N.faint }}>
          💬
        </Text>
      ) : n.kind === 'stage' || n.kind === 'announcement' ? (
        <Megaphone size={dense ? 14 : 16} color={bright || selected || live ? N.amber : N.faint} />
      ) : (
        <StarGlyph size={dense ? 14 : 16} color={bright || selected ? N.amber : N.faint} />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text size={dense ? 14 : 15} weight={bright || selected ? 'bold' : 'regular'} numberOfLines={1} style={{ color: bright || selected ? N.ink : quiet ? N.faint : N.ink2 }}>
          {n.name}
        </Text>
        {live ? (
          <Text size={11} numberOfLines={1} style={{ color: '#c9b8ab' }}>
            {stageLine(live)}
          </Text>
        ) : null}
      </View>
      {live ? (
        <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 4, backgroundColor: '#c7372f' }}>
          <Text size={11} weight="bold" style={{ color: '#fff' }}>
            LIVE
          </Text>
        </View>
      ) : null}
      {n.mentionCount ? (
        <Text size={11} weight="bold" style={{ color: N.violetText }}>
          @{n.mentionCount}
        </Text>
      ) : n.unreadCount && !quiet ? (
        <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: N.orange, alignItems: 'center', justifyContent: 'center' }}>
          <Text size={11} weight="bold" style={{ color: N.orangeInk }}>
            {n.unreadCount > 99 ? '99+' : n.unreadCount}
          </Text>
        </View>
      ) : null}
      {quiet ? <Icon name="bellOff" size={14} color={N.faint} /> : null}
      {n.visibility === 'roles' ? <LockBadge label={gateLabel(c, n.roleIds)} /> : n.readOnly ? <Icon name="lock" size={14} color={N.faint} /> : null}
    </Pressable>
  )
}

function VoiceRow({ c, n, voice, people, onOpen, selected, dense }: { c: ConstellationDetail; n: Nebula; voice: VoiceNebulaState | null; people: Record<string, PublicUser>; onOpen: (n: Nebula) => void; selected?: boolean; dense?: boolean }) {
  const { ref, hold } = useHold(c, n, () => <Lifted n={n} />)
  const inIt = (voice?.userIds ?? []).map((id) => people[id] ?? c.members.find((m) => m.user.id === id)?.user).filter((p): p is PublicUser => !!p)
  const sharer = voice?.sharing[0] ? (people[voice.sharing[0]] ?? null) : null
  const line = sharer ? `${firstName(sharer.displayName, sharer.username)} is sharing ${voice!.sharing.length > 1 ? 'a screen' : 'their screen'}` : inIt.length ? voiceLine(inIt.slice(0, 3), n.name, inIt.length) : ''
  const label = `${n.name}, voice${inIt.length ? `, ${inIt.length} in voice` : ', nobody in it'}${voice?.live ? ', live' : ''}${n.visibility === 'roles' ? `, only ${gateLabel(c, n.roleIds)}` : ''}`
  const busy = inIt.length > 0
  // 0.7.5: who's talking (from inside the room), and stacked faces when it's busy
  const talking = useTalking(n.id)
  const mine = useCall((st) => st.voice?.nebulaId === n.id)
  const stacked = inIt.length > VOICE_LIST_MAX && !mine
  // Nov 28: a voice nebula paired with a Discord voice channel shows who's in it there.
  const discord = voice?.discord ? <DiscordVoice discord={voice.discord} indent={dense ? 24 : 26} /> : null
  if (!busy) {
    return (
      <View>
        <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: !!selected }}
        onPress={() => onOpen(n)}
        onLongPress={() => void hold()}
        delayLongPress={350}
        style={({ pressed }) => ({ height: dense ? 40 : 44, paddingHorizontal: dense ? 10 : 12, borderRadius: dense ? 10 : 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: selected ? N.raised : pressed ? N.card2 : 'transparent' })}
      >
        <SpeakerGlyph size={dense ? 14 : 16} color={N.faint} />
        <Text size={dense ? 14 : 15} numberOfLines={1} style={{ flex: 1, color: N.ink2 }}>
          {n.name}
        </Text>
        {n.visibility === 'roles' ? <LockBadge label={gateLabel(c, n.roleIds)} /> : null}
        </Pressable>
        {discord}
      </View>
    )
  }
  return (
    <View>
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${line}`}
      accessibilityState={{ selected: !!selected }}
      onPress={() => onOpen(n)}
      onLongPress={() => void hold()}
      delayLongPress={350}
      style={({ pressed }) => ({ paddingVertical: dense ? 8 : 10, paddingHorizontal: dense ? 10 : 12, borderRadius: dense ? 10 : 12, gap: 6, backgroundColor: selected ? N.raised : pressed ? N.card2 : 'transparent' })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <SpeakerGlyph size={dense ? 14 : 16} color={N.greenText} waves={2} />
        <Text size={dense ? 14 : 15} weight="medium" numberOfLines={1} style={{ flex: 1 }}>
          {n.name}
        </Text>
        {n.visibility === 'roles' ? <LockBadge label={gateLabel(c, n.roleIds)} /> : null}
        <InVoiceCount count={inIt.length} small={dense} />
        {voice?.live ? <Live small={dense} /> : null}
      </View>
      {dense ? (
        <View style={{ paddingLeft: 24, gap: 4 }}>
          {inIt.slice(0, 6).map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <TalkingFace user={p} size={20} talking={talking.has(p.id)} />
              <Text size={13} numberOfLines={1} style={{ color: talking.has(p.id) ? N.ink : N.ink2, flex: 1 }}>
                {p.displayName}
              </Text>
              {voice?.sharing.includes(p.id) ? <Live small /> : voice?.muted.includes(p.id) ? <Icon name="micOff" size={12} color={N.faint} /> : null}
            </View>
          ))}
          {inIt.length > 6 ? (
            <Text size={12} style={{ color: N.faint }}>
              and {inIt.length - 6} more
            </Text>
          ) : null}
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 26 }}>
          {stacked ? (
            <StackedFaces people={inIt} size={24} />
          ) : (
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {inIt.slice(0, 4).map((p) => (
                <TalkingFace key={p.id} user={p} size={24} talking={talking.has(p.id)} />
              ))}
            </View>
          )}
          <Text size={12} numberOfLines={1} style={{ color: N.muted, flex: 1 }}>
            {line}
          </Text>
        </View>
      )}
    </Pressable>
    {discord}
    </View>
  )
}
