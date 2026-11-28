import { useCallback, useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import type { NebulaNews } from '@glofly/shared'
import { refreshNews, useCx } from '@/state/constellations'
import { sendText } from '@/chat/send'
import { firstName } from '@/lib/format'
import { isWideNow } from '@/lib/layout'
import { useDockSpace } from '@/ui/Dock'
import { EmptyScene } from '@/ui/EmptyScene'
import { Icon } from '@/ui/icons'
import { SectionLabel, Text, webNoOutline } from '@/ui/kit'
import { font, useTheme } from '@/ui/theme'
import { flyIn } from './transition'
import { placePaths } from './nav'
import { ConstellationIcon, N } from './ui'

// 0.12.1: Friends → Constellations. The nebulas with news for you (like Chats' "Constellations"
// rows), grouped by constellation, each with a quick reply so you can answer without flying into
// the night side. A tap on the row still flies straight into that nebula.

export function NewsReplies() {
  const news = useCx((s) => s.news)
  const dockSpace = useDockSpace()
  useFocusEffect(
    useCallback(() => {
      refreshNews()
    }, []),
  )
  const groups: { id: string; name: string; items: NebulaNews[] }[] = []
  for (const n of news) {
    let g = groups.find((x) => x.id === n.constellation.id)
    if (!g) groups.push((g = { id: n.constellation.id, name: n.constellation.name, items: [] }))
    g.items.push(n)
  }
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 4, paddingBottom: dockSpace }}>
      {!news.length ? <EmptyScene kind="constellation" small title="Nothing new in your nebulas" text="When a nebula has new messages for you, it shows up here so you can answer right away." /> : null}
      {groups.map((g) => (
        <View key={g.id}>
          <SectionLabel>{g.name}</SectionLabel>
          {g.items.map((n) => (
            <NewsItem key={n.nebula.id} item={n} />
          ))}
        </View>
      ))}
    </ScrollView>
  )
}

function NewsItem({ item }: { item: NebulaNews }) {
  const { c } = useTheme()
  const [open, setOpen] = useState(item.nebula.mentionCount > 0)
  const [text, setText] = useState('')
  const [sent, setSent] = useState(false)
  const mention = item.nebula.mentionCount > 0
  const count = mention ? item.nebula.mentionCount : item.nebula.unreadCount
  const who = item.last?.sender ? firstName(item.last.sender.displayName, item.last.sender.username) : null
  const fly = () => flyIn(null, placePaths({ constellationId: item.constellation.id, nebulaId: item.nebula.id }, isWideNow()))
  const send = () => {
    const body = text.trim()
    if (!body) return
    sendText(item.nebula.conversationId, body, null)
    setText('')
    setSent(true)
    setTimeout(refreshNews, 1200)
  }
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`#${item.nebula.name} in ${item.constellation.name}, ${mention ? `${count} ${count === 1 ? 'mention' : 'mentions'} of you` : `${count} unread`}`}
        accessibilityHint="Opens this nebula in Constellations"
        onPress={fly}
        android_ripple={{ color: c.line }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, paddingHorizontal: 16, backgroundColor: pressed ? c.surface : 'transparent' })}
      >
        <ConstellationIcon c={item.constellation} size={44} radius={14} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text size={16} weight="bold" numberOfLines={1}>
            #{item.nebula.name}
          </Text>
          <Text size={14} tone="ink2" numberOfLines={open ? 3 : 1}>
            {item.last ? `${who ? `${who}: ` : ''}${item.last.text}` : 'New messages'}
          </Text>
        </View>
        <View style={{ minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: mention ? N.violet : c.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Text size={12} weight="bold" style={{ color: mention ? N.violetInk : c.accentInk }}>
            {mention ? `@${count > 9 ? '9+' : count}` : count > 99 ? '99+' : count}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? 'Hide reply' : `Reply in #${item.nebula.name}`}
          onPress={() => setOpen((v) => !v)}
          hitSlop={4}
          style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: open ? c.accentSoft : c.surface, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="reply" size={18} color={open ? c.accentText : c.ink2} />
        </Pressable>
      </Pressable>
      {open ? (
        <View style={{ marginLeft: 72, marginRight: 16, marginBottom: 10, height: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 14, paddingRight: 4, borderRadius: 22, borderWidth: 1, borderColor: c.fieldLine, backgroundColor: c.field }}>
          <TextInput
            value={text}
            onChangeText={(v) => {
              setText(v)
              if (sent) setSent(false)
            }}
            placeholder={sent ? 'Sent. Say more?' : `Reply in #${item.nebula.name}`}
            placeholderTextColor={c.muted}
            accessibilityLabel={`Reply in #${item.nebula.name}`}
            selectionColor={c.accent}
            onSubmitEditing={send}
            returnKeyType="send"
            style={[{ flex: 1, height: 40, color: c.ink, fontFamily: font.body, fontSize: 15 }, webNoOutline]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            disabled={!text.trim()}
            onPress={send}
            style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: text.trim() ? c.accent : c.surface2, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="send" size={17} color={text.trim() ? c.accentInk : c.muted} />
          </Pressable>
        </View>
      ) : null}
    </View>
  )
}
