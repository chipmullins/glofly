import { useCallback, useEffect, useState } from 'react'
import { Platform, Pressable, ScrollView, View, useWindowDimensions, type ViewStyle } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { LinearTransition } from 'react-native-reanimated'
import { listenLinkFrom, watchActionText, WATCH_SITE_NAMES, type ListenTrack, type PublicUser, type WatchState } from '@glofly/shared'
import { firstName } from '@/lib/format'
import { haptic } from '@/constellations/motion'
import { setPhonePref, usePhonePrefs } from '@/state/prefs'
import { BottomSheet, confirm } from '@/ui/dialogs'
import { Icon } from '@/ui/icons'
import { Button, Field, Switch, Text } from '@/ui/kit'
import type { Tile } from './controller'
import { setListenDucking } from './media'
import { addSong, changeQueue, controlWatch, stopWatching } from './watch'
import { SeekBar, SyncPill, useWatchInfo } from './WatchMode'
import { WatchView } from './WatchView'
import type { PlayerState } from './watchSync'

// Listen together on phones (board D_ListenPhone): the shared queue of YouTube and SoundCloud songs.
// The site's player stays in view (both sites ask for that), anyone can add, reorder, skip and
// remove, and the music steps back while someone talks.

const INK = '#F5EDE6'
const MUTED = '#B8A699'
const CARD = '#2A1C17'
const LINE = 'rgba(255,255,255,0.12)'
const ROW = 66
/** How much of the sound is left while someone talks */
const DUCKED = 30

/** Why a pasted link can't be used (null: it can). */
export function songLinkProblem(text: string): string | null {
  const link = text.trim() ? listenLinkFrom(text) : undefined
  if (link === null) return 'Paste a link to a song on YouTube or SoundCloud.'
  if (link === 'set') return "That's a playlist or a profile. Paste the link of one song."
  if (link === 'short') return "Open that link first, then paste the address of the song's page."
  return null
}

/** The link box and its button (the start sheet's Listen side, and Add a song). */
export function SongForm({ first, onDone }: { first: boolean; onDone: () => void }) {
  const [link, setLink] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const wrong = songLinkProblem(link)
  const go = async () => {
    if (busy || wrong || !link.trim()) return
    setBusy(true)
    const r = await addSong(link.trim())
    setBusy(false)
    if (r.ok) onDone()
    else setProblem(r.message)
  }
  return (
    <>
      <Field
        label={first ? 'First song' : 'Song link'}
        value={link}
        onChangeText={(t) => {
          setLink(t)
          setProblem(null)
        }}
        placeholder="A YouTube or SoundCloud link"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        maxLength={500}
        error={problem ?? wrong}
      />
      <Text tone="muted" size={13}>
        Spotify and Apple Music don’t let other apps play a song for a group, so those links don’t work here.
      </Text>
      <Button label={busy ? 'Adding…' : first ? 'Start listening' : 'Add to the queue'} disabled={!link.trim() || !!wrong} busy={busy} onPress={() => void go()} />
    </>
  )
}

export function AddSongSheet({ onClose }: { onClose: () => void }) {
  return (
    <BottomSheet onClose={onClose}>
      <View style={{ paddingHorizontal: 20, paddingBottom: 28, gap: 16 }}>
        <Text display size={24}>
          Add a song
        </Text>
        <SongForm first={false} onDone={onClose} />
      </View>
    </BottomSheet>
  )
}

/** True while someone talks, and for a moment after (people pause between words). */
function useSomeoneTalks(tiles: Tile[]): boolean {
  const now = tiles.some((t) => t.speaking && !t.micMuted)
  const [talking, setTalking] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setTalking(now), now ? 120 : 1200)
    return () => clearTimeout(t)
  }, [now])
  return talking
}

function Round({ icon, label, big, disabled, onPress }: { icon: string; label: string; big?: boolean; disabled?: boolean; onPress: () => void }) {
  const size = big ? 60 : 48
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: big ? '#F47A1F' : CARD, borderWidth: big ? 0 : 1, borderColor: LINE, opacity: disabled ? 0.4 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] })}
    >
      <Icon name={icon} size={big ? 24 : 20} color={big ? '#2A1406' : INK} fill={big ? '#2A1406' : undefined} />
    </Pressable>
  )
}

function Queue({ queue, nameOf }: { queue: ListenTrack[]; nameOf: (id: string) => string }) {
  const [drag, setDrag] = useState<{ id: string; from: number; dy: number } | null>(null)
  const target = (d: { from: number; dy: number }) => Math.max(0, Math.min(queue.length - 1, d.from + Math.round(d.dy / ROW)))
  const to = drag ? target(drag) : 0
  return (
    <View style={{ height: queue.length * ROW }}>
      {queue.map((t, i) => {
        const held = drag?.id === t.id
        // The others make room where the held one would land.
        const at = !drag || held ? i : i > drag.from && i <= to ? i - 1 : i < drag.from && i >= to ? i + 1 : i
        const pan = Gesture.Pan()
          .runOnJS(true)
          .activateAfterLongPress(220)
          .onStart(() => {
            haptic.light()
            setDrag({ id: t.id, from: i, dy: 0 })
          })
          .onUpdate((e) => setDrag({ id: t.id, from: i, dy: e.translationY }))
          .onEnd((e) => {
            const over = target({ from: i, dy: e.translationY })
            if (over !== i) changeQueue({ op: 'move', id: t.id, to: over })
          })
          .onFinalize(() => setDrag(null))
        return (
          <GestureDetector key={t.id} gesture={pan}>
            <Animated.View
              layout={held ? undefined : LinearTransition.duration(140)}
              style={{ position: 'absolute', left: 0, right: 0, top: held ? i * ROW + drag.dy : at * ROW, height: ROW - 8, zIndex: held ? 2 : 0, flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 10, borderRadius: 14, borderWidth: 1, borderColor: held ? '#F47A1F' : LINE, backgroundColor: held ? '#3A2618' : CARD }}
              accessible
              accessibilityLabel={`${t.title}, added by ${nameOf(t.addedBy)}, ${i + 1} of ${queue.length}`}
              accessibilityActions={[{ name: 'activate', label: 'Play now' }, { name: 'up', label: 'Move up' }, { name: 'down', label: 'Move down' }, { name: 'delete', label: 'Remove' }]}
              onAccessibilityAction={(e) => {
                const a = e.nativeEvent.actionName
                if (a === 'activate') changeQueue({ op: 'play', id: t.id })
                else if (a === 'delete') changeQueue({ op: 'remove', id: t.id })
                else if (a === 'up' && i > 0) changeQueue({ op: 'move', id: t.id, to: i - 1 })
                else if (a === 'down' && i < queue.length - 1) changeQueue({ op: 'move', id: t.id, to: i + 1 })
              }}
            >
              <Icon name="grip" size={18} color={MUTED} />
              <Pressable accessibilityRole="button" accessibilityLabel={`Play ${t.title} now`} onPress={() => changeQueue({ op: 'play', id: t.id })} style={{ flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', gap: 2 }}>
                <Text size={15} weight="bold" numberOfLines={1} style={{ color: INK }}>
                  {t.title}
                </Text>
                <Text size={12} numberOfLines={1} style={{ color: MUTED }}>
                  {nameOf(t.addedBy)} · {WATCH_SITE_NAMES[t.site]}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${t.title}`} onPress={() => changeQueue({ op: 'remove', id: t.id })} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="close" size={16} color={INK} />
              </Pressable>
            </Animated.View>
          </GestureDetector>
        )
      })}
    </View>
  )
}

const askStop = async () => {
  if (await confirm({ title: 'Stop the music?', message: 'It stops for everyone in the call, and the queue goes away.', confirmLabel: 'Stop the music', danger: true })) stopWatching()
}

export function ListenScreen({
  watch,
  meId,
  people,
  tiles,
  top,
  bottom,
  mode,
  onMinimize,
  onExpand,
}: {
  watch: WatchState
  meId: string
  people: (id: string) => PublicUser
  tiles: Tile[]
  top: number
  bottom: number
  /** big: the whole screen between the bars · mini: a small player over the call · embedded: in a voice nebula */
  mode: 'big' | 'mini' | 'embedded'
  onMinimize?: () => void
  onExpand?: () => void
}) {
  const { width } = useWindowDimensions()
  const [boxW, setBoxW] = useState(0)
  const [state, setState] = useState<PlayerState>({ status: 'catching', error: null, muted: false })
  const [unmute, setUnmute] = useState(0)
  const [adding, setAdding] = useState(false)
  const duck = usePhonePrefs((p) => p.listenDuck)
  const talking = useSomeoneTalks(tiles)
  const { position, duration } = useWatchInfo(watch)
  const nameOf = useCallback(
    (id: string) => {
      if (id === meId) return 'You'
      const p = people(id)
      return firstName(p.displayName, p.username)
    },
    [meId, people],
  )
  useEffect(() => {
    setListenDucking(duck)
  }, [duck])
  const queue = watch.listen?.queue ?? []
  const by = nameOf(watch.listen?.addedBy ?? '')
  const embedded = mode === 'embedded'
  const mini = mode === 'mini'
  const w = embedded ? boxW : mini ? 200 : width - 32
  const h = mini ? 113 : Math.max(200, Math.round((w * 9) / 16))

  const player: ViewStyle = mini
    ? { position: 'absolute', right: 12, top: top + 8, width: w, height: h, borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' }
    : { width: w, height: h, borderRadius: 16, overflow: 'hidden', backgroundColor: '#000' }

  const rest = mini ? null : (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 3 }}>
        <Text size={18} weight="bold" numberOfLines={2} style={{ color: INK }}>
          {watch.title}
        </Text>
        <Text size={13} numberOfLines={1} style={{ color: MUTED }}>
          {watch.channel ? `${watch.channel} · ` : ''}Added by {by === 'You' ? 'you' : by} · {WATCH_SITE_NAMES[watch.site ?? 'youtube']}
        </Text>
      </View>
      <SeekBar position={position} duration={duration} enabled onSeek={(to) => controlWatch('seek', to)} onRefused={() => {}} what="song" />
      <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 16 }}>
        <Round icon="skipBack" label="Start the song again for everyone" onPress={() => controlWatch('seek', 0)} />
        <Round big icon={watch.playing ? 'pause' : 'play'} label={watch.playing ? 'Pause for everyone' : 'Play for everyone'} onPress={() => controlWatch(watch.playing ? 'pause' : 'play')} />
        <Round icon="skipNext" label="Next song for everyone" disabled={state.status === 'ended' && !queue.length} onPress={() => changeQueue({ op: 'next' })} />
      </View>
      <Text size={12} style={{ color: MUTED, textAlign: 'center' }} accessibilityLiveRegion="polite">
        {watchActionText(watch, nameOf(watch.last?.userId ?? '')) ?? ' '}
      </Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Pressable accessibilityRole="button" onPress={() => setAdding(true)} style={({ pressed }) => ({ flex: 1, height: 50, borderRadius: 14, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F47A1F', opacity: pressed ? 0.85 : 1 })}>
          <Icon name="plus" size={18} color="#2A1406" />
          <Text size={15} weight="bold" style={{ color: '#2A1406' }}>
            Add a song
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Stop the music for everyone" onPress={() => void askStop()} style={({ pressed }) => ({ height: 50, paddingHorizontal: 18, borderRadius: 14, justifyContent: 'center', backgroundColor: CARD, borderWidth: 1, borderColor: LINE, opacity: pressed ? 0.8 : 1 })}>
          <Text size={15} weight="bold" style={{ color: INK }}>
            Stop
          </Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Text size={16} weight="bold" accessibilityRole="header" style={{ color: INK }}>
          Up next
        </Text>
        <Text size={12} style={{ color: MUTED }}>
          {queue.length > 1 ? 'Hold to reorder' : queue.length ? '1 song' : 'Nothing yet'}
        </Text>
      </View>
      {queue.length ? <Queue queue={queue} nameOf={nameOf} /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <Text size={15} weight="bold" style={{ color: INK, flex: 1 }}>
          Lower while people talk
        </Text>
        <Switch label="Lower the music while people talk" value={duck} onChange={(v) => void setPhonePref('listenDuck', v)} />
      </View>
    </View>
  )

  // One tree for big and small, with the player in the same place in it, so shrinking the music
  // doesn't reload the song.
  const body = (
    <>
      {mini ? null : (
        <View key="head" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
          <Text size={18} weight="bold" accessibilityRole="header" style={{ color: INK, flex: 1 }}>
            Listen together
          </Text>
          <SyncPill state={state} />
          {onMinimize ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Make the music small and see everyone" onPress={onMinimize} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="minimize" size={18} color={INK} />
            </Pressable>
          ) : null}
        </View>
      )}
      {w > 0 ? (
        <View key="player" style={player}>
          <WatchView watch={watch} style={{ width: w, height: h }} unmute={unmute} volume={duck && talking ? DUCKED : 100} onState={setState} />
          {state.error ? (
            <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', padding: 16, backgroundColor: '#2B1D4F' }}>
              <Text weight="bold" style={{ color: '#FFF', textAlign: 'center' }}>
                {state.error}
              </Text>
            </View>
          ) : state.muted && Platform.OS !== 'ios' ? (
            <Pressable accessibilityRole="button" onPress={() => setUnmute((n) => n + 1)} style={{ position: 'absolute', alignSelf: 'center', bottom: 10, paddingHorizontal: 14, height: 36, borderRadius: 18, justifyContent: 'center', backgroundColor: 'rgba(28,18,16,0.86)' }}>
              <Text size={13} weight="bold" style={{ color: '#FFF' }}>
                Turn on sound
              </Text>
            </Pressable>
          ) : null}
          {mini ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Open Listen together: ${watch.title}`} onPress={onExpand} style={{ position: 'absolute', inset: 0, alignItems: 'flex-end', padding: 4 }}>
              <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="fullscreen" size={14} color="#FFF" />
              </View>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {rest ? <View key="rest">{rest}</View> : null}
      {adding ? <AddSongSheet onClose={() => setAdding(false)} /> : null}
    </>
  )
  if (embedded)
    return (
      <View onLayout={(e) => setBoxW(Math.round(e.nativeEvent.layout.width))} style={{ gap: 12 }}>
        {body}
      </View>
    )
  return (
    <ScrollView
      style={{ position: 'absolute', left: 0, right: 0, top: mini ? 0 : top, bottom: mini ? 0 : bottom }}
      contentContainerStyle={mini ? { flex: 1 } : { paddingHorizontal: 16, paddingBottom: 24, gap: 12 }}
      // Small: only the player takes touches; the call under it works as usual.
      pointerEvents={mini ? 'box-none' : 'auto'}
      scrollEnabled={!mini}
    >
      {body}
    </ScrollView>
  )
}
