import { memo, useMemo } from 'react'
import { Pressable, View } from 'react-native'
import Svg, { Circle, Defs, Mask, Path, RadialGradient, Rect, Stop } from 'react-native-svg'
import { DOOR_REACH_FT, doorDistanceFt, LIGHT_PRESETS, lightsOn, type Character, type Scene, type SceneVisionView, type TableState, type Token, type VisionArea } from '@glofly/shared'
import { Text } from '@/ui/kit'
import { Icon } from '@/ui/icons'
import { inform } from '@/ui/dialogs'
import { haptic } from '@/constellations/motion'
import { campfireApi } from './api'
import { controls, useFire } from './lib'
import { storeToken } from './store'
import { FireButton } from './ui'

// Campfire 1.1 on phones: the dark as the server says this player sees it, doors to tap, and
// lighting a torch. The app only draws: creatures and rooms out of sight never reach the phone.
// Drawing walls and lights stays on computers.

const areaPath = (a: VisionArea): string => a.map((ring) => `M${ring.map((q) => `${q[0]} ${q[1]}`).join('L')}Z`).join('')

export const DarkLayer = memo(function DarkLayer({ view, w, h }: { view: SceneVisionView; w: number; h: number }) {
  const d = useMemo(() => {
    const { cell, offsetX, offsetY, runs } = view.explored
    return {
      bright: areaPath(view.shapes.bright),
      dim: areaPath(view.shapes.dim),
      dark: areaPath(view.shapes.dark),
      explored: runs.map(([r, c, n]) => `M${offsetX + c * cell} ${offsetY + r * cell}h${n * cell}v${cell}h${-n * cell}Z`).join(''),
    }
  }, [view])
  return (
    <Svg width={w} height={h} style={{ position: 'absolute', left: 0, top: 0 }} pointerEvents="none">
      <Defs>
        {/* White is black on the map, black is clear, gray in between */}
        <Mask id="cf-dark" maskUnits="userSpaceOnUse" x={0} y={0} width={w} height={h}>
          <Rect x={0} y={0} width={w} height={h} fill="#fff" />
          <Path d={d.explored} fill="#b4b4b4" />
          <Path d={d.dark} fill="#5c5c5c" fillRule="evenodd" />
          <Path d={d.dim} fill="#5c5c5c" fillRule="evenodd" />
          <Path d={d.bright} fill="#000" fillRule="evenodd" />
        </Mask>
        {view.glows.map((g, i) => (
          <RadialGradient key={i} id={`cf-glow${i}`} gradientUnits="userSpaceOnUse" cx={g.x} cy={g.y} r={g.radius}>
            <Stop offset="0" stopColor={g.color} stopOpacity={0.34} />
            <Stop offset="0.5" stopColor={g.color} stopOpacity={0.16} />
            <Stop offset="1" stopColor={g.color} stopOpacity={0} />
          </RadialGradient>
        ))}
      </Defs>
      {view.glows.map((g, i) => (
        <Circle key={i} cx={g.x} cy={g.y} r={g.radius} fill={`url(#cf-glow${i})`} />
      ))}
      <Rect x={0} y={0} width={w} height={h} fill="#050407" mask="url(#cf-dark)" />
    </Svg>
  )
})

/** A door's handle: the same size on screen whatever the zoom, above the tokens (someone standing at a door would cover it). */
export function DoorHandles({ scene, zoom, onDoor }: { scene: Scene; zoom: number; onDoor: (id: string) => void }) {
  const fire = useFire()
  return (
    <>
      {scene.built.walls.map((w) => {
        if (!w.door) return null
        const a = w.points[0]
        const b = w.points[w.points.length - 1]
        const size = 38 / zoom
        const face = 26 / zoom
        const { state, secret } = w.door
        const color = secret ? '#cfa8ff' : state === 'locked' ? fire.red : state === 'open' ? fire.green : fire.amber
        return (
          <Pressable
            key={w.id}
            accessibilityRole="button"
            accessibilityLabel={`${secret ? 'Secret door' : 'Door'}, ${state}`}
            onPress={() => {
              haptic.light()
              onDoor(w.id)
            }}
            style={{ position: 'absolute', left: (a[0] + b[0]) / 2 - size / 2, top: (a[1] + b[1]) / 2 - size / 2, width: size, height: size, alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}
          >
            <View style={{ width: face, height: face, borderRadius: face / 2, backgroundColor: '#1d1512', borderWidth: 2 / zoom, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
              <Svg width={face * 0.6} height={face * 0.6} viewBox="-8 -8 16 16">
                <Path
                  d={state === 'locked' ? 'M-4 -1V-3a4 4 0 0 1 8 0V-1M-5.5 -1h11v7h-11z' : state === 'open' ? 'M-5 6V-6h7M2 -6l4 2v11l-4 -1z' : 'M-4.5 6V-6h9V6M2 0h.1'}
                  fill="none"
                  stroke={color}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
            </View>
          </Pressable>
        )
      })}
    </>
  )
}

/** The card a door opens (board C_PhoneDark): open or close it, or ask about a locked one. */
export function DoorCard({ table, wallId, meId, onClose }: { table: TableState; wallId: string; meId: string; onClose: () => void }) {
  const fire = useFire()
  const scene = table.scene
  const wall = scene?.built.walls.find((w) => w.id === wallId)
  if (!scene || !wall?.door) return null
  const door = wall.door
  const gm = table.myRole === 'gm'
  const near = table.tokens.find((t) => t.layer !== 'gm' && controls(t, meId, table.characters) && doorDistanceFt(t, wall.points, scene.grid) <= DOOR_REACH_FT + 0.01)
  const asked = table.requests?.find((r) => r.wallId === wallId && r.createdBy === meId)
  const run = async (p: Promise<{ ok: boolean; message?: string }>, close = false) => {
    haptic.light()
    const r = await p
    if (!r.ok) void inform("Couldn't do that", r.message ?? 'Try again.')
    else if (close) onClose()
  }
  const set = (state: 'open' | 'closed' | 'locked') => void run(campfireApi.door(scene.id, wallId, state), true)
  const line = (text: string) => (
    <Text size={14} style={{ color: fire.muted }}>
      {text}
    </Text>
  )
  return (
    <View accessibilityViewIsModal style={{ gap: 10, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: fire.amber, backgroundColor: fire.panel }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text accessibilityRole="header" style={{ flex: 1, fontFamily: 'Outfit_700Bold', fontSize: 16, color: fire.ink }}>
          {door.secret ? 'Secret door' : door.state === 'locked' ? 'Locked door' : 'Door'}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="x" size={18} color={fire.muted} />
        </Pressable>
      </View>
      {gm ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['open', 'closed', 'locked'] as const).map((s) => (
            <FireButton key={s} label={s === 'open' ? 'Open' : s === 'closed' ? 'Close' : 'Lock'} kind={s === 'open' ? 'primary' : 'card'} height={44} disabled={door.state === s} style={{ flex: 1 }} onPress={() => set(s)} />
          ))}
        </View>
      ) : !near ? (
        line('Move your character next to it first.')
      ) : door.state !== 'locked' ? (
        door.playersOpen ? (
          <FireButton label={door.state === 'open' ? 'Close the door' : 'Open the door'} kind="primary" onPress={() => set(door.state === 'open' ? 'closed' : 'open')} />
        ) : (
          line('The game master opens this one. Tell them you’d like to.')
        )
      ) : asked && asked.total === null ? (
        asked.dc === null ? (
          line('Asked the game master. Waiting for their answer…')
        ) : (
          <FireButton label={asked.kind === 'pick' ? 'Roll to pick the lock' : 'Roll to force it'} icon="dice" kind="primary" onPress={() => void run(campfireApi.rollRequest(asked.id))} />
        )
      ) : (
        <>
          {line(`${asked ? `You rolled ${asked.total}. ` : ''}It won’t open. Ask the game master to:`)}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <FireButton label="Pick the lock" kind="primary" height={44} style={{ flex: 1 }} onPress={() => void run(campfireApi.askDoor(scene.id, wallId, near.id, 'pick'))} />
            <FireButton label="Force it" height={44} style={{ flex: 1 }} onPress={() => void run(campfireApi.askDoor(scene.id, wallId, near.id, 'force'))} />
          </View>
        </>
      )}
    </View>
  )
}

/** Light or put out what the character carries (only on scenes where it matters). */
export function TorchRow({ campaignId, table, character, token }: { campaignId: string; table: TableState; character: Character | null; token: Token | null }) {
  if (!character || !token || !table.scene?.lighting || table.scene.lighting.mode === 'daylight' || token.light?.from === 'gm') return null
  const can = lightsOn(character.sheet)
  if (!can.length && !token.light) return null
  const set = async (preset: string | null) => {
    haptic.light()
    const r = await campfireApi.tokenLight(token.id, preset)
    if (!r.ok) void inform("Couldn't change your light", r.message)
    else storeToken(campaignId, r.data)
  }
  if (token.light) return <FireButton label="Put out your light" height={44} size={14} onPress={() => void set(null)} />
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {can.slice(0, 3).map((id) => {
        const p = LIGHT_PRESETS.find((l) => l.id === id)!
        return <FireButton key={id} label={id === 'magic' ? 'Cast Light' : `Light a ${p.name.toLowerCase()}`} kind="amber" height={44} size={14} style={{ flexGrow: 1 }} onPress={() => void set(id)} />
      })}
    </View>
  )
}

