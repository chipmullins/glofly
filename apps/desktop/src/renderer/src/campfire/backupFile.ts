import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import {
  BACKUP_JSON,
  BACKUP_JSON_BYTES,
  backupFileName,
  looksLikeBackup,
  type CampaignBackup
} from '@glofly/shared/campfire/backup'
import type { Campaign, CampaignHome, CampfireFileKind } from '@glofly/shared/campfire/types'
import { mediaFetchInit } from '../lib/platform'
import { cf, fileUrl } from './api'

// Campaign backups: campaign.json with its pictures and music in one zip file, made and read here.
// Restoring sends the pictures and music through the usual upload (the server checks and saves each
// one again), then campaign.json, into a new campaign.

export type Progress = (done: number, of: number) => void
const EXT: Record<string, string> = {
  'image/webp': 'webp',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav'
}
const TYPE = Object.fromEntries(Object.entries(EXT).map(([type, ext]) => [ext, type]))
/** The biggest backup this can open (a campaign's files are at most 1 GB). */
const MOST = 1.5 * 1024 * 1024 * 1024

/** Reads everything and saves it as a file. Returns a message when it didn't work. */
export async function saveBackup(campaignId: string, onProgress: Progress): Promise<string | null> {
  const r = await cf.get<CampaignBackup>(`/campfire/campaigns/${campaignId}/backup`)
  if (!r.ok) return r.message
  const backup = r.data
  const parts: Record<string, Uint8Array> = {}
  onProgress(0, backup.files.length)
  for (const [i, f] of backup.files.entries()) {
    try {
      const got = await fetch(fileUrl(f.id), mediaFetchInit)
      if (!got.ok) throw new Error(String(got.status))
      parts[`files/${f.id}.${EXT[f.mime] ?? 'webp'}`] = new Uint8Array(await got.arrayBuffer())
    } catch {
      return 'One of the pictures or tracks couldn’t be read. Check your connection and try again.'
    }
    onProgress(i + 1, backup.files.length)
  }
  let blob: Blob
  try {
    // Pictures and music are packed already.
    const zip = zipSync({
      [BACKUP_JSON]: [strToU8(JSON.stringify(backup)), { level: 6 }],
      ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, [v, { level: 0 as const }]]))
    })
    blob = new Blob([zip as BlobPart], { type: 'application/zip' })
  } catch {
    return 'This campaign is too big to put in one file on this computer.'
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = backupFileName(backup.name, new Date().toLocaleDateString('en-CA'))
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return null
}

export type OpenedBackup = { backup: CampaignBackup; files: Map<string, Uint8Array> }

/** Opens a backup file, or says what's wrong with it. */
export async function readBackup(file: File): Promise<OpenedBackup | string> {
  const damaged = 'That file isn’t a Campfire backup, or it’s damaged.'
  if (file.size > MOST) return 'That file is too big for a Campfire backup.'
  try {
    const names = new Map<string, string>()
    let total = 0
    const parts = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      // Only the parts a backup has, and never more than one can hold.
      filter: (f) => {
        const m = /^files\/([0-9a-f-]{36})\.([a-z0-9]{3,4})$/.exec(f.name)
        if (f.name !== BACKUP_JSON && !(m && TYPE[m[2]])) return false
        if (f.name === BACKUP_JSON && f.originalSize > BACKUP_JSON_BYTES) return false
        total += f.originalSize
        if (total > MOST) throw new Error('too big')
        if (m) names.set(f.name, m[1])
        return true
      }
    })
    if (!parts[BACKUP_JSON]) return damaged
    const backup: unknown = JSON.parse(strFromU8(parts[BACKUP_JSON]))
    if (!looksLikeBackup(backup)) return damaged
    return { backup, files: new Map([...names].map(([name, id]) => [id, parts[name]])) }
  } catch {
    return damaged
  }
}

/** Puts a backup into a new campaign here. Nothing is left behind when it doesn't work. */
export async function restoreBackup(
  home: CampaignHome | 'party',
  { backup, files }: OpenedBackup,
  onProgress: Progress
): Promise<{ id: string; home: CampaignHome; missing: number } | string> {
  const name = backup.name.trim().slice(0, 60) || 'Restored campaign'
  const made =
    home === 'party'
      ? await cf.post<Campaign>('/campfire/parties', { name })
      : await cf.post<Campaign>('/campfire/campaigns', { home, name })
  if (!made.ok) return made.message
  const id = made.data.id
  const undo = async (message: string): Promise<string> => {
    await cf.del(`/campfire/campaigns/${id}`)
    // Its group was made just for it: leaving it (nobody else is there) removes it.
    if (home === 'party' && made.data.createdBy)
      await window.glofly.conversations.removeMember(made.data.home.id, made.data.createdBy)
    return message
  }
  try {
    const now: Record<string, string> = {}
    let missing = 0
    onProgress(0, backup.files.length)
    for (const [i, f] of backup.files.entries()) {
      const data = files.get(f.id)
      if (data) {
        const r = await window.glofly.campfire.upload(
          id,
          f.kind as CampfireFileKind,
          data.slice().buffer,
          String(f.mime),
          true
        )
        if (r.ok) now[f.id] = r.data.id
        else if (r.error === 'invalid') missing++
        else return undo(r.message)
      } else missing++
      onProgress(i + 1, backup.files.length)
    }
    const r = await cf.post(`/campfire/campaigns/${id}/restore`, { backup, files: now })
    if (!r.ok) return undo(r.message)
    return { id, home: made.data.home, missing }
  } catch {
    return undo('That backup couldn’t be restored. It may be damaged.')
  }
}
