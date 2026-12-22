import { memo, useId, useMemo } from 'react'
import type {
  GridSettings,
  Scene,
  SceneVisionView,
  VisionArea
} from '@glofly/shared/campfire/types'
import {
  builtLamps,
  pxPerFoot,
  sightIndex,
  wallSegments,
  type Lamp
} from '@glofly/shared/campfire/vision'
import { pieceHidden, tokenCenter } from '@glofly/shared/campfire/map'
import type { Token } from '@glofly/shared/campfire/types'

// The dark, as the server says this person sees it (campfire:vision). Nothing here decides what's
// visible: whatever is outside these shapes was never sent (except a map picture's own pixels).
// How dark each part is comes from one mask: white is black on the map, black is clear.

const BIG = 100_000
const areaPath = (a: VisionArea): string =>
  a.map((ring) => `M${ring.map((q) => `${q[0]} ${q[1]}`).join('L')}Z`).join('')

/** Remembered squares, seen dimly, and by darkvision (how much of the black is laid over them). */
const SHADE = { explored: '#b4b4b4', dark: '#5c5c5c', dim: '#5c5c5c' }

export const PlayerDark = memo(function PlayerDark({
  view
}: {
  view: SceneVisionView
}): React.JSX.Element {
  const id = useId()
  const d = useMemo(
    () => ({
      bright: areaPath(view.shapes.bright),
      dim: areaPath(view.shapes.dim),
      dark: areaPath(view.shapes.dark),
      explored: view.explored.runs
        .map(([r, c, n]) => {
          const { cell, offsetX, offsetY } = view.explored
          return `M${offsetX + c * cell} ${offsetY + r * cell}h${n * cell}v${cell}h${-n * cell}Z`
        })
        .join('')
    }),
    [view]
  )
  const all = { x: -BIG, y: -BIG, width: BIG * 2, height: BIG * 2 }
  return (
    <g pointerEvents="none" className="cf-dark">
      <defs>
        <mask id={`${id}d`} maskUnits="userSpaceOnUse" {...all}>
          <rect {...all} fill="#fff" />
          <path d={d.explored} fill={SHADE.explored} shapeRendering="crispEdges" />
          <path d={d.dark} fill={SHADE.dark} fillRule="evenodd" />
          <path d={d.dim} fill={SHADE.dim} fillRule="evenodd" />
          <path d={d.bright} fill="#000" fillRule="evenodd" />
        </mask>
        <mask id={`${id}g`} maskUnits="userSpaceOnUse" {...all}>
          <path d={d.explored} fill="#fff" />
          <path d={d.dark} fill="#fff" fillRule="evenodd" />
          <path d={d.dim} fill="#000" fillRule="evenodd" />
          <path d={d.bright} fill="#000" fillRule="evenodd" />
        </mask>
        {view.glows.map((l, i) => (
          <radialGradient key={i} id={`${id}l${i}`}>
            <stop offset="0" stopColor={l.color} stopOpacity={0.34} />
            <stop offset="0.5" stopColor={l.color} stopOpacity={0.16} />
            <stop offset="1" stopColor={l.color} stopOpacity={0} />
          </radialGradient>
        ))}
      </defs>
      {view.glows.map((l, i) => (
        <circle
          key={i}
          cx={l.x}
          cy={l.y}
          r={l.radius}
          fill={`url(#${id}l${i})`}
          className={l.flicker ? 'cf-flicker' : undefined}
        />
      ))}
      {/* Darkvision and memory have no color */}
      <rect {...all} fill="#777" mask={`url(#${id}g)`} style={{ mixBlendMode: 'saturation' }} />
      <rect {...all} fill="#050407" mask={`url(#${id}d)`} />
    </g>
  )
})

/** The lamps of a scene, for the game master's own shading (their app has the whole map anyway). */
function useLamps(scene: Scene, tokens: Token[]): Lamp[] {
  const { built, grid, widthPx, heightPx, lighting } = scene
  const index = useMemo(
    () => sightIndex(lighting?.los === false ? [] : wallSegments(built).sight, widthPx, heightPx),
    [built, widthPx, heightPx, lighting?.los]
  )
  const carried = JSON.stringify(
    tokens.filter((t) => t.light).map((t) => [t.id, tokenCenter(t, grid), t.light])
  )
  return useMemo(() => {
    const per = pxPerFoot(grid)
    const held = (
      JSON.parse(carried) as [string, [number, number], NonNullable<Token['light']>][]
    ).map(([id, at, l]) => ({
      id,
      x: at[0],
      y: at[1],
      bright: l.bright,
      dim: l.dim,
      color: l.color,
      flicker: false,
      on: true
    }))
    const lights = (built.lights ?? []).filter((l) => !pieceHidden(l, built.layers))
    return builtLamps([...lights, ...held], index, per)
  }, [built, grid, index, carried])
}

/** What a game master sees: everything, with the unlit parts of a dark scene shaded. */
export const GmShade = memo(function GmShade({
  scene,
  tokens
}: {
  scene: Scene
  tokens: Token[]
}): React.JSX.Element | null {
  const id = useId()
  const lamps = useLamps(scene, tokens)
  const mode = scene.lighting?.mode
  if (!mode || mode === 'daylight') return null
  const box = { x: 0, y: 0, width: scene.widthPx, height: scene.heightPx }
  const poly = (l: Lamp): string => l.sight.points.map((q) => q.join(',')).join(' ')
  return (
    <g pointerEvents="none">
      <defs>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" {...box}>
          <rect {...box} fill="#fff" />
          {lamps.map((l, i) => (
            <polygon key={i} points={poly(l)} fill="#666" />
          ))}
          {lamps.map((l, i) => (
            <g key={i}>
              <clipPath id={`${id}c${i}`}>
                <circle cx={l.at[0]} cy={l.at[1]} r={l.bright} />
              </clipPath>
              <polygon points={poly(l)} fill="#000" clipPath={`url(#${id}c${i})`} />
            </g>
          ))}
        </mask>
      </defs>
      <rect {...box} fill="#070510" opacity={mode === 'dark' ? 0.5 : 0.24} mask={`url(#${id}m)`} />
    </g>
  )
})

/** Dashed blue: what a character sees right now (the Lighting tab, game master). */
export const SightOutline = memo(function SightOutline({
  view,
  z
}: {
  view: SceneVisionView
  z: number
}): React.JSX.Element {
  const { bright, dim, dark } = view.shapes
  return (
    <path
      d={areaPath([...bright, ...dim, ...dark])}
      fill="rgba(111,156,255,0.07)"
      fillRule="nonzero"
      stroke="#6f9cff"
      strokeWidth={2 / z}
      strokeDasharray={`${9 / z} ${6 / z}`}
      pointerEvents="none"
    />
  )
})

/** Doors on the map: a small handle to press (players only have doors they have seen). */
export const DoorHandles = memo(function DoorHandles({
  scene,
  z,
  gm,
  grid
}: {
  scene: Scene
  z: number
  gm: boolean
  grid: GridSettings
}): React.JSX.Element {
  return (
    <g className="cf-doors">
      {scene.built.walls.map((w) => {
        if (!w.door) return null
        const a = w.points[0]
        const b = w.points[w.points.length - 1]
        const at = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
        const { state, secret } = w.door
        const color = secret
          ? '#cfa8ff'
          : state === 'locked'
            ? '#ff8f7a'
            : state === 'open'
              ? '#57c27a'
              : '#ffb347'
        const r = Math.min(13 / z, grid.size * 0.24)
        const label = `${secret ? 'Secret door' : 'Door'}, ${state}`
        return (
          <g key={w.id}>
            {w.line && (
              <line
                x1={a[0]}
                y1={a[1]}
                x2={b[0]}
                y2={b[1]}
                stroke={color}
                strokeWidth={6}
                strokeDasharray={state === 'open' ? '6 8' : undefined}
                opacity={0.85}
                pointerEvents="none"
              />
            )}
            <g
              data-door={w.id}
              role="button"
              tabIndex={0}
              aria-label={gm ? `${label}. Press to change it` : `${label}. Press to use it`}
              transform={`translate(${at[0]} ${at[1]})`}
              className="cf-door"
            >
              <title>{label}</title>
              <circle r={r * 1.7} fill="transparent" />
              <circle r={r} fill="#1d1512" stroke={color} strokeWidth={r * 0.18} />
              <path
                transform={`scale(${r / 13})`}
                d={
                  state === 'locked'
                    ? 'M-4 -1V-3a4 4 0 0 1 8 0V-1M-5.5 -1h11v7h-11z'
                    : state === 'open'
                      ? 'M-5 6V-6h7M2 -6l4 2v11l-4 -1z'
                      : 'M-4.5 6V-6h9V6M2 0h.1'
                }
                fill="none"
                stroke={color}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          </g>
        )
      })}
    </g>
  )
})
