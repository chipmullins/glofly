import { useCallback, useEffect, useRef, useState } from 'react'
import {
  isWatchVideoId,
  listenLinkFrom,
  videoTime,
  watchActionText,
  watchPositionAt,
  WATCH_SITE_NAMES,
  type ListenTrack
} from '@glofly/shared/watch'
import type { PublicUser } from '../../../preload/api-types'
import type { WatchValue } from '../calls/useWatch'
import WatchPlayer, { type PlayerInfo } from './WatchPlayer'
import {
  CloseIcon,
  GripIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SkipBackIcon,
  SkipNextIcon,
  SpeakerIcon,
  SpeakerOffIcon
} from './icons'
import './dialogs.css'
import './WatchTogether.css'
import './ListenTogether.css'

// Listen together: one queue of YouTube and SoundCloud songs for everyone in the call, in step
// (it's Watch Together's own player and clock). Anyone can add, reorder, skip and remove. The
// volume is each person's own, and the music steps back by itself while someone talks. The
// site's player always stays in view: both sites ask for that.

const VOLUME_KEY = 'glofly.listenVolume'
const DUCK_KEY = 'glofly.listenDuck'
/** How much of your volume is left while someone talks */
const DUCKED = 0.3
/** How long it's quiet before the music comes back (people pause between words) */
const BACK_AFTER_MS = 1200

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage is off: just for now
  }
}
const firstName = (p: PublicUser): string => p.displayName.trim().split(/\s+/)[0] || p.username

/** Why a pasted link can't be used (null: it can, or nothing's typed yet). */
function linkProblem(text: string): string | null {
  const link = text.trim() ? listenLinkFrom(text) : undefined
  if (link === null) return 'Paste a link to a song on YouTube or SoundCloud.'
  if (link === 'set') return "That's a playlist or a profile. Paste the link of one song."
  if (link === 'short') return "Open that link first, then paste the address of the song's page."
  return null
}

/** The volume the player gets: yours, or lower while someone talks; it glides between the two. */
function useDucked(volume: number, talking: boolean, on: boolean): number {
  const [down, setDown] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setDown(talking), talking ? 120 : BACK_AFTER_MS)
    return () => clearTimeout(t)
  }, [talking])
  const target = on && down ? Math.round(volume * DUCKED) : volume
  const [level, setLevel] = useState(target)
  const last = useRef({ volume, target })
  useEffect(() => {
    // Your own slider answers at once; only the stepping back glides.
    const jump = last.current.volume !== volume
    last.current = { volume, target }
    const timer = setInterval(
      () =>
        setLevel((now) => {
          const step = Math.max(2, Math.abs(target - now) * 0.3)
          const next =
            jump || Math.abs(target - now) <= step ? target : now + Math.sign(target - now) * step
          if (next === target) clearInterval(timer)
          return next
        }),
      jump ? 0 : 50
    )
    return () => clearInterval(timer)
  }, [target, volume])
  return Math.round(level)
}

export function StartListenDialog({
  replacing,
  onAdd,
  onClose
}: {
  /** The call is watching a video, which the music takes over from */
  replacing: boolean
  onAdd: WatchValue['addSong']
  onClose: () => void
}): React.JSX.Element {
  const [link, setLink] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  const wrong = linkProblem(link)
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="listen-start-title"
        className="dialog watch-start"
        onSubmit={(e) => {
          e.preventDefault()
          if (busy || wrong || !link.trim()) return
          setBusy(true)
          void onAdd(link.trim()).then((r) => {
            setBusy(false)
            if (r.ok) onClose()
            else setProblem(r.message)
          })
        }}
      >
        <div className="dialog-head">
          <div>
            <h1 id="listen-start-title">Listen together</h1>
            <p>
              Everyone in this call hears the same song at the same moment, and anyone can add the
              next one.
            </p>
          </div>
          <button type="button" className="dialog-close" aria-label="Close" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <label className="watch-start-field">
          <span>First song</span>
          <input
            ref={input}
            value={link}
            onChange={(e) => {
              setLink(e.target.value)
              setProblem(null)
            }}
            placeholder="A YouTube or SoundCloud link"
            maxLength={500}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={!!wrong}
          />
        </label>
        {(problem ?? wrong) && (
          <p className="dialog-message" role="alert">
            {problem ?? wrong}
          </p>
        )}
        <p className="watch-start-streaming">
          {replacing && 'This takes over from the video you’re watching. '}
          Spotify and Apple Music don’t let other apps play a song for a group, so those links don’t
          work here.
        </p>
        <div className="confirm-actions">
          <button type="button" className="small-button small-button--quiet" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="small-button small-button--primary"
            disabled={busy || !!wrong || !link.trim()}
          >
            {busy ? 'Starting…' : 'Start listening'}
          </button>
        </div>
      </form>
    </div>
  )
}

export function ListenPanel({
  me,
  people,
  someoneTalks,
  api,
  playerUrl,
  parked = false
}: {
  me: PublicUser
  people: PublicUser[]
  /** Someone else (or you) is talking right now */
  someoneTalks: boolean
  api: WatchValue
  playerUrl: string
  /** Full screen on someone: keep playing, out of the way */
  parked?: boolean
}): React.JSX.Element | null {
  const watch = api.watch
  const [volume, setVolume] = useState(() => {
    const v = Number(read(VOLUME_KEY) ?? 60)
    return Number.isFinite(v) && v >= 0 && v <= 100 ? v : 60
  })
  const beforeMute = useRef(60)
  const [duck, setDuck] = useState(() => read(DUCK_KEY) !== '0')
  const level = useDucked(volume, someoneTalks, duck)
  const [info, setInfo] = useState<PlayerInfo>({
    status: 'catching',
    error: null,
    muted: false,
    time: 0
  })
  const [unmute, setUnmute] = useState(0)
  const [dragging, setDragging] = useState<number | null>(null)
  const [moving, setMoving] = useState<{ id: string; over: number } | null>(null)
  const [link, setLink] = useState('')
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!watch?.playing) return
    const t = setInterval(() => setTick((n) => n + 1), 500)
    return () => clearInterval(t)
  }, [watch?.playing])
  const nameOf = useCallback(
    (id: string): string => {
      if (id === me.id) return 'you'
      const p = people.find((x) => x.id === id)
      return p ? firstName(p) : 'someone'
    },
    [me.id, people]
  )
  if (!watch?.listen) return null
  const { queue, addedBy } = watch.listen
  const duration = watch.durationSec ?? 0
  const at = dragging ?? watchPositionAt(watch, api.clock.now())
  const by = watch.last?.userId === me.id ? 'You' : nameOf(watch.last?.userId ?? '')
  const said = watchActionText(watch, by.charAt(0).toUpperCase() + by.slice(1))
  const wrong = linkProblem(link)
  const ended = info.status === 'ended' && !queue.length

  const changeVolume = (v: number): void => {
    setVolume(v)
    write(VOLUME_KEY, String(v))
  }
  const add = async (): Promise<void> => {
    if (adding || wrong || !link.trim()) return
    setAdding(true)
    const r = await api.addSong(link.trim())
    setAdding(false)
    if (!r.ok) return setProblem(r.message)
    setLink('')
    setProblem(null)
  }
  /** Where the dragged song would land, given the row under the pointer. */
  const drop = (): void => {
    if (!moving) return
    const from = queue.findIndex((t) => t.id === moving.id)
    if (from >= 0 && from !== moving.over) api.queue({ op: 'move', id: moving.id, to: moving.over })
    setMoving(null)
  }
  const shown: ListenTrack[] = moving
    ? (() => {
        const rest = queue.filter((t) => t.id !== moving.id)
        const it = queue.find((t) => t.id === moving.id)
        return it ? [...rest.slice(0, moving.over), it, ...rest.slice(moving.over)] : queue
      })()
    : queue

  return (
    <aside
      className={parked ? 'listen watch--parked' : 'listen'}
      aria-label="Listen together"
      aria-hidden={parked || undefined}
    >
      <div className="listen-head">
        <h3>Listen together</h3>
        <span
          className={`watch-pill ${info.status === 'sync' ? 'watch-pill--good' : info.status === 'catching' ? 'watch-pill--wait' : 'watch-pill--quiet'}`}
        >
          <span className="watch-pill-dot" />
          {info.error
            ? 'Problem'
            : info.status === 'sync'
              ? 'In sync'
              : info.status === 'paused'
                ? 'Paused'
                : info.status === 'ended'
                  ? 'Ended'
                  : 'Catching up…'}
        </span>
        <button type="button" className="listen-stop" onClick={api.stop}>
          Stop
        </button>
      </div>
      <div className="listen-player">
        {isWatchVideoId(watch.site ?? 'youtube', watch.videoId) && (
          <WatchPlayer
            playerUrl={playerUrl}
            watch={watch}
            clock={api.clock}
            volume={level}
            unmute={unmute}
            onInfo={setInfo}
            onDuration={(videoId, d, title) => api.report(videoId, d, title || undefined)}
            canControl
            onToggle={() => api.control(watch.playing ? 'pause' : 'play')}
            onRefused={() => undefined}
          />
        )}
        {info.error && (
          <div className="watch-problem" role="alert">
            <strong>{info.error}</strong>
            <span>Skip to the next song.</span>
          </div>
        )}
        {!info.error && info.status === 'blocked' && (
          <span className="watch-hint">Click the player to start it</span>
        )}
        {!info.error && info.muted && volume > 0 && (
          <button
            type="button"
            className="watch-hint watch-hint--button"
            onClick={() => setUnmute((n) => n + 1)}
          >
            <SpeakerOffIcon /> Turn on sound
          </button>
        )}
      </div>
      <div className="listen-rest">
        <div className="listen-now">
          <strong title={watch.title}>{watch.title}</strong>
          <span>
            {watch.channel ? `${watch.channel} · ` : ''}Added by {nameOf(addedBy)} ·{' '}
            {WATCH_SITE_NAMES[watch.site ?? 'youtube']}
          </span>
        </div>
        <div className="listen-line">
          <input
            type="range"
            className="watch-seek"
            aria-label="Where in the song, for everyone"
            aria-valuetext={`${videoTime(at)} of ${duration ? videoTime(duration) : 'unknown'}`}
            min={0}
            max={Math.max(1, Math.ceil(duration || at + 1))}
            value={Math.min(Math.round(at), Math.max(1, Math.ceil(duration || at + 1)))}
            disabled={!duration}
            style={
              {
                '--done': `${duration ? Math.min(100, (at / duration) * 100) : 0}%`
              } as React.CSSProperties
            }
            onChange={(e) => setDragging(Number(e.target.value))}
            onPointerUp={() => {
              if (dragging !== null) api.control('seek', dragging)
              setDragging(null)
            }}
            onKeyUp={() => {
              if (dragging !== null) api.control('seek', dragging)
              setDragging(null)
            }}
            onBlur={() => setDragging(null)}
          />
          <span>{videoTime(at)}</span>
          <span>{duration ? videoTime(duration) : '–:––'}</span>
        </div>
        <div className="listen-buttons" role="group" aria-label="Music controls for everyone">
          <button
            type="button"
            aria-label="Start the song again for everyone"
            title="Start again"
            onClick={() => api.control('seek', 0)}
          >
            <SkipBackIcon size={19} />
          </button>
          <button
            type="button"
            className="listen-play"
            aria-label={watch.playing ? 'Pause for everyone' : 'Play for everyone'}
            title={watch.playing ? 'Pause for everyone' : 'Play for everyone'}
            onClick={() => api.control(watch.playing ? 'pause' : 'play')}
          >
            {watch.playing ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
          </button>
          <button
            type="button"
            aria-label="Next song for everyone"
            title="Next song"
            disabled={ended}
            onClick={() => api.queue({ op: 'next' })}
          >
            <SkipNextIcon size={19} />
          </button>
        </div>
        <p className="listen-said" role="status">
          {said}
        </p>
        <div className="listen-next">
          <h4>Up next</h4>
          <span>{queue.length ? 'Anyone can add and reorder' : 'Nothing yet'}</span>
        </div>
        {queue.length > 0 && (
          <ol className="listen-queue">
            {shown.map((t, i) => (
              <li
                key={t.id}
                className={
                  moving?.id === t.id ? 'listen-track listen-track--moving' : 'listen-track'
                }
                onDragOver={(e) => {
                  e.preventDefault()
                  if (moving && moving.over !== i) setMoving({ ...moving, over: i })
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  drop()
                }}
              >
                <button
                  type="button"
                  className="listen-grip"
                  draggable
                  aria-label={`Move ${t.title}: drag, or press the up and down arrows. ${i + 1} of ${queue.length}`}
                  title="Drag to reorder"
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', t.title)
                    setMoving({ id: t.id, over: i })
                  }}
                  onDragEnd={() => setMoving(null)}
                  onKeyDown={(e) => {
                    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1
                    if (to < 0 || to >= queue.length) return
                    e.preventDefault()
                    api.queue({ op: 'move', id: t.id, to })
                  }}
                >
                  <GripIcon />
                </button>
                <button
                  type="button"
                  className="listen-track-main"
                  aria-label={`Play ${t.title} now`}
                  title="Play now"
                  onClick={() => api.queue({ op: 'play', id: t.id })}
                >
                  <strong>{t.title}</strong>
                  <span>
                    Added by {nameOf(t.addedBy)} · {WATCH_SITE_NAMES[t.site]}
                  </span>
                </button>
                <button
                  type="button"
                  className="listen-remove"
                  aria-label={`Remove ${t.title}`}
                  title="Remove"
                  onClick={() => api.queue({ op: 'remove', id: t.id })}
                >
                  <CloseIcon size={15} />
                </button>
              </li>
            ))}
          </ol>
        )}
        <form
          className="listen-add"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <input
            value={link}
            onChange={(e) => {
              setLink(e.target.value)
              setProblem(null)
            }}
            aria-label="Add a song: a YouTube or SoundCloud link"
            placeholder="Paste a YouTube or SoundCloud link"
            maxLength={500}
            spellCheck={false}
            autoComplete="off"
          />
          <button type="submit" disabled={adding || !!wrong || !link.trim()}>
            <PlusIcon size={16} />
            Add
          </button>
        </form>
        {(problem ?? wrong) && (
          <p className="listen-problem" role="alert">
            {problem ?? wrong}
          </p>
        )}
        <div className="listen-mine">
          <button
            type="button"
            className="listen-mute"
            aria-label={volume === 0 ? 'Turn the music on for you' : 'Mute the music for you'}
            onClick={() => {
              if (volume) beforeMute.current = volume
              changeVolume(volume ? 0 : beforeMute.current || 60)
            }}
          >
            {volume === 0 ? <SpeakerOffIcon size={18} /> : <SpeakerIcon size={18} />}
          </button>
          <label className="watch-volume listen-volume">
            <span>Music volume, just for you</span>
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              style={{ '--done': `${volume}%` } as React.CSSProperties}
              onChange={(e) => changeVolume(Number(e.target.value))}
            />
          </label>
        </div>
        <label className="listen-duck">
          <span>Lower the music while people talk</span>
          <input
            type="checkbox"
            role="switch"
            checked={duck}
            onChange={(e) => {
              setDuck(e.target.checked)
              write(DUCK_KEY, e.target.checked ? '1' : '0')
            }}
          />
        </label>
      </div>
    </aside>
  )
}
