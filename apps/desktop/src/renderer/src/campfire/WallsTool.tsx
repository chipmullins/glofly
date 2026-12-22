import { useEffect, useRef, useState } from 'react'
import type { BuiltLight, BuiltMap, BuiltWall, Point, Scene } from '@glofly/shared/campfire/types'
import { cellMiddle, cutWalls, pxPerFoot } from '@glofly/shared/campfire/vision'
import { pieceId } from './api'

// Drawing walls, doors, windows and lights over the map (game master; the C_WallsTool board).
// Changes show at once and are saved together half a second later.

export type WallMode = 'select' | 'wall' | 'door' | 'window' | 'light' | 'erase'
const WALL_MODES: { id: WallMode; label: string }[] = [
  { id: 'select', label: 'Select' },
  { id: 'wall', label: 'Wall' },
  { id: 'door', label: 'Door' },
  { id: 'window', label: 'Window' },
  { id: 'light', label: 'Light' },
  { id: 'erase', label: 'Erase' }
]
export type Picked = { kind: 'wall' | 'light'; id: string } | null
export type NewLight = Pick<BuiltLight, 'bright' | 'dim' | 'color' | 'flicker'>

const COLORS = { wall: '#6f9cff', window: '#8fe0ff', invisible: '#b8b8c8' }

export function WallsLayer({
  scene,
  z,
  toWorld,
  mode,
  picked,
  onPick,
  newLight,
  onChange
}: {
  scene: Scene
  z: number
  toWorld: (x: number, y: number) => Point
  mode: WallMode
  picked: Picked
  onPick: (p: Picked) => void
  newLight: NewLight
  onChange: (built: BuiltMap) => void
}): React.JSX.Element {
  const { built, grid: g } = scene
  const [draft, setDraft] = useState<Point[] | null>(null)
  const [hover, setHover] = useState<Point | null>(null)
  const [moving, setMoving] = useState<{ id: string; at: Point } | null>(null)
  const [lastMode, setLastMode] = useState(mode)
  if (lastMode !== mode) {
    setLastMode(mode)
    setDraft(null)
  }
  const drawing = mode === 'wall' || mode === 'door' || mode === 'window'
  // Corners snap to the grid's corners and the middles between them (Alt: anywhere).
  const snap = (p: Point, free: boolean): Point => {
    if (free || g.type === 'hex') return [Math.round(p[0]), Math.round(p[1])]
    const half = g.size / 2
    return [
      Math.round(g.offsetX + Math.round((p[0] - g.offsetX) / half) * half),
      Math.round(g.offsetY + Math.round((p[1] - g.offsetY) / half) * half)
    ]
  }
  const line = scene.backgroundFileId ? { line: true as const } : {}
  const add = (walls: BuiltWall[]): void =>
    onChange({ ...built, walls: [...built.walls, ...walls] })
  const finish = (pts: Point[]): void => {
    setDraft(null)
    const clean = pts.filter((q, i) => !i || q[0] !== pts[i - 1][0] || q[1] !== pts[i - 1][1])
    if (clean.length < 2) return
    const id = pieceId('w')
    if (mode === 'wall') return add([{ id, points: clean, ...line }])
    // A door or window takes the place of the wall it's drawn on.
    const kind =
      mode === 'door'
        ? { door: { state: 'closed' as const, playersOpen: true as const } }
        : { kind: 'window' as const }
    const rest = cutWalls(built.walls, clean[0], clean[clean.length - 1], () => pieceId('w'))
    onChange({ ...built, walls: [...rest, { id, points: clean, ...kind, ...line }] })
    onPick({ kind: 'wall', id })
  }
  const latest = useRef({ draft, finish })
  useEffect(() => {
    latest.current = { draft, finish }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return
      const { draft: d, finish: done } = latest.current
      if (e.key === 'Enter' && d) {
        e.preventDefault()
        done(d)
      } else if (e.key === 'Escape' && d) {
        e.stopPropagation()
        setDraft(null)
      } else if (e.key === 'Backspace' && d) {
        e.preventDefault()
        setDraft(d.length > 1 ? d.slice(0, -1) : null)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const hit = (e: React.PointerEvent): Picked => {
    const el = (e.target as Element).closest('[data-light],[data-wall]')
    if (!el) return null
    const light = el.getAttribute('data-light')
    return light
      ? { kind: 'light', id: light }
      : { kind: 'wall', id: el.getAttribute('data-wall')! }
  }
  const down = (e: React.PointerEvent): void => {
    if (e.button !== 0 || e.shiftKey) return
    e.stopPropagation()
    const at = toWorld(e.clientX, e.clientY)
    if (drawing) {
      const q = snap(at, e.altKey)
      const last = draft?.[draft.length - 1]
      if (last && last[0] === q[0] && last[1] === q[1]) return finish(draft!)
      const next = [...(draft ?? []), q]
      // Doors and windows are one straight piece.
      if (mode !== 'wall' && next.length === 2) return finish(next)
      return setDraft(next)
    }
    const what = hit(e)
    if (mode === 'light') {
      if (what?.kind === 'light') return onPick(what)
      const [x, y] = e.altKey ? at : cellMiddle(at, g)
      const id = pieceId('l')
      onChange({
        ...built,
        lights: [
          ...(built.lights ?? []),
          { id, x: Math.round(x), y: Math.round(y), ...newLight, on: true }
        ]
      })
      return onPick({ kind: 'light', id })
    }
    if (mode === 'erase') {
      if (!what) return
      onPick(null)
      return onChange(
        what.kind === 'light'
          ? { ...built, lights: (built.lights ?? []).filter((l) => l.id !== what.id) }
          : { ...built, walls: built.walls.filter((w) => w.id !== what.id) }
      )
    }
    onPick(what)
    if (what?.kind === 'light') {
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
      setMoving({ id: what.id, at })
    }
  }
  const move = (e: React.PointerEvent): void => {
    const at = toWorld(e.clientX, e.clientY)
    if (drawing) setHover(snap(at, e.altKey))
    if (moving) {
      e.stopPropagation()
      setMoving({ ...moving, at: e.altKey ? at : cellMiddle(at, g) })
    }
  }
  const up = (e: React.PointerEvent): void => {
    if (!moving) return
    e.stopPropagation()
    const { id, at } = moving
    setMoving(null)
    const was = built.lights?.find((l) => l.id === id)
    if (was && Math.hypot(was.x - at[0], was.y - at[1]) > 6)
      onChange({
        ...built,
        lights: built.lights!.map((l) =>
          l.id === id ? { ...l, x: Math.round(at[0]), y: Math.round(at[1]) } : l
        )
      })
  }
  const per = pxPerFoot(g)
  const path = (p: Point[]): string => p.map((q) => q.join(',')).join(' ')
  return (
    <g
      className={`cf-walls cf-walls--${mode}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onDoubleClick={(e) => {
        e.stopPropagation()
        if (draft) finish(draft)
      }}
    >
      <rect
        x={-2000}
        y={-2000}
        width={scene.widthPx + 4000}
        height={scene.heightPx + 4000}
        fill="transparent"
      />
      {built.walls.map((w) => {
        const on = picked?.kind === 'wall' && picked.id === w.id
        const color = w.door
          ? w.door.secret
            ? '#cfa8ff'
            : w.door.state === 'locked'
              ? '#ff8f7a'
              : '#ffb347'
          : COLORS[w.kind ?? 'wall']
        return (
          <g key={w.id} data-wall={w.id} opacity={w.hidden ? 0.4 : 1}>
            <polyline
              points={path(w.points)}
              fill="none"
              stroke="transparent"
              strokeWidth={16 / z}
            />
            {on && (
              <polyline
                points={path(w.points)}
                fill="none"
                stroke="#fff3df"
                strokeWidth={9 / z}
                strokeLinecap="round"
              />
            )}
            <polyline
              points={path(w.points)}
              fill="none"
              stroke={color}
              strokeWidth={(w.door ? 6 : 4) / z}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={
                w.kind === 'window'
                  ? `${7 / z} ${6 / z}`
                  : w.kind === 'invisible'
                    ? `${2 / z} ${7 / z}`
                    : w.door?.state === 'open'
                      ? `${4 / z} ${8 / z}`
                      : undefined
              }
            />
            {w.points.map((q, i) => (
              <circle key={i} cx={q[0]} cy={q[1]} r={3.5 / z} fill={color} />
            ))}
          </g>
        )
      })}
      {(built.lights ?? []).map((l) => {
        const on = picked?.kind === 'light' && picked.id === l.id
        const at = moving?.id === l.id ? moving.at : [l.x, l.y]
        return (
          <g
            key={l.id}
            data-light={l.id}
            transform={`translate(${at[0]} ${at[1]})`}
            opacity={l.on ? 1 : 0.45}
          >
            {(on || mode === 'light') && (
              <g pointerEvents="none" fill="none" stroke={l.color} strokeWidth={2 / z}>
                <circle r={l.bright * per} />
                <circle r={l.dim * per} strokeDasharray={`${7 / z} ${6 / z}`} />
              </g>
            )}
            <circle
              r={14 / z}
              fill="#241712"
              stroke={on ? '#fff3df' : l.color}
              strokeWidth={2.5 / z}
            />
            <path
              transform={`scale(${1 / z})`}
              d="M0 -8c4 4 5 6 5 9a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 2 2 2 1-2 0-4 1-7z"
              fill={l.color}
            />
          </g>
        )
      })}
      {draft && (
        <g pointerEvents="none">
          <polyline
            points={path([...draft, ...(hover ? [hover] : [])])}
            fill="none"
            stroke={mode === 'door' ? '#ffb347' : COLORS[mode === 'window' ? 'window' : 'wall']}
            strokeWidth={5 / z}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          {draft.map((q, i) => (
            <circle key={i} cx={q[0]} cy={q[1]} r={5 / z} fill="#fff3df" />
          ))}
        </g>
      )}
      {drawing && hover && (
        <circle
          cx={hover[0]}
          cy={hover[1]}
          r={6 / z}
          fill="none"
          stroke="#fff3df"
          strokeWidth={2 / z}
          pointerEvents="none"
        />
      )}
    </g>
  )
}

/** The line over the map while the walls tool is on. */
export function WallsBar({
  mode,
  setMode,
  onDone
}: {
  mode: WallMode
  setMode: (m: WallMode) => void
  onDone: () => void
}): React.JSX.Element {
  const help: Record<WallMode, string> = {
    select: 'Click a wall, door or light to change it · Drag a light to move it',
    wall: 'Click to start, click to add a corner, double-click or Enter to finish · Alt: off the grid · Esc cancels',
    door: 'Click both ends of the door',
    window: 'Click both ends of the window',
    light: 'Click where the light stands',
    erase: 'Click a wall, door or light to remove it'
  }
  return (
    <div className="cf-fogbar" role="toolbar" aria-label="Walls and lights">
      <div className="cf-seg" role="radiogroup" aria-label="What to draw">
        {WALL_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={mode === m.id}
            className={mode === m.id ? 'cf-chip cf-chip--on' : 'cf-chip'}
            onClick={() => setMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <span className="cf-sub">{help[mode]}</span>
      <button type="button" className="cf-ghost cf-small" onClick={onDone}>
        Done
      </button>
    </div>
  )
}
