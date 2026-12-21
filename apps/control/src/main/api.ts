import { hostname } from 'os'
import type { CallResult, ComputerApproval, SignInCodeResult, SignInPasswordResult } from '../preload/types'
import {
  approvedComputer,
  canApprove,
  forgetApproval,
  newKeyPair,
  saveApproval,
  signatureHeaders
} from './device'

// Talks to the Glofly server's /admin routes. The admin session token (and the sign-in
// challenge between the two steps) live only here in the main process: the window never
// sees them. Nothing is saved to disk: every launch signs in again, and a session ends
// after 60 minutes (the server decides; this just follows it).

export const SERVER_URL = (import.meta.env.MAIN_VITE_SERVER_URL || 'http://localhost:4000').replace(
  /\/+$/,
  ''
)

let challenge: string | null = null
let token: string | null = null
let expiresAt: number | null = null
let expiryTimer: NodeJS.Timeout | null = null
let onSignedOut: (reason: 'expired' | 'ended') => void = () => {}

export function whenSignedOut(callback: (reason: 'expired' | 'ended') => void): void {
  onSignedOut = callback
}

function forget(reason: 'expired' | 'ended' | null): void {
  const hadSession = token !== null
  token = null
  expiresAt = null
  challenge = null
  if (expiryTimer) clearTimeout(expiryTimer)
  expiryTimer = null
  if (hadSession && reason) onSignedOut(reason)
}

// "Windows · CHIP-DESKTOP", shown in the audit log next to each sign-in.
const DEVICE_NAME = (() => {
  const system =
    process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'Mac' : 'Linux'
  const computer = hostname()
    .replace(/\.local$/i, '')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .trim()
    .slice(0, 40)
  return computer ? `${system} · ${computer}` : system
})()

const UNREACHABLE = "Can't reach the Glofly server. Check your connection and try again."

type Raw = { status: number; json: Record<string, unknown> | null; text: string }

async function send(
  method: string,
  path: string,
  body?: unknown,
  auth = false,
  unsigned = false
): Promise<Raw | null> {
  try {
    const bodyText = body !== undefined ? JSON.stringify(body) : undefined
    const response = await fetch(`${SERVER_URL}${path}`, {
      method,
      headers: {
        ...(bodyText !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {}),
        // 1.0.2: an approved computer signs every request, so it works away from home (device.ts)
        ...(unsigned ? {} : signatureHeaders(method, path, bodyText))
      },
      body: bodyText,
      signal: AbortSignal.timeout(20_000)
    })
    const text = await response.text()
    let json: Record<string, unknown> | null = null
    try {
      json = JSON.parse(text) as Record<string, unknown>
    } catch {
      json = null
    }
    return { status: response.status, json, text }
  } catch {
    return null
  }
}

function failure(raw: Raw | null): Extract<CallResult, { ok: false }> {
  if (!raw) return { ok: false, status: 0, error: 'unreachable', message: UNREACHABLE }
  const json = raw.json ?? {}
  const fields =
    json.fields && typeof json.fields === 'object'
      ? Object.fromEntries(
          Object.entries(json.fields as Record<string, unknown>).filter(
            ([, v]) => typeof v === 'string'
          ) as [string, string][]
        )
      : undefined
  const message =
    typeof json.message === 'string'
      ? json.message
      : fields && Object.values(fields)[0]
        ? Object.values(fields)[0]
        : raw.status === 429
          ? 'Too many tries. Wait a few minutes and try again.'
          : 'Something went wrong on the server. Try again in a moment.'
  return {
    ok: false,
    status: raw.status,
    error: typeof json.error === 'string' ? json.error : 'server_error',
    message,
    ...(fields ? { fields } : {})
  }
}

// ───────────── Signing in ─────────────

export async function signInPassword(
  username: string,
  password: string
): Promise<SignInPasswordResult> {
  forget(null)
  const raw = await send('POST', '/admin/auth/password', {
    username,
    password,
    deviceName: DEVICE_NAME
  })
  if (raw?.json?.error === 'phone_not_approved') forgetApproval()
  if (raw?.status === 200 && typeof raw.json?.challenge === 'string') {
    challenge = raw.json.challenge
    return {
      ok: true,
      username: String(raw.json.username ?? username),
      displayName: String(raw.json.displayName ?? '')
    }
  }
  return failure(raw)
}

export async function signInCode(
  kind: 'code' | 'backupCode',
  value: string
): Promise<SignInCodeResult> {
  if (!challenge) {
    return { ok: false, status: 401, error: 'start_over', message: 'Start over.' }
  }
  const raw = await send('POST', '/admin/auth/code', { challenge, [kind]: value })
  if (raw?.status === 200 && typeof raw.json?.token === 'string') {
    challenge = null
    token = raw.json.token
    expiresAt = Date.parse(String(raw.json.expiresAt))
    scheduleExpiry()
    return {
      ok: true,
      expiresAt: String(raw.json.expiresAt),
      admin: raw.json.admin as never,
      backupCodesLeft: Number(raw.json.backupCodesLeft ?? 0)
    }
  }
  const result = failure(raw)
  if (result.error === 'start_over') challenge = null
  return result
}

function scheduleExpiry(): void {
  if (expiryTimer) clearTimeout(expiryTimer)
  if (!expiresAt) return
  expiryTimer = setTimeout(() => forget('expired'), Math.max(expiresAt - Date.now(), 0))
}

export async function signOut(): Promise<void> {
  if (token) await send('POST', '/admin/auth/logout', undefined, true)
  forget(null)
}

export const isSignedIn = (): boolean => token !== null && (expiresAt ?? 0) > Date.now()

// ───────────── 1.0.2 Approved computers ─────────────

/** Whether this computer is approved to use Control away from home. */
export function computerApproval(): ComputerApproval {
  const a = approvedComputer()
  return { approved: !!a, name: a?.name ?? DEVICE_NAME, canApprove: canApprove() }
}

/** Approves this computer with a code made in Control (on the phone, or at home). */
export async function approveComputer(code: string): Promise<CallResult> {
  if (!canApprove()) {
    return {
      ok: false,
      status: 0,
      error: 'no_keychain',
      message: "This computer has no keychain to keep Control's key in, so it can't be approved."
    }
  }
  const keys = newKeyPair()
  const raw = await send(
    'POST',
    '/admin/devices/pair-computer',
    { code, publicKey: keys.publicRaw, name: DEVICE_NAME },
    false,
    true
  )
  if (raw?.status === 201 && typeof raw.json?.deviceId === 'string') {
    saveApproval(raw.json.deviceId, DEVICE_NAME, keys.privatePem)
    return { ok: true, data: { name: DEVICE_NAME } }
  }
  return failure(raw)
}

/** Stops using this computer's approval (it was removed in Control). */
export function forgetComputer(): void {
  forgetApproval()
}

// ───────────── Everything else ─────────────

// The only requests the window can ask for: Control's own routes, nothing else on the server.
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const QUERY = '(\\?[A-Za-z0-9%._~=&+:-]{0,300})?'
const ALLOWED: [string, RegExp][] = [
  ['GET', new RegExp(`^/admin/auth/me$`)],
  ['GET', new RegExp(`^/admin/dashboard${QUERY}$`)],
  ['GET', new RegExp(`^/admin/accounts${QUERY}$`)],
  ['GET', new RegExp(`^/admin/accounts/${ID}$`)],
  ['GET', new RegExp(`^/admin/username-available${QUERY}$`)],
  [
    'POST',
    new RegExp(
      `^/admin/accounts/${ID}/(password-reset|confirm-email|username|email|sign-out|suspend|unsuspend|cancel-deletion|delete)$`
    )
  ],
  ['POST', new RegExp(`^/admin/invites$`)],
  ['POST', new RegExp(`^/admin/invites/${ID}/(resend|cancel)$`)],
  ['GET', new RegExp(`^/admin/signups$`)],
  ['PUT', new RegExp(`^/admin/signups/mode$`)],
  ['POST', new RegExp(`^/admin/invite-codes$`)],
  ['POST', new RegExp(`^/admin/invite-codes/${ID}/disable$`)],
  ['GET', new RegExp(`^/admin/audit${QUERY}$`)],
  // Control v2: reports, announcements, minimum app version
  ['GET', new RegExp(`^/admin/reports${QUERY}$`)],
  ['GET', new RegExp(`^/admin/reports/${ID}$`)],
  ['POST', new RegExp(`^/admin/reports/${ID}/resolve$`)],
  ['GET', new RegExp(`^/admin/announcements$`)],
  ['POST', new RegExp(`^/admin/announcements$`)],
  ['POST', new RegExp(`^/admin/announcements/${ID}/end$`)],
  ['GET', new RegExp(`^/admin/app-version${QUERY}$`)],
  ['PUT', new RegExp(`^/admin/app-version$`)],
  // Server (Pause Glofly, Restart server) and restricted (family) accounts
  ['GET', new RegExp(`^/admin/server$`)],
  ['PUT', new RegExp(`^/admin/server/pause$`)],
  ['POST', new RegExp(`^/admin/server/restart$`)],
  ['GET', new RegExp(`^/admin/accounts/${ID}/family$`)],
  ['PUT', new RegExp(`^/admin/accounts/${ID}/restricted$`)],
  ['POST', new RegExp(`^/admin/accounts/${ID}/friends$`)],
  ['POST', new RegExp(`^/admin/accounts/${ID}/friends/${ID}/remove$`)],
  // Constellations (list, take down, restore, delete)
  ['GET', new RegExp(`^/admin/constellations${QUERY}$`)],
  ['GET', new RegExp(`^/admin/constellations/${ID}$`)],
  ['POST', new RegExp(`^/admin/constellations/${ID}/(take-down|restore|delete)$`)],
  // Errors (the apps' error reports)
  ['GET', new RegExp(`^/admin/errors${QUERY}$`)],
  ['POST', new RegExp(`^/admin/errors/${ID}/(resolve|reopen)$`)],
  ['DELETE', new RegExp(`^/admin/errors$`)],
  // Approved phones, alerts, quick notes, lockdown, end calls, uptime, team messages + Inbox,
  // add a friend for anyone (the family route above), constellation freeze / invites / transfer
  ['GET', new RegExp(`^/admin/devices$`)],
  ['POST', new RegExp(`^/admin/devices/pair-code$`)],
  ['POST', new RegExp(`^/admin/devices/${ID}/remove$`)],
  ['GET', new RegExp(`^/admin/alerts${QUERY}$`)],
  ['PUT', new RegExp(`^/admin/alerts/prefs$`)],
  ['POST', new RegExp(`^/admin/alerts/test$`)],
  ['GET', new RegExp(`^/admin/quick-notes$`)],
  ['PUT', new RegExp(`^/admin/quick-notes$`)],
  ['GET', new RegExp(`^/admin/server/(lockdown|uptime)$`)],
  ['PUT', new RegExp(`^/admin/server/lockdown$`)],
  ['POST', new RegExp(`^/admin/server/end-calls$`)],
  ['POST', new RegExp(`^/admin/accounts/${ID}/message$`)],
  ['GET', new RegExp(`^/admin/inbox$`)],
  ['GET', new RegExp(`^/admin/inbox/${ID}$`)],
  ['POST', new RegExp(`^/admin/constellations/${ID}/(freeze|invites|transfer)$`)],
  // Usage & costs, Insights, what's live where, pending deletions, Support, export
  ['GET', new RegExp(`^/admin/usage$`)],
  ['PUT', new RegExp(`^/admin/usage/budget$`)],
  ['GET', new RegExp(`^/admin/insights${QUERY}$`)],
  // Insights → Big constellations, and (1.0.2) what's behind a number
  ['GET', new RegExp(`^/admin/insights/big$`)],
  ['GET', new RegExp(`^/admin/insights/detail${QUERY}$`)],
  ['GET', new RegExp(`^/admin/(live|deletions)$`)],
  ['GET', new RegExp(`^/admin/accounts/${ID}/support$`)],
  ['POST', new RegExp(`^/admin/accounts/${ID}/export$`)],
  // Sign in with Glofly apps (switch off, mark Glofly's own)
  ['GET', new RegExp(`^/admin/oauth-apps$`)],
  ['POST', new RegExp(`^/admin/oauth-apps/new$`)],
  ['POST', new RegExp(`^/admin/oauth-apps/${ID}$`)],
  ['POST', new RegExp(`^/admin/oauth-apps/${ID}/secret$`)],
  ['POST', new RegExp(`^/admin/oauth-apps/${ID}/delete$`)]
]

export function isAllowedCall(method: unknown, path: unknown): boolean {
  return (
    typeof method === 'string' &&
    typeof path === 'string' &&
    path.length <= 400 &&
    ALLOWED.some(([m, pattern]) => m === method && pattern.test(path))
  )
}

export async function call(method: string, path: string, body?: unknown): Promise<CallResult> {
  if (!isSignedIn()) {
    forget('ended')
    return { ok: false, status: 401, error: 'unauthorized', message: 'Sign in again.' }
  }
  const raw = await send(method, path, body, true)
  if (raw && raw.status >= 200 && raw.status < 300) return { ok: true, data: raw.json ?? {} }
  if (raw?.status === 401) forget('ended')
  // The approval was removed in Control: this computer's key is no use any more.
  if (raw?.json?.error === 'phone_not_approved') forgetApproval()
  return failure(raw)
}

// Control's own unexpected errors, sent like the apps' (POST /errors). At most 20 per
// launch, each different error once a minute. Nothing about accounts goes with it.
let errorsSent = 0
const lastSent = new Map<string, number>()
export function reportError(
  report: { message: string; stack?: string; where?: string },
  version: string
): void {
  const key = report.message.slice(0, 120)
  const now = Date.now()
  if (errorsSent >= 20 || now - (lastSent.get(key) ?? 0) < 60_000) return
  errorsSent++
  lastSent.set(key, now)
  void fetch(`${SERVER_URL}/errors`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Glofly-Platform': 'control',
      'X-Glofly-Version': version
    },
    body: JSON.stringify({
      message: report.message.slice(0, 300),
      stack: report.stack?.slice(0, 4000),
      // The server files Control's reports under Desktop for now; "control:" marks them.
      where: `control: ${report.where ?? 'window'}`.slice(0, 60),
      os:
        process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'
    }),
    signal: AbortSignal.timeout(10_000)
  }).catch(() => undefined)
}

/** The audit log as CSV text (the window then offers where to save it). */
export async function fetchAuditCsv(): Promise<
  { ok: true; csv: string } | { ok: false; message: string }
> {
  if (!isSignedIn()) return { ok: false, message: 'Sign in again.' }
  const raw = await send('GET', '/admin/audit/export', undefined, true)
  if (raw?.status === 200) return { ok: true, csv: raw.text }
  if (raw?.status === 401) forget('ended')
  return { ok: false, message: failure(raw).message }
}
