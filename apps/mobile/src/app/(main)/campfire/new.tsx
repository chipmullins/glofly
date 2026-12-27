import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { CampfirePlaces, RulesSet } from '@glofly/shared'
import { ThemeOverride } from '@/ui/theme'
import { Text, webNoOutline } from '@/ui/kit'
import { Icon } from '@/ui/icons'
import { inform } from '@/ui/dialogs'
import { campfireApi } from '@/campfire/api'
import { FireButton } from '@/campfire/ui'
import { useFire } from '@/campfire/lib'

// New campaign on a phone: just my party (a group of its own, no constellation), or one of my
// constellations. Maps and the fuller setup are on a computer, the same for both.

export default function NewCampaign() {
  return (
    <ThemeOverride mode="night">
      <Form />
    </ThemeOverride>
  )
}

function Choice({ on, title, text, onPress, disabled }: { on: boolean; title: string; text?: string; onPress: () => void; disabled?: boolean }) {
  const fire = useFire()
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, backgroundColor: on ? fire.amberSoft : fire.card, borderWidth: 1.5, borderColor: on ? fire.amber : fire.line, opacity: disabled ? 0.55 : 1 }}
    >
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: on ? fire.amber : fire.muted, alignItems: 'center', justifyContent: 'center' }}>{on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: fire.amber }} /> : null}</View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="bold" style={{ color: fire.ink }}>
          {title}
        </Text>
        {text ? (
          <Text size={13} style={{ color: fire.muted, lineHeight: 18 }}>
            {text}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
}

function Form() {
  const fire = useFire()
  const insets = useSafeAreaInsets()
  const [name, setName] = useState('')
  const [party, setParty] = useState(true)
  const [rules, setRules] = useState<RulesSet>('2024')
  const [places, setPlaces] = useState<CampfirePlaces['constellations'] | null>(null)
  const [room, setRoom] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void campfireApi.places().then((r) => setPlaces(r.ok ? r.data.constellations : []))
  }, [])
  const rooms = (places ?? []).flatMap((p) => p.nebulas.filter((n) => !n.full).map((n) => ({ ...n, where: p.name })))
  const picked = rooms.find((r) => r.conversationId === room) ?? rooms[0]
  const create = async () => {
    const n = name.trim()
    if (!n || busy || (!party && !picked)) return
    setBusy(true)
    const r = party ? await campfireApi.startParty(n, rules) : await campfireApi.startIn(picked.conversationId, n, rules)
    setBusy(false)
    if (!r.ok) return void inform("Couldn't start it", r.message)
    router.replace({ pathname: '/campfire/[id]', params: { id: r.data.id } })
    router.push({ pathname: '/campfire/invite', params: { id: r.data.id, name: r.data.name, fresh: '1' } })
  }
  const label = (t: string) => (
    <Text size={13} weight="bold" style={{ color: fire.muted, marginTop: 6 }}>
      {t}
    </Text>
  )
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: fire.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: insets.top + 8, paddingHorizontal: 16, paddingBottom: 10 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/friends'))} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: fire.card, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="chevronLeft" size={20} color={fire.ink} />
        </Pressable>
        <Text accessibilityRole="header" style={{ fontFamily: 'Outfit_700Bold', fontSize: 21, color: fire.ink }}>
          New campaign
        </Text>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 10, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
        {label('Campaign name')}
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="The Sunken Crypt"
          placeholderTextColor={fire.muted}
          accessibilityLabel="Campaign name"
          maxLength={60}
          returnKeyType="done"
          style={[{ height: 50, paddingHorizontal: 14, borderRadius: 12, backgroundColor: fire.card, borderWidth: 1, borderColor: fire.line, color: fire.ink, fontSize: 16, fontFamily: 'DMSans_500Medium' }, webNoOutline]}
        />
        {label('Who’s it for?')}
        <Choice on={party} title="Just my party" text="Up to 25 people, with their own group chat and calls. Nothing else to set up." onPress={() => setParty(true)} />
        <Choice on={!party} title="A constellation" text={places && !rooms.length ? 'You need one with a voice nebula where you can run Campfire games.' : 'Lives in one of your constellations. People there can find it and join in.'} disabled={!rooms.length} onPress={() => setParty(false)} />
        {!party && rooms.length > 1 ? (
          <>
            {label('Voice nebula to play in')}
            {rooms.map((r) => (
              <Choice key={r.conversationId} on={picked?.conversationId === r.conversationId} title={r.name} text={r.where} onPress={() => setRoom(r.conversationId)} />
            ))}
          </>
        ) : null}
        {label('Rules')}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {(['2024', '2014'] as const).map((r) => (
            <View key={r} style={{ flex: 1 }}>
              <Choice on={rules === r} title={`5e, ${r}`} onPress={() => setRules(r)} />
            </View>
          ))}
        </View>
        <FireButton label="Create campaign" kind="primary" height={52} busy={busy} disabled={!name.trim() || (!party && !picked)} style={{ marginTop: 12 }} onPress={() => void create()} />
        <Text size={12} style={{ color: fire.muted, lineHeight: 18 }}>
          Next: invite your players. The picture, table rules, first map and first session are set up on a computer.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
