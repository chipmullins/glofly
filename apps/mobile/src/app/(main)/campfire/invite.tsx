import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Share, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Clipboard from 'expo-clipboard'
import Svg, { Path } from 'react-native-svg'
import { create as createQr } from 'qrcode/lib/core/qrcode'
import { TABLE_INVITE_DAYS, TABLE_INVITE_DEFAULT, TABLE_INVITE_USES_MAX, tableInviteMessage, tableInviteText, tableInviteUrl, type ApiResult, type PublicUser, type TableInviteInfo } from '@glofly/shared'
import * as api from '@/api/glofly'
import { useStore } from '@/state/store'
import { ThemeOverride } from '@/ui/theme'
import { Avatar } from '@/ui/Avatar'
import { Spinner, Text } from '@/ui/kit'
import { Icon } from '@/ui/icons'
import { chooseFrom, confirm, inform } from '@/ui/dialogs'
import { campfireApi, type InviteFields } from '@/campfire/api'
import { onSeatTaken } from '@/campfire/store'
import { FireButton } from '@/campfire/ui'
import { useFire } from '@/campfire/lib'

// Invite players from a phone: the link to share, or a QR code to scan across the table.

export default function InviteScreen() {
  const p = useLocalSearchParams<{ id: string; name?: string; fresh?: string }>()
  return (
    <ThemeOverride mode="night">
      <Invite id={String(p.id ?? '')} name={String(p.name ?? 'your campaign')} fresh={p.fresh === '1'} />
    </ThemeOverride>
  )
}

function Qr({ text, size }: { text: string; size: number }) {
  const code = useMemo(() => {
    try {
      const m = createQr(text, { errorCorrectionLevel: 'M' }).modules
      let d = ''
      for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.data[y * m.size + x]) d += `M${x} ${y}h1v1h-1z`
      return { d, n: m.size }
    } catch {
      return null
    }
  }, [text])
  if (!code) return null
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="QR code for the invite link" style={{ padding: 14, borderRadius: 18, backgroundColor: '#FFFFFF' }}>
      <Svg width={size} height={size} viewBox={`0 0 ${code.n} ${code.n}`}>
        <Path d={code.d} fill="#1C1210" />
      </Svg>
    </View>
  )
}

const days = (d: number) => (d === 1 ? '1 day' : `${d} days`)
const people = (n: number) => (n === 1 ? '1 person' : `${n} people`)

function Invite({ id, name, fresh }: { id: string; name: string; fresh: boolean }) {
  const fire = useFire()
  const insets = useSafeAreaInsets()
  const friends = useStore((s) => s.friends.friends)
  const [info, setInfo] = useState<TableInviteInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [sent, setSent] = useState<Record<string, 'sending' | 'sent'>>({})
  const [all, setAll] = useState(false)
  const load = useCallback(async () => {
    const r = await campfireApi.invite(id)
    if (r.ok) setInfo(r.data)
    else setError(r.message)
  }, [id])
  useEffect(() => {
    void load()
    return onSeatTaken(() => void load())
  }, [load])
  const run = async (p: Promise<ApiResult<TableInviteInfo>>) => {
    setBusy(true)
    const r = await p
    setBusy(false)
    if (r.ok) setInfo(r.data)
    else void inform("That didn't work", r.message)
  }
  const invite = info?.invite ?? null
  const usedUp = !!invite && invite.uses >= invite.maxUses
  const fields: InviteFields = invite ? { days: invite.days, maxUses: invite.maxUses, roleId: invite.role?.id ?? null } : TABLE_INVITE_DEFAULT
  const share = async () => {
    if (!invite) return
    try {
      await Share.share({ message: tableInviteMessage(name, invite.code), title: `Play ${name}` })
    } catch {
      await Clipboard.setStringAsync(tableInviteUrl(invite.code))
      setCopied(true)
    }
  }
  const change = async () => {
    const pick = await chooseFrom(
      [
        ...TABLE_INVITE_DAYS.map((d) => ({ key: `d${d}`, label: `Works for ${days(d)}`, icon: 'clock' as const, detail: d === invite?.days ? 'Now' : undefined })),
        ...[...new Set([1, 4, 6, 10, TABLE_INVITE_USES_MAX])].map((n) => ({ key: `u${n}`, label: `For ${people(n)}`, icon: 'groups' as const, detail: n === invite?.maxUses ? 'Now' : undefined })),
      ],
      'Change this link',
    )
    if (pick?.startsWith('d')) await run(campfireApi.changeInvite(id, { days: Number(pick.slice(1)) }))
    else if (pick?.startsWith('u')) await run(campfireApi.changeInvite(id, { maxUses: Number(pick.slice(1)) }))
  }
  const giveRole = async () => {
    const can = info?.roleGate?.canGive ?? []
    const pick = await chooseFrom([...can.map((r) => ({ key: r.id, label: `Give ${r.name}`, icon: 'check' as const, detail: r.id === invite?.role?.id ? 'Now' : undefined })), { key: 'none', label: 'Don’t give a role', icon: 'close' as const }], 'Role for new players')
    if (pick) await run(campfireApi.changeInvite(id, { roleId: pick === 'none' ? null : pick }))
  }
  const end = async () => {
    if (await confirm({ title: 'Turn off this link?', message: 'It stops working right away. People who joined stay.', confirmLabel: 'Turn off', danger: true })) await run(campfireApi.endInvite(id))
  }
  const sendTo = async (f: PublicUser) => {
    if (!invite) return
    setSent((s) => ({ ...s, [f.id]: 'sending' }))
    const dm = await api.openDm(f.id)
    const r = dm.ok ? await api.sendMessage(dm.data.id, tableInviteMessage(name, invite.code)) : dm
    setSent((s) => {
      const now = { ...s }
      if (r.ok) now[f.id] = 'sent'
      else delete now[f.id]
      return now
    })
    if (!r.ok) void inform("Couldn't send it", r.message)
  }
  const inAlready = new Set(info?.joined.map((j) => j.user.id))
  const asking = friends.filter((f) => !inAlready.has(f.id))
  const heading = (t: string) => (
    <Text accessibilityRole="header" weight="bold" style={{ color: fire.ink, marginTop: 8 }}>
      {t}
    </Text>
  )
  const note = (t: string) => (
    <View style={{ padding: 14, borderRadius: 14, backgroundColor: fire.amberSoft }}>
      <Text size={13} style={{ color: fire.ink, lineHeight: 19 }}>
        {t}
      </Text>
    </View>
  )
  return (
    <View style={{ flex: 1, backgroundColor: fire.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 10 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={fresh ? 'Done' : 'Back'} onPress={() => (router.canGoBack() ? router.back() : router.replace('/friends'))} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: fire.card, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="chevronLeft" size={20} color={fire.ink} />
        </Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={{ fontFamily: 'Outfit_700Bold', fontSize: 21, color: fire.ink }}>
            Invite players
          </Text>
          <Text size={12} numberOfLines={1} style={{ color: fire.muted }}>
            {name}
          </Text>
        </View>
      </View>
      {!info ? (
        <View style={{ padding: 40, alignItems: 'center', gap: 14 }}>
          {error ? <Text style={{ color: fire.ink, textAlign: 'center' }}>{error}</Text> : <Spinner />}
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 28, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
          {!invite ? (
            <View style={{ gap: 14, padding: 18, borderRadius: 18, backgroundColor: fire.card }}>
              <Text style={{ color: fire.ink, lineHeight: 21 }}>One link does it all, even for people who’ve never used Glofly. It works for {days(TABLE_INVITE_DEFAULT.days)} and {people(TABLE_INVITE_DEFAULT.maxUses)} unless you change it.</Text>
              <FireButton label="Make an invite link" kind="primary" busy={busy} onPress={() => void run(campfireApi.makeInvite(id, fields))} />
            </View>
          ) : (
            <>
              <View style={{ alignItems: 'center', gap: 12, opacity: usedUp ? 0.4 : 1 }}>
                <Text size={14} style={{ color: fire.muted }}>
                  At the table together? Let them scan this.
                </Text>
                <Qr text={tableInviteUrl(invite.code)} size={184} />
                <Text selectable weight="medium" style={{ color: fire.ink }}>
                  {tableInviteText(invite.code)}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <FireButton
                  label={copied ? 'Copied' : 'Copy'}
                  icon={copied ? 'check' : 'copy'}
                  disabled={usedUp}
                  style={{ flex: 1 }}
                  onPress={() => {
                    void Clipboard.setStringAsync(tableInviteUrl(invite.code))
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1800)
                  }}
                />
                <FireButton label="Share link" icon="share" kind="primary" disabled={usedUp} style={{ flex: 1.5 }} onPress={() => void share()} />
              </View>
              {usedUp ? note(`All ${invite.maxUses} seats on this link are used. Raise the number, or make a new link.`) : null}
              {info.membersOnly
                ? note(`Your role can’t invite new people to ${info.place.name}, so this link is for people already in it.`)
                : note(info.place.kind === 'nebula' ? `They join ${info.place.name} and ${name} in one go, even if they’re new to Glofly.` : 'They join the party’s chat and get a seat at the table in one go, even if they’re new to Glofly.')}
              {info.roleGate && !info.membersOnly ? (
                <View style={{ gap: 10, padding: 14, borderRadius: 14, backgroundColor: fire.card }}>
                  <Text size={13} style={{ color: fire.ink, lineHeight: 19 }}>
                    Only {info.roleGate.names.join(' and ') || 'some roles'} can see {info.place.nebulaName}. {info.roleGate.canGive.length ? 'Pick a role for the link to give, or new players won’t see the table.' : 'New players won’t see the table until someone gives them the role.'}
                  </Text>
                  {info.roleGate.canGive.length ? <FireButton label={invite.role ? `Gives ${invite.role.name}` : 'Pick a role'} onPress={() => void giveRole()} /> : null}
                </View>
              ) : null}
              <Text size={13} style={{ color: fire.muted, textAlign: 'center' }}>
                {invite.uses} of {invite.maxUses} used · ends {new Date(invite.expiresAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <FireButton label="Change" size={13} style={{ flex: 1 }} disabled={busy} onPress={() => void change()} />
                <FireButton label="New link" size={13} style={{ flex: 1 }} disabled={busy} onPress={() => void run(campfireApi.makeInvite(id, fields))} />
                <FireButton label="Turn off" size={13} style={{ flex: 1 }} disabled={busy} onPress={() => void end()} />
              </View>
            </>
          )}
          {invite && !usedUp && asking.length ? (
            <>
              {heading('Send it to a friend')}
              {(all ? asking : asking.slice(0, 5)).map((f) => (
                <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
                  <Avatar user={f} size={40} />
                  <Text weight="medium" numberOfLines={1} style={{ flex: 1, color: fire.ink }}>
                    {f.displayName}
                  </Text>
                  {sent[f.id] === 'sent' ? (
                    <Text size={14} weight="bold" style={{ color: fire.green }}>
                      Sent
                    </Text>
                  ) : (
                    <FireButton label="Send" size={13} busy={sent[f.id] === 'sending'} a11y={`Send the invite to ${f.displayName}`} onPress={() => void sendTo(f)} />
                  )}
                </View>
              ))}
              {!all && asking.length > 5 ? <FireButton label={`All ${asking.length} friends`} kind="quiet" onPress={() => setAll(true)} /> : null}
            </>
          ) : null}
          {info.joined.length ? (
            <>
              {heading('Joined from an invite')}
              {info.joined.map((j) => (
                <View key={j.user.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
                  <Avatar user={j.user} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text weight="medium" numberOfLines={1} style={{ color: fire.ink }}>
                      {j.user.displayName}
                    </Text>
                    <Text size={12} style={{ color: fire.muted }}>
                      {j.waiting ? `Waiting to be let into ${info.place.name}` : j.character ? `Plays ${j.character}` : 'No character yet'}
                    </Text>
                  </View>
                </View>
              ))}
            </>
          ) : null}
        </ScrollView>
      )}
    </View>
  )
}
