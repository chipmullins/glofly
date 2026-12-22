import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { crLabel, isFullCharacter, type Character, type TableState, type Token } from '@glofly/shared'
import { Text, webNoOutline } from '@/ui/kit'
import { Icon } from '@/ui/icons'
import { BottomSheet, confirm, inform } from '@/ui/dialogs'
import { haptic } from '@/constellations/motion'
import { campfireApi, type CreatureChoices } from './api'
import { patchTable, storeToken, upsertCharacter } from './store'
import { dropOpportunity, setActing, useFx } from './roundB'
import { FireButton } from './ui'
import { controls, tokenName, useFire, useStill } from './lib'

// The creatures a player runs beside their character, on phones: who's acting, calling a familiar,
// and "the goblin is leaving your reach" (opportunity attacks).

/** My creatures on this map: my character first, then familiars, summons and ones handed to me. */
export const myCreatures = (table: TableState, meId: string): Token[] => {
  const pc = (t: Token) => table.characters.some((c) => c.id === t.characterId && c.kind === 'pc')
  return table.tokens.filter((t) => t.layer !== 'gm' && t.layer !== 'map' && controls(t, meId, table.characters)).sort((a, b) => Number(pc(b)) - Number(pc(a)))
}

/** "Lyra · Pip · +": whose actions show in the sheet below the map. */
export function WhoActs({ campaignId, table, meId, token, main }: { campaignId: string; table: TableState; meId: string; token: Token | null; main: Character | null }) {
  const fire = useFire()
  const [calling, setCalling] = useState(false)
  const gm = table.myRole === 'gm'
  const mine = gm ? (token ? [token] : []) : myCreatures(table, meId)
  const mayCall = !gm && !!main && (table.campaign.settings.summons ?? 'familiars') !== 'gm' && mine.some((t) => t.characterId === main.id)
  if (gm ? !token : mine.length < 2 && !mayCall) return null
  const acting = token && table.characters.find((c) => c.id === token.characterId)
  return (
    <View style={{ gap: 8 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
        {gm && token ? (
          <FireButton label={`Stop acting as ${tokenName(token)}`} size={13} height={44} icon="close" onPress={() => setActing(campaignId, null)} />
        ) : (
          mine.map((t) => {
            const on = t.id === token?.id
            return (
              <Pressable
                key={t.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: on, checked: on }}
                accessibilityLabel={`Act as ${tokenName(t)}`}
                onPress={() => {
                  haptic.select()
                  setActing(campaignId, t.id)
                }}
                style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: 20, justifyContent: 'center', borderWidth: 1, borderColor: on ? fire.amber : fire.line, backgroundColor: on ? fire.amberSoft : fire.card }}
              >
                <Text size={13} weight="bold" style={{ color: on ? fire.amber : fire.ink }}>
                  {tokenName(t)}
                </Text>
              </Pressable>
            )
          })
        )}
        {acting?.companionOf && !gm ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Send ${acting.name} away`}
            hitSlop={6}
            onPress={async () => {
              if (!(await confirm({ title: `Send ${acting.name} away?`, message: 'It leaves the map and the fight. You can call another.', confirmLabel: 'Send away' }))) return
              const r = await campfireApi.sendAway(acting.id)
              if (!r.ok) return void inform("Couldn't do that", r.message)
              setActing(campaignId, null)
              patchTable(campaignId, (s) => ({ characters: s.characters.filter((c) => c.id !== acting.id), tokens: s.tokens.filter((t) => t.characterId !== acting.id) }))
            }}
            style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="trash" size={18} color={fire.muted} />
          </Pressable>
        ) : null}
        {mayCall ? <FireButton label={(table.campaign.settings.summons ?? 'familiars') === 'any' ? 'Summon' : 'Familiar'} a11y="Call a creature to your side" icon="plus" size={13} height={44} kind="quiet" onPress={() => setCalling(true)} /> : null}
      </ScrollView>
      {calling && main ? <SummonSheet campaignId={campaignId} main={main} onClose={() => setCalling(false)} /> : null}
    </View>
  )
}

function SummonSheet({ campaignId, main, onClose }: { campaignId: string; main: Character; onClose: () => void }) {
  const fire = useFire()
  const [q, setQ] = useState('')
  const [name, setName] = useState('')
  const [found, setFound] = useState<CreatureChoices | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    let on = true
    const t = setTimeout(
      async () => {
        const r = await campfireApi.creatures(campaignId, q.trim())
        if (on && r.ok) setFound(r.data)
      },
      q ? 250 : 0,
    )
    return () => {
      on = false
      clearTimeout(t)
    }
  }, [q, campaignId])
  const bring = async (key: string, what: { slug: string } | { homebrewId: string }) => {
    setBusy(key)
    const r = await campfireApi.bring(campaignId, { characterId: main.id, ...what, ...(name.trim() ? { name: name.trim() } : {}) })
    setBusy(null)
    if (!r.ok) return void inform("It didn't come", r.message)
    haptic.medium()
    upsertCharacter(campaignId, r.data.character)
    storeToken(campaignId, r.data.token)
    setActing(campaignId, r.data.token.id)
    onClose()
  }
  const input = { height: 46, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: fire.line, backgroundColor: fire.card, color: fire.ink, fontSize: 16, fontFamily: 'DMSans_400Regular' }
  const rows = [...(found?.homebrew ?? []).map((m) => ({ key: m.id, m, what: { homebrewId: m.id } })), ...(found?.monsters ?? []).map((m) => ({ key: m.slug, m, what: { slug: m.slug } }))].slice(0, 40)
  return (
    <BottomSheet onClose={onClose}>
      <View style={{ paddingHorizontal: 18, paddingBottom: 26, gap: 12, maxHeight: 620 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text accessibilityRole="header" style={{ flex: 1, fontFamily: 'Outfit_700Bold', fontSize: 20, color: fire.ink }}>
            {found?.rule === 'any' ? 'Bring in a creature' : 'Call a familiar'}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" size={22} color={fire.muted} />
          </Pressable>
        </View>
        <TextInput value={name} onChangeText={setName} maxLength={60} accessibilityLabel="Its name (optional)" placeholder="Its name (optional)" placeholderTextColor={fire.muted} style={[input, webNoOutline]} />
        <TextInput value={q} onChangeText={setQ} autoCorrect={false} accessibilityLabel="Find a creature" placeholder={found?.rule === 'any' ? 'wolf, skeleton…' : 'owl, cat, raven…'} placeholderTextColor={fire.muted} style={[input, webNoOutline]} />
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
          {!found ? <ActivityIndicator color={fire.muted} /> : null}
          {rows.map(({ key, m, what }) => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={`Call ${m.name}`}
              disabled={!!busy}
              onPress={() => void bring(key, what)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingHorizontal: 14, borderRadius: 14, backgroundColor: fire.card, borderWidth: 1, borderColor: fire.line }}
            >
              <View style={{ flex: 1 }}>
                <Text size={15} weight="bold" style={{ color: fire.ink }}>
                  {m.name}
                </Text>
                <Text size={12} style={{ color: fire.muted }}>
                  CR {crLabel(m.cr)} · {m.type}
                </Text>
              </View>
              {busy === key ? <ActivityIndicator color={fire.amber} /> : <Icon name="plus" size={18} color={fire.amber} />}
            </Pressable>
          ))}
          {found && !rows.length ? (
            <Text size={14} style={{ color: fire.muted }}>
              Nothing by that name.
            </Text>
          ) : null}
          <Text size={12} style={{ color: fire.muted }}>
            It appears beside {main.name}. You move it, attack with it and end its turns; it joins the fight you’re in.
          </Text>
        </ScrollView>
      </View>
    </BottomSheet>
  )
}

/** One creature leaving reach at a time: strike as it goes, or let it. */
export function StrikeCard({ campaignId, table }: { campaignId: string; table: TableState }) {
  const fire = useFire()
  const still = useStill()
  const [busy, setBusy] = useState<string | null>(null)
  // Only while the creature that may strike still has its reaction.
  const o = useFx(campaignId).opportunities.find((x) => table.combat?.entries.some((e) => e.tokenId === x.reactorTokenId && !e.reacted))
  if (!o) return null
  const answer = async (key: string, body: { attackId: string } | { pass: true }) => {
    setBusy(key)
    haptic.medium()
    const r = await campfireApi.strike(campaignId, o.id, body)
    setBusy(null)
    dropOpportunity(campaignId, o.id)
    if (!r.ok) void inform("Too late", r.message)
  }
  return (
    <Animated.View
      key={o.id}
      entering={still ? undefined : FadeIn.duration(180)}
      exiting={still ? undefined : FadeOut.duration(180)}
      accessibilityRole="alert"
      style={{ gap: 10, padding: 14, borderRadius: 18, borderWidth: 2, borderColor: fire.amber, backgroundColor: fire.panel, boxShadow: '0 14px 40px rgba(0,0,0,0.6)' }}
    >
      <Text style={{ fontFamily: 'Outfit_700Bold', fontSize: 17, color: fire.amber }}>
        {o.moverName || 'A creature'} is leaving {o.reactorName}’s reach
      </Text>
      <Text size={13} style={{ color: fire.muted }}>
        Strike as it goes? It uses {o.reactorName}’s reaction until its next turn.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {o.attacks.map((a) => (
          <FireButton key={a.id} label={a.name} kind="primary" busy={busy === a.id} disabled={!!busy} style={{ flexGrow: 1 }} onPress={() => void answer(a.id, { attackId: a.id })} />
        ))}
        <FireButton label="Let it go" busy={busy === 'pass'} disabled={!!busy} style={{ flexGrow: 1 }} onPress={() => void answer('pass', { pass: true })} />
      </View>
    </Animated.View>
  )
}

/** The creature whose actions show: the one picked, the one whose turn it is, or my character. */
export function actingAs(table: TableState, meId: string, picked: string | null | undefined, fallback: { character: Character | null; token: Token | null }): { character: Character | null; token: Token | null } {
  const mine = table.myRole === 'gm' ? table.tokens : myCreatures(table, meId)
  const token = picked ? mine.find((t) => t.id === picked) : undefined
  const ch = token && table.characters.find((c) => c.id === token.characterId)
  return token && ch && isFullCharacter(ch) ? { token, character: ch as Character } : fallback
}
