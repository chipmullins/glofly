import { useEffect, useMemo, useState } from 'react'
import type { CampfireFile, Scene } from '@glofly/shared/campfire/types'
import { CAMPFIRE_LIMITS } from '@glofly/shared/campfire/types'
import {
  IMPORT_ACCEPT,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_PIXELS,
  pictureSize,
  readMapFile,
  scaleImport,
  type ImportedMap
} from '@glofly/shared/campfire/importMap'
import { cf, pickFile, uploadFile } from './api'
import { useCf } from './ctx'

// Importing a map with its walls (board C_Import): Dungeondraft, Universal VTT and DungeonFog files.
// The file is read here; the picture goes up like any map, and the walls, doors and lights go with
// the new scene (the server checks them again).

type Loaded = { map: ImportedMap; url: string; blob: Blob; name: string; bytes: number }

const PART = 0.6

/** Null: too big to open safely, or not a picture after all */
function toBlob(map: ImportedMap): Blob | null {
  const raw = atob(map.image)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const size = pictureSize(bytes)
  if (!size || size.width * size.height > IMPORT_MAX_PIXELS) return null
  return new Blob([bytes], { type: map.mime })
}

/** The picture as a file small enough to send (scaled down and re-saved only when it has to be). */
async function fitPicture(blob: Blob): Promise<{ file: File; scaled: boolean } | null> {
  const bitmap = await createImageBitmap(blob).catch(() => null)
  if (!bitmap) return null
  const side = Math.max(bitmap.width, bitmap.height)
  const fits = side <= CAMPFIRE_LIMITS.mapSide
  if (fits && blob.size <= CAMPFIRE_LIMITS.mapBytes) {
    bitmap.close()
    return { file: new File([blob], 'map', { type: blob.type }), scaled: false }
  }
  const k = fits ? 1 : CAMPFIRE_LIMITS.mapSide / side
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(bitmap.width * k)
  canvas.height = Math.floor(bitmap.height * k)
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const q of [0.9, 0.8, PART]) {
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', q))
    if (out && out.size <= CAMPFIRE_LIMITS.mapBytes)
      return { file: new File([out], 'map', { type: 'image/webp' }), scaled: !fits }
  }
  return null
}

export default function ImportMap({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { t, say, ctl } = useCf()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [take, setTake] = useState({ walls: true, doors: true, lights: true })
  const [dark, setDark] = useState(true)
  const [mine, setMine] = useState(false)
  const [step, setStep] = useState<string | null>(null)
  useEffect(() => () => void (loaded && URL.revokeObjectURL(loaded.url)), [loaded])

  const read = async (file: File): Promise<void> => {
    setProblem(null)
    if (file.size > IMPORT_MAX_BYTES) return setProblem('Map files can be up to 60 MB.')
    setStep('Reading the file…')
    const r = readMapFile(await file.text())
    setStep(null)
    if (!r.ok) return setProblem(r.error)
    const blob = toBlob(r.map)
    if (!blob) return setProblem("The map's picture couldn't be read, or it's too big.")
    setName(
      file.name
        .replace(/\.[^.]+$/, '')
        .replace(/[-_]+/g, ' ')
        .slice(0, 60)
    )
    setDark(r.map.dark)
    setLoaded({
      map: r.map,
      blob,
      url: URL.createObjectURL(blob),
      name: file.name,
      bytes: file.size
    })
  }
  const bring = async (): Promise<void> => {
    if (!loaded) return
    const { map } = loaded
    setProblem(null)
    setStep('Uploading the picture…')
    const picture = await fitPicture(loaded.blob)
    if (!picture) {
      setStep(null)
      return setProblem("The map's picture couldn't be read, or it's too big.")
    }
    const up = await uploadFile(t.campaign.id, 'map', picture.file)
    if (!up.ok) {
      setStep(null)
      return setProblem(up.message)
    }
    setStep('Setting out the walls and lights…')
    const file: CampfireFile = up.data
    const k = (file.width ?? map.cols * map.cell) / (map.cols * map.cell)
    const r = await cf.post<Scene>(`/campfire/campaigns/${t.campaign.id}/scenes`, {
      name: name.trim() || 'Imported map',
      backgroundFileId: file.id,
      widthPx: file.width,
      heightPx: file.height,
      grid: {
        type: 'square',
        size: Math.round(map.cell * k),
        feet: 5,
        color: '#000000',
        opacity: 0.2,
        offsetX: 0,
        offsetY: 0
      },
      built: {
        floors: [],
        objects: [],
        notes: [],
        walls: scaleImport([...(take.walls ? map.walls : []), ...(take.doors ? map.doors : [])], k),
        lights: take.lights ? scaleImport(map.lights, k) : []
      },
      lighting: { mode: dark ? 'dark' : 'daylight', los: true, remember: true }
    })
    setStep(null)
    if (!r.ok) {
      void cf.del(`/campfire/files/${file.id}`)
      return setProblem(r.message)
    }
    say(
      `${r.data.name} is ready.${picture.scaled ? ' Its picture was scaled down to fit.' : ''} Pick it under Scene to show it.`
    )
    ctl.reload()
    onClose()
  }

  const map = loaded?.map
  const box = map ? { w: map.cols * map.cell, h: map.rows * map.cell } : null
  const lines = useMemo(
    () =>
      map
        ? {
            walls: map.walls.map((w) => `M${w.points.map((p) => p.join(' ')).join('L')}`).join(''),
            doors: map.doors.map((w) => `M${w.points.map((p) => p.join(' ')).join('L')}`).join('')
          }
        : null,
    [map]
  )
  return (
    <div className="cf-modal-back">
      <div
        className="cf-macro cf-import"
        role="dialog"
        aria-modal="true"
        aria-label="Import a map with walls"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const f = e.dataTransfer.files[0]
          if (f) void read(f)
        }}
      >
        <div className="cf-doorcard-head">
          <h2 className="cf-h3">Import a map with walls</h2>
          <button type="button" className="cf-ghost cf-small" onClick={onClose}>
            Close
          </button>
        </div>
        <p className="cf-sub">
          Dungeondraft (.dd2vtt), Universal VTT (.uvtt) or DungeonFog (.df2vtt)
        </p>
        {!map || !box || !lines ? (
          <button
            type="button"
            className="cf-dashed"
            disabled={!!step}
            onClick={async () => {
              const f = await pickFile(IMPORT_ACCEPT)
              if (f) void read(f)
            }}
          >
            {step ?? 'Choose a file, or drop it here'}
          </button>
        ) : (
          <>
            <svg
              className="cf-import-map"
              viewBox={`0 0 ${box.w} ${box.h}`}
              role="img"
              aria-label="The map with what was found on it"
            >
              <image href={loaded.url} width={box.w} height={box.h} preserveAspectRatio="none" />
              <g fill="none" strokeLinecap="round" strokeWidth={box.w / 260}>
                {take.walls && <path d={lines.walls} stroke="#6f9cff" />}
                {take.doors && <path d={lines.doors} stroke="#ffb347" strokeWidth={box.w / 170} />}
              </g>
              {take.lights &&
                map.lights.map((l) => (
                  <circle
                    key={l.id}
                    cx={l.x}
                    cy={l.y}
                    r={box.w / 110}
                    fill={l.color}
                    stroke="#241712"
                    strokeWidth={box.w / 500}
                  />
                ))}
            </svg>
            <label className="cf-field">
              Scene name
              <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </label>
            <p className="cf-sub">
              {map.cols} × {map.rows} squares, 5 ft each · {(loaded.bytes / 1024 / 1024).toFixed(1)}{' '}
              MB
            </p>
            {(
              [
                ['walls', `Walls (${map.walls.length})`],
                ['doors', `Doors (${map.doors.length})`],
                ['lights', `Lights (${map.lights.length})`]
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="cf-check">
                <input
                  type="checkbox"
                  checked={take[k]}
                  onChange={(e) => setTake({ ...take, [k]: e.target.checked })}
                />
                {label}
              </label>
            ))}
            <label className="cf-check">
              <input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />
              Start in darkness{map.dark ? ' (as the file says)' : ''}
            </label>
            {map.dropped > 0 && (
              <p className="cf-sub">
                {map.dropped} pieces past the limit for one map are left out.
              </p>
            )}
            <label className="cf-check">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />I
              made this map or have the right to use it at my table (I bought it, or its creator
              allows it).
            </label>
            <div className="cf-seg">
              <button
                type="button"
                className="cf-primary"
                disabled={!mine || !!step}
                onClick={() => void bring()}
              >
                {step ?? 'Import scene'}
              </button>
              <button
                type="button"
                className="cf-ghost"
                disabled={!!step}
                onClick={() => setLoaded(null)}
              >
                Another file
              </button>
            </div>
          </>
        )}
        {problem && (
          <p className="cf-problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </div>
  )
}
