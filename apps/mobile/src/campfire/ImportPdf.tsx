import { useState } from 'react'
import { Platform, View } from 'react-native'
import { router } from 'expo-router'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import {
  ABILITIES,
  inventoryFromItem,
  normalizeSheet,
  sheetFromPdfFields,
  sheetSpellFrom,
  type Ability,
  type PdfFields,
  type RulesSet,
  type Sheet5e,
} from '@glofly/shared'
import { Text } from '@/ui/kit'
import { inform } from '@/ui/dialogs'
import { useFire } from './lib'
import { loadBuilder, roundA } from './roundA'
import { upsertCharacter } from './store'
import { FireButton } from './ui'
import { Field, Frame } from './PhoneBuilder'

// Bringing a character in from a character sheet PDF, on phones: the same steps as on a computer
// (Bring.tsx). The PDF is read here and never uploaded; nothing is saved until the last button.

const MOST = 15 * 1024 * 1024

async function readFields(asset: DocumentPicker.DocumentPickerAsset): Promise<PdfFields> {
  const copy = Platform.OS === 'web' ? null : new File(asset.uri)
  try {
    const bytes = copy ? await copy.arrayBuffer() : await (await fetch(asset.uri)).arrayBuffer()
    // (The self-contained build: Metro can't load the helper library the usual one imports.)
    const { PDFDocument, PDFCheckBox, PDFTextField, PDFDropdown } = await import('pdf-lib/dist/pdf-lib.min.js')
    const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
    const out: PdfFields = {}
    for (const field of pdf.getForm().getFields().slice(0, 2000)) {
      const name = field.getName().slice(0, 120)
      try {
        if (field instanceof PDFTextField) out[name] = (field.getText() ?? '').slice(0, 8000)
        else if (field instanceof PDFCheckBox) out[name] = field.isChecked()
        else if (field instanceof PDFDropdown) out[name] = field.getSelected().join(', ').slice(0, 200)
      } catch {
        // A field that can't be read is skipped.
      }
    }
    return out
  } finally {
    // The picker made a copy for the app: it isn't kept.
    try {
      copy?.delete()
    } catch {
      // Already gone
    }
  }
}

/** Spells and items by their exact names in the rules; attacks the PDF listed keep their numbers. */
async function matchRules(rules: RulesSet, sheet: Sheet5e, spellNames: string[]): Promise<string[]> {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  const unmatched: string[] = []
  const spells: Sheet5e['spellcasting']['spells'] = []
  for (const name of spellNames.slice(0, 80)) {
    const hit = (await roundA.spells(rules, name)).find((s) => same(s.name, name))
    const full = hit ? await roundA.spell(rules, hit.slug) : null
    if (full) spells.push(sheetSpellFrom(full))
    else unmatched.push(name)
  }
  sheet.spellcasting.spells = spells
  const inventory: Sheet5e['inventory'] = []
  for (const it of sheet.inventory.slice(0, 80)) {
    const hit = (await roundA.items(rules, it.name)).find((r) => same(r.name, it.name))
    if (!hit) {
      inventory.push(it)
      continue
    }
    const known = sheet.attacks.find((a) => same(a.name, hit.name))
    inventory.push({ ...inventoryFromItem(hit, it.id, !!(hit.armor || hit.kind === 'shield')), qty: it.qty, notes: it.notes, ...(known ? { attackId: known.id } : {}) })
  }
  sheet.inventory = inventory
  return unmatched
}

type Found = { sheet: Sheet5e; found: string[]; missing: string[]; file: string }

export function ImportPdf({ campaignId, rules, onBack }: { campaignId: string; rules: RulesSet; onBack: () => void }) {
  const fire = useFire()
  const [step, setStep] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [got, setGot] = useState<Found | null>(null)
  const [name, setName] = useState('')
  const [nums, setNums] = useState<Record<Ability | 'ac' | 'hp' | 'speed', string> | null>(null)

  const choose = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: 'application/pdf' })
    const asset = r.canceled ? undefined : r.assets[0]
    if (!asset) return
    if ((asset.size ?? 0) > MOST) return setProblem('That PDF is bigger than 15 MB. Export just the character sheet.')
    setProblem(null)
    setStep('Reading the PDF…')
    try {
      const fields = await readFields(asset)
      if (!Object.keys(fields).length) {
        setStep(null)
        return setProblem('That PDF has no form fields to read (it may be a picture of a sheet). Use “Copy it in from another sheet” instead.')
      }
      const read = sheetFromPdfFields(fields, rules, await loadBuilder(rules))
      setStep('Matching spells and items…')
      const unmatched = await matchRules(rules, read.sheet, read.spellNames)
      const s = read.sheet
      setName(read.name)
      setNums({ ...(Object.fromEntries(ABILITIES.map((a) => [a, String(s.abilities[a])])) as Record<Ability, string>), ac: String(s.ac), hp: String(s.hp.max), speed: String(s.speed) })
      setGot({
        sheet: s,
        file: asset.name,
        found: [...read.found, ...(s.spellcasting.spells.length ? [`${s.spellcasting.spells.length} spells matched to the rules`] : [])],
        missing: [...read.missing, ...(unmatched.length ? [`Spells not in the rules: ${unmatched.join(', ')}`] : [])],
      })
    } catch {
      setProblem("That PDF couldn't be read. Try exporting it again, or copy the character in instead.")
    }
    setStep(null)
  }

  const save = async () => {
    if (!got || !nums) return
    setStep('Saving…')
    const num = (v: string, lo: number, hi: number, dflt: number) => Math.max(lo, Math.min(hi, Number.parseInt(v, 10) || dflt))
    const max = num(nums.hp, 1, 999, 1)
    const sheet: Sheet5e = {
      ...got.sheet,
      abilities: Object.fromEntries(ABILITIES.map((a) => [a, num(nums[a], 1, 30, 10)])) as Record<Ability, number>,
      ac: num(nums.ac, 0, 40, 10),
      hp: { ...got.sheet.hp, max, current: Math.min(got.sheet.hp.current, max) },
      speed: num(nums.speed, 0, 200, 0),
    }
    const r = await roundA.makeCharacter(campaignId, name.trim(), normalizeSheet(sheet))
    setStep(null)
    if (!r.ok) return void inform("Couldn't bring them over", r.message)
    upsertCharacter(campaignId, r.data)
    router.replace({ pathname: '/campfire/character/[id]', params: { id: r.data.id, campaign: campaignId } })
  }

  if (!got || !nums)
    return (
      <Frame title="Import a character sheet PDF" sub="Any filled-in 5e sheet" onClose={onBack} foot={<FireButton label={step ?? 'Choose a PDF'} kind="primary" busy={!!step} onPress={() => void choose()} />}>
        <Text size={15} style={{ color: fire.muted }}>
          Export your character as a PDF from the app or site it lives in, then pick the file here.
        </Text>
        <Text size={13} style={{ color: fire.muted }}>
          It’s read on this phone and never uploaded or kept. Features and notes come over as text on the sheet.
        </Text>
        {problem ? (
          <Text size={14} accessibilityRole="alert" style={{ color: fire.amber }}>
            {problem}
          </Text>
        ) : null}
      </Frame>
    )
  const field = (k: keyof typeof nums, label: string) => <Field label={label} numeric value={nums[k]} onChange={(v) => setNums({ ...nums, [k]: v.replace(/\D/g, '').slice(0, 3) })} />
  return (
    <Frame
      title="Check what we found"
      sub={`From ${got.file}`}
      onClose={() => setGot(null)}
      foot={<FireButton label={name.trim() ? `Bring ${name.trim()} to the table` : 'Give them a name'} kind="primary" busy={!!step} disabled={!name.trim()} onPress={() => void save()} />}
    >
      <Field label="Name" value={name} onChange={(v) => setName(v.slice(0, 60))} />
      <Text size={14} style={{ color: fire.muted }}>
        {[got.sheet.race, got.sheet.classes.map((c) => `${c.name} ${c.level}`).join(' / ')].filter(Boolean).join(' · ')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {ABILITIES.map((a) => (
          <View key={a} style={{ width: '31%' }}>
            {field(a, a.toUpperCase())}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {field('ac', 'AC')}
        {field('hp', 'HP max')}
        {field('speed', 'Speed')}
      </View>
      {got.found.map((x) => (
        <Text key={x} size={14} style={{ color: fire.ink }}>
          ✓ {x}
        </Text>
      ))}
      {got.missing.map((x) => (
        <Text key={x} size={14} style={{ color: fire.amber }}>
          {x}: fill it in on the sheet after
        </Text>
      ))}
    </Frame>
  )
}
