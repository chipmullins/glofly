import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import {
  DEMO_HOW_URL,
  DEMO_LINKEDIN_URL,
  DEMO_MAKER,
  DEMO_MAKER_URL,
  DEMO_TRIES,
  demoTimeLeft,
  type DemoInfo,
  type DemoPlace,
  type DemoTryKey
} from '@glofly/shared/demo'
import type { SignedInUser } from '../../../preload/api-types'
import { useCampfireOpen } from '../campfire/store'
import { BehindTheScenes } from './BehindTheScenes'
import './DemoBar.css'

// 1.0.1 demo accounts, 1.0.2 demo round.
//
// DemoBar: the line at the top of a demo. The demo is Chip's portfolio piece, made for someone
// deciding whether to hire him: so it says who built it and links to how, his GitHub and LinkedIn,
// and "Behind the scenes" (BehindTheScenes.tsx) shows the live events. Riley's also offers "Be Sam
// on your phone" (a QR code that signs a phone in as Sam, so the two can chat live; a private-window
// link for anyone without a phone handy) and the quick demo card (bottom corner): six things, each ticked
// off when the server sees it done, with Take me there (the server gets that part ready and says
// where to go; MainScreen goes) and, once it's done, a line on how it works.
//
// DemoSwitch: opening Sam's link in a browser that's already signed in (Riley's own browser).
// Switching would sign this whole browser in as Sam, Riley's window too, so it says so first.

export function DemoBar({
  fallback,
  onMakeAccount
}: {
  fallback: SignedInUser['demo']
  onMakeAccount?: (world: string | null) => void
}): React.JSX.Element | null {
  const [demo, setDemo] = useState<DemoInfo | null>(null)
  const [, tick] = useState(0)
  const [samOpen, setSamOpen] = useState(false)
  const [bts, setBts] = useState(() => {
    try {
      return sessionStorage.getItem('glofly.demoBts') === '1'
    } catch {
      return false
    }
  })
  const load = useCallback(() => {
    void window.glofly.account.get().then((r) => {
      if (r.ok && r.data.demo) setDemo(r.data.demo)
    })
  }, [])
  const showBts = (on: boolean): void => {
    setBts(on)
    // (Only the app knows this one happened.)
    if (on) void window.glofly.campfire.request('POST', '/campfire/demo-tried', { key: 'bts' }).then(load)
    try {
      sessionStorage.setItem('glofly.demoBts', on ? '1' : '0')
    } catch {
      // just for now
    }
  }
  useEffect(() => {
    load()
    // The hours left count down; what the visitor has tried is checked now and then.
    const timer = setInterval(() => tick((n) => n + 1), 60_000)
    const tried = setInterval(load, 12_000)
    return () => {
      clearInterval(timer)
      clearInterval(tried)
    }
  }, [load])
  const info = demo ?? (fallback ? { ...fallback, who: 'riley' as const } : null)
  if (!info) return null
  const left = demoTimeLeft(info.expiresAt)
  const riley = demo?.who === 'riley'
  const visitor = info.kind === 'visitor'

  return (
    <>
      <div className="update-bar demo-bar" role="status">
        <span className="demo-bar-text">
          <strong>Demo</strong>
          {left && <> · {left}</>}
          {' · '}Designed and built by {DEMO_MAKER}
        </span>
        <span className="demo-bar-links">
          <a href={DEMO_HOW_URL} target="_blank" rel="noreferrer">
            How it’s built
          </a>
          <a href={DEMO_MAKER_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a href={DEMO_LINKEDIN_URL} target="_blank" rel="noreferrer">
            LinkedIn
          </a>
        </span>
        {visitor && (
          <button
            type="button"
            className="demo-bar-button demo-bar-button--quiet demo-bar-bts"
            aria-pressed={bts}
            onClick={() => showBts(!bts)}
          >
            Behind the scenes
          </button>
        )}
        {riley && demo?.samLink && (
          <span className="demo-bar-actions">
            <button
              type="button"
              className="demo-bar-button"
              aria-expanded={samOpen}
              onClick={() => setSamOpen((o) => !o)}
            >
              <PhoneIcon />
              Be Sam on your phone
            </button>
          </span>
        )}
        {demo?.who === 'sam' && (
          <span className="demo-bar-sam">You’re Sam. Riley is in your other window.</span>
        )}
      </div>
      {/* Over everything (the banner row clips what's inside it) */}
      {riley &&
        samOpen &&
        demo?.samLink &&
        createPortal(
          <SamCard link={demo.samLink} joined={!!demo.tried?.includes('sam')} onClose={() => setSamOpen(false)} />,
          document.body
        )}
      {riley &&
        visitor &&
        demo &&
        createPortal(
          <ThingsToTry demo={demo} onMakeAccount={onMakeAccount} onBeSam={() => setSamOpen(true)} onBehind={() => showBts(true)} />,
          document.body
        )}
      {visitor && bts && createPortal(<BehindTheScenes onClose={() => showBts(false)} />, document.body)}
    </>
  )
}

function PhoneIcon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </svg>
  )
}

/** "Be Sam on your phone": a QR code of Sam's link, and the private-window way. */
function SamCard({ link, joined, onClose }: { link: string; joined: boolean; onClose: () => void }): React.JSX.Element {
  const [qr, setQr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    void QRCode.toDataURL(link, { errorCorrectionLevel: 'M', margin: 1, width: 360, color: { dark: '#24170f', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null))
  }, [link])
  useEffect(() => {
    ref.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      window.prompt('Copy Sam’s link:', link)
    }
  }
  return (
    <div className="demo-sam" role="dialog" aria-labelledby="demo-sam-title" tabIndex={-1} ref={ref}>
      <button type="button" className="demo-sam-close" aria-label="Close" onClick={onClose}>
        ×
      </button>
      {joined ? (
        <>
          <h2 id="demo-sam-title">Sam is signed in</h2>
          <p>Message Sam from here and watch it land on the other screen, live. Calls work too.</p>
        </>
      ) : (
        <>
          <h2 id="demo-sam-title">Be Sam on your phone</h2>
          <p>Point your phone’s camera at this. It opens Glofly signed in as Sam, your other demo account, so you can chat with yourself live.</p>
          <div className="demo-sam-qr">{qr ? <img src={qr} alt="QR code that opens Sam’s demo account" width={180} height={180} /> : <span className="demo-sam-qr-wait">…</span>}</div>
        </>
      )}
      <p className="demo-sam-alt">
        No phone handy?{' '}
        <button type="button" className="demo-sam-link" onClick={() => void copy()}>
          {copied ? 'Copied!' : 'Copy Sam’s link'}
        </button>{' '}
        and open it in a private window.
      </p>
    </div>
  )
}

/** How long "here's how that worked" stays before it folds back to the pill. */
const NOTE_MS = 16_000

/** The quick demo card: six of Glofly's best parts, ticked off as the server sees them done. */
function ThingsToTry({
  demo,
  onMakeAccount,
  onBeSam,
  onBehind
}: {
  demo: DemoInfo
  onMakeAccount?: (world: string | null) => void
  onBeSam: () => void
  onBehind: () => void
}): React.JSX.Element {
  // On a phone's browser: the parts made for a small screen (calls and the second device aren't).
  const [stops] = useState(() =>
    window.matchMedia('(max-width: 760px)').matches
      ? DEMO_TRIES.filter((t) => t.key !== 'watch' && t.key !== 'sam')
      : DEMO_TRIES
  )
  const tried = new Set(demo.tried ?? [])
  const done = stops.filter((t) => tried.has(t.key)).length
  const all = done === stops.length
  const upNext = stops.find((t) => !tried.has(t.key))
  const atTable = useCampfireOpen() !== null
  const [folded, setFolded] = useState(() => {
    try {
      const saved = sessionStorage.getItem('glofly.demoTriesFolded')
      // On a phone-sized screen it starts as the small pill, so it doesn't cover the chats.
      return saved ? saved === '1' : window.matchMedia('(max-width: 640px)').matches
    } catch {
      return false
    }
  })
  const [dismissed, setDismissed] = useState(false)
  const [going, setGoing] = useState<DemoTryKey | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const fold = (f: boolean): void => {
    setFolded(f)
    try {
      sessionStorage.setItem('glofly.demoTriesFolded', f ? '1' : '0')
    } catch {
      // just for now
    }
  }
  // Something was just done: how it worked, small and out of the way of whatever they're doing.
  const [note, setNote] = useState<DemoTryKey | null>(null)
  async function go(key: DemoTryKey): Promise<void> {
    setProblem(null)
    setNote(null)
    if (key === 'sam') return onBeSam()
    if (key === 'bts') {
      fold(true)
      return onBehind()
    }
    setGoing(key)
    const r = await window.glofly.campfire.request<DemoPlace>('POST', '/campfire/demo-try', { key })
    setGoing(null)
    if (!r.ok) {
      setFolded(false)
      setProblem(r.message || 'That didn’t work. Try again in a moment.')
      return
    }
    window.dispatchEvent(new CustomEvent<DemoPlace>('glofly:demo-go', { detail: r.data }))
    // The card folds out of the way (what's done next shows how it worked, then the next one).
    fold(true)
  }
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(tried)
      return
    }
    const fresh = stops.find((t) => tried.has(t.key) && !seen.current!.has(t.key))
    for (const k of tried) seen.current.add(k)
    if (fresh) {
      setNote(fresh.key)
      setFolded(true)
    }
  }, [demo.tried]) // eslint-disable-line react-hooks/exhaustive-deps
  // It waits while the game table covers it.
  useEffect(() => {
    if (!note || atTable) return
    const timer = setTimeout(() => setNote(null), NOTE_MS)
    return () => clearTimeout(timer)
  }, [note, atTable])
  if (dismissed) return <></>
  const noted = note ? stops.find((t) => t.key === note) : undefined
  if (noted)
    return (
      <section className="demo-tries demo-tries--note" aria-label="How that worked" role="status">
        <span className="demo-tries-burst" aria-hidden="true" />
        <div className="demo-tries-head">
          <span className="demo-tries-check demo-tries-check--on" aria-hidden="true">
            <Tick />
          </span>
          <h2>How that worked</h2>
          <button type="button" className="demo-tries-fold" aria-label="Close" onClick={() => setNote(null)}>
            ×
          </button>
        </div>
        <p>{noted.how}</p>
        {upNext ? (
          <button type="button" className="demo-tries-go" disabled={going !== null} onClick={() => void go(upNext.key)}>
            Next: {upNext.label}
          </button>
        ) : (
          <button
            type="button"
            className="demo-tries-go"
            onClick={() => {
              setNote(null)
              fold(false)
            }}
          >
            That’s everything
          </button>
        )}
      </section>
    )
  if (folded)
    return (
      <button type="button" className="demo-tries demo-tries--pill" onClick={() => fold(false)}>
        Quick demo · {done} of {stops.length}
      </button>
    )
  return (
    <section className="demo-tries" aria-label={all ? 'That’s Glofly' : 'The quick demo'}>
      {all ? (
        <div className="demo-tries-done">
          <span className="demo-tries-firefly" aria-hidden="true" />
          <h2>That’s Glofly</h2>
          <p>
            Five apps and one server, designed, built and run by {DEMO_MAKER}. Everything you just used is the
            real product.
          </p>
          <div className="demo-tries-actions">
            <a className="demo-tries-primary" href={DEMO_LINKEDIN_URL} target="_blank" rel="noreferrer">
              Get in touch on LinkedIn
            </a>
            <a className="demo-tries-secondary" href={DEMO_HOW_URL} target="_blank" rel="noreferrer">
              How it’s built
            </a>
            <a className="demo-tries-secondary" href={DEMO_MAKER_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </div>
          <button type="button" className="demo-tries-quiet" onClick={() => setDismissed(true)}>
            Keep exploring
          </button>
        </div>
      ) : (
        <>
          <div className="demo-tries-head">
            <h2>The quick demo</h2>
            <span className="demo-tries-count">
              {done} of {stops.length}
            </span>
            <button type="button" className="demo-tries-fold" aria-label="Fold the list" onClick={() => fold(true)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </div>
          <div className="demo-tries-meter" aria-hidden="true">
            <span style={{ width: `${(done / stops.length) * 100}%` }} />
          </div>
          <ul>
            {stops.map((t) => {
              const ok = tried.has(t.key)
              // Only the next thing to try says how (keeps the card small).
              const next = upNext?.key === t.key
              return (
                <li key={t.key} className={ok ? 'done' : next ? 'next' : undefined}>
                  <span className="demo-tries-check" aria-hidden="true">
                    {ok && <Tick />}
                  </span>
                  <span className="demo-tries-text">
                    <span className="demo-tries-label">
                      {t.label}
                      <span className="visually-hidden">{ok ? ' (done)' : ''}</span>
                    </span>
                    {next && <span className="demo-tries-hint">{t.hint}</span>}
                    {next && (
                      <button type="button" className="demo-tries-go" disabled={going !== null} onClick={() => void go(t.key)}>
                        {going === t.key ? 'Getting it ready…' : t.key === 'sam' ? 'Show the code' : t.key === 'bts' ? 'Open the panel' : 'Take me there'}
                      </button>
                    )}
                  </span>
                  {!ok && !next && (
                    <button
                      type="button"
                      className="demo-tries-jump"
                      aria-label={`Take me there: ${t.label}`}
                      title="Take me there"
                      disabled={going !== null}
                      onClick={() => void go(t.key)}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M5 12h14M13 6l6 6-6 6" />
                      </svg>
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {problem && (
            <p className="demo-tries-problem" role="alert">
              {problem}
            </p>
          )}
          <p className="demo-tries-note">
            These tick themselves off.
            {onMakeAccount && (
              <>
                {' '}
                <button type="button" className="demo-tries-account" onClick={() => onMakeAccount(demo.world ?? null)}>
                  Want a real account?
                </button>
              </>
            )}
          </p>
        </>
      )}
    </section>
  )
}

const Tick = (): React.JSX.Element => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12.5l4.5 4.5L19 7" />
  </svg>
)

export function DemoSwitch({
  user,
  onSwitch,
  onStay
}: {
  user: SignedInUser
  /** Sign this browser in as Sam */
  onSwitch: () => Promise<string | null>
  onStay: () => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <div className="demo-switch">
      <div className="demo-switch-card" role="dialog" aria-labelledby="demo-switch-title">
        <h1 id="demo-switch-title">Chat as Sam?</h1>
        <p>
          This browser is signed in as <strong>{user.displayName}</strong>. A browser has one sign-in
          for all its windows, so switching here signs your other window in as Sam too.
        </p>
        <p>
          To chat with yourself live, open Sam’s link in a <strong>private window</strong> (or another
          browser) instead.
        </p>
        {problem && <p className="demo-switch-problem">{problem}</p>}
        <div className="demo-switch-actions">
          <button type="button" className="demo-switch-stay" onClick={onStay} disabled={busy}>
            Stay as {user.displayName}
          </button>
          <button
            type="button"
            className="demo-switch-go"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void onSwitch().then((p) => {
                setBusy(false)
                setProblem(p)
              })
            }}
          >
            {busy ? 'Switching…' : 'Switch to Sam here'}
          </button>
        </div>
      </div>
    </div>
  )
}

let taken: { value: string | null } | null = null
let startedFrom: { source: string | null; referrer: string | null } = { source: null, referrer: null }

/**
 * chat.glofly.app/?demo=start (glofly.app's Try the demo) or ?demo=<code> (Sam's link). Read once
 * per page load (and removed from the address): React may run the start-up effect twice.
 * 1.0.2: ?demo=<tag> (portfolio, linkedin, qr…) also starts a demo, and Control → Insights → Demo
 * shows which link it came from; ?ref= is the site that linked to glofly.app (passed along by it).
 */
export function takeDemoParam(): string | null {
  taken ??= { value: readDemoParam() }
  return taken.value
}

/** Where this page's demo came from (Control → Insights → Demo). */
export const demoStartedFrom = (): { source: string | null; referrer: string | null } => startedFrom

function outsideReferrer(): string | null {
  try {
    if (!document.referrer) return null
    const host = new URL(document.referrer).hostname
    return /(^|\.)glofly\.app$/i.test(host) ? null : document.referrer
  } catch {
    return null
  }
}

function readDemoParam(): string | null {
  try {
    const url = new URL(window.location.href)
    const value = url.searchParams.get('demo')
    const ref = url.searchParams.get('ref')
    if (!value) return null
    url.searchParams.delete('demo')
    url.searchParams.delete('ref')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    if (/^[A-Za-z0-9_-]{32}$/.test(value)) return value
    const tag = value.toLowerCase()
    if (tag !== 'start' && !/^[a-z0-9_-]{1,30}$/.test(tag)) return null
    startedFrom = {
      source: tag === 'start' ? null : tag,
      referrer: ref && /^[a-z0-9.-]{1,100}$/i.test(ref) ? `https://${ref}/` : outsideReferrer()
    }
    return 'start'
  } catch {
    return null
  }
}
