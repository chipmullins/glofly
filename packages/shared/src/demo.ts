// 1.0.1 demo accounts: what the apps and the server agree on.
//
// "Try the demo" (glofly.app and chat.glofly.app) makes a private, temporary world for one visitor:
// two linked accounts, Riley and Sam (a second window signs in as Sam so the two can message each
// other live), a few demo friends, chats, a constellation and a Campfire table. Everything is
// deleted after DEMO_HOURS.

/** How long a demo world lasts. */
export const DEMO_HOURS = 24

/** Who made Glofly (the demo banner's link). */
export const DEMO_MAKER = 'Chip Mullins'
export const DEMO_MAKER_URL = 'https://github.com/chipmullins'

/** On the signed-in user (sign-in answer, GET /account, GET /demo/me): this is a demo account. */
export type DemoInfo = {
  kind: 'visitor' | 'reviewer'
  /** When the world and everything in it is deleted (null: the App Store reviewer's, which is reset instead) */
  expiresAt: string | null
  /** Which of the two linked accounts this is */
  who: 'riley' | 'sam'
  /** Riley's apps only: the address that opens Sam in another window (chat.glofly.app/?demo=…) */
  samLink?: string
  /** 1.0.2: the demo's world (Make your own account says it came from this demo) */
  world?: string
  /** 1.0.2: what the visitor has tried so far (DEMO_TRIES keys, and "sam" once Sam is open) */
  tried?: string[]
}

/**
 * 1.0.2 the Things to try card: Glofly's best parts, each ticked off when it's done. Every item
 * has a Take me there button (POST /demo/try, or the Campfire gateway's /campfire/demo-try): the
 * server gets that part ready if it isn't yet (Leo's game, Jordan's watch party) and says where
 * to go. "sam" opens the Be Sam card instead.
 */
export const DEMO_TRIES: { key: DemoTryKey; label: string; hint: string }[] = [
  { key: 'sam', label: 'Be Sam on your phone', hint: 'Scan the code and message yourself. It lands on the other screen live.' },
  { key: 'watch', label: 'Watch a video with Jordan', hint: 'Jordan’s watch party is in Night Owls → Lounge. Join and it plays in sync for everyone.' },
  { key: 'game', label: 'Beat Leo at tic-tac-toe', hint: 'His board is in the Friday Squad group chat. Tap a square to play.' },
  { key: 'round', label: 'Run a round at the Campfire', hint: 'You’re the game master: Night Owls → Campfire → open the table → Try a round.' },
  { key: 'thread', label: 'Post an idea in the forum', hint: 'Night Owls → #ideas is a forum: every post gets its own trail of replies.' },
  { key: 'look', label: 'Give Night Owls a new look', hint: 'Settings → Constellations look: try Night Glow Galaxy or Daylight.' }
]
export type DemoTryKey = 'sam' | 'watch' | 'game' | 'round' | 'thread' | 'look'
export const isDemoTryKey = (x: unknown): x is DemoTryKey =>
  typeof x === 'string' && DEMO_TRIES.some((t) => t.key === x)

/** Where Take me there goes (the answer to POST /demo/try). */
export type DemoPlace =
  | { kind: 'chat'; conversationId: string }
  | { kind: 'nebula'; constellationId: string; nebulaId: string }
  | { kind: 'settings'; focus: string }

/** Jordan's watch party (Night Owls → Lounge): a short, family-friendly video. */
export const DEMO_WATCH_VIDEO = 'l9GMrP-2-Wc'

/** The GitHub page that explains how Glofly is built (the demo's "How it's built" link). */
export const DEMO_HOW_URL = 'https://glofly.app/how-its-built'

/** "resets in 18h", "resets in 40m" (the banner). */
export function demoTimeLeft(expiresAt: string | null, now = Date.now()): string | null {
  if (!expiresAt) return null
  const ms = Date.parse(expiresAt) - now
  if (!Number.isFinite(ms)) return null
  if (ms <= 60_000) return 'resets in a moment'
  const h = Math.floor(ms / 3_600_000)
  return h >= 1 ? `resets in ${h}h` : `resets in ${Math.ceil(ms / 60_000)}m`
}

/** A demo join code (the part after ?demo=): 32 url-safe characters. */
export const isDemoCode = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{32}$/.test(x)
