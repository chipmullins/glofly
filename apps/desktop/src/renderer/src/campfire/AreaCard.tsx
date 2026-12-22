import { useState } from 'react'
import type {
  Ability,
  Character,
  DamageType,
  GridSettings,
  Token
} from '@glofly/shared/campfire/types'
import { ABILITIES, DAMAGE_TYPES, isFullCharacter } from '@glofly/shared/campfire/types'
import { spellSaveDc } from '@glofly/shared/campfire/rules5e'
import { AREA_NAMES, tokensInArea, type SpellArea } from '@glofly/shared/campfire/areas'
import { cf } from './api'
import { useCf } from './ctx'

const MOST = 40

/** Casting at everyone inside the template on the map: one damage roll, a save for each. */
export default function AreaCard({
  area,
  grid,
  onClose
}: {
  area: SpellArea
  grid: GridSettings
  onClose: () => void
}): React.JSX.Element {
  const { t, me, isGm, say, selectedId } = useCf()
  const sheetOf = (k: Token | undefined): Character | null => {
    const c = k?.characterId ? t.characters.find((x) => x.id === k.characterId) : undefined
    return c && isFullCharacter(c) ? c : null
  }
  // Players cast with a token of theirs; game masters with any (the selected one to start with).
  const casters = t.tokens.filter(
    (k) =>
      k.layer !== 'map' && (isGm || k.controlledBy.includes(me.id) || sheetOf(k)?.ownerId === me.id)
  )
  const [casterId, setCasterId] = useState(
    () => (casters.find((k) => k.id === selectedId) ?? casters[0])?.id ?? ''
  )
  const caster = casters.find((k) => k.id === casterId)
  const sheet = sheetOf(caster)?.sheet ?? null
  const spells = sheet?.spellcasting.spells.filter((s) => s.roll) ?? []
  const [spell, setSpell] = useState('')
  const [damage, setDamage] = useState('8d6')
  const [ability, setAbility] = useState<Ability>('dex')
  const [type, setType] = useState<DamageType | ''>('')
  const [half, setHalf] = useState(true)
  const [typedDc, setTypedDc] = useState<number | null>(null)
  const dc = typedDc ?? (sheet ? spellSaveDc(sheet) : 13)
  // Ticks the person changed. A cone or line starts at its caster, who isn't in it.
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const found = tokensInArea(
    t.tokens.filter((k) => k.layer !== 'map'),
    area,
    grid
  )
  const isIn = (k: Token): boolean =>
    picked[k.id] ??
    (!(k.id === casterId && (area.kind === 'cone' || area.kind === 'line')) && k.layer !== 'gm')
  const targets = found.filter(isIn)

  const cast = async (): Promise<void> => {
    if (!caster || !targets.length || busy) return
    setBusy(true)
    const r = await cf.post(`/campfire/campaigns/${t.campaign.id}/save-spell`, {
      casterTokenId: caster.id,
      targetTokenIds: targets.map((k) => k.id),
      dc,
      ability,
      damage,
      half,
      damageType: type || null,
      name: spell || 'Spell',
      ...(isGm && targets.some((k) => k.layer === 'gm') ? { visibility: 'gm' } : {})
    })
    setBusy(false)
    if (!r.ok) return say(r.message)
    onClose()
  }
  return (
    <form
      className="cf-doorcard cf-area"
      role="dialog"
      aria-label="Cast at everyone in the area"
      onSubmit={(e) => {
        e.preventDefault()
        void cast()
      }}
    >
      <div className="cf-doorcard-head">
        <b>
          {AREA_NAMES[area.kind]}, {area.ft} ft
        </b>
        <button type="button" className="cf-ghost cf-small" onClick={onClose}>
          Close
        </button>
      </div>
      {found.length === 0 ? (
        <p className="cf-sub">Nobody you can see is inside. Click the map to move it.</p>
      ) : (
        <fieldset className="cf-area-who">
          <legend className="cf-sub">
            {targets.length} of {found.length} inside roll a save
          </legend>
          {found.map((k) => (
            <label key={k.id} className="cf-check">
              <input
                type="checkbox"
                checked={isIn(k)}
                onChange={(e) => setPicked({ ...picked, [k.id]: e.target.checked })}
              />
              {k.name || 'Someone'}
              {k.id === casterId ? ' (casting)' : k.layer === 'gm' ? ' (hidden)' : ''}
            </label>
          ))}
        </fieldset>
      )}
      {casters.length === 0 ? (
        <p className="cf-sub">You need a token on this map to cast from.</p>
      ) : (
        <>
          {casters.length > 1 && (
            <label className="cf-field">
              Who casts it
              <select value={casterId} onChange={(e) => setCasterId(e.target.value)}>
                {casters.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name || 'Someone'}
                  </option>
                ))}
              </select>
            </label>
          )}
          {spells.length > 0 && (
            <label className="cf-field">
              Spell
              <select
                value={spell}
                onChange={(e) => {
                  const s = spells.find((x) => x.name === e.target.value)
                  setSpell(s?.name ?? '')
                  if (s?.roll) setDamage(s.roll)
                }}
              >
                <option value="">Any spell</option>
                {spells.map((s) => (
                  <option key={s.name}>{s.name}</option>
                ))}
              </select>
            </label>
          )}
          <div className="cf-area-row">
            <label className="cf-field">
              Damage
              <input value={damage} maxLength={60} onChange={(e) => setDamage(e.target.value)} />
            </label>
            <label className="cf-field">
              Type
              <select value={type} onChange={(e) => setType(e.target.value as DamageType | '')}>
                <option value="">Any</option>
                {DAMAGE_TYPES.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="cf-area-row">
            <label className="cf-field">
              Save
              <select value={ability} onChange={(e) => setAbility(e.target.value as Ability)}>
                {ABILITIES.map((a) => (
                  <option key={a} value={a}>
                    {a.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
            <label className="cf-field">
              DC
              <input
                type="number"
                min={1}
                max={40}
                value={dc}
                onChange={(e) => setTypedDc(Number(e.target.value))}
              />
            </label>
          </div>
          <label className="cf-check">
            <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} />
            Half damage on a save
          </label>
          {targets.length > MOST && (
            <p className="cf-sub">One spell can hit up to {MOST} at a time. Untick some.</p>
          )}
          <button
            type="submit"
            className="cf-primary"
            disabled={busy || !targets.length || targets.length > MOST || !damage.trim()}
          >
            Cast at {targets.length}
          </button>
        </>
      )}
    </form>
  )
}
