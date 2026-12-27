import type {
  ApiResult,
  AttackInput,
  AttackResult,
  Campaign,
  CampaignHomeKind,
  CampaignSummary,
  CampfireFile,
  CampfirePlaces,
  MyCampaigns,
  RulesSet,
  TableInviteForMe,
  TableInviteInfo,
  TableInviteJoined,
  TableInvitePreview,
  CampfireFileKind,
  Character,
  CharacterView,
  CombatView,
  Handout,
  Macro,
  MapTiles,
  MusicState,
  PublicUser,
  RollVisibility,
  Roll,
  Sheet5e,
  SrdMonsterSummary,
  SrdSpell,
  SrdSpellSummary,
  TableLive,
  TableState,
  Token,
} from '@glofly/shared'
import { authHeaders, request, upload, url, type Upload } from '@/api/http'

// Campfire's server routes (apps/server/src/campfire). Every request carries X-Glofly-Features
// with `campfire` (lib/config.ts VERSION_HEADERS), like the spec asks.

const enc = encodeURIComponent

export type CombatOp =
  | { op: 'roll' | 'remove' | 'legendary'; tokenId: string; cost?: number }
  | { op: 'start' | 'add'; tokenIds?: string[] }
  | { op: 'rollAll'; rest?: boolean }
  | { op: 'next' | 'prev' | 'end' | 'dash' | 'undoMove' | 'disengage' }
  | { op: 'reaction'; tokenId: string; used: boolean }
type Person = { user: PublicUser; characters: string[] }
export type TablePeople = {
  people: (Person & { role: 'gm' | 'player'; here: boolean; removable: boolean })[]
  removed: (Person & { removedAt: string; removedBy: string | null })[]
}
export type InviteFields = { days: number; maxUses: number; roleId?: string | null }
export type CreatureChoices = { rule: 'familiars' | 'any' | 'gm'; monsters: SrdMonsterSummary[]; homebrew: { id: string; name: string; cr: number; type: string }[] }

export const campfireApi = {
  campaigns: (kind: CampaignHomeKind, id: string) => request<{ campaigns: CampaignSummary[]; canCreate: boolean; why?: string | null }>('GET', `/campfire/homes/${kind}/${enc(id)}/campaigns`),
  create: (kind: CampaignHomeKind, id: string, name: string) => request<Campaign>('POST', '/campfire/campaigns', { home: { kind, id }, name }),
  // Campfire on its own: my campaigns, a party without a constellation, and invites
  mine: () => request<MyCampaigns>('GET', '/campfire/mine'),
  places: () => request<CampfirePlaces>('GET', '/campfire/places'),
  startParty: (name: string, rules: RulesSet) => request<Campaign>('POST', '/campfire/parties', { name, rules }),
  startIn: (conversationId: string, name: string, rules: RulesSet) => request<Campaign>('POST', '/campfire/campaigns', { home: { kind: 'nebula', id: conversationId }, name, rules }),
  invite: (id: string) => request<TableInviteInfo>('GET', `/campfire/campaigns/${enc(id)}/invite`),
  makeInvite: (id: string, f: InviteFields) => request<TableInviteInfo>('POST', `/campfire/campaigns/${enc(id)}/invite`, f),
  changeInvite: (id: string, f: Partial<InviteFields>) => request<TableInviteInfo>('PATCH', `/campfire/campaigns/${enc(id)}/invite`, f),
  endInvite: (id: string) => request<TableInviteInfo>('DELETE', `/campfire/campaigns/${enc(id)}/invite`),
  lookUpInvite: (code: string) => request<TableInviteForMe>('GET', `/campfire/invites/${enc(code)}`),
  joinInvite: (code: string) => request<TableInviteJoined>('POST', `/campfire/invites/${enc(code)}/join`, {}),
  /** What an invite is for, signed out (the sign-up screen) */
  inviteInfo: (code: string) => request<TableInvitePreview>('GET', `/t/${enc(code)}/info`, undefined, { auth: false }),
  table: (id: string) => request<TableState>('GET', `/campfire/campaigns/${enc(id)}`),
  open: (id: string, callId: string) => request<{ ok: true; openInCallId: string }>('POST', `/campfire/campaigns/${enc(id)}/open`, { callId }),
  close: (id: string) => request<{ ok: true }>('POST', `/campfire/campaigns/${enc(id)}/close`, {}),
  /** Whoever made it (or a constellation admin) */
  deleteCampaign: (id: string) => request<{ ok: true }>('DELETE', `/campfire/campaigns/${enc(id)}`),
  presence: (id: string, away = false) => request<{ present: string[] }>('POST', `/campfire/campaigns/${enc(id)}/presence`, away ? { away: true } : {}),
  ping: (id: string, sceneId: string, x: number, y: number) => request<{ ok: true }>('POST', `/campfire/campaigns/${enc(id)}/ping`, { sceneId, x: Math.round(x), y: Math.round(y) }),
  moveToken: (tokenId: string, x: number, y: number, path?: [number, number][]) =>
    request<Token>('PATCH', `/campfire/tokens/${enc(tokenId)}`, { x: Math.round(x), y: Math.round(y), ...(path?.length ? { path: path.map(([a, b]) => [Math.round(a), Math.round(b)]) } : {}) }),
  roll: (id: string, body: { expression: string; label?: string | null; characterId?: string | null; visibility?: RollVisibility }) =>
    request<Roll>('POST', `/campfire/campaigns/${enc(id)}/rolls`, { visibility: 'all', ...body }),
  rolls: (id: string, before?: string) => request<{ rolls: Roll[] }>('GET', `/campfire/campaigns/${enc(id)}/rolls${before ? `?before=${enc(before)}` : ''}`),
  attack: (id: string, body: AttackInput) => request<AttackResult>('POST', `/campfire/campaigns/${enc(id)}/attack`, body),
  applyPending: (pendingId: string, amount?: number) => request<unknown>('POST', `/campfire/pending/${enc(pendingId)}/apply`, amount === undefined ? {} : { amount }),
  skipPending: (pendingId: string) => request<unknown>('POST', `/campfire/pending/${enc(pendingId)}/skip`, {}),
  combat: (id: string, body: CombatOp) =>
    request<{ combat: CombatView | null }>('POST', `/campfire/campaigns/${enc(id)}/combat`, body),
  door: (sceneId: string, wallId: string, state: 'open' | 'closed' | 'locked') => request<{ ok: true }>('POST', `/campfire/scenes/${enc(sceneId)}/doors/${enc(wallId)}`, { state }),
  askDoor: (sceneId: string, wallId: string, tokenId: string, kind: 'pick' | 'force') => request<unknown>('POST', `/campfire/scenes/${enc(sceneId)}/doors/${enc(wallId)}/request`, { tokenId, kind }),
  rollRequest: (requestId: string) => request<{ roll: Roll }>('POST', `/campfire/requests/${enc(requestId)}/roll`, {}),
  tokenLight: (tokenId: string, preset: string | null) => request<Token>('POST', `/campfire/tokens/${enc(tokenId)}/light`, { preset }),
  pause: (id: string, on: boolean, message?: string) => request<{ live: TableLive }>('POST', `/campfire/campaigns/${enc(id)}/pause`, { on, ...(message ? { message } : {}) }),
  spotlight: (id: string, userId: string | null) => request<{ live: TableLive }>('POST', `/campfire/campaigns/${enc(id)}/spotlight`, { userId }),
  character: (cid: string) => request<CharacterView>('GET', `/campfire/characters/${enc(cid)}`),
  createCharacter: (id: string, name: string) => request<Character>('POST', `/campfire/campaigns/${enc(id)}/characters`, { kind: 'pc', name }),
  saveCharacter: (cid: string, body: { name?: string; sheet?: Sheet5e; portraitFileId?: string | null; ddbUrl?: string | null }) =>
    request<Character>('PATCH', `/campfire/characters/${enc(cid)}`, body),
  rest: (cid: string, kind: 'short' | 'long') => request<Character>('POST', `/campfire/characters/${enc(cid)}/rest`, { kind }),
  deathSave: (cid: string) => request<{ roll: Roll; outcome: string; deathSaves: Sheet5e['deathSaves'] }>('POST', `/campfire/characters/${enc(cid)}/death-save`, {}),
  /** Game masters hide a token from players (its layer becomes 'gm') or show it again. */
  setTokenLayer: (tokenId: string, layer: 'gm' | 'tokens') => request<Token>('PATCH', `/campfire/tokens/${enc(tokenId)}`, { layer }),
  damageToken: (tokenId: string, amount: number) => request<{ applied: unknown }>('POST', `/campfire/tokens/${enc(tokenId)}/damage`, { amount }),
  healToken: (tokenId: string, amount: number) => request<{ ok: true }>('POST', `/campfire/tokens/${enc(tokenId)}/heal`, { amount }),
  srdSpells: (q: string) => request<{ spells: SrdSpellSummary[] }>('GET', `/campfire/srd/spells?q=${enc(q)}`),
  srdSpell: (slug: string) => request<SrdSpell>('GET', `/campfire/srd/spells/${enc(slug)}`),
  /** Game masters: anything about a token; players: their own creatures' conditions */
  patchToken: (tokenId: string, change: Partial<Pick<Token, 'conditions' | 'locked' | 'layer' | 'name'>>) => request<Token>('PATCH', `/campfire/tokens/${enc(tokenId)}`, change),
  removeToken: (tokenId: string) => request<{ ok: true }>('DELETE', `/campfire/tokens/${enc(tokenId)}`),
  settings: (id: string, settings: Partial<Campaign['settings']>) => request<Campaign>('PATCH', `/campfire/campaigns/${enc(id)}`, { settings }),
  goToScene: (id: string, sceneId: string) => request<{ ok: true }>('POST', `/campfire/campaigns/${enc(id)}/scenes/${enc(sceneId)}/activate`, {}),
  requestDc: (requestId: string, dc: number) => request<unknown>('POST', `/campfire/requests/${enc(requestId)}/dc`, { dc }),
  dismissRequest: (requestId: string) => request<{ ok: true }>('DELETE', `/campfire/requests/${enc(requestId)}`),
  people: (id: string) => request<TablePeople>('GET', `/campfire/campaigns/${enc(id)}/people`),
  removePerson: (id: string, userId: string, removed: boolean) => request<unknown>('POST', `/campfire/campaigns/${enc(id)}/members/${enc(userId)}/remove`, { removed }),
  monsters: (q: string, rules: string) => request<{ monsters: SrdMonsterSummary[] }>('GET', `/campfire/srd/monsters?q=${enc(q)}&rules=${rules}`),
  placeToken: (sceneId: string, body: { x: number; y: number; layer: 'gm' | 'tokens' } & ({ srdMonster: string } | { homebrewId: string })) => request<Token>('POST', `/campfire/scenes/${enc(sceneId)}/tokens`, body),
  creatures: (id: string, q: string) => request<CreatureChoices>('GET', `/campfire/campaigns/${enc(id)}/companions/choices?q=${enc(q)}`),
  bring: (id: string, body: { characterId: string; name?: string } & ({ slug: string } | { homebrewId: string })) => request<{ character: Character; token: Token }>('POST', `/campfire/campaigns/${enc(id)}/companions`, body),
  sendAway: (cid: string) => request<{ ok: true }>('DELETE', `/campfire/companions/${enc(cid)}`),
  handOver: (id: string, tokenId: string, userId: string | null) => request<Token>('POST', `/campfire/campaigns/${enc(id)}/companions/hand`, { tokenId, userId }),
  strike: (id: string, opportunityId: string, body: { attackId: string } | { pass: true }) => request<{ hit?: boolean; crit?: boolean }>('POST', `/campfire/campaigns/${enc(id)}/opportunity/${enc(opportunityId)}`, body),
  sounds: (id: string) => request<{ sounds: { id: string; name: string; fileId: string }[] }>('GET', `/campfire/campaigns/${enc(id)}/sounds`),
  addSound: (id: string, fileId: string, name: string) => request<unknown>('POST', `/campfire/campaigns/${enc(id)}/sounds`, { fileId, name }),
  removeSound: (soundId: string) => request<unknown>('DELETE', `/campfire/sounds/${enc(soundId)}`),
  playSound: (id: string, body: ({ builtin: string } | { soundId: string }) & { volume: number }) => request<{ ok: true }>('POST', `/campfire/campaigns/${enc(id)}/sound`, body),
  music: (id: string, body: { op: 'play' | 'pause' | 'seek' | 'stop'; trackId?: string; loop?: boolean; volume?: number }) => request<{ music: MusicState | null; serverNow: number }>('POST', `/campfire/campaigns/${enc(id)}/music`, body),
  handout: (id: string, handoutId: string) => request<Handout>('GET', `/campfire/campaigns/${enc(id)}/handouts/${enc(handoutId)}`),
  macros: (id: string) => request<{ macros: Macro[] }>('GET', `/campfire/campaigns/${enc(id)}/macros`),
  runMacro: (macroId: string, body: { attackerTokenId: string | null; targetTokenId: string | null; advantage: 'adv' | 'dis' | null }) =>
    request<{ message: string | null; problem: string | null }>('POST', `/campfire/macros/${enc(macroId)}/run`, body),
  /** How a big map is cut for phones (null: use the picture itself) */
  mapTiles: (fileId: string) => request<{ tiles: MapTiles | null }>('GET', `/campfire/files/${enc(fileId)}/tiles`),
  uploadFile: (id: string, kind: CampfireFileKind, file: Upload, onProgress?: (f: number) => void) =>
    upload<CampfireFile>('POST', `/campfire/campaigns/${enc(id)}/files?kind=${kind}`, file, onProgress),
}

/** A Campfire file (map, portrait, token picture, handout picture, music) with the session's headers. */
export const fileUrl = (fileId: string) => url(`/campfire/files/${enc(fileId)}`)
export const fileSource = (fileId: string) => ({ uri: fileUrl(fileId), headers: authHeaders(), cacheKey: `cf-${fileId}` })
export const tileSource = (fileId: string, name: string) => ({ uri: url(`/campfire/files/${enc(fileId)}/tiles/${name}`), headers: authHeaders(), cacheKey: `cf-${fileId}-${name}` })

export type { ApiResult }
