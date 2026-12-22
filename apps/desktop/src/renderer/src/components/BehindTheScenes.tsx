import { useEffect, useRef, useState } from 'react'
import type { GloflyEvent } from '../../../preload/api-types'
import { onTrace, type TraceLine } from '../lib/demoTrace'

// 1.0.2 demo: Behind the scenes. A small panel (the demo bar's toggle) that shows what's going on
// between this app and the server as it happens: every live event over the connection (Socket.IO)
// in plain words, and how long your own messages took to be saved and sent (lib/demoTrace.ts). For
// the engineers looking at the demo: the app is a real client of a real server, not a mockup.
// Only the event's kind is shown, never anyone's message.

const MAX_LINES = 14

/** The game table's events that are worth a line of their own. */
const TABLE: Record<string, string> = {
  'campfire:token': 'A creature moved or changed, sent only to people who can see it',
  'campfire:fog': 'The map changed: each person gets their own version',
  'campfire:vision': 'What one player can see, worked out on the server',
  'campfire:roll': 'Dice rolled on the server with cryptographic randomness',
  'campfire:pending': 'Damage waiting for the game master',
  'campfire:hit': 'A hit landed: health updated for everyone',
  'campfire:combat': 'Turn order changed',
  'campfire:presence': 'Who’s at the table'
}

/** What a live event is, in a few words (null: not worth a line). */
function describe(e: GloflyEvent): string | null {
  switch (e.type) {
    case 'message:new':
      return 'New message pushed live to every open app and phone'
    case 'message:updated':
      return e.message.game
        ? 'Game move checked on the server, the new board sent to both players'
        : 'Message changed (a reaction, a vote or an edit), synced to everyone'
    case 'typing':
      return 'Someone’s typing (sent live, never stored)'
    case 'presence':
      return 'A friend’s status changed: online, away, busy or what they’re playing'
    case 'conversation:read':
      return 'Read receipt'
    case 'watch:updated':
      return 'Watch Together sync: play, pause and the position by the server’s clock'
    case 'watch:reaction':
      return 'Fireflies over the video, to everyone watching'
    case 'call:updated':
      return 'Call changed: who’s in it, who’s being rung'
    case 'constellation:voice':
      return 'Who’s in the voice rooms (the sidebar updates)'
    case 'constellation:activity':
      return 'Nebula news: unread counts and mentions'
    case 'friend:live':
      return 'A friend went live (or stopped streaming)'
    case 'chat:fireflies':
      return 'Fireflies across the chat'
    case 'thread:message':
    case 'thread:updated':
      return 'A trail or forum post updated live'
    case 'campfire':
      return TABLE[e.name] ?? 'Game table update, filtered per person on the server first'
    case 'connection':
      return e.connected ? 'Live connection is up (WebSocket)' : 'Live connection dropped: reconnecting…'
    case 'conversations:changed':
      return 'Chat list changed'
    default:
      return null
  }
}

export function BehindTheScenes({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [lines, setLines] = useState<(TraceLine & { name?: string; times?: number })[]>([])
  const next = useRef(1_000_000)
  useEffect(() => {
    const add = (line: TraceLine & { name?: string }): void =>
      // The same thing again just counts up.
      setLines((list) =>
        list[0]?.text === line.text && line.kind === 'live'
          ? [{ ...list[0], at: line.at, times: (list[0].times ?? 1) + 1 }, ...list.slice(1)]
          : [line, ...list].slice(0, MAX_LINES)
      )
    const offTrace = onTrace(add)
    const offEvent = window.glofly.onEvent((e) => {
      const text = describe(e)
      if (text) add({ id: next.current++, at: Date.now(), kind: 'live', text, name: e.type === 'campfire' ? e.name : e.type })
    })
    return () => {
      offTrace()
      offEvent()
    }
  }, [])
  return (
    <section className="demo-bts" aria-label="Behind the scenes" aria-live="off">
      <header className="demo-bts-head">
        <span className="demo-bts-dot" aria-hidden="true" />
        <h2>Behind the scenes</h2>
        <button type="button" className="demo-bts-close" aria-label="Close Behind the scenes" onClick={onClose}>
          ×
        </button>
      </header>
      {lines.length === 0 ? (
        <p className="demo-bts-empty">Watching the live connection… send a message or wait for a friend to.</p>
      ) : (
        <ol className="demo-bts-lines">
          {lines.map((l) => (
            <li key={l.id} className={`demo-bts-line demo-bts-line--${l.kind}`}>
              <time>{new Date(l.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</time>
              {l.name && <code>{l.name}</code>}
              <span>
                {l.text}
                {(l.times ?? 1) > 1 && <b> ×{l.times}</b>}
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="demo-bts-foot">Express + Socket.IO · Postgres · Redis · LiveKit</p>
    </section>
  )
}
