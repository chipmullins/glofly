// A campaign as a file (Campfire 1.1): everything the game master made, so a table can be kept
// safe, moved or started again somewhere else. The app zips `campaign.json` with the pictures and
// music; the server checks every part of it again when it's restored.

import type { BuiltMap, CampaignSettings, CampfireFileKind, FogState, GridSettings, SceneLighting, Sheet5e, TableRow, Token, TokenLight, TokenVision } from './types'
import type { CampaignProgress, HomebrewData, HomebrewKind, JournalKind, PartyLoot, QuestStatus } from './hub'

export const BACKUP_VERSION = 1
export const BACKUP_EXT = 'glofly-campaign'
export const BACKUP_JSON = 'campaign.json'
/** campaign.json's largest size */
export const BACKUP_JSON_BYTES = 24 * 1024 * 1024

export type BackupToken = Pick<Token, 'layer' | 'name' | 'imageFileId' | 'x' | 'y' | 'w' | 'h' | 'rotation' | 'bars' | 'conditions' | 'aura' | 'showName' | 'controlledBy' | 'z' | 'characterId'> & {
  elevation: number
  locked: boolean
  light: TokenLight | null
  vision: TokenVision | null
}
export type BackupScene = {
  id: string
  name: string
  position: number
  widthPx: number
  heightPx: number
  grid: GridSettings
  backgroundFileId: string | null
  theme: string
  built: BuiltMap
  fog: FogState
  lighting: SceneLighting | null
  musicTrackId: string | null
  tokens: BackupToken[]
}
export type BackupCharacter = { id: string; ownerId: string | null; companionOf: string | null; kind: 'pc' | 'npc'; name: string; portraitFileId: string | null; sheet: Sheet5e; ddbUrl: string | null; srdMonster: string | null }

export type CampaignBackup = {
  glofly: 'campaign'
  version: number
  savedAt: string
  name: string
  pitch: string
  settings: CampaignSettings
  progress: CampaignProgress | null
  loot: PartyLoot | null
  bannerFileId: string | null
  activeSceneId: string | null
  files: { id: string; kind: CampfireFileKind; mime: string; bytes: number }[]
  scenes: BackupScene[]
  characters: BackupCharacter[]
  homebrew: { id: string; kind: HomebrewKind; name: string; data: HomebrewData; shared: boolean }[]
  tables: { id: string; name: string; dice: string; rows: TableRow[]; shared: boolean }[]
  handouts: { title: string; body: string; imageFileId: string | null; shared: 'all' | 'gm' | 'some'; sharedWith: string[] }[]
  tracks: { id: string; fileId: string; title: string }[]
  sounds: { fileId: string; name: string }[]
  sessions: { number: number; title: string; startsAt: string | null; recap: string; posted: boolean; before: boolean; stats: unknown }[]
  quests: { title: string; detail: string; giver: string; status: QuestStatus; hidden: boolean; sort: number }[]
  journal: { kind: JournalKind; name: string; text: string; hidden: boolean; gmNotes: string; pictureFileId: string | null }[]
}

/** "Crypt of the Ember Queen 2026-12-22.glofly-campaign" */
export const backupFileName = (name: string, day: string): string =>
  `${name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Campaign'} ${day}.${BACKUP_EXT}`

/** A quick look before anything is uploaded (the server checks the rest). */
export function looksLikeBackup(x: unknown): x is CampaignBackup {
  const o = x as Partial<CampaignBackup> | null
  if (!o || typeof o !== 'object' || o.glofly !== 'campaign' || typeof o.version !== 'number' || typeof o.name !== 'string') return false
  const things = (l: unknown): boolean => Array.isArray(l) && l.every((v) => !!v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string')
  return things(o.files) && things(o.scenes) && things(o.characters)
}
