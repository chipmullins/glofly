import { useEffect, useState } from 'react'
import { DEMO_MAKER, DEMO_MAKER_URL, demoTimeLeft, type DemoInfo } from '@glofly/shared/demo'
import type { SignedInUser } from '../../../preload/api-types'
import './DemoBar.css'

// 1.0.1 demo accounts.
//
// DemoBar: the one line at the top of a demo: "Demo · resets in 18h · Built by Chip Mullins" (the
// name links to Chip's GitHub). Riley's also offers Sam's link: in a browser two windows share one
// sign-in, so Sam opens in a private window (or another browser) to chat with Riley live.
//
// DemoSwitch: opening Sam's link in a browser that's already signed in (Riley's own browser).
// Switching would sign this whole browser in as Sam, Riley's window too, so it says so first.

export function DemoBar({ fallback }: { fallback: SignedInUser['demo'] }): React.JSX.Element | null {
  const [demo, setDemo] = useState<DemoInfo | null>(null)
  const [copied, setCopied] = useState(false)
  const [, tick] = useState(0)
  useEffect(() => {
    let live = true
    void window.glofly.account.get().then((r) => {
      if (live && r.ok && r.data.demo) setDemo(r.data.demo)
    })
    // The hours left count down.
    const timer = setInterval(() => tick((n) => n + 1), 60_000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [])
  const info = demo ?? (fallback ? { ...fallback, who: 'riley' as const } : null)
  if (!info) return null
  const left = demoTimeLeft(info.expiresAt)

  async function copySam(): Promise<void> {
    if (!demo?.samLink) return
    try {
      await navigator.clipboard.writeText(demo.samLink)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      window.prompt('Copy Sam’s link:', demo.samLink)
    }
  }

  return (
    <div className="update-bar demo-bar" role="status">
      <span className="demo-bar-text">
        <strong>Demo</strong>
        {left && <> · {left}</>}
        {' · '}Built by{' '}
        <a href={DEMO_MAKER_URL} target="_blank" rel="noreferrer">
          {DEMO_MAKER}
        </a>
      </span>
      {demo?.who === 'riley' && demo.samLink && (
        <span className="demo-bar-sam">
          Chat with yourself: open Sam in a private window
          <button type="button" className="update-bar-restart" onClick={() => void copySam()}>
            {copied ? 'Copied!' : 'Copy Sam’s link'}
          </button>
        </span>
      )}
      {demo?.who === 'sam' && <span className="demo-bar-sam">You’re Sam. Riley is in your other window.</span>}
    </div>
  )
}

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

/**
 * chat.glofly.app/?demo=start (glofly.app's Try the demo) or ?demo=<code> (Sam's link). Read once
 * per page load (and removed from the address): React may run the start-up effect twice.
 */
export function takeDemoParam(): string | null {
  taken ??= { value: readDemoParam() }
  return taken.value
}

function readDemoParam(): string | null {
  try {
    const url = new URL(window.location.href)
    const value = url.searchParams.get('demo')
    if (!value) return null
    url.searchParams.delete('demo')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
    return value === 'start' || /^[A-Za-z0-9_-]{32}$/.test(value) ? value : null
  } catch {
    return null
  }
}
