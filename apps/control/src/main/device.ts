import { createHash, generateKeyPairSync, createPrivateKey, randomBytes, sign, type KeyObject } from 'crypto'
import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'

// 1.0.2 approved computers: Control on a computer away from the home network (a Mac). Like Control
// for iPhone, the computer makes its own key pair (P-256) and the server keeps only the public
// half. The private half is encrypted with the system's keychain (macOS Keychain, Windows DPAPI,
// via Electron's safeStorage) and never leaves this computer. Every request then carries a
// signature (apps/server/src/admin/devices.ts says how), which lets it in from anywhere. The admin
// password and authenticator code are still needed to sign in.

const SIG_VERSION = 'GLOFLY-CONTROL-1'
const FILE = (): string => join(app.getPath('userData'), 'approved-computer.json')

type Saved = { deviceId: string; name: string; key: string }
let cache: { deviceId: string; name: string; key: KeyObject } | null | undefined

function load(): { deviceId: string; name: string; key: KeyObject } | null {
  if (cache !== undefined) return cache
  cache = null
  try {
    if (!existsSync(FILE()) || !safeStorage.isEncryptionAvailable()) return null
    const saved = JSON.parse(readFileSync(FILE(), 'utf8')) as Saved
    const pem = safeStorage.decryptString(Buffer.from(saved.key, 'base64'))
    cache = { deviceId: saved.deviceId, name: saved.name, key: createPrivateKey(pem) }
  } catch {
    cache = null
  }
  return cache
}

/** This computer's approval, if it has one. */
export const approvedComputer = (): { deviceId: string; name: string } | null => {
  const c = load()
  return c ? { deviceId: c.deviceId, name: c.name } : null
}

/** Whether this computer can keep a key safely (a keychain is there). */
export const canApprove = (): boolean => safeStorage.isEncryptionAvailable()

/** A new key pair: the private half (kept until the server says yes) and the public half to send. */
export function newKeyPair(): { privatePem: string; publicRaw: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string }
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])
  return { privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), publicRaw: raw.toString('base64url') }
}

export function saveApproval(deviceId: string, name: string, privatePem: string): void {
  const key = safeStorage.encryptString(privatePem).toString('base64')
  writeFileSync(FILE(), JSON.stringify({ deviceId, name, key } satisfies Saved), { mode: 0o600 })
  cache = undefined
}

/** Removed in Control (or refused by the server): forget the key on this computer. */
export function forgetApproval(): void {
  try {
    rmSync(FILE(), { force: true })
  } catch {
    // nothing to remove
  }
  cache = null
}

/** The headers that sign one request (none if this computer isn't approved). */
export function signatureHeaders(method: string, pathAndQuery: string, body: string | undefined): Record<string, string> {
  const c = load()
  if (!c) return {}
  const time = String(Date.now())
  const nonce = randomBytes(24).toString('base64url')
  const bodyHash = createHash('sha256').update(body ?? '').digest('hex')
  const text = [SIG_VERSION, method.toUpperCase(), pathAndQuery, time, nonce, bodyHash].join('\n')
  const signature = sign('sha256', Buffer.from(text), { key: c.key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return {
    'X-Control-Device': c.deviceId,
    'X-Control-Time': time,
    'X-Control-Nonce': nonce,
    'X-Control-Signature': signature
  }
}
