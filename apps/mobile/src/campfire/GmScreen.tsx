import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { router, useLocalSearchParams } from 'expo-router'
import * as DocumentPicker from 'expo-document-picker'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  BUILTIN_SOUNDS,
  CONDITIONS,
  crLabel,
  creditFor,
  encounterDifficulty,
  isFullCharacter,
  legendaryInfo,
  rulesOf,
  totalLevel,
  xpForCr,
  type Character,
  type DoorRequest,
  type SrdMonsterSummary,
  type TableState,
  type Token,
} from '@glofly/shared'
import { useSession } from '@/state/session'
import { ThemeOverride } from '@/ui/theme'
import { Avatar } from '@/ui/Avatar'
import { Switch, Text, webNoOutline } from '@/ui/kit'
import { Icon, type IconName } from '@/ui/icons'
import { confirm, inform } from '@/ui/dialogs'
import { haptic } from '@/constellations/motion'
import { campfireApi, fileSource, type CombatOp, type TablePeople } from './api'
import { patchTable, storeToken, useCampfire } from './store'
import { setActing, viewMiddle } from './roundB'
import { Bar, FireButton } from './ui'
import { barFraction, hpColor, initialOf, tokenColors, tokenName, useFire } from './lib'

// Running the game from a phone (boards D_PhoneGm and D_PhoneSounds): the fight (turn order, damage,
// conditions, locked doors), the table (scenes, pause, people) and monsters; and the sound board with
// the campaign's music. Everything goes through the same routes as on a computer.

type Run = (what: string, p: Promise<{ ok: true; data: unknown } | { ok: false; message: string }>) => Promise<boolean>
/** One request at a time per button, with its error in words. */
function useRun(): { busy: string | null; run: Run } {
  const [busy, setBusy] = useState<string | null>(null)
  const run = useCallback<Run>(async (what, p) => {
    setBusy(what)
    const r = await p
    setBusy(null)
    if (!r.ok) void inform("Couldn't do that", r.message)
    return r.ok
  }, [])
  return { busy, run }
}

function Screen({ title, sub, right, tabs, tab, onTab, children, foot }: { title: string; sub: string; right?: ReactNode; tabs: readonly (readonly [string, string])[]; tab: string; onTab: (t: string) => void; children: ReactNode; foot?: ReactNode }) {
  const fire = useFire()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ flex: 1, backgroundColor: fire.bg, paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 12 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to the table" onPress={() => router.back()} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: fire.card, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="chevronLeft" size={20} color={fire.ink} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: 'Outfit_700Bold', fontSize: 19, color: fire.ink }}>
            {title}
          </Text>
          <Text size={12} numberOfLines={1} style={{ color: fire.muted }}>
            {sub}
          </Text>
        </View>
        {right}
      </View>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', marginHorizontal: 16, padding: 4, borderRadius: 14, backgroundColor: fire.panel, borderWidth: 1, borderColor: fire.line }}>
        {tabs.map(([id, label]) => (
          <Pressable
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === id }}
            onPress={() => {
              haptic.select()
              onTab(id)
            }}
            style={{ flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: tab === id ? fire.amberSoft : 'transparent' }}
          >
            <Text size={14} weight="bold" style={{ color: tab === id ? fire.amber : fire.muted }}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: foot ? 24 : insets.bottom + 24, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
        {children}
      </ScrollView>
      {foot ? <View style={{ flexDirection: 'row', gap: 8, padding: 16, paddingTop: 12, paddingBottom: insets.bottom + 14, backgroundColor: fire.panel }}>{foot}</View> : null}
    </View>
  )
}

function Box({ title, hint, hot, children }: { title?: string; hint?: string; hot?: boolean; children: ReactNode }) {
  const fire = useFire()
  return (
    <View style={{ padding: 16, borderRadius: 18, gap: 10, backgroundColor: hot ? fire.amberSoft : fire.card, borderWidth: hot ? 1 : 0, borderColor: fire.amberLine }}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text accessibilityRole="header" style={{ flex: 1, fontFamily: 'Outfit_700Bold', fontSize: 16, color: fire.ink }}>
            {title}
          </Text>
          {hint ? (
            <Text size={12} style={{ color: fire.muted, flexShrink: 1 }}>
              {hint}
            </Text>
          ) : null}
        </View>
      ) : null}
      {children}
    </View>
  )
}

const Muted = ({ children }: { children: ReactNode }) => {
  const fire = useFire()
  return (
    <Text size={13} style={{ color: fire.muted, lineHeight: 19 }}>
      {children}
    </Text>
  )
}

function Input({ value, onChange, label, placeholder, numeric, width }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; numeric?: boolean; width?: number }) {
  const fire = useFire()
  return (
    <TextInput
      value={value}
      onChangeText={onChange}
      accessibilityLabel={label}
      placeholder={placeholder}
      placeholderTextColor={fire.muted}
      keyboardType={numeric ? 'number-pad' : 'default'}
      selectTextOnFocus={numeric}
      autoCorrect={false}
      maxLength={numeric ? 4 : 120}
      style={[{ flex: width ? undefined : 1, width, height: 46, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: fire.line, backgroundColor: fire.panel, color: fire.ink, fontSize: 16, fontFamily: numeric ? 'Outfit_700Bold' : 'DMSans_400Regular' }, webNoOutline]}
    />
  )
}

// ───────────── The GM screen ─────────────

export function GmScreen() {
  const { campaign } = useLocalSearchParams<{ campaign: string }>()
  return (
    <ThemeOverride mode="night">
      <Gm id={String(campaign ?? '')} />
    </ThemeOverride>
  )
}

function Gm({ id }: { id: string }) {
  const fire = useFire()
  const table = useCampfire((s) => s.tables[id])
  const [tab, setTab] = useState('fight')
  const { busy, run } = useRun()
  if (!table || table.myRole !== 'gm')
    return (
      <View style={{ flex: 1, backgroundColor: fire.bg, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32 }}>
        <Text style={{ color: fire.ink, textAlign: 'center' }}>{table ? 'Only the game master has this screen.' : 'Open the table first.'}</Text>
        <FireButton label="Back" onPress={() => router.back()} />
      </View>
    )
  const combat = table.combat
  const op = async (body: CombatOp): Promise<boolean> => {
    const p = campfireApi.combat(id, body)
    const ok = await run(body.op, p)
    const r = await p
    if (r.ok) patchTable(id, () => ({ combat: r.data.combat }))
    return ok
  }
  const paused = !!table.campaign.live?.paused
  return (
    <Screen
      title="GM screen"
      sub={`${table.campaign.name}${combat ? ` · Round ${combat.round}` : ''}`}
      right={combat && !combat.rolling ? <FireButton label="Next turn" kind="amber" height={44} size={14} busy={busy === 'next'} onPress={() => void op({ op: 'next' })} /> : null}
      tabs={[
        ['fight', 'Fight'],
        ['table', 'Table'],
        ['monsters', 'Monsters'],
      ]}
      tab={tab}
      onTab={setTab}
      foot={
        <>
          <FireButton label={paused ? 'Resume' : 'Pause the table'} icon={paused ? 'play' : 'pause'} style={{ flex: 1 }} busy={busy === 'pause'} onPress={() => void run('pause', campfireApi.pause(id, !paused))} />
          {combat ? (
            <FireButton
              label="End the fight"
              kind="primary"
              style={{ flex: 1 }}
              busy={busy === 'end'}
              onPress={async () => {
                if (await confirm({ title: 'End the fight?', message: 'The turn order goes away. Creatures and their hit points stay as they are.', confirmLabel: 'End the fight' })) void op({ op: 'end' })
              }}
            />
          ) : (
            <FireButton
              label="Start a fight"
              kind="primary"
              style={{ flex: 1 }}
              busy={busy === 'start' || busy === 'rollAll'}
              onPress={async () => {
                haptic.medium()
                if (await op({ op: 'start' })) await op({ op: 'rollAll' })
              }}
            />
          )}
        </>
      }
    >
      {tab === 'fight' ? <Fight id={id} table={table} op={op} busy={busy} /> : tab === 'table' ? <TableTab id={id} table={table} /> : <Monsters id={id} table={table} />}
    </Screen>
  )
}

function DoorBox({ table, r }: { table: TableState; r: DoorRequest }) {
  const fire = useFire()
  const [dc, setDc] = useState('15')
  const { busy, run } = useRun()
  const who = tokenName(table.tokens.find((t) => t.id === r.tokenId))
  const works = r.total !== null && r.dc !== null && r.total >= r.dc
  const open = () => void run('open', campfireApi.door(r.sceneId, r.wallId, 'open'))
  return (
    <Box hot>
      <Text size={12} weight="bold" style={{ color: fire.amber }}>
        Locked door
      </Text>
      <Text size={15} weight="bold" style={{ color: fire.ink }}>
        {who} wants to {r.kind === 'pick' ? 'pick the lock' : 'force the door'}
      </Text>
      {r.dc === null ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text size={13} weight="bold" style={{ color: fire.muted }}>
            DC
          </Text>
          <Input value={dc} onChange={(v) => setDc(v.replace(/\D/g, ''))} label="How hard it is (DC)" numeric width={70} />
          <FireButton label="Let them roll" kind="primary" style={{ flex: 1 }} busy={busy === 'dc'} disabled={!Number(dc) || Number(dc) > 40} onPress={() => void run('dc', campfireApi.requestDc(r.id, Number(dc)))} />
          <FireButton label="Dismiss" size={13} busy={busy === 'no'} onPress={() => void run('no', campfireApi.dismissRequest(r.id))} />
        </View>
      ) : (
        <>
          <Muted>{r.total === null ? `DC ${r.dc}. Waiting for their roll…` : `Rolled ${r.total} against DC ${r.dc}: ${works ? 'it works.' : "it doesn't."}`}</Muted>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <FireButton label="Open the door" kind={works ? 'primary' : 'card'} style={{ flex: 1 }} busy={busy === 'open'} onPress={open} />
            <FireButton label="Dismiss" busy={busy === 'no'} onPress={() => void run('no', campfireApi.dismissRequest(r.id))} />
          </View>
        </>
      )}
    </Box>
  )
}

const hpText = (t: Token | undefined): string | null => {
  const b = t?.bars[0]
  return b && b.value !== null && b.max !== null ? `${b.value}/${b.max}` : null
}

function Fight({ id, table, op, busy }: { id: string; table: TableState; op: (b: CombatOp) => Promise<boolean>; busy: string | null }) {
  const fire = useFire()
  const combat = table.combat
  const [picked, setPicked] = useState<string | null>(null)
  // No fight: everyone on the map, so hit points and conditions are still a tap away.
  const rows = combat
    ? combat.entries.map((e) => ({ id: e.tokenId, name: e.name, entry: e }))
    : table.tokens.filter((t) => t.layer !== 'map').map((t) => ({ id: t.id, name: tokenName(t), entry: undefined }))
  const chosen = table.tokens.find((t) => t.id === (picked ?? combat?.current ?? ''))
  const left = (speed: number, moved: number, dashed: boolean) => Math.max(0, speed * (dashed ? 2 : 1) - moved)
  return (
    <>
      {(table.requests ?? []).map((r) => (
        <DoorBox key={r.id} table={table} r={r} />
      ))}
      {combat?.rolling ? (
        <Box hot>
          <Text size={15} weight="bold" style={{ color: fire.ink }}>
            Waiting for initiative
          </Text>
          <Muted>
            {combat.entries
              .filter((e) => e.player && e.init === null)
              .map((e) => e.name)
              .join(', ')}
          </Muted>
          <FireButton label="Roll for the rest" busy={busy === 'rollAll'} onPress={() => void op({ op: 'rollAll', rest: true })} />
        </Box>
      ) : null}
      <Box title={combat ? 'Turn order' : 'On this map'} hint="Tap a creature for its actions">
        {!rows.length ? <Muted>Nobody’s on this map yet.</Muted> : null}
        {rows.map(({ id: tid, name, entry }) => {
          const t = table.tokens.find((x) => x.id === tid)
          const ch = t?.characterId ? table.characters.find((c) => c.id === t.characterId) : undefined
          const colors = t ? tokenColors(t, table.characters) : { ring: fire.red, fill: '#5C1F1A', party: false }
          const active = combat?.current === tid
          const on = chosen?.id === tid
          const speed = ch && isFullCharacter(ch) ? ch.sheet.speed : 30
          const line = [
            active && entry ? `Its turn · ${left(speed, entry.moved ?? 0, !!entry.dashed)} ft left` : '',
            t?.layer === 'gm' || entry?.hidden ? 'Hidden from players' : '',
            entry?.reacted ? 'reaction used' : '',
            t?.light ? 'carrying a light' : '',
            t?.conditions.length ? t.conditions.join(', ') : '',
          ]
            .filter(Boolean)
            .join(' · ')
          const pic = t?.imageFileId ?? ch?.portraitFileId ?? null
          return (
            <Pressable
              key={tid}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${entry?.init !== undefined ? `${entry.init ?? 'No'} initiative, ` : ''}${name}${line ? `, ${line}` : ''}${hpText(t) ? `, ${hpText(t)} hit points` : ''}`}
              onPress={() => {
                haptic.select()
                setPicked(tid)
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 58, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: on ? fire.amber : active ? fire.amberLine : fire.line, backgroundColor: active ? fire.amberSoft : fire.panel }}
            >
              {entry ? <Text style={{ width: 24, textAlign: 'right', fontFamily: 'Outfit_700Bold', fontSize: 15, color: active ? fire.amber : fire.muted }}>{entry.init ?? '–'}</Text> : null}
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.fill, borderWidth: 2, borderColor: active ? fire.green : colors.ring, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                {pic ? <Image source={fileSource(pic)} style={{ width: '100%', height: '100%' }} /> : <Text style={{ fontFamily: 'Outfit_700Bold', fontSize: 14, color: '#fff' }}>{initialOf(name)}</Text>}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <Text size={15} weight="bold" numberOfLines={1} style={{ color: fire.ink }}>
                  {name}
                </Text>
                {line ? (
                  <Text size={12} numberOfLines={2} style={{ color: fire.muted }}>
                    {line}
                  </Text>
                ) : null}
                {barFraction(t?.bars[0]) !== null && t?.bars[0]?.max ? <Bar fraction={barFraction(t.bars[0])!} color={hpColor(fire, t.bars[0].value ?? 0, t.bars[0].max)} height={4} /> : null}
              </View>
              {hpText(t) ? <Text style={{ fontFamily: 'Outfit_700Bold', fontSize: 15, color: fire.ink }}>{hpText(t)}</Text> : null}
            </Pressable>
          )
        })}
      </Box>
      {chosen ? <CreatureActions key={chosen.id} id={id} table={table} token={chosen} op={op} /> : null}
    </>
  )
}

/** What the game master does to a creature: damage, healing, conditions, hiding, locking, its stats. */
function CreatureActions({ id, table, token, op }: { id: string; table: TableState; token: Token; op: (b: CombatOp) => Promise<boolean> }) {
  const fire = useFire()
  const { busy, run } = useRun()
  const [mode, setMode] = useState<'damage' | 'heal' | 'condition' | 'runs' | null>(null)
  const [amount, setAmount] = useState('5')
  const ch = token.characterId ? table.characters.find((c) => c.id === token.characterId) : undefined
  const full = ch && isFullCharacter(ch) ? (ch as Character) : null
  const entry = table.combat?.entries.find((e) => e.tokenId === token.id)
  const legend = entry && full ? legendaryInfo(full.sheet.monster) : null
  const hidden = token.layer === 'gm'
  const patch = async (what: string, change: Parameters<typeof campfireApi.patchToken>[1]) => {
    haptic.light()
    const p = campfireApi.patchToken(token.id, change)
    await run(what, p)
    const r = await p
    if (r.ok) storeToken(id, r.data)
  }
  const apply = async () => {
    const n = Math.round(Number(amount))
    if (!n) return
    haptic.medium()
    if (await run('hp', mode === 'heal' ? campfireApi.healToken(token.id, n) : campfireApi.damageToken(token.id, n))) setMode(null)
  }
  const tile = (label: string, icon: IconName | undefined, onPress: () => void, opts: { on?: boolean; busy?: boolean; off?: boolean } = {}) => (
    <FireButton key={label} label={label} icon={icon} size={13} kind={opts.on ? 'amber' : 'card'} busy={opts.busy} disabled={opts.off} height={48} style={{ flexGrow: 1, flexBasis: '30%', paddingHorizontal: 8 }} onPress={onPress} />
  )
  const conditions = [...CONDITIONS.map((c) => c.id as string), 'defeated']
  return (
    <Box title={tokenName(token)}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {tile('Damage', undefined, () => setMode(mode === 'damage' ? null : 'damage'), { on: mode === 'damage' })}
        {tile('Heal', undefined, () => setMode(mode === 'heal' ? null : 'heal'), { on: mode === 'heal' })}
        {tile('Condition', undefined, () => setMode(mode === 'condition' ? null : 'condition'), { on: mode === 'condition' || token.conditions.length > 0 })}
        {tile(hidden ? 'Show' : 'Hide', hidden ? 'eye' : 'eyeOff', () => void patch('hide', { layer: hidden ? 'tokens' : 'gm' }), { busy: busy === 'hide', on: hidden })}
        {tile(token.locked ? 'Unlock' : 'Lock', 'lock', () => void patch('lock', { locked: !token.locked }), { busy: busy === 'lock', on: token.locked })}
        {tile('Stats', 'scroll', () => router.push({ pathname: '/campfire/character/[id]', params: { id: ch!.id, campaign: id } }), { off: !ch })}
        {full ? tile('Attack', 'target', () => (setActing(id, token.id), router.back())) : null}
        {ch?.kind === 'npc' ? tile('Run by', 'friends', () => setMode(mode === 'runs' ? null : 'runs'), { on: mode === 'runs' || !!ch.ownerId }) : null}
        {entry && !table.combat?.rolling ? tile(entry.reacted ? 'Reaction used' : 'Reaction', undefined, () => void op({ op: 'reaction', tokenId: token.id, used: !entry.reacted }), { on: !entry.reacted }) : null}
      </View>
      {mode === 'damage' || mode === 'heal' ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {[1, 5, 10, 20].map((n) => (
              <FireButton key={n} label={String(n)} size={14} height={44} kind={amount === String(n) ? 'amber' : 'card'} style={{ flex: 1, paddingHorizontal: 0 }} onPress={() => setAmount(String(n))} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Input value={amount} onChange={(v) => setAmount(v.replace(/\D/g, ''))} label={mode === 'heal' ? 'Hit points to heal' : 'Damage to apply'} numeric width={80} />
            <FireButton label={mode === 'heal' ? `Heal ${amount || 0}` : `Apply ${amount || 0} damage`} kind="primary" style={{ flex: 1 }} disabled={!Number(amount)} busy={busy === 'hp'} onPress={() => void apply()} />
          </View>
        </View>
      ) : null}
      {mode === 'condition' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {conditions.map((c) => {
            const on = token.conditions.includes(c)
            return (
              <Pressable
                key={c}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={c}
                onPress={() => void patch('cond', { conditions: on ? token.conditions.filter((x) => x !== c) : [...token.conditions, c] })}
                style={{ minHeight: 40, paddingHorizontal: 12, borderRadius: 20, justifyContent: 'center', borderWidth: 1, borderColor: on ? fire.amber : fire.line, backgroundColor: on ? fire.amberSoft : fire.panel }}
              >
                <Text size={13} weight="bold" style={{ color: on ? fire.amber : fire.ink, textTransform: 'capitalize' }}>
                  {c}
                </Text>
              </Pressable>
            )
          })}
        </View>
      ) : null}
      {mode === 'runs' && ch ? (
        <View style={{ gap: 6 }}>
          {[{ userId: null as string | null, name: 'Game master' }, ...table.members.filter((m) => m.role === 'player').map((m) => ({ userId: m.userId as string | null, name: m.user?.displayName ?? 'Someone' }))].map((p) => (
            <FireButton
              key={p.userId ?? 'gm'}
              label={p.name}
              kind={(ch.ownerId ?? null) === p.userId ? 'amber' : 'card'}
              busy={busy === `run${p.userId}`}
              onPress={async () => {
                const call = campfireApi.handOver(id, token.id, p.userId)
                if (!(await run(`run${p.userId}`, call))) return
                const r = await call
                if (r.ok) storeToken(id, r.data)
                setMode(null)
              }}
            />
          ))}
          <Muted>Whoever runs it moves it, attacks with it and sees its stat block.</Muted>
        </View>
      ) : null}
      {legend && entry ? (
        <View style={{ gap: 8 }}>
          <Text size={13} weight="bold" style={{ color: fire.amber }}>
            Legendary actions: {legend.perRound - (entry.legendaryUsed ?? 0)} of {legend.perRound} left
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {legend.options.map((o) => (
              <FireButton key={o.name} label={`${o.name}${o.cost > 1 ? ` (${o.cost})` : ''}`} size={13} height={44} disabled={(entry.legendaryUsed ?? 0) + o.cost > legend.perRound} onPress={() => void op({ op: 'legendary', tokenId: token.id, cost: o.cost })} />
            ))}
          </View>
        </View>
      ) : null}
      {table.combat ? (
        entry ? (
          <FireButton label="Take out of the turn order" kind="quiet" size={13} height={44} onPress={() => void op({ op: 'remove', tokenId: token.id })} />
        ) : (
          <FireButton label="Add to the fight" size={13} height={44} onPress={async () => (await op({ op: 'add', tokenIds: [token.id] })) && void op({ op: 'roll', tokenId: token.id })} />
        )
      ) : null}
    </Box>
  )
}

function TableTab({ id, table }: { id: string; table: TableState }) {
  const fire = useFire()
  const meId = useSession((s) => s.user?.id ?? '')
  const { busy, run } = useRun()
  const [people, setPeople] = useState<TablePeople | null>(null)
  const load = useCallback(async () => {
    const r = await campfireApi.people(id)
    if (r.ok) setPeople(r.data)
  }, [id])
  useEffect(() => void load(), [load, table.members, table.present])
  const spot = table.campaign.live?.spotlight ?? null
  const remove = async (userId: string, name: string, removed: boolean) => {
    if (removed && !(await confirm({ title: `Remove ${name}?`, message: 'They can’t open this table until you let them back in. Their character is kept.', confirmLabel: 'Remove', danger: true }))) return
    if (await run(`rm${userId}`, campfireApi.removePerson(id, userId, removed))) void load()
  }
  return (
    <>
      <Box title="Scenes" hint="Tap to take everyone there">
        {table.scenes.map((s) => (
          <FireButton
            key={s.id}
            label={s.name}
            kind={s.id === table.campaign.activeSceneId ? 'amber' : 'card'}
            a11y={s.id === table.campaign.activeSceneId ? `${s.name}, everyone is here` : `Take everyone to ${s.name}`}
            busy={busy === s.id}
            disabled={s.id === table.campaign.activeSceneId}
            onPress={() => void run(s.id, campfireApi.goToScene(id, s.id))}
          />
        ))}
        {!table.scenes.length ? <Muted>Make the first scene on a computer.</Muted> : null}
      </Box>
      <Box>
        <Pressable accessible={false} onPress={() => void run('lock', campfireApi.settings(id, { tokensLocked: !table.campaign.settings.tokensLocked }))} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
          <View style={{ flex: 1 }}>
            <Text size={15} weight="bold" style={{ color: fire.ink }}>
              Lock all tokens
            </Text>
            <Muted>Players can’t move until you unlock them.</Muted>
          </View>
          <Switch value={!!table.campaign.settings.tokensLocked} onChange={(v) => void run('lock', campfireApi.settings(id, { tokensLocked: v }))} label="Lock all tokens" />
        </Pressable>
      </Box>
      <Box title="People at this table">
        {!people ? <ActivityIndicator color={fire.muted} /> : null}
        {people?.people.map((p) => (
          <View key={p.user.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 }}>
            <View style={{ borderRadius: 22, borderWidth: 2, borderColor: p.here ? fire.green : 'transparent' }}>
              <Avatar user={p.user} size={36} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text size={15} weight="bold" numberOfLines={1} style={{ color: fire.ink }}>
                {p.user.displayName}
                {p.user.id === meId ? ' (you)' : ''}
              </Text>
              <Text size={12} numberOfLines={1} style={{ color: fire.muted }}>
                {[p.role === 'gm' ? 'Game master' : '', p.characters.length ? `Playing ${p.characters.join(' and ')}` : '', p.here ? '' : 'away'].filter(Boolean).join(' · ') || 'No character yet'}
              </Text>
            </View>
            {p.role === 'player' && p.here ? <FireButton label="Spotlight" size={12} height={44} kind={spot === p.user.id ? 'amber' : 'card'} style={{ paddingHorizontal: 10 }} busy={busy === `sp${p.user.id}`} onPress={() => void run(`sp${p.user.id}`, campfireApi.spotlight(id, spot === p.user.id ? null : p.user.id))} /> : null}
            {p.removable ? <FireButton label="Remove" size={12} height={44} style={{ paddingHorizontal: 10 }} busy={busy === `rm${p.user.id}`} onPress={() => void remove(p.user.id, p.user.displayName, true)} /> : null}
          </View>
        ))}
        {people?.removed.length ? (
          <Text size={12} weight="bold" style={{ color: fire.amber, marginTop: 6 }}>
            Removed
          </Text>
        ) : null}
        {people?.removed.map((p) => (
          <View key={p.user.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 }}>
            <Avatar user={p.user} size={36} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text size={15} weight="bold" numberOfLines={1} style={{ color: fire.ink }}>
                {p.user.displayName}
              </Text>
              <Text size={12} numberOfLines={2} style={{ color: fire.muted }}>
                {`Removed ${new Date(p.removedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}${p.removedBy ? ` by ${p.removedBy}` : ''}${p.characters.length ? ` · ${p.characters.join(' and ')} is kept` : ''}`}
              </Text>
            </View>
            <FireButton label="Let back in" kind="primary" size={13} height={44} busy={busy === `rm${p.user.id}`} onPress={() => void remove(p.user.id, p.user.displayName, false)} />
          </View>
        ))}
      </Box>
    </>
  )
}

function Monsters({ id, table }: { id: string; table: TableState }) {
  const fire = useFire()
  const { busy, run } = useRun()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<SrdMonsterSummary[]>([])
  const [brew, setBrew] = useState<{ id: string; name: string; cr: number; type: string }[]>([])
  const [hidden, setHidden] = useState(true)
  const [placed, setPlaced] = useState<string | null>(null)
  const rules = rulesOf(table.campaign.settings)
  useEffect(() => {
    let on = true
    const t = setTimeout(async () => {
      // (The same list summons use: the campaign's own monsters come with it.)
      const r = await campfireApi.creatures(id, q.trim())
      if (!on || !r.ok) return
      setFound(q.trim() ? r.data.monsters.slice(0, 30) : [])
      setBrew(r.data.homebrew.slice(0, 20))
    }, 250)
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [q, id])
  const fight = useMemo(() => {
    const levels = table.characters.filter((c) => c.kind === 'pc' && isFullCharacter(c)).map((c) => Math.max(1, totalLevel((c as Character).sheet)))
    const xp = table.tokens.flatMap((t) => {
      const c = t.layer === 'map' ? undefined : table.characters.find((x) => x.id === t.characterId && x.kind === 'npc' && !x.ownerId)
      const m = c && isFullCharacter(c) ? c.sheet.monster : null
      return m ? [m.xp || xpForCr(m.cr)] : []
    })
    return { ...encounterDifficulty(levels.length ? levels : [1], xp), n: xp.length }
  }, [table.characters, table.tokens])
  const place = async (key: string, name: string, what: { srdMonster: string } | { homebrewId: string }) => {
    const scene = table.scene
    if (!scene) return void inform('No map yet', 'Make a scene on a computer first.')
    const g = scene.grid.size
    const [mx, my] = viewMiddle(id) ?? [scene.widthPx / 2, scene.heightPx / 2]
    // The free square nearest the middle of the map on this phone.
    const taken = new Set(table.tokens.map((t) => `${Math.round(t.x / g)}:${Math.round(t.y / g)}`))
    const [cx, cy] = [Math.max(0, Math.min(Math.floor(scene.widthPx / g) - 1, Math.floor(mx / g))), Math.max(0, Math.min(Math.floor(scene.heightPx / g) - 1, Math.floor(my / g)))]
    let at = [cx, cy]
    search: for (let r = 0; r < 12; r++)
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || cx + dx < 0 || cy + dy < 0 || taken.has(`${cx + dx}:${cy + dy}`)) continue
          at = [cx + dx, cy + dy]
          break search
        }
    haptic.medium()
    const p = campfireApi.placeToken(scene.id, { x: at[0] * g + (scene.grid.offsetX % g), y: at[1] * g + (scene.grid.offsetY % g), layer: hidden ? 'gm' : 'tokens', ...what })
    if (!(await run(key, p))) return
    const r = await p
    if (r.ok) storeToken(id, r.data)
    setPlaced(`${name} is on the map${hidden ? ', hidden from players' : ''}.`)
  }
  const line = (key: string, name: string, sub: string, what: { srdMonster: string } | { homebrewId: string }) => (
    <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text size={15} weight="bold" numberOfLines={1} style={{ color: fire.ink }}>
          {name}
        </Text>
        <Text size={12} numberOfLines={1} style={{ color: fire.muted }}>
          {sub}
        </Text>
      </View>
      <FireButton label="Place" a11y={`Place ${name}${hidden ? ', hidden' : ''}`} size={13} height={44} busy={busy === key} onPress={() => void place(key, name, what)} />
    </View>
  )
  const top = fight.thresholds[fight.thresholds.length - 1].xp
  return (
    <>
      <Box title={fight.label === 'Nothing yet' ? 'No monsters on this map' : `${fight.label} difficulty`} hint={fight.n ? `${fight.xp.toLocaleString()} XP` : undefined}>
        <Bar fraction={top ? fight.xp / top : 0} color={fight.label === 'Low' ? fire.green : fight.label === 'Moderate' ? fire.yellow : fire.red} height={8} />
        <Muted>{fight.thresholds.map((t) => `${t.label} ${t.xp.toLocaleString()}`).join(' · ')}</Muted>
      </Box>
      <Box title="Add a monster">
        <View style={{ flexDirection: 'row' }}>
          <Input value={q} onChange={setQ} label="Find a monster" placeholder="goblin, ogre, wolf…" />
        </View>
        <Pressable accessible={false} onPress={() => setHidden(!hidden)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
          <Text size={14} style={{ flex: 1, color: fire.ink }}>
            Place hidden from players
          </Text>
          <Switch value={hidden} onChange={setHidden} label="Place hidden from players" />
        </Pressable>
        {placed ? (
          <Text size={13} accessibilityLiveRegion="polite" style={{ color: fire.green }}>
            {placed}
          </Text>
        ) : null}
        {brew.map((m) => line(m.id, m.name, `CR ${crLabel(m.cr)} · ${m.type || 'homebrew'} · homebrew`, { homebrewId: m.id }))}
        {found.map((m) => line(m.slug, m.name, `CR ${crLabel(m.cr)} · ${m.type}`, { srdMonster: m.slug }))}
        {q.trim() && !found.length && !brew.length ? <Muted>Nothing by that name.</Muted> : null}
        <Text size={11} style={{ color: fire.muted }}>
          {creditFor(rules)}
        </Text>
      </Box>
    </>
  )
}

// ───────────── Music and sounds ─────────────

export function SoundsScreen() {
  const { campaign } = useLocalSearchParams<{ campaign: string }>()
  return (
    <ThemeOverride mode="night">
      <Sounds id={String(campaign ?? '')} />
    </ThemeOverride>
  )
}

type Pad = { key: string; name: string; own?: string; play: { builtin: string } | { soundId: string } }

function Sounds({ id }: { id: string }) {
  const fire = useFire()
  const table = useCampfire((s) => s.tables[id])
  const [tab, setTab] = useState('sounds')
  const [own, setOwn] = useState<{ id: string; name: string }[]>([])
  const [volume, setVolume] = useState(0.7)
  const [last, setLast] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const { busy, run } = useRun()
  const load = useCallback(async () => {
    const r = await campfireApi.sounds(id)
    if (r.ok) setOwn(r.data.sounds)
  }, [id])
  useEffect(() => void load(), [load])
  if (!table || table.myRole !== 'gm') return <Screen title="Music and sounds" sub="Only the game master has the sound board" tabs={[]} tab="" onTab={() => undefined}>{null}</Screen>
  const music = table.music
  const track = music ? table.tracks.find((t) => t.id === music.trackId) : undefined
  const op = (body: Parameters<typeof campfireApi.music>[1], key: string = body.op) => void run(key, campfireApi.music(id, body))
  const pads: Pad[] = [...BUILTIN_SOUNDS.map((s) => ({ key: s.id, name: s.name, play: { builtin: s.id } })), ...own.map((s) => ({ key: s.id, name: s.name, own: s.id, play: { soundId: s.id } }))]
  const add = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/*'] })
    const a = r.canceled ? undefined : r.assets[0]
    if (!a) return
    setAdding(true)
    const up = await campfireApi.uploadFile(id, 'audio', { uri: a.uri, name: a.name, type: a.mimeType ?? 'audio/mpeg' } as Parameters<typeof campfireApi.uploadFile>[2])
    const saved = up.ok ? await campfireApi.addSound(id, up.data.id, a.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Sound') : up
    setAdding(false)
    if (!saved.ok) void inform("Couldn't add that sound", saved.message)
    else void load()
  }
  return (
    <Screen
      title="Music and sounds"
      sub="Everyone at the table hears these"
      tabs={[
        ['sounds', 'Sounds'],
        ['music', 'Music'],
      ]}
      tab={tab}
      onTab={setTab}
    >
      <Box>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Icon name="music" size={22} color={music?.playing ? fire.amber : fire.muted} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text size={16} weight="bold" numberOfLines={1} style={{ color: fire.ink }}>
              {track?.title ?? 'No music playing'}
            </Text>
            <Text size={12} style={{ color: fire.muted }}>
              {track && music ? `${music.playing ? 'Playing' : 'Paused'}${music.loop ? ' · loops' : ''}` : 'Pick a track in Music.'}
            </Text>
          </View>
          {track && music ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={music.playing ? 'Pause the music' : 'Play the music'}
              onPress={() => op({ op: music.playing ? 'pause' : 'play' }, 'toggle')}
              style={{ width: 46, height: 46, borderRadius: 14, borderWidth: 1, borderColor: fire.line, alignItems: 'center', justifyContent: 'center' }}
            >
              {busy === 'toggle' ? <ActivityIndicator color={fire.ink} /> : <Icon name={music.playing ? 'pause' : 'play'} size={20} color={fire.ink} />}
            </Pressable>
          ) : null}
        </View>
      </Box>
      {tab === 'sounds' ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {pads.map((p) => {
              const on = last === p.key
              return (
                <Pressable
                  key={p.key}
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${p.name} for everyone${p.own ? '. Hold to delete it' : ''}`}
                  onPress={() => {
                    haptic.medium()
                    setLast(p.key)
                    void run(p.key, campfireApi.playSound(id, { ...p.play, volume }))
                  }}
                  onLongPress={
                    p.own
                      ? async () => {
                          if (await confirm({ title: `Delete ${p.name}?`, confirmLabel: 'Delete', danger: true })) if (await run('del', campfireApi.removeSound(p.own!))) void load()
                        }
                      : undefined
                  }
                  style={({ pressed }) => ({ flexGrow: 1, flexBasis: '30%', maxWidth: '34%', minHeight: 96, padding: 10, borderRadius: 16, gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? fire.amberSoft : fire.card, borderWidth: 2, borderColor: on ? fire.amber : 'transparent', opacity: pressed ? 0.8 : 1 })}
                >
                  <Icon name="speaker" size={18} color={fire.amber} />
                  <Text size={14} weight="bold" numberOfLines={2} style={{ color: fire.ink, textAlign: 'center' }}>
                    {p.name}
                  </Text>
                  <Text size={12} style={{ color: fire.muted }}>
                    {p.own ? 'yours' : 'built in'}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          <VolumeBox value={volume} onChange={setVolume} />
          <FireButton label="Add a sound (up to 15 seconds)" icon="plus" busy={adding} onPress={() => void add()} />
          <Muted>MP3, Ogg, M4A or WAV. Hold one of yours to delete it.</Muted>
        </>
      ) : (
        <>
          {table.tracks.map((t) => {
            const on = music?.trackId === t.id
            return (
              <Pressable
                key={t.id}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Play ${t.title}${on ? ', on now' : ''}`}
                onPress={() => op({ op: 'play', trackId: t.id }, t.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: on ? fire.amber : fire.line, backgroundColor: on ? fire.amberSoft : fire.card }}
              >
                {busy === t.id ? <ActivityIndicator color={fire.amber} /> : <Icon name={on && music?.playing ? 'music' : 'play'} size={18} color={on ? fire.amber : fire.ink} />}
                <Text size={15} weight="bold" numberOfLines={1} style={{ flex: 1, color: fire.ink }}>
                  {t.title}
                </Text>
                {t.durationSec ? <Text size={12} style={{ color: fire.muted }}>{`${Math.floor(t.durationSec / 60)}:${String(t.durationSec % 60).padStart(2, '0')}`}</Text> : null}
              </Pressable>
            )
          })}
          {!table.tracks.length ? <Muted>Add music to this campaign on a computer (the Music tab); play it from here.</Muted> : null}
          {music ? (
            <>
              <VolumeBox value={music.volume} onChange={(v) => op({ op: 'seek', volume: v }, 'vol')} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <FireButton label={music.loop ? 'Looping' : 'Plays once'} kind={music.loop ? 'amber' : 'card'} style={{ flex: 1 }} onPress={() => op({ op: 'seek', loop: !music.loop }, 'loop')} />
                <FireButton label="Stop the music" style={{ flex: 1 }} busy={busy === 'stop'} onPress={() => op({ op: 'stop' })} />
              </View>
            </>
          ) : null}
        </>
      )}
    </Screen>
  )
}

function VolumeBox({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const fire = useFire()
  const [w, setW] = useState(1)
  const at = (x: number) => onChange(Math.round(Math.max(0, Math.min(1, x / w)) * 20) / 20)
  return (
    <Box>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ flex: 1 }}>
          <Text size={16} weight="bold" style={{ color: fire.ink }}>
            Volume for everyone
          </Text>
          <Muted>Each person can still turn it down for themselves</Muted>
        </View>
        <Text style={{ fontFamily: 'Outfit_700Bold', fontSize: 17, color: fire.amber }}>{Math.round(value * 100)}%</Text>
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Volume for everyone"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => onChange(Math.max(0, Math.min(1, value + (e.nativeEvent.actionName === 'increment' ? 0.1 : -0.1))))}
        onLayout={(e) => setW(Math.max(1, e.nativeEvent.layout.width))}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderRelease={(e) => at(e.nativeEvent.locationX)}
        style={{ height: 44, justifyContent: 'center' }}
      >
        <View pointerEvents="none" style={{ height: 10, borderRadius: 5, backgroundColor: fire.track, overflow: 'hidden' }}>
          <View style={{ width: `${Math.round(value * 100)}%`, height: '100%', backgroundColor: fire.accent, borderRadius: 5 }} />
        </View>
      </View>
    </Box>
  )
}
