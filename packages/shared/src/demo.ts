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

/** 1.0.2 the Things to try card: a few of Glofly's best parts, each ticked off when it's done. */
export const DEMO_TRIES: { key: string; label: string; hint: string }[] = [
  { key: 'reaction', label: 'Send fireflies', hint: 'Long-press (or hover) a message and pick the fireflies.' },
  { key: 'game', label: 'Beat Leo at tic-tac-toe', hint: 'He challenges Friday Squad in a minute or two. Or start one from the + in any chat.' },
  { key: 'nightOwls', label: 'Open Night Owls', hint: 'The constellation on the left: nebulas, trails, a forum and custom emoji.' },
  { key: 'round', label: 'Try a round at the Campfire', hint: 'Night Owls → the Campfire voice nebula → open the table → Try a round.' }
]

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
