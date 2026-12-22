import { useEffect, useRef, useState } from 'react'
import type { DemoSceneStep } from '@glofly/shared/demo'
import { cf } from './api'
import { useCf } from './ctx'
import './demoScene.css'

// The demo's scene (server demo/round.ts plays it): a strip over the map that says what's going on
// and what the server is doing about it. The scene decides whose screen the map shows; the visitor
// can switch any time, and once they do the scene stops switching for them.

export function DemoScene({
  autoPlay,
  asPlayer,
  seen,
  total,
  onView,
  onLeave
}: {
  autoPlay: boolean
  asPlayer: boolean
  /** Creatures the player's app was sent (null: not looking as a player) */
  seen: number | null
  total: number
  onView: (as: string | null) => void
  onLeave: () => void
}): React.JSX.Element {
  const { t, say } = useCf()
  const [step, setStep] = useState<DemoSceneStep | null>(null)
  const [playing, setPlaying] = useState(false)
  const campaignId = t.campaign.id
  const viewRef = useRef(onView)
  const theirs = useRef(false)
  useEffect(() => {
    viewRef.current = onView
  })
  const player = useRef<string | null>(null)

  useEffect(
    () =>
      window.glofly.onEvent((e) => {
        if (e.type !== 'campfire' || e.name !== 'campfire:demo') return
        if (e.data.campaignId !== campaignId) return
        const s = e.data.step as DemoSceneStep
        setStep(s)
        if (s.as) player.current = s.as
        if (!theirs.current) viewRef.current(s.view === 'player' ? (s.as ?? null) : null)
        if (s.done) setPlaying(false)
      }),
    [campaignId]
  )

  const play = async (): Promise<void> => {
    theirs.current = false
    setPlaying(true)
    setStep(null)
    const r = await cf.post('/campfire/demo-round')
    if (!r.ok) {
      setPlaying(false)
      say(r.message)
    }
  }
  const started = useRef(false)
  useEffect(() => {
    if (!autoPlay || started.current) return
    started.current = true
    void play()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay])
  // A scene that never finished (left half-way, or the connection dropped) can be played again.
  useEffect(() => {
    if (!playing) return
    const timer = setTimeout(() => setPlaying(false), 150_000)
    return () => clearTimeout(timer)
  }, [playing])

  const look = (): void => {
    theirs.current = true
    onView(
      asPlayer
        ? null
        : (player.current ?? t.members.find((m) => m.role === 'player')?.userId ?? null)
    )
  }
  return (
    <section className="cfd" aria-label="The demo’s scene">
      <div className="cfd-text" role="status" key={step?.title ?? 'none'}>
        <strong>{step ? step.title : playing ? 'Lighting the torch…' : 'The Drowned Crypt'}</strong>
        <span>
          {step
            ? step.text
            : playing
              ? 'Maya and Jordan are taking their seats.'
              : 'Watch a scene play out, first as a player sees it, then as you do.'}
        </span>
        <span className="cfd-tech">
          {step?.tech ?? 'Walls, light and sight are worked out on the server for each player.'}
          {seen !== null && (
            <b>
              {' '}
              Maya’s app has {seen} of the {total} creatures here.
            </b>
          )}
        </span>
      </div>
      <div className="cfd-buttons">
        {!playing && (
          <button type="button" className="cf-primary cf-small" onClick={() => void play()}>
            {step ? 'Play it again' : 'Play the scene'}
          </button>
        )}
        <button type="button" className="cf-ghost cf-small" aria-pressed={asPlayer} onClick={look}>
          {asPlayer ? 'Back to your view' : 'See Maya’s screen'}
        </button>
        {!playing && step?.done && (
          <button type="button" className="cf-ghost cf-small" onClick={onLeave}>
            Back to the chats
          </button>
        )}
      </div>
    </section>
  )
}
