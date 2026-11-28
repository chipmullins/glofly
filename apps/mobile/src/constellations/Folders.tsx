import { useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { FOLDER_COLORS, railItems, railOrder, type ConstellationCard, type ConstellationFolder, type RailItem } from '@glofly/shared'
import { cx } from '@/api/constellations'
import { cxSay, refreshCards, saveFolders, useCx } from '@/state/constellations'
import { BottomSheet, chooseFrom } from '@/ui/dialogs'
import { Icon } from '@/ui/icons'
import { Text } from '@/ui/kit'
import { ConstellationIcon, N, NightButton, hexA } from './ui'
import { haptic } from './motion'

// 0.12.0 (sidebar canvas boards 2, 2b) on phones: the Constellations tab shows the same order
// and folders as the desktop rail (saved to the account). A folder card shows up to four mini
// icons and adds up their news; tap opens it (its constellations in a tinted panel). Long-press a
// folder: Rename, Folder color, Mark all as read, Mute folder, Ungroup. Long-press a constellation:
// Move, Add to a folder / New folder with…, Take out of the folder, Arrange by dragging. Arrange:
// long-press a row and drag; drop between rows to move it, on a row to make a folder or join one.

export type Item = RailItem<ConstellationCard>
const newId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Saves a new arrangement: its order and its folders (shows at once). */
export async function commitRail(next: Item[]): Promise<void> {
  const ids = railOrder(next)
  const byId = new Map(useCx.getState().cards.map((c) => [c.id, c]))
  useCx.setState({ cards: ids.map((id) => byId.get(id)).filter((c): c is ConstellationCard => !!c) })
  void saveFolders(next.flatMap((i) => (i.kind === 'folder' ? [{ ...i.folder, ids: i.cards.map((c) => c.id) }] : [])))
  const r = await cx.order(ids)
  if (!r.ok) cxSay(r.message)
  void refreshCards()
}

/** The arrangement without one constellation (a folder left with one turns back into it). */
function without(items: Item[], id: string): Item[] {
  const out: Item[] = []
  for (const i of items) {
    if (i.kind === 'one') {
      if (i.card.id !== id) out.push(i)
      continue
    }
    const left = i.cards.filter((c) => c.id !== id)
    if (left.length >= 2) out.push({ ...i, cards: left })
    else out.push(...left.map((c) => ({ kind: 'one' as const, card: c })))
  }
  return out
}

const sameItem = (a: Item, b: Item) =>
  a.kind === 'one' ? b.kind === 'one' && b.card.id === a.card.id : b.kind === 'folder' && b.folder.id === a.folder.id

/** Moves item `from` to `to` (reorder), or drops it onto `to` (make a folder / join one). */
export function moveItem(items: Item[], from: number, to: number, onto: boolean): Item[] {
  const moving = items[from]
  const anchor = items[to]
  if (!moving || !anchor || from === to) return items
  if (onto && moving.kind === 'one') {
    const next = without(items, moving.card.id)
    const at = next.findIndex((i) => sameItem(i, anchor))
    if (at < 0) return items
    const into = next[at]
    next[at] =
      into.kind === 'folder'
        ? { ...into, cards: [...into.cards, moving.card] }
        : { kind: 'folder', folder: { id: newId(), name: '', color: FOLDER_COLORS[0], ids: [] }, cards: [into.card, moving.card] }
    return next
  }
  const next = items.filter((_, k) => k !== from)
  next.splice(to, 0, moving)
  return next
}

export function useRail(): Item[] {
  const cards = useCx((s) => s.cards)
  const folders = useCx((s) => s.folders)
  return railItems(cards, folders)
}

/** Long-press on a constellation: the folder choices (the caller adds Open, Move up/down…). */
export async function folderChoices(card: ConstellationCard, items: Item[], pick: string | null, onArrange: () => void): Promise<boolean> {
  const inFolder = items.find((i) => i.kind === 'folder' && i.cards.some((c) => c.id === card.id))
  if (pick === 'arrange') {
    onArrange()
    return true
  }
  if (pick === 'out' && inFolder) {
    const next = without(items, card.id)
    const at = next.findIndex((i) => i.kind === 'folder' && inFolder.kind === 'folder' && i.folder.id === inFolder.folder.id)
    next.splice(at < 0 ? next.length : at + 1, 0, { kind: 'one', card })
    await commitRail(next)
    return true
  }
  if (pick === 'folder') {
    const others = items.filter((i) => !(i.kind === 'one' && i.card.id === card.id) && !(i.kind === 'folder' && i.cards.some((c) => c.id === card.id)))
    const choice = await chooseFrom(
      others.map((i, k) => ({
        key: String(k),
        label: i.kind === 'folder' ? `Folder: ${i.folder.name || i.cards.map((c) => c.name).join(', ')}` : `New folder with ${i.card.name}`,
        icon: i.kind === 'folder' ? ('folder' as const) : ('plus' as const),
      })),
      `Put ${card.name} in…`,
    )
    if (choice === null) return true
    const target = others[Number(choice)]
    const base = without(items, card.id)
    const to = base.findIndex((i) => sameItem(i, target))
    const from = base.length
    haptic.medium()
    await commitRail(moveItem([...base, { kind: 'one', card }], from, to, true))
    return true
  }
  return false
}

export function folderMenuItems(card: ConstellationCard, items: Item[]) {
  const inFolder = items.some((i) => i.kind === 'folder' && i.cards.some((c) => c.id === card.id))
  return [
    inFolder
      ? { key: 'out', label: 'Take out of the folder', icon: 'folder' as const }
      : { key: 'folder', label: 'Add to a folder…', icon: 'folder' as const },
    { key: 'arrange', label: 'Arrange by dragging…', icon: 'grip' as const },
  ]
}

/** A closed or open folder on the Constellations tab. */
export function FolderCard({
  item,
  onOpenCard,
  renderCard,
}: {
  item: Extract<Item, { kind: 'folder' }>
  onOpenCard: (id: string) => void
  renderCard: (card: ConstellationCard) => React.ReactNode
}) {
  const f = item.folder
  const folders = useCx((s) => s.folders)
  const [renaming, setRenaming] = useState(false)
  const news = item.cards.reduce((n, c) => n + (c.mentionCount || c.unreadCount), 0)
  const mentions = item.cards.some((c) => c.mentionCount > 0)
  const name = f.name || item.cards.map((c) => c.name).join(', ')
  const patch = (p: Partial<ConstellationFolder>) => void saveFolders(folders.map((x) => (x.id === f.id ? { ...x, ...p } : x)))

  async function menu() {
    haptic.medium()
    const allMuted = item.cards.every((c) => c.muted)
    const pick = await chooseFrom(
      [
        { key: 'rename', label: 'Rename folder', icon: 'pencil' },
        { key: 'color', label: 'Folder color', icon: 'palette' },
        { key: 'read', label: 'Mark all as read', icon: 'checkDouble' },
        { key: 'mute', label: allMuted ? 'Unmute folder' : 'Mute folder', icon: allMuted ? 'bell' : 'bellOff' },
        { key: 'ungroup', label: 'Ungroup', icon: 'folder', detail: 'Keeps the constellations' },
      ],
      name,
    )
    if (pick === 'rename') setRenaming(true)
    if (pick === 'color') {
      const c = await chooseFrom(
        FOLDER_COLORS.map((col, k) => ({ key: col, label: ['Green', 'Blue', 'Violet', 'Orange', 'Red', 'Gold'][k] + (col === f.color ? ' (now)' : '') })),
        'Folder color',
      )
      if (c) patch({ color: c as ConstellationFolder['color'] })
    }
    if (pick === 'read') {
      await Promise.all(item.cards.map((c) => cx.readAll(c.id)))
      void refreshCards()
    }
    if (pick === 'mute') {
      await Promise.all(item.cards.map((c) => cx.notifySettings(c.id, { mute: allMuted ? null : 'forever' })))
      void refreshCards()
    }
    if (pick === 'ungroup') void saveFolders(folders.filter((x) => x.id !== f.id))
  }

  return (
    <View style={{ borderRadius: 22, backgroundColor: hexA(f.color, f.open ? 0.16 : 0.1), borderWidth: 1, borderColor: hexA(f.color, 0.35), padding: f.open ? 10 : 0, gap: 12 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} folder, ${item.cards.length} constellations${news ? `, ${news} new` : ''}`}
        accessibilityState={{ expanded: !!f.open }}
        onPress={() => {
          haptic.select()
          patch({ open: !f.open })
        }}
        onLongPress={() => void menu()}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: f.open ? 4 : 14 }}
      >
        <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: hexA(f.color, 0.3), padding: 5, flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          {item.cards.slice(0, 4).map((c) => (
            <ConstellationIcon key={c.id} c={c} size={19} radius={6} />
          ))}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text size={16} weight="bold" numberOfLines={1} style={{ color: N.ink }}>
            {name}
          </Text>
          <Text size={13} style={{ color: N.ink2 }}>
            {item.cards.length} constellations{news ? ` · ${news} new` : ''}
          </Text>
        </View>
        {!f.open && news > 0 ? (
          <View style={{ minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, backgroundColor: mentions ? '#e5484d' : N.amber, alignItems: 'center', justifyContent: 'center' }}>
            <Text size={12} weight="bold" style={{ color: mentions ? '#fff' : '#1a0f08' }}>
              {news > 99 ? '99+' : news}
            </Text>
          </View>
        ) : null}
        <Icon name={f.open ? 'chevronUp' : 'chevronDown'} size={18} color={N.ink2} />
      </Pressable>
      {f.open ? item.cards.map((c) => <View key={c.id}>{renderCard(c)}</View>) : null}
      {renaming ? (
        <BottomSheet onClose={() => setRenaming(false)}>
          <RenameFolder
            initial={f.name}
            onDone={(v) => {
              setRenaming(false)
              if (v !== null) patch({ name: v })
            }}
          />
        </BottomSheet>
      ) : null}
    </View>
  )
}

function RenameFolder({ initial, onDone }: { initial: string; onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <View style={{ padding: 18, gap: 14 }}>
      <Text size={18} weight="bold" style={{ color: N.ink }}>
        Rename folder
      </Text>
      <TextInput
        accessibilityLabel="Folder name"
        value={value}
        onChangeText={setValue}
        maxLength={40}
        autoFocus
        placeholder="Folder name"
        placeholderTextColor={N.muted}
        onSubmitEditing={() => onDone(value.trim())}
        style={{ height: 48, borderRadius: 12, paddingHorizontal: 14, backgroundColor: N.card2, color: N.ink, fontSize: 16 }}
      />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <NightButton kind="outline" label="Cancel" style={{ flex: 1 }} onPress={() => onDone(null)} />
        <NightButton label="Save" style={{ flex: 1 }} onPress={() => onDone(value.trim())} />
      </View>
    </View>
  )
}

const ROW = 68

/** Arrange by dragging: long-press a row, drag it; drop between rows to move, on a row to fold. */
export function ArrangeList({ onDone }: { onDone: () => void }) {
  const items = useRail()
  const [drag, setDrag] = useState<{ from: number; to: number; onto: boolean } | null>(null)

  function finish(from: number, offset: number) {
    const k = from + offset / ROW
    const near = Math.round(k)
    const onto = Math.abs(k - near) < 0.22 && near !== from && items[from]?.kind === 'one'
    const to = Math.max(0, Math.min(items.length - 1, near))
    setDrag(null)
    if (to === from && !onto) return
    haptic.medium()
    void commitRail(moveItem(items, from, to, onto))
  }

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text size={14} style={{ color: N.ink2, flex: 1 }}>
          Hold a row and drag it. Drop it on another to make a folder.
        </Text>
        <NightButton label="Done" onPress={onDone} />
      </View>
      {items.map((item, index) => (
        <ArrangeRow
          key={item.kind === 'one' ? item.card.id : item.folder.id}
          item={item}
          index={index}
          highlight={!!drag && drag.to === index && drag.from !== index ? (drag.onto ? 'onto' : 'move') : null}
          onMove={(offset) => {
            const k = index + offset / ROW
            const near = Math.max(0, Math.min(items.length - 1, Math.round(k)))
            const onto = Math.abs(k - near) < 0.22 && near !== index && item.kind === 'one'
            if (!drag || drag.to !== near || drag.onto !== onto) setDrag({ from: index, to: near, onto })
          }}
          onEnd={(offset) => finish(index, offset)}
        />
      ))}
    </View>
  )
}

function ArrangeRow({
  item,
  index,
  highlight,
  onMove,
  onEnd,
}: {
  item: Item
  index: number
  highlight: 'onto' | 'move' | null
  onMove: (offset: number) => void
  onEnd: (offset: number) => void
}) {
  const y = useSharedValue(0)
  const lifted = useSharedValue(0)
  const pan = Gesture.Pan()
    .activateAfterLongPress(250)
    .onStart(() => {
      lifted.value = withTiming(1, { duration: 120 })
      runOnJS(haptic.medium)()
    })
    .onUpdate((e) => {
      y.value = e.translationY
      runOnJS(onMove)(e.translationY)
    })
    .onEnd((e) => {
      runOnJS(onEnd)(e.translationY)
    })
    .onFinalize(() => {
      y.value = withSpring(0)
      lifted.value = withTiming(0, { duration: 150 })
    })
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }, { scale: 1 + lifted.value * 0.03 }],
    zIndex: lifted.value > 0 ? 10 : 0,
    opacity: 1 - lifted.value * 0.1,
  }))
  const name = item.kind === 'one' ? item.card.name : item.folder.name || item.cards.map((c) => c.name).join(', ')
  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        accessible
        accessibilityLabel={`${name}, position ${index + 1}. Hold and drag to move.`}
        style={[
          {
            height: ROW - 10,
            borderRadius: 16,
            paddingHorizontal: 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            backgroundColor: highlight === 'onto' ? hexA('#ffb347', 0.18) : N.card,
            borderWidth: highlight ? 2 : 1,
            borderColor: highlight ? '#ffb347' : N.edge,
          },
          style,
        ]}
      >
        <Icon name="grip" size={18} color={N.muted} />
        {item.kind === 'one' ? (
          <ConstellationIcon c={item.card} size={38} radius={12} />
        ) : (
          <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: hexA(item.folder.color, 0.35), padding: 4, flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
            {item.cards.slice(0, 4).map((c) => (
              <ConstellationIcon key={c.id} c={c} size={13} radius={4} />
            ))}
          </View>
        )}
        <Text size={15} weight="bold" numberOfLines={1} style={{ color: N.ink, flex: 1 }}>
          {name}
        </Text>
        {item.kind === 'folder' ? (
          <Text size={12} style={{ color: N.ink2 }}>
            {item.cards.length} in folder
          </Text>
        ) : null}
      </Animated.View>
    </GestureDetector>
  )
}
