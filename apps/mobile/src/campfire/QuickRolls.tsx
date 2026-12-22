import { useEffect, useState } from 'react'
import { AppState, Pressable, ScrollView, View } from 'react-native'
import { SKILL_IDS, SKILLS, skillBonus, withBonus, type ArmedAttack, type Character, type Macro, type SkillId } from '@glofly/shared'
import { Text } from '@/ui/kit'
import { inform } from '@/ui/dialogs'
import { campfireApi } from './api'
import { rollAtTable, startMacro, type Adv, type AttackAt } from './actions'
import { signed, useFire } from './lib'

// Quick rolls on the phone (board C_PhoneQuick): your best skills and the macros you pinned on a
// computer, plus Normal / Advantage / Disadvantage. The choice counts for one roll (attacks too).

const CHOICES: [Adv, string][] = [
  [null, 'Normal'],
  ['adv', 'Advantage'],
  ['dis', 'Disadvantage'],
]

export function QuickRolls({
  campaignId,
  character,
  at,
  adv,
  onAdv,
  onRolled,
  onArm,
}: {
  campaignId: string
  character: Character
  at: AttackAt
  adv: Adv
  onAdv: (a: Adv) => void
  /** That roll is done: the next one is normal again */
  onRolled: () => void
  onArm: (a: ArmedAttack | null) => void
}) {
  const fire = useFire()
  const [macros, setMacros] = useState<Macro[]>([])
  const [busy, setBusy] = useState(false)
  // Macros are made on a computer: read them again when the app comes back.
  useEffect(() => {
    let gone = false
    const read = () => void campfireApi.macros(campaignId).then((r) => !gone && r.ok && setMacros(r.data.macros))
    read()
    const sub = AppState.addEventListener('change', (s) => s === 'active' && read())
    return () => {
      gone = true
      sub.remove()
    }
  }, [campaignId])

  const sheet = character.sheet
  const best = [...SKILL_IDS]
    .filter((s) => (sheet.skills[s] ?? 0) > 0)
    .sort((a, b) => skillBonus(sheet, b) - skillBonus(sheet, a))
    .slice(0, 3)
  const skills: SkillId[] = best.length ? best : ['perception']
  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
      onRolled()
    }
  }
  const d20 = adv === 'adv' ? '2d20kh1' : adv === 'dis' ? '2d20kl1' : '1d20'
  const chips = [
    ...macros
      .filter((m) => m.pinned && (!m.characterId || m.characterId === character.id))
      .map((m) => ({ key: m.id, name: m.name, detail: '', a11y: `Macro: ${m.name}`, run: async () => onArm(await startMacro(m, character, at, adv, (title, text) => void inform(title, text))) })),
    ...skills.map((s) => ({
      key: s,
      name: SKILLS[s].name,
      detail: signed(skillBonus(sheet, s)),
      a11y: `Roll ${SKILLS[s].name}, ${signed(skillBonus(sheet, s))}`,
      run: () => rollAtTable(campaignId, withBonus(d20, skillBonus(sheet, s)), { label: `${character.name}: ${SKILLS[s].name}`, characterId: character.id }),
    })),
  ]
  return (
    <View style={{ gap: 8 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} accessibilityLabel="Quick rolls" keyboardShouldPersistTaps="handled">
        {chips.map((c) => (
          <Pressable
            key={c.key}
            accessibilityRole="button"
            accessibilityLabel={c.a11y}
            disabled={busy}
            onPress={() => void go(c.run)}
            style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: c.detail ? fire.line : 'rgba(255,179,71,0.45)', backgroundColor: fire.card, opacity: pressed || busy ? 0.75 : 1 })}
          >
            <Text size={13} weight="bold" numberOfLines={1} style={{ color: fire.ink }}>
              {c.name}
            </Text>
            {c.detail ? <Text style={{ fontFamily: 'Outfit_700Bold', fontSize: 12, color: fire.amber }}>{c.detail}</Text> : null}
          </Pressable>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: 12, borderWidth: 1, borderColor: fire.line }} accessibilityRole="radiogroup" accessibilityLabel="Your next roll">
        {CHOICES.map(([key, label]) => {
          const on = adv === key
          return (
            <Pressable
              key={label}
              accessibilityRole="radio"
              accessibilityLabel={`${label} on your next roll`}
              accessibilityState={{ checked: on }}
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={() => onAdv(key)}
              style={{ flex: 1, minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: on ? fire.amberSoft : 'transparent' }}
            >
              <Text size={12} weight="bold" numberOfLines={1} style={{ color: on ? fire.amber : fire.muted }}>
                {label}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
