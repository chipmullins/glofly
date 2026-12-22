import { useState } from 'react'
import type {
  BuiltLight,
  BuiltMap,
  Campaign,
  DoorRequest,
  Scene,
  SceneLighting,
  TokenVision
} from '@glofly/shared/campfire/types'
import { isFullCharacter, LIGHTING_DEFAULT } from '@glofly/shared/campfire/types'
import { LIGHT_PRESETS, parseSenses } from '@glofly/shared/campfire/vision'
import { cf } from './api'
import { useCf } from './ctx'
import type { NewLight, Picked, WallMode } from './WallsTool'

// The game master's Lighting tab (boards C_WallsTool and C_Lighting): what's selected on the map,
// the scene's lights, how dark it is, what players see and remember, and locked-door requests.

function Switch({
  on,
  onChange,
  label,
  hint
}: {
  on: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
}): React.JSX.Element {
  return (
    <label className="cf-lswitch">
      <span>
        <b>{label}</b>
        {hint && <span className="cf-sub">{hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={on}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  )
}

function Seg<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <div className="cf-seg cf-seg--fill" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          className={value === id ? 'cf-chip cf-chip--on' : 'cf-chip'}
          onClick={() => onChange(id)}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

const lightLine = (l: Pick<BuiltLight, 'bright' | 'dim' | 'flicker'>): string =>
  `Bright ${l.bright} ft · dim to ${l.dim} ft${l.flicker ? ' · flickers' : ''}`

export default function LightPanel({
  scene,
  picked,
  setPicked,
  onMap,
  patchScene,
  mode,
  setMode,
  newLight,
  setNewLight,
  sightOf,
  setSightOf,
  onRevealRoom
}: {
  scene: Scene
  picked: Picked
  setPicked: (p: Picked) => void
  onMap: (b: BuiltMap) => void
  patchScene: (body: Record<string, unknown>) => Promise<void>
  /** null: the walls tool is off */
  mode: WallMode | null
  setMode: (m: WallMode) => void
  newLight: NewLight
  setNewLight: (l: NewLight) => void
  /** The character whose sight is outlined on the map */
  sightOf: string | null
  setSightOf: (userId: string | null) => void
  /** Then a click on the map gives players the room around it */
  onRevealRoom: () => void
}): React.JSX.Element {
  const { t, ctl, say } = useCf()
  const [page, setPage] = useState<'walls' | 'light'>(mode ? 'walls' : 'light')
  const [lastMode, setLastMode] = useState(mode)
  if (lastMode !== mode) {
    setLastMode(mode)
    if (mode) setPage('walls')
  }
  const { built } = scene
  const wall = picked?.kind === 'wall' ? built.walls.find((w) => w.id === picked.id) : undefined
  const light = picked?.kind === 'light' ? built.lights?.find((l) => l.id === picked.id) : undefined
  const setWall = (change: Partial<typeof wall & object>): void =>
    onMap({
      ...built,
      walls: built.walls.map((w) => (w.id === wall?.id ? { ...w, ...change } : w))
    })
  const setLight = (id: string, change: Partial<BuiltLight>): void =>
    onMap({ ...built, lights: built.lights?.map((l) => (l.id === id ? { ...l, ...change } : l)) })
  const lighting = scene.lighting
  const setLighting = (change: Partial<SceneLighting>): void =>
    void patchScene({ lighting: { ...(lighting ?? LIGHTING_DEFAULT), ...change } })
  const carried = t.tokens.filter((k) => k.light)
  const pcs = t.characters.filter((c) => c.kind === 'pc' && c.ownerId)
  const chosen = pcs.find((c) => c.ownerId === sightOf)
  const chosenToken = chosen && t.tokens.find((k) => k.characterId === chosen.id)
  const sheetSenses =
    chosen && isFullCharacter(chosen)
      ? parseSenses(chosen.sheet.senses)
      : { darkvision: 0, blindsight: 0, truesight: 0 }
  const senses = chosenToken?.vision ?? sheetSenses
  const setSenses = async (vision: TokenVision | null): Promise<void> => {
    if (!chosenToken) return
    const r = await cf.patch<typeof chosenToken>(`/campfire/tokens/${chosenToken.id}`, { vision })
    if (!r.ok) say(r.message)
    else ctl.upsertToken(r.data)
  }

  return (
    <div className="cf-panel cf-light">
      <DoorRequests requests={t.requests ?? []} />
      <Seg
        label="Lighting pages"
        value={page}
        options={[
          ['walls', 'Walls and lights'],
          ['light', 'Lighting']
        ]}
        onChange={setPage}
      />
      {page === 'walls' ? (
        <>
          {!mode && (
            <button type="button" className="cf-primary" onClick={() => setMode('wall')}>
              Draw walls and lights
            </button>
          )}
          {wall?.door && (
            <section className="cf-lcard cf-lcard--hot">
              <span className="cf-lkey">Selected · Door</span>
              <Seg
                label="Door state"
                value={wall.door.state}
                options={[
                  ['open', 'Open'],
                  ['closed', 'Closed'],
                  ['locked', 'Locked']
                ]}
                onChange={(state) => setWall({ door: { ...wall.door!, state } })}
              />
              <Switch
                label="Secret door"
                hint="Players see a wall until you open it"
                on={!!wall.door.secret}
                onChange={(v) => {
                  const rest = { ...wall.door! }
                  delete rest.secret
                  setWall({ door: v ? { ...rest, secret: true } : rest })
                }}
              />
              <Switch
                label="Players can open it"
                hint="Only when their character is next to it"
                on={!!wall.door.playersOpen}
                onChange={(v) => {
                  const rest = { ...wall.door! }
                  delete rest.playersOpen
                  setWall({ door: v ? { ...rest, playersOpen: true } : rest })
                }}
              />
              <p className="cf-sub">
                Locked: a player next to it can ask to pick the lock or force it. You set how hard
                it is when they ask.
              </p>
            </section>
          )}
          {wall && !wall.door && (
            <section className="cf-lcard cf-lcard--hot">
              <span className="cf-lkey">Selected · Wall</span>
              <Seg
                label="Kind of wall"
                value={wall.kind ?? 'wall'}
                options={[
                  ['wall', 'Wall'],
                  ['window', 'Window'],
                  ['invisible', 'Invisible']
                ]}
                onChange={(k) => setWall({ kind: k === 'wall' ? undefined : k })}
              />
              <p className="cf-sub">
                A wall stops sight, light and movement. You can see through a window or an invisible
                wall, but not walk through.
              </p>
            </section>
          )}
          {light && (
            <section className="cf-lcard cf-lcard--hot">
              <span className="cf-lkey">Selected · Light</span>
              <div className="cf-field-grid">
                <label className="cf-field">
                  Bright (ft)
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={light.bright}
                    onChange={(e) => {
                      const bright = Math.max(0, Math.min(300, Number(e.target.value) || 0))
                      setLight(light.id, { bright, dim: Math.max(1, bright, light.dim) })
                    }}
                  />
                </label>
                <label className="cf-field">
                  Dim to (ft)
                  <input
                    type="number"
                    min={1}
                    max={600}
                    value={light.dim}
                    onChange={(e) =>
                      setLight(light.id, {
                        dim: Math.max(1, light.bright, Math.min(600, Number(e.target.value) || 0))
                      })
                    }
                  />
                </label>
                <label className="cf-field">
                  Color
                  <input
                    type="color"
                    value={light.color}
                    onChange={(e) => setLight(light.id, { color: e.target.value })}
                  />
                </label>
              </div>
              <Switch
                label="Flickers"
                on={light.flicker}
                onChange={(flicker) => setLight(light.id, { flicker })}
              />
            </section>
          )}
          {picked && (wall || light) && (
            <button
              type="button"
              className="cf-ghost cf-small"
              onClick={() => {
                onMap(
                  light
                    ? { ...built, lights: built.lights?.filter((l) => l.id !== light.id) }
                    : { ...built, walls: built.walls.filter((w) => w.id !== wall!.id) }
                )
                setPicked(null)
              }}
            >
              Remove it
            </button>
          )}
          <section className="cf-lcard">
            <h3 className="cf-h3">Lights in this scene</h3>
            {!built.lights?.length && !carried.length && <p className="cf-sub">None yet.</p>}
            {built.lights?.map((l, i) => (
              <div key={l.id} className="cf-lrow">
                <span className="cf-ldot" style={{ background: l.color }} />
                <button type="button" onClick={() => setPicked({ kind: 'light', id: l.id })}>
                  <b>Light {i + 1}</b>
                  <span className="cf-sub">{lightLine(l)}</span>
                </button>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Light ${i + 1} on`}
                  checked={l.on}
                  onChange={(e) => setLight(l.id, { on: e.target.checked })}
                />
              </div>
            ))}
            {carried.map((k) => (
              <div key={k.id} className="cf-lrow">
                <span className="cf-ldot" style={{ background: k.light!.color }} />
                <span>
                  <b>{k.name || 'A token'}&apos;s light</b>
                  <span className="cf-sub">
                    Carried · {lightLine({ ...k.light!, flicker: false })}
                    {k.light!.from === 'sheet' ? ' · from the sheet' : ''}
                  </span>
                </span>
              </div>
            ))}
          </section>
          <section className="cf-lcard">
            <h3 className="cf-h3">Quick lights</h3>
            <div className="cf-seg">
              {LIGHT_PRESETS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={
                    mode === 'light' &&
                    newLight.bright === l.bright &&
                    newLight.dim === l.dim &&
                    newLight.color === l.color
                      ? 'cf-chip cf-chip--on'
                      : 'cf-chip'
                  }
                  onClick={() => {
                    setNewLight({
                      bright: l.bright,
                      dim: l.dim,
                      color: l.color,
                      flicker: l.flicker
                    })
                    setMode('light')
                  }}
                >
                  {l.name} {l.bright}/{l.dim}
                </button>
              ))}
            </div>
          </section>
          <p className="cf-sub">
            Rooms from the map builder already have walls and doors. A map picture needs its walls
            drawn here, or import a .dd2vtt file that has them (Add → Import a map).
          </p>
        </>
      ) : (
        <>
          <section className="cf-lcard">
            <h3 className="cf-h3">Scene lighting</h3>
            {!lighting && (
              <p className="cf-sub">
                This scene only uses the fog you paint. Pick a light level to turn lighting on.
              </p>
            )}
            <Seg
              label="Scene lighting"
              value={lighting?.mode ?? ('' as SceneLighting['mode'])}
              options={[
                ['daylight', 'Daylight'],
                ['dim', 'Dim'],
                ['dark', 'Darkness']
              ]}
              onChange={(m) => setLighting({ mode: m })}
            />
            <p className="cf-sub">
              Darkness: players only see by light and darkvision. In daylight, walls still hide
              rooms.
            </p>
            {lighting && (
              <>
                <Switch
                  label="Line of sight"
                  hint="Walls hide what's behind them"
                  on={lighting.los}
                  onChange={(los) => setLighting({ los })}
                />
                <Switch
                  label="Remember explored areas"
                  hint="Players keep a dim map of where they've been"
                  on={lighting.remember}
                  onChange={(remember) => setLighting({ remember })}
                />
                <div className="cf-seg">
                  <button
                    type="button"
                    className="cf-ghost cf-small"
                    onClick={async () => {
                      const r = await cf.post(`/campfire/scenes/${scene.id}/forget`)
                      say(r.ok ? 'Players start this map afresh.' : r.message)
                    }}
                  >
                    Forget explored areas
                  </button>
                  <button
                    type="button"
                    className="cf-ghost cf-small"
                    title="Then click inside the room"
                    onClick={onRevealRoom}
                  >
                    Reveal a room…
                  </button>
                  <button
                    type="button"
                    className="cf-ghost cf-small"
                    onClick={() => void patchScene({ lighting: null })}
                  >
                    Turn lighting off
                  </button>
                </div>
              </>
            )}
          </section>
          {lighting && (
            <section className="cf-lcard">
              <h3 className="cf-h3">Players see</h3>
              <Seg
                label="Players see"
                value={t.campaign.settings.partyVision ?? 'own'}
                options={[
                  ['own', 'Their own character'],
                  ['party', 'The whole party']
                ]}
                onChange={async (partyVision) => {
                  const r = await cf.patch<Campaign>(`/campfire/campaigns/${t.campaign.id}`, {
                    settings: { partyVision }
                  })
                  if (!r.ok) say(r.message)
                  else
                    ctl.update((s) => ({
                      ...s,
                      campaign: { ...s.campaign, settings: r.data.settings }
                    }))
                }}
              />
              <p className="cf-sub">
                A player without a token on this map sees what the party sees.
              </p>
            </section>
          )}
          {lighting && pcs.length > 0 && (
            <section className="cf-lcard">
              <h3 className="cf-h3">A character&apos;s vision</h3>
              <div className="cf-seg">
                {pcs.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={sightOf === c.ownerId}
                    className={sightOf === c.ownerId ? 'cf-chip cf-chip--on' : 'cf-chip'}
                    onClick={() => setSightOf(sightOf === c.ownerId ? null : c.ownerId)}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
              {chosen && !chosenToken && (
                <p className="cf-sub">{chosen.name} isn&apos;t on this map.</p>
              )}
              {chosen && chosenToken && (
                <>
                  <p className="cf-sub">
                    Dashed blue on the map: what {chosen.name} sees right now.{' '}
                    {chosenToken.vision ? 'Senses set by you.' : 'Senses from the sheet.'}
                  </p>
                  <div className="cf-field-grid">
                    {(['darkvision', 'blindsight', 'truesight'] as const).map((k) => (
                      <label key={`${chosenToken.id}${k}${senses[k]}`} className="cf-field">
                        {k[0].toUpperCase() + k.slice(1)} (ft)
                        <input
                          type="number"
                          min={0}
                          max={1000}
                          step={10}
                          defaultValue={senses[k]}
                          onBlur={(e) => {
                            const v = Math.max(0, Math.min(1000, Number(e.target.value) || 0))
                            if (v !== senses[k]) void setSenses({ ...senses, [k]: v })
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  {chosenToken.vision && (
                    <button
                      type="button"
                      className="cf-ghost cf-small"
                      onClick={() => void setSenses(null)}
                    >
                      Use the sheet&apos;s senses
                    </button>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  )
}

/** Players at locked doors: set how hard it is, see what they rolled, open it or not. */
function DoorRequests({ requests }: { requests: DoorRequest[] }): React.JSX.Element | null {
  const { t, say } = useCf()
  const [dcs, setDcs] = useState<Record<string, string>>({})
  if (!requests.length) return null
  const send = async (p: Promise<{ ok: boolean; message?: string }>): Promise<void> => {
    const r = await p
    if (!r.ok) say(r.message ?? "That didn't work.")
  }
  return (
    <section className="cf-lcard cf-lcard--hot" aria-label="Locked doors">
      <span className="cf-lkey">Locked door</span>
      {requests.map((r) => {
        const who = t.tokens.find((k) => k.id === r.tokenId)?.name || 'Someone'
        return (
          <div key={r.id} className="cf-lreq">
            <b>
              {who} wants to {r.kind === 'pick' ? 'pick the lock' : 'force the door'}
            </b>
            {r.dc === null ? (
              <form
                className="cf-lrow"
                onSubmit={(e) => {
                  e.preventDefault()
                  void send(
                    cf.post(`/campfire/requests/${r.id}/dc`, { dc: Number(dcs[r.id] ?? 15) })
                  )
                }}
              >
                <label className="cf-field cf-field--row">
                  DC
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={dcs[r.id] ?? '15'}
                    onChange={(e) => setDcs({ ...dcs, [r.id]: e.target.value })}
                  />
                </label>
                <button type="submit" className="cf-primary cf-small">
                  Let them roll
                </button>
              </form>
            ) : (
              <p className="cf-sub">
                {r.total === null
                  ? `DC ${r.dc}. Waiting for their roll…`
                  : `Rolled ${r.total} against DC ${r.dc}: ${r.total >= r.dc ? 'it works' : "it doesn't"}`}
              </p>
            )}
            <div className="cf-seg">
              <button
                type="button"
                className={
                  r.total !== null && r.dc !== null && r.total >= r.dc
                    ? 'cf-primary cf-small'
                    : 'cf-ghost cf-small'
                }
                onClick={() =>
                  void send(
                    cf.post(`/campfire/scenes/${r.sceneId}/doors/${r.wallId}`, { state: 'open' })
                  )
                }
              >
                Open the door
              </button>
              <button
                type="button"
                className="cf-ghost cf-small"
                onClick={() => void send(cf.del(`/campfire/requests/${r.id}`))}
              >
                Dismiss
              </button>
            </div>
          </div>
        )
      })}
    </section>
  )
}
