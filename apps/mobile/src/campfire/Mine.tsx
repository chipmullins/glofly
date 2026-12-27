import { useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { Image } from 'expo-image'
import type { MyCampaign, WaitingSeat } from '@glofly/shared'
import { onLive } from '@/api/realtime'
import { useSession } from '@/state/session'
import { useDockSpace } from '@/ui/Dock'
import { Icon } from '@/ui/icons'
import { Button, Spinner, Text } from '@/ui/kit'
import { useTheme } from '@/ui/theme'
import { campfireApi, fileSource } from './api'
import { useFire } from './lib'
import { openTable, startSession } from './session'
import { FireButton } from './ui'

// Friends → Campfire: every campaign I run or play in, in a constellation or just with my party.

export const until = (iso: string): string => {
  const ms = new Date(iso).getTime() - Date.now()
  if (ms <= 0) return 'now'
  const min = Math.round(ms / 60_000)
  if (min < 60) return `in ${Math.max(1, min)} min`
  const days = Math.round((new Date(iso).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
  return days === 0 ? `in ${Math.round(min / 60)} hr` : days === 1 ? 'tomorrow' : `in ${days} days`
}
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const played = (c: MyCampaign) => (c.sessionsPlayed ? `${c.sessionsPlayed} session${c.sessionsPlayed === 1 ? '' : 's'} played` : 'Not started yet')
const whereOf = (c: MyCampaign) => (c.place.kind === 'nebula' ? `${c.place.name} · ${c.place.nebulaName}` : c.place.name === c.name ? 'Just the party' : c.place.name)

function Art({ c }: { c: MyCampaign }) {
  const hue = [...c.id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 360, 7)
  const fill = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 } as const
  return (
    <>
      {c.bannerFileId ? (
        <Image source={fileSource(c.bannerFileId)} style={fill} contentFit="cover" cachePolicy="disk" />
      ) : (
        <View style={{ ...fill, backgroundColor: `hsl(${hue}, 32%, 20%)`, experimental_backgroundImage: `linear-gradient(200deg, hsl(${hue}, 34%, 34%), hsl(${hue}, 32%, 14%))` } as object} />
      )}
      <View style={{ ...fill, experimental_backgroundImage: 'linear-gradient(180deg, rgba(20,15,13,0.05), rgba(20,15,13,0.9))' } as object} />
    </>
  )
}

function Pill({ text, hot }: { text: string; hot?: boolean }) {
  const fire = useFire()
  return (
    <View style={{ paddingHorizontal: 10, height: 24, borderRadius: 12, justifyContent: 'center', backgroundColor: hot ? fire.accent : 'rgba(0,0,0,0.6)' }}>
      <Text size={12} weight="bold" style={{ color: hot ? fire.accentInk : fire.amber }}>
        {text}
      </Text>
    </View>
  )
}

export function MyCampaigns() {
  const { c: theme } = useTheme()
  const fire = useFire()
  const dockSpace = useDockSpace()
  const restricted = useSession((s) => s.user?.restricted === true)
  const [list, setList] = useState<MyCampaign[] | null>(null)
  const [waiting, setWaiting] = useState<WaitingSeat[]>([])
  const [error, setError] = useState<string | null>(null)
  const [pulling, setPulling] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await campfireApi.mine()
    if (!r.ok) return setError(r.message)
    setError(null)
    setList(r.data.campaigns)
    setWaiting(r.data.waiting)
  }, [])
  // Fresh each time it's looked at, and when something happens at one of my tables.
  useFocusEffect(useCallback(() => void load(), [load]))
  const later = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    const off = onLive((event) => {
      if (!/^campfire:(joined|opened|closed|hub|state|removed)$/.test(event)) return
      if (later.current) clearTimeout(later.current)
      later.current = setTimeout(() => void load(), 400)
    })
    return () => {
      off()
      if (later.current) clearTimeout(later.current)
    }
  }, [load])

  const start = async (c: MyCampaign) => {
    setBusy(c.id)
    await startSession(c)
    setBusy(null)
  }
  const invite = (c: MyCampaign) => router.push({ pathname: '/campfire/invite', params: { id: c.id, name: c.name } })
  const next =
    list?.find((c) => c.openInCallId) ??
    [...(list ?? [])].filter((c) => c.nextSession).sort((a, b) => a.nextSession!.startsAt.localeCompare(b.nextSession!.startsAt))[0] ??
    list?.[0]
  const rest = list?.filter((c) => c !== next) ?? []

  return (
    <ScrollView
      contentContainerStyle={{ padding: 16, paddingBottom: dockSpace + 16, gap: 12 }}
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={theme.muted}
          onRefresh={() => {
            setPulling(true)
            void load().finally(() => setPulling(false))
          }}
        />
      }
    >
      {error ? (
        <View style={{ gap: 10 }}>
          <Text tone="muted">{error}</Text>
          <Button label="Try again" kind="secondary" onPress={() => void load()} />
        </View>
      ) : null}
      {!list && !error ? (
        <View style={{ padding: 40, alignItems: 'center' }}>
          <Spinner />
        </View>
      ) : null}
      {waiting.map((w) => (
        <View key={w.campaignId} style={{ padding: 14, borderRadius: 14, backgroundColor: theme.surface }}>
          <Text weight="bold">Your seat at {w.name} is saved</Text>
          <Text size={13} tone="muted">
            {w.placeName} lets people in one by one, so you’re waiting for a yes.
          </Text>
        </View>
      ))}
      {list && !list.length ? (
        <View style={{ alignItems: 'center', gap: 12, paddingVertical: 36, paddingHorizontal: 16 }}>
          <View style={{ width: 76, height: 76, borderRadius: 26, backgroundColor: fire.amberSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="campfire" size={38} color={fire.amber} />
          </View>
          <Text display size={22} style={{ textAlign: 'center' }}>
            Light your first campfire
          </Text>
          <Text tone="muted" style={{ textAlign: 'center', lineHeight: 21 }}>
            Maps, character sheets, dice and voice in one place. You don’t need a constellation, just friends to play with.
          </Text>
          {restricted ? null : <Button label="Start a campaign" onPress={() => router.push('/campfire/new')} />}
        </View>
      ) : null}
      {next ? (
        <View style={{ borderRadius: 20, overflow: 'hidden', backgroundColor: fire.panel, borderWidth: 1, borderColor: fire.amberLine }}>
          <View style={{ height: 150, justifyContent: 'space-between', padding: 14 }}>
            <Art c={next} />
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {next.openInCallId ? <Pill hot text="Lit now" /> : next.nextSession ? <Pill hot text={until(next.nextSession.startsAt)} /> : null}
              <Pill text={next.myRole === 'gm' ? 'You run this' : 'You play'} />
            </View>
            <Text accessibilityRole="header" numberOfLines={2} style={{ fontFamily: 'Outfit_700Bold', fontSize: 25, lineHeight: 29, color: fire.ink }}>
              {next.name}
            </Text>
          </View>
          <View style={{ padding: 14, gap: 12 }}>
            <View style={{ gap: 3 }}>
              <Text size={14} style={{ color: fire.ink }}>
                {next.nextSession ? `${when(next.nextSession.startsAt)} · ${next.nextSession.yes} going${next.nextSession.maybe ? `, ${next.nextSession.maybe} maybe` : ''}` : played(next)}
              </Text>
              <Text size={12} style={{ color: fire.muted }}>
                {whereOf(next)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {next.myRole === 'gm' && !restricted ? <FireButton label="Invite" icon="addPerson" style={{ flexGrow: 1 }} a11y={`Invite players to ${next.name}`} onPress={() => invite(next)} /> : null}
              <FireButton label={next.myRole === 'gm' ? 'Prep alone' : 'Open'} style={{ flexGrow: 1 }} a11y={next.myRole === 'gm' ? `Prep alone, ${next.name}` : `Open ${next.name}`} onPress={() => openTable(next.id)} />
              {next.myRole === 'gm' || next.openInCallId ? (
                <FireButton label={next.openInCallId ? 'Join in' : 'Start session'} kind="primary" icon="campfire" busy={busy === next.id} style={{ flexGrow: 2 }} onPress={() => void start(next)} />
              ) : null}
            </View>
          </View>
        </View>
      ) : null}
      {rest.map((c) => (
        <Pressable
          key={c.id}
          accessibilityRole="button"
          accessibilityLabel={`${c.name}, ${c.myRole === 'gm' ? 'you run this' : 'you play'}`}
          onPress={() => openTable(c.id)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 16, backgroundColor: fire.panel, borderWidth: 1, borderColor: fire.line, opacity: pressed ? 0.85 : 1 })}
        >
          <View style={{ width: 62, height: 62, borderRadius: 12, overflow: 'hidden' }}>
            <Art c={c} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text numberOfLines={1} style={{ fontFamily: 'Outfit_700Bold', fontSize: 16, color: fire.ink }}>
              {c.name}
            </Text>
            <Text size={12} numberOfLines={1} style={{ color: fire.muted }}>
              {whereOf(c)}
            </Text>
            <Text size={12} numberOfLines={1} style={{ color: c.openInCallId ? fire.amber : fire.ink }}>
              {c.openInCallId ? 'Lit now' : c.nextSession ? `${when(c.nextSession.startsAt)}` : c.myRole === 'gm' ? `You run this · ${played(c).toLowerCase()}` : c.myCharacter ? `You’re ${c.myCharacter.name}` : 'No character yet'}
            </Text>
          </View>
          {c.openInCallId ? (
            <FireButton label="Join in" kind="primary" size={13} busy={busy === c.id} a11y={`Join ${c.name}`} onPress={() => void start(c)} />
          ) : c.myRole === 'gm' && !restricted ? (
            <FireButton label="Invite" size={13} a11y={`Invite players to ${c.name}`} onPress={() => invite(c)} />
          ) : (
            <Icon name="chevronRight" size={18} color={fire.muted} />
          )}
        </Pressable>
      ))}
    </ScrollView>
  )
}
