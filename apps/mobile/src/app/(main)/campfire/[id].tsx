import { useEffect, useState } from 'react'
import { checkRange, type ArmedAttack, type SheetAttack, type Token } from '@glofly/shared'
import { BackHandler, Platform, Pressable, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useSession } from '@/state/session'
import { useWide } from '@/lib/layout'
import { allowRotation, lockPortrait } from '@/lib/orientation'
import { Avatar } from '@/ui/Avatar'
import { Text } from '@/ui/kit'
import { Icon } from '@/ui/icons'
import { ThemeOverride } from '@/ui/theme'
import { campfireApi } from '@/campfire/api'
import { forgetTable, loadTable, useCampfire } from '@/campfire/store'
import { CampfireMap } from '@/campfire/Map'
import { TableSheet } from '@/campfire/Board'
import { HandoutsPanel, MusicPanel, PendingBox, RollsPanel, TurnOrderPanel, type PanelName } from '@/campfire/Panels'
import { FireButton, MapButton, RollToast } from '@/campfire/ui'
import { useTableMusic } from '@/campfire/music'
import { myCharacter, myToken, useFire } from '@/campfire/lib'
import { PhoneTour, useTourOnce } from '@/campfire/PhoneTour'
import { PausedCover, TableCards } from '@/campfire/BoardB'
import { DoorCard } from '@/campfire/Vision'
import { StrikeCard, actingAs, myCreatures } from '@/campfire/Companions'
import { setActing, useActing } from '@/campfire/roundB'
import { startAttack, type Adv } from '@/campfire/actions'
import { inform } from '@/ui/dialogs'

// Campfire's table on a phone: the map on top, your turn, HP,
// actions and dice in the sheet below it. Turn order, rolls, handouts and music are behind the
// buttons on the map. While it's open the phone tells the server it's at the table (every 30 s).

export default function CampfireTable() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <ThemeOverride mode="night">
      <Table id={String(id)} />
    </ThemeOverride>
  )
}

function Table({ id }: { id: string }) {
  const fire = useFire()
  const insets = useSafeAreaInsets()
  const wide = useWide()
  const meId = useSession((s) => s.user?.id ?? '')
  const table = useCampfire((s) => s.tables[id])
  const error = useCampfire((s) => s.errors[id])
  const handouts = table?.handouts.length ?? 0
  const [panel, setPanel] = useState<PanelName | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  // An attack picked in the sheet waits here for a tap on its target.
  const [armed, setArmed] = useState<ArmedAttack | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [sheetH, setSheetH] = useState(0)
  const [seenHandouts, setSeenHandouts] = useState<number | null>(null)
  const music = useTableMusic(id, table)
  const [touring, setTouring] = useTourOnce(table?.myRole === 'gm')

  useEffect(() => {
    void loadTable(id)
    void campfireApi.presence(id)
    const t = setInterval(() => void campfireApi.presence(id), 30_000)
    return () => {
      clearInterval(t)
      void campfireApi.presence(id, true)
      forgetTable(id)
    }
  }, [id])

  useEffect(() => {
    allowRotation()
    return () => lockPortrait()
  }, [])

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/chats'))
  useEffect(() => {
    if (Platform.OS === 'web') return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (armed) setArmed(null)
      else if (panel) setPanel(null)
      else leave()
      return true
    })
    return () => sub.remove()
  }, [panel, armed])

  // Paused (players): the sheet folds down so the map's message and cards have room.
  const pausedNow = !!table?.campaign.live?.paused && table?.myRole !== 'gm'
  useEffect(() => {
    if (pausedNow) setCollapsed(true)
  }, [pausedNow])

  // A target that left the map (or went into fog) is let go; so is an attack whose token left.
  useEffect(() => {
    if (target && table && !table.tokens.some((t) => t.id === target)) setTarget(null)
    if (armed && table && !table.tokens.some((t) => t.id === armed.attackerId)) setArmed(null)
  }, [table, target, armed])
  const acting = useActing((s) => s.by[id])
  // My familiar's turn: its actions come up by themselves (and my character's on theirs).
  const turnOf = table?.combat?.current ?? null
  useEffect(() => {
    const t = useCampfire.getState().tables[id]
    if (turnOf && t && t.myRole !== 'gm' && myCreatures(t, meId).some((k) => k.id === turnOf)) setActing(id, turnOf)
  }, [turnOf, id, meId])
  const [doorId, setDoorId] = useState<string | null>(null)
  // New handouts get a dot on their button until the panel is opened.
  useEffect(() => {
    if (table && seenHandouts === null) setSeenHandouts(table.handouts.length)
  }, [table, seenHandouts])

  if (!table) {
    return (
      <View style={{ flex: 1, backgroundColor: fire.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}>
        {error ? (
          <>
            <Text size={16} style={{ color: fire.ink, textAlign: 'center' }}>
              {error}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <FireButton label="Back" onPress={leave} />
              <FireButton label="Try again" kind="primary" onPress={() => void loadTable(id)} />
            </View>
          </>
        ) : (
          <Text size={15} style={{ color: fire.muted }}>
            Lighting the campfire…
          </Text>
        )}
      </View>
    )
  }

  const main = myCharacter(table, meId)
  const { character, token } = actingAs(table, meId, acting, { character: main, token: myToken(table, meId) })
  const gm = table.myRole === 'gm'
  const sub = [table.combat ? `Round ${table.combat.round}` : null, gm ? (character ? `Acting as ${character.name}` : 'Game master') : main ? `Playing as ${main.name}` : 'Player'].filter(Boolean).join(' · ')
  const people = table.present.map((uid) => table.members.find((m) => m.userId === uid)?.user).filter((u): u is NonNullable<typeof u> => !!u)
  const newHandouts = seenHandouts !== null && handouts > seenHandouts ? handouts - seenHandouts : 0
  const pending = gm ? table.pending[0] : undefined
  const grid = table.scene?.grid ?? { size: 70, feet: 5 }
  const say = (title: string, text: string) => void inform(title, text)

  const attack = async (a: SheetAttack, adv: Adv) => {
    if (!character) return
    const picked = target ? (table.tokens.find((t) => t.id === target) ?? null) : null
    setArmed(await startAttack(id, character, a, token, picked, grid, say, adv))
  }
  // A tap on the map: with an attack waiting, it picks what to attack (in range only).
  const tapToken = (tokenId: string | null) => {
    if (armed && tokenId && tokenId !== armed.attackerId) {
      const attacker = table.tokens.find((t) => t.id === armed.attackerId)
      const victim: Token | undefined = table.tokens.find((t) => t.id === tokenId)
      if (!attacker || !victim) return setArmed(null)
      const c = checkRange(armed.reach, attacker, victim, grid, armed.name)
      if (!c.ok) return say('Out of range', c.why.replace(/^Out of range: /, ''))
      setArmed(null)
      setTarget(tokenId)
      void armed.fire(victim, c.dis)
      return
    }
    if (armed && !tokenId) return
    setTarget(tokenId)
  }

  const sheet = (
    <TableSheet
      campaignId={id}
      table={table}
      character={character}
      main={main}
      token={token}
      targetId={target}
      armed={armed}
      onAttack={attack}
      onArm={setArmed}
      onCancelAttack={() => setArmed(null)}
      collapsed={collapsed && !wide}
      onToggle={() => setCollapsed((c) => !c)}
      onOpenPanel={setPanel}
      bottomPad={wide ? 0 : insets.bottom}
    />
  )

  return (
    <View style={{ flex: 1, backgroundColor: fire.bg, paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 12 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to the call"
          onPress={leave}
          style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: fire.card, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="chevronLeft" size={20} color={fire.ink} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: 'Outfit_700Bold', fontSize: 17, color: fire.ink }}>
            {table.campaign.name}
          </Text>
          <Text size={12} numberOfLines={1} style={{ color: fire.muted }}>
            {sub}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 4 }} accessible accessibilityLabel={`At the table: ${people.map((p) => p.displayName).join(', ') || 'just you'}`}>
          {people.slice(0, 4).map((p) => (
            <View key={p.id} style={{ borderRadius: 16, borderWidth: 2, borderColor: fire.green }}>
              <Avatar user={p} size={26} />
            </View>
          ))}
          {people.length > 4 ? (
            <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: fire.card, alignItems: 'center', justifyContent: 'center' }}>
              <Text size={11} weight="bold" style={{ color: fire.muted }}>
                +{people.length - 4}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', gap: wide ? 12 : 0, paddingHorizontal: 12, paddingBottom: wide ? insets.bottom + 12 : 0 }}>
        <View style={{ flex: 1 }}>
          <CampfireMap campaignId={id} table={table} meId={meId} targetId={target} onTarget={tapToken} onDoor={setDoorId} aim={armed} bottomInset={wide ? 0 : Math.max(0, sheetH - 12)} rightInset={64} />
          <View pointerEvents="box-none" style={{ position: 'absolute', left: 10, right: 64, top: 10, gap: 8 }}>
            {pending ? <PendingBox table={table} pending={pending} /> : null}
            <RollToast campaignId={id} table={table} meId={meId} />
          </View>
          <PausedCover table={table} bottomInset={wide ? 0 : Math.max(0, sheetH - 12)} />
          <View pointerEvents="box-none" style={{ position: 'absolute', zIndex: 10, left: 10, right: 10, bottom: (wide ? 0 : Math.max(0, sheetH - 12)) + 10, gap: 8 }}>
            <StrikeCard campaignId={id} table={table} />
            {doorId ? <DoorCard table={table} wallId={doorId} meId={meId} onClose={() => setDoorId(null)} /> : <TableCards campaignId={id} table={table} meId={meId} />}
          </View>
          <View style={{ position: 'absolute', right: 10, top: 10, gap: 8 }}>
            {gm ? <MapButton icon="sliders" label="GM screen" badge={table.requests?.length || undefined} onPress={() => router.push({ pathname: '/campfire/gm', params: { campaign: id } })} /> : null}
            <MapButton icon="order" label="Turn order" lit={!!table.combat} onPress={() => setPanel('order')} />
            <MapButton icon="dice" label="Rolls" onPress={() => setPanel('rolls')} />
            <MapButton
              icon="scroll"
              label="Handouts"
              badge={newHandouts || undefined}
              onPress={() => {
                setSeenHandouts(handouts)
                setPanel('handouts')
              }}
            />
            <MapButton icon="music" label={music.track ? `Music: ${music.track.title}` : 'Music'} lit={music.playing} onPress={() => setPanel('music')} />
            <MapButton icon="campfire" label="Campaign hub" onPress={() => router.push({ pathname: '/campfire/hub', params: { campaign: id } })} />
          </View>
        </View>
        {wide ? (
          <View style={{ width: 380, justifyContent: 'flex-end' }}>
            <View style={{ borderRadius: 26, overflow: 'hidden' }}>{sheet}</View>
          </View>
        ) : null}
      </View>
      {wide ? null : (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }} onLayout={(e) => setSheetH(e.nativeEvent.layout.height)}>
          {sheet}
        </View>
      )}

      {panel === 'order' ? <TurnOrderPanel table={table} meId={meId} onClose={() => setPanel(null)} /> : null}
      {panel === 'rolls' ? <RollsPanel campaignId={id} table={table} meId={meId} onClose={() => setPanel(null)} /> : null}
      {panel === 'handouts' ? <HandoutsPanel campaignId={id} table={table} onClose={() => setPanel(null)} /> : null}
      {touring && !panel ? <PhoneTour gm={gm} onDone={() => setTouring(false)} /> : null}
      {panel === 'music' ? <MusicPanel music={{ title: music.track?.title ?? null, playing: music.playing, loading: music.loading }}
          onClose={() => setPanel(null)}
          onSounds={
            gm
              ? () => {
                  setPanel(null)
                  router.push({ pathname: '/campfire/sounds', params: { campaign: id } })
                }
              : undefined
          }
        /> : null}
    </View>
  )
}
