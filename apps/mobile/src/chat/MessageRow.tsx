import { InlineEmoji, reactionRef, withCustomEmoji } from './customEmoji'
import { memo, type ReactNode } from 'react'
import { CfxCard } from '@/constellations/CfxCard'
import { cfxJoinCodeIn } from '@glofly/shared'
import { Animated, Linking, Pressable, View } from 'react-native'
import { clockTime, eventText, quoteSummary, shortBody, splitMentions, type Message, type PublicUser } from '@glofly/shared'
import { Avatar } from '@/ui/Avatar'
import { usePhonePrefs } from '@/state/prefs'
import { useSession } from '@/state/session'
import { Icon } from '@/ui/icons'
import { Text } from '@/ui/kit'
import { SwipeTime } from './SwipeTime'
import { useTheme } from '@/ui/theme'
import { Rise } from '@/ui/motion'
import { isJumbo } from '@/lib/emoji'
import { firstName } from '@/lib/format'
import { Attachments } from './Attachments'
import { Formatted } from './Formatted'
import { GameCard, GifView, LanternTag, LinkCard, PollCard, useLanternFade } from './Extras'
import { RollCard, chatRollOf } from '@/campfire/RollCard'
import { InviteCard, inviteCodeIn } from '@/constellations/community'
import { tableInviteCodeIn } from '@glofly/shared'
import { TableInviteCard } from '@/campfire/InviteCard'

// One message in a chat (0.12.0: Rows or Moments, no bubbles), reply
// quotes, reactions, @mentions, event lines, "Seen", and the failed-to-send state.

export type RowInfo = {
  message: Message
  /** Same sender as the message above, close in time */
  joinedAbove: boolean
  joinedBelow: boolean
  /** Show the day ("Today") above it */
  day: string | null
  /** DMs: "Seen 10:03 PM" or "Sent" under your latest message */
  receipt: string | null
  mentionsMe: boolean
  outgoing: 'sending' | 'failed' | null
  /** Still on its way after 1.5 s (dims, "Sending…") */
  slow?: boolean
}

type Props = {
  row: RowInfo
  meId: string
  isGroup: boolean
  people: Record<string, PublicUser>
  members: PublicUser[]
  highlight: boolean
  onLongPress: (m: Message) => void
  onReact: (m: Message, emoji: string) => void
  onQuotePress: (messageId: string) => void
  onRetry: (m: Message) => void
  onAvatarPress: (userId: string) => void
  onOpenPhoto: (m: Message, index: number) => void
  /** You can vote and play (friends, not blocked) */
  canAct: boolean
  /** Everyone in the chat, you included (games) */
  memberIds: string[]
}

const URL_PATTERN = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])/g

function Body({ text, members, mine, emojis }: { text: string; members: PublicUser[]; mine: boolean; emojis?: Message['emojis'] }) {
  const { c, dark } = useTheme()
  const plain = (t: string, key: string): ReactNode[] => {
    const out: ReactNode[] = []
    splitMentions(t, members).forEach((p, i) => {
      if (p.user) {
        out.push(
          <Text
            key={`${key}m${i}`}
            size={16}
            weight="bold"
            style={{
              color: mine ? c.meInk : c.accentText,
              backgroundColor: mine ? 'rgba(255,255,255,0.28)' : c.accentSoft,
              borderRadius: 6,
            }}
          >
            {p.text}
          </Text>,
        )
        return
      }
      const parts = p.text.split(URL_PATTERN)
      parts.forEach((part, j) => {
        if (j % 2 === 1)
          out.push(
            <Text
              key={`${key}u${i}-${j}`}
              size={16}
              style={{
                color: mine ? c.meInk : c.accentText,
                textDecorationLine: 'underline',
              }}
              onPress={() => void Linking.openURL(part)}
              accessibilityRole="link"
            >
              {part}
            </Text>,
          )
        else if (part) out.push(part)
      })
    })
    return out
  }
  return (
    <Formatted
      text={text}
      renderPlain={withCustomEmoji(plain, emojis, 16)}
      look={{
        size: 16,
        ink: mine ? c.meInk : c.ink,
        link: mine ? c.meInk : c.accentText,
        quoteLine: mine ? 'rgba(42,20,6,0.35)' : dark ? 'rgba(255,255,255,0.25)' : '#D9C7B8',
        quoteInk: mine ? c.meInk : c.muted,
        inlineCodeBg: mine ? 'rgba(255,255,255,0.32)' : dark ? 'rgba(255,255,255,0.08)' : 'rgba(36,23,15,0.07)',
        spoilerBg: mine ? '#2A1406' : dark ? '#F5EDE6' : '#24170F',
      }}
    />
  )
}

/** "Forwarded from Maya Reyes · 9:03 PM" on a forwarded message. */
export function ForwardedLabel({ forwarded, color }: { forwarded: NonNullable<Message['forwarded']>; color: string }) {
  const at = new Date(forwarded.at)
  const time = Number.isNaN(at.getTime()) ? '' : ` · ${clockTime(forwarded.at)}`
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 }}>
      <Icon name="send" size={13} color={color} />
      <Text size={12} weight="bold" style={{ color, flexShrink: 1 }} numberOfLines={1}>
        {`Forwarded from ${forwarded.where ?? forwarded.name}${forwarded.where ? ` · ${forwarded.name}` : ''}${time}`}
      </Text>
    </View>
  )
}

export const MessageRow = memo(function MessageRow({ row, meId, isGroup, people, members, highlight, onLongPress, onReact, onQuotePress, onRetry, onAvatarPress, onOpenPhoto, canAct, memberIds }: Props) {
  const { c } = useTheme()
  const m = row.message
  const mine = m.senderId === meId
  const sender = people[m.senderId]
  const lanternOpacity = useLanternFade(m.lantern && !m.deleted ? m.lanternFadeAt : null)
  // No bubbles on phones. Rows (the default): everyone on the
  // left with picture, name and time at the start of a run; yours say "You" in orange. Moments
  // (Settings → Appearance → Chat style): each run in a soft card, yours warm-tinted.
  const moments = usePhonePrefs((p) => p.chatStyle) === 'moments'
  const meUser = useSession((s) => s.user)
  const tint = false // the text keeps its normal colors (there's no orange bubble behind it)
  const nameOf = (id: string) => (id === meId ? 'You' : firstName(people[id]?.displayName ?? 'Someone', people[id]?.username))

  const day = row.day ? (
    <Text
      size={12}
      weight="bold"
      tone="muted"
      style={{
        alignSelf: 'center',
        marginTop: 14,
        marginBottom: 6,
        letterSpacing: 0.7,
        textTransform: 'uppercase',
      }}
    >
      {row.day}
    </Text>
  ) : null

  if (m.event) {
    const text = eventText(m.event, m.senderId, meId, nameOf)
    if (!text) return day
    const isCall = m.event.type === 'call'
    const missed = isCall && m.event.type === 'call' && m.event.status === 'missed' && !mine
    return (
      <View>
        {day}
        <View
          style={{
            alignSelf: 'center',
            marginVertical: 8,
            minHeight: 34,
            paddingHorizontal: 14,
            paddingVertical: 7,
            borderRadius: 17,
            backgroundColor: c.surface,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            maxWidth: '88%',
          }}
          accessibilityLabel={`${text}, ${clockTime(m.createdAt)}`}
        >
          {isCall ? <Icon name={m.event.type === 'call' && m.event.video ? 'video' : 'phone'} size={16} color={missed ? c.dnd : c.onlineText} /> : null}
          <Text size={13} style={{ color: missed ? c.dnd : c.ink2, flexShrink: 1 }}>
            {text} · {clockTime(m.createdAt)}
          </Text>
        </View>
      </View>
    )
  }

  const jumbo = !m.deleted && !m.replyTo && m.attachments.length === 0 && isJumbo(m.body)
  const first = !row.joinedAbove
  const last = !row.joinedBelow
  const face = mine ? (meUser ?? sender) : sender
  // A GIF, poll or game: the body is only the plain-text version for older apps.
  // Campfire: a `/roll` message carries `roll` (a card); its body is the plain text.
  const roll = m.deleted ? null : chatRollOf(m)
  const special = !m.deleted && !!(m.gif || m.poll || m.game || roll)
  const lantern = !!m.lantern && !m.deleted
  const hasText = !!m.body && !m.deleted && !special
  const onlyPhotos = !hasText && !m.replyTo && m.attachments.length > 0 && m.attachments.every((a) => a.kind === 'image')
  // Moments: stickers (and GIFs, polls, games) sit without a card
  const cardless = special || jumbo || (onlyPhotos && m.attachments.every((a) => a.sticker))
  const card =
    moments && !cardless
      ? {
          backgroundColor: mine ? c.chipMine : c.them,
          paddingHorizontal: 12,
          paddingTop: first ? 9 : 2,
          paddingBottom: last ? 9 : 2,
          borderTopLeftRadius: first ? 16 : 0,
          borderTopRightRadius: first ? 16 : 0,
          borderBottomLeftRadius: last ? 16 : 0,
          borderBottomRightRadius: last ? 16 : 0,
        }
      : null

  const label = `${mine ? 'You' : (sender?.displayName ?? 'Someone')}: ${m.deleted ? 'Message deleted' : shortBody(m.body) || 'attachment'}, ${clockTime(m.createdAt)}${m.editedAt ? ', edited' : ''}`

  return (
    <Rise conversationId={m.conversationId} body={m.body} sending={row.outgoing === 'sending'} mine={mine}>
      <View style={{ marginTop: row.joinedAbove ? (moments ? 0 : 2) : 12 }}>
        {day}
        <SwipeTime time={clockTime(m.createdAt)}>
          <View
            style={[
              {
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: 10,
                paddingHorizontal: 12,
              },
              row.mentionsMe
                ? {
                    backgroundColor: c.mentionWash,
                    borderLeftWidth: 3,
                    borderLeftColor: c.accent,
                    paddingVertical: 4,
                  }
                : null,
              highlight ? { backgroundColor: c.accentSoft } : null,
            ]}
          >
            {first && face ? (
              <Pressable accessibilityLabel={`${mine ? 'Your' : `${face.displayName}'s`} profile`} onPress={() => onAvatarPress(face.id)}>
                <Avatar user={face} size={36} />
              </Pressable>
            ) : (
              <View style={{ width: 36 }} />
            )}
            <View
              style={[{ flex: 1, minWidth: 0, alignItems: 'flex-start' }, card ? { alignSelf: 'stretch', ...card } : null]}
            >
              {first ? (
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 1 }}>
                  <Text size={15} weight="bold" style={{ color: mine ? c.accentText : c.ink }} numberOfLines={1}>
                    {mine ? 'You' : (sender?.displayName ?? 'Someone')}
                  </Text>
                  <Text size={12} tone="muted">
                    {clockTime(m.createdAt)}
                  </Text>
                </View>
              ) : null}
              <Animated.View style={lantern ? { opacity: lanternOpacity } : undefined}>
                <Pressable
                  onLongPress={() => !m.deleted && onLongPress(m)}
                  delayLongPress={300}
                  onPress={row.outgoing === 'failed' ? () => onRetry(m) : undefined}
                  accessibilityLabel={label}
                  accessibilityHint={m.deleted ? undefined : 'Long press for reactions and more'}
                  style={{
                    opacity: row.outgoing === 'sending' && row.slow ? 0.6 : 1,
                  }}
                >
                  {special && m.gif && !m.replyTo ? (
                    <GifView gif={m.gif} onLongPress={() => onLongPress(m)} />
                  ) : special && m.poll ? (
                    <PollCard message={m} meId={meId} nameOf={nameOf} canAct={canAct} />
                  ) : special && roll ? (
                    <RollCard roll={roll} />
                  ) : special && m.game ? (
                    <GameCard message={m} meId={meId} nameOf={nameOf} canAct={canAct} memberIds={memberIds} />
                  ) : jumbo ? (
                    <Text size={44} style={{ lineHeight: 52, paddingHorizontal: 4 }}>
                      {m.body}
                    </Text>
                  ) : (
                    <View
                      style={[
                        {
                          backgroundColor: 'transparent',
                          overflow: 'hidden',
                        },
                        lantern
                          ? {
                              borderWidth: 1.5,
                              borderColor: '#FFB048',
                              boxShadow: '0 0 16px rgba(255,176,72,0.55)',
                            }
                          : null,
                        onlyPhotos
                          ? null
                          : {
                              paddingVertical: m.replyTo || m.attachments.length ? 3 : 0,
                            },
                      ]}
                    >
                      {m.replyTo ? (
                        <Pressable
                          onPress={() => onQuotePress(m.replyTo!.id)}
                          accessibilityLabel={`Reply to ${nameOf(m.replyTo.senderId)}. Jump to the message`}
                          style={{
                            paddingVertical: 6,
                            paddingHorizontal: 10,
                            borderRadius: 12,
                            backgroundColor: moments ? c.bg : c.them,
                            borderLeftWidth: 3,
                            borderLeftColor: c.accent,
                            gap: 1,
                          }}
                        >
                          <Text size={13} weight="bold" style={{ color: c.accentText }}>
                            {m.replyTo.senderId === meId ? 'You' : (people[m.replyTo.senderId]?.displayName ?? 'Someone')}
                          </Text>
                          <Text size={13} numberOfLines={2} style={{ color: c.ink2 }}>
                            {m.replyTo.deleted ? 'Message deleted' : [m.replyTo.attachment ? quoteSummary(m.replyTo.attachment) : '', shortBody(m.replyTo.body)].filter(Boolean).join(' · ')}
                          </Text>
                        </Pressable>
                      ) : null}
                      {m.attachments.length && !m.deleted ? (
                        <View style={{ marginTop: m.replyTo ? 6 : 0 }}>
                          <Attachments message={m} mine={tint} onOpenPhoto={(i) => onOpenPhoto(m, i)} onLongPress={() => onLongPress(m)} />
                        </View>
                      ) : null}
                      {m.deleted ? (
                        <Text
                          size={15}
                          style={{
                            fontStyle: 'italic',
                            color: c.muted,
                            paddingVertical: 1,
                          }}
                        >
                          {m.lantern ? 'A lantern message faded away' : 'Message deleted'}
                        </Text>
                      ) : hasText ? (
                        <View
                          style={{
                            paddingTop: m.replyTo || m.attachments.length ? 6 : 1,
                            paddingBottom: m.linkPreview ? 2 : 1,
                          }}
                        >
                          {m.forwarded ? <ForwardedLabel forwarded={m.forwarded} color={c.muted} /> : null}
                          <Body emojis={m.emojis} text={m.body} members={members} mine={tint} />
                        </View>
                      ) : special && m.gif ? (
                        <View style={{ marginTop: 6 }}>
                          <GifView gif={m.gif} onLongPress={() => onLongPress(m)} />
                        </View>
                      ) : null}
                      {m.linkPreview && !m.deleted ? (
                        <View style={{ paddingTop: 4, paddingBottom: 4 }}>
                          <LinkCard message={m} preview={m.linkPreview} mine={tint} />
                        </View>
                      ) : null}
                    </View>
                  )}
                </Pressable>
              </Animated.View>
              {/* A constellation invite link becomes a card */}
              {!m.deleted && inviteCodeIn(m.body) ? (
                <View style={{ alignSelf: 'flex-start' }}>
                  <InviteCard code={inviteCodeIn(m.body)!} />
                </View>
              ) : !m.deleted && tableInviteCodeIn(m.body) ? (
                <View style={{ alignSelf: 'flex-start' }}>
                  <TableInviteCard code={tableInviteCodeIn(m.body)!} />
                </View>
              ) : !m.deleted && cfxJoinCodeIn(m.body) ? (
                <View style={{ alignSelf: 'flex-start' }}>
                  <CfxCard code={cfxJoinCodeIn(m.body)!} />
                </View>
              ) : null}
              {lantern && row.outgoing === null ? <LanternTag fadeAt={m.lanternFadeAt} /> : null}
              {m.reactions.length ? (
                <View
                  style={
                    {
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: 4,
                      marginTop: 4,
                    } as object
                  }
                >
                  {m.reactions.map((rx) => {
                    const minePicked = rx.userIds.includes(meId)
                    const who = rx.userIds.map((id) => (id === meId ? 'you' : (people[id]?.displayName ?? 'someone'))).join(', ')
                    return (
                      <Pressable
                        key={rx.emoji}
                        accessibilityRole="button"
                        accessibilityLabel={`${rx.emoji} ${rx.userIds.length}, from ${who}. ${minePicked ? 'Tap to remove yours' : 'Tap to add yours'}`}
                        onPress={() => onReact(m, rx.emoji)}
                        style={{
                          height: 26,
                          paddingHorizontal: 8,
                          borderRadius: 13,
                          backgroundColor: minePicked ? c.chipMine : c.chip,
                          borderWidth: 1.5,
                          borderColor: minePicked ? c.accent : c.line,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        {reactionRef(rx.emoji, m.emojis) ? <InlineEmoji emoji={reactionRef(rx.emoji, m.emojis)!} size={18} /> : <Text size={14}>{rx.emoji}</Text>}
                        <Text size={13} weight="bold">
                          {rx.userIds.length}
                        </Text>
                      </Pressable>
                    )
                  })}
                </View>
              ) : null}
              {row.outgoing === 'failed' ? (
                <Text size={12} tone="danger" weight="bold" style={{ marginTop: 3 }}>
                  Not sent · Tap to retry or delete
                </Text>
              ) : row.outgoing === 'sending' && row.slow ? (
                <Text size={12} tone="muted" style={{ marginTop: 3 }} accessibilityLiveRegion="polite">
                  Sending…
                </Text>
              ) : m.editedAt && !m.deleted ? (
                <Text size={11} tone="faint" style={{ marginTop: 2 }}>
                  edited
                </Text>
              ) : null}
              {row.receipt ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    marginTop: 3,
                  }}
                >
                  {row.receipt.startsWith('Seen') ? <Icon name="checkDouble" size={15} color={c.accentText} strokeWidth={2.2} /> : <Icon name="check" size={14} color={c.muted} strokeWidth={2.2} />}
                  <Text size={12} tone="muted">
                    {row.receipt}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </SwipeTime>
      </View>
    </Rise>
  )
})
