import type { CfxServerCard, NebulaNews,
  ApiResult,
  ConstellationBan,
  ConstellationCard,
  ConstellationDetail,
  ConstellationInvite,
  ConstellationLink,
  ConstellationPermission,
  ConstellationRole,
  ConstellationTemplate,
  ConstellationType,
  ConstellationVisibility,
  DirectoryEntry,
  JoinRequest,
  LinkLifetime,
  MuteDuration,
  ModerationEntry,
  MyGame,
  MyGamesVisibility,
  NebulaKind,
  NebulaVisibility,
  NebulaMention,
  NotifyLevel,
  PinnedNebula,
  RoleColor,
  TimeoutLength,
  CallJoin,
  InvitePreview,
  MemberCardInfo,
  ConstellationFolder,
} from '@glofly/shared'
import { request, upload, type Upload } from './http'

// Glofly 2.0 on phones: Constellations and My games, as the screens call them (the same routes
// and bodies as the desktop app's lib/constellations.ts).

type Detail = { constellation: ConstellationDetail }
const base = (id: string) => `/constellations/${id}`

export const cx = {
  dashboard: () =>
    request<{ constellations: ConstellationCard[]; invites: ConstellationInvite[]; folders?: ConstellationFolder[] }>('GET', '/constellations'),
  /** 0.12.0: folders on the rail / Constellations tab (the whole list; saved to the account) */
  saveFolders: (folders: ConstellationFolder[]) => request<{ folders: ConstellationFolder[] }>('PUT', '/constellations/folders', { folders }),
  order: (ids: string[]) => request<null>('PUT', '/constellations/order', { ids }),
  create: (values: {
    name: string
    template: ConstellationTemplate
    visibility: ConstellationVisibility
    type: ConstellationType | null
    tags: string[]
    description?: string | null
  }) => request<Detail>('POST', '/constellations', values),
  pins: () => request<{ pins: PinnedNebula[] }>('GET', '/constellations/pins'),
  /** 0.7.1: nebulas with news for you (the Chats list) */
  news: () => request<{ news: NebulaNews[] }>('GET', '/constellations/news'),
  pin: (id: string, nebulaId: string) => request<{ pins: PinnedNebula[] }>('PUT', `${base(id)}/nebulas/${nebulaId}/pin`),
  unpin: (id: string, nebulaId: string) => request<{ pins: PinnedNebula[] }>('DELETE', `${base(id)}/nebulas/${nebulaId}/pin`),
  mentions: (before?: string) =>
    request<{ mentions: NebulaMention[]; unread: number; more: boolean }>('GET', `/constellations/mentions${before ? `?before=${encodeURIComponent(before)}` : ''}`),
  readMentions: () => request<null>('POST', '/constellations/mentions/read'),
  discover: () => request<{ tags: string[]; suggestions: DirectoryEntry[] }>('GET', '/constellations/discover'),
  directory: (q: string, type: ConstellationType | null, tag: string | null, offset = 0) => {
    const params: string[] = []
    if (q.trim()) params.push(`q=${encodeURIComponent(q.trim())}`)
    if (type) params.push(`type=${type}`)
    if (tag) params.push(`tag=${encodeURIComponent(tag)}`)
    if (offset) params.push(`offset=${offset}`)
    return request<{ results: DirectoryEntry[]; hasMore: boolean }>('GET', `/constellations/directory${params.length ? `?${params.join('&')}` : ''}`)
  },
  /** Which nebula a nebula chat belongs to (a notification opens glofly://chat/<conversationId>). */
  chatOf: (conversationId: string) => request<{ constellationId: string; nebulaId: string; kind: NebulaKind }>('GET', `/constellations/chats/${conversationId}`),
  /** 0.7.5: also who made the link and when it runs out (the invite card) */
  linkPreview: (code: string) => request<InvitePreview>('GET', `/constellations/links/${code}`),
  joinLink: (code: string) => request<Detail>('POST', `/constellations/links/${code}/join`),
  dismissInvite: (inviteId: string) => request<null>('POST', `/constellations/invites/${inviteId}/dismiss`),
  get: (id: string) => request<Detail>('GET', base(id)),
  update: (
    id: string,
    changes: Partial<{ name: string; description: string | null; color: string; visibility: ConstellationVisibility; type: ConstellationType | null; tags: string[] }>,
  ) => request<Detail>('PATCH', base(id), changes),
  setIcon: (id: string, file: Upload) => upload<{ iconVersion: string }>('PUT', `${base(id)}/icon`, file),
  removeIcon: (id: string) => request<{ iconVersion: null }>('DELETE', `${base(id)}/icon`),
  // 0.7.5 community and identity
  welcomeDone: (id: string, agreed: boolean, roleIds: string[]) => request<Detail>('POST', `${base(id)}/welcome`, { agreed, roleIds }),
  myRoles: (id: string, roleIds: string[]) => request<Detail>('PUT', `${base(id)}/me/roles`, { roleIds }),
  /** 4.3 onboarding (board 28; setup is on a computer) */
  answerOnboarding: (id: string, answers: Record<string, string[]>, done: boolean) => request<Detail>('POST', `${base(id)}/onboarding/answers`, { answers, done }),
  showNebula: (id: string, nebulaId: string, shown: boolean) => request<Detail>('PUT', `${base(id)}/me/nebulas/${nebulaId}`, { shown }),
  memberCard: (id: string, userId: string) => request<MemberCardInfo>('GET', `${base(id)}/members/${userId}/card`),
  remove: (id: string, name: string) => request<null>('DELETE', base(id), { name }),
  transfer: (id: string, userId: string) => request<Detail>('POST', `${base(id)}/transfer`, { userId }),
  join: (id: string, note?: string) =>
    request<Detail | { requested: true; constellation: DirectoryEntry }>('POST', `${base(id)}/join`, note ? { note } : {}),
  cancelRequest: (id: string) => request<null>('DELETE', `${base(id)}/request`),
  leave: (id: string) => request<null>('POST', `${base(id)}/leave`),
  readAll: (id: string) => request<null>('POST', `${base(id)}/read`),
  notify: (id: string, level: NotifyLevel) => request<null>('PUT', `${base(id)}/notify`, { level }),
  /** 4.2 (board 29): the rest of the notification window (mute: null unmutes) */
  notifySettings: (id: string, body: { level?: NotifyLevel; mute?: MuteDuration | null; ignoreEveryone?: boolean; ignoreRoles?: boolean; followAlerts?: boolean }) =>
    request<null>('PUT', `${base(id)}/notify`, body),
  nebulaNotify: (id: string, nebulaId: string, level: NotifyLevel | null) => request<null>('PUT', `${base(id)}/nebulas/${nebulaId}/notify`, { level }),
  addCategory: (id: string, name: string) => request<Detail>('POST', `${base(id)}/categories`, { name }),
  renameCategory: (id: string, categoryId: string, name: string) => request<Detail>('PATCH', `${base(id)}/categories/${categoryId}`, { name }),
  /** 0.8.0: who can see a category (and everything inside it) */
  categoryVisibility: (id: string, categoryId: string, visibility: NebulaVisibility, roleIds: string[]) =>
    request<Detail>('PATCH', `${base(id)}/categories/${categoryId}`, { visibility, roleIds }),
  removeCategory: (id: string, categoryId: string) => request<Detail>('DELETE', `${base(id)}/categories/${categoryId}`),
  layout: (id: string, categories: string[], nebulas: { id: string; categoryId: string | null }[]) =>
    request<Detail>('PUT', `${base(id)}/layout`, { categories, nebulas }),
  addNebula: (id: string, values: { name: string; kind: NebulaKind; categoryId: string | null; topic?: string | null; readOnly?: boolean; visibility?: NebulaVisibility; roleIds?: string[] }) =>
    request<Detail & { nebulaId: string }>('POST', `${base(id)}/nebulas`, values),
  updateNebula: (id: string, nebulaId: string, changes: Partial<{ name: string; topic: string | null; readOnly: boolean; categoryId: string | null; visibility: NebulaVisibility; roleIds: string[] }>) =>
    request<Detail>('PATCH', `${base(id)}/nebulas/${nebulaId}`, changes),
  removeNebula: (id: string, nebulaId: string) => request<Detail>('DELETE', `${base(id)}/nebulas/${nebulaId}`),
  joinVoice: (id: string, nebulaId: string) => request<CallJoin>('POST', `${base(id)}/nebulas/${nebulaId}/voice`),
  voiceMute: (id: string, nebulaId: string, userId: string, muted: boolean) =>
    request<null>('POST', `${base(id)}/nebulas/${nebulaId}/voice/mute`, { userId, muted }),
  voiceDisconnect: (id: string, nebulaId: string, userId: string) =>
    request<null>('POST', `${base(id)}/nebulas/${nebulaId}/voice/disconnect`, { userId }),
  addRole: (id: string, values: { name: string; color: RoleColor; permissions: ConstellationPermission[] }) => request<Detail>('POST', `${base(id)}/roles`, values),
  updateRole: (id: string, roleId: string, changes: Partial<{ name: string; color: RoleColor; permissions: ConstellationPermission[]; mentionable: boolean }>) =>
    request<Detail>('PATCH', `${base(id)}/roles/${roleId}`, changes),
  removeRole: (id: string, roleId: string) => request<Detail>('DELETE', `${base(id)}/roles/${roleId}`),
  orderRoles: (id: string, ids: string[]) => request<Detail>('PUT', `${base(id)}/roles/order`, { ids }),
  setMemberRoles: (id: string, userId: string, roleIds: string[]) => request<Detail>('PUT', `${base(id)}/members/${userId}/roles`, { roleIds }),
  timeout: (id: string, userId: string, length: TimeoutLength, reason?: string) =>
    request<Detail>('POST', `${base(id)}/members/${userId}/timeout`, { length, reason }),
  endTimeout: (id: string, userId: string) => request<Detail>('DELETE', `${base(id)}/members/${userId}/timeout`),
  kick: (id: string, userId: string, reason?: string) => request<Detail>('POST', `${base(id)}/members/${userId}/kick`, { reason }),
  ban: (id: string, userId: string, reason?: string) => request<Detail>('POST', `${base(id)}/members/${userId}/ban`, { reason }),
  bans: (id: string) => request<{ bans: ConstellationBan[] }>('GET', `${base(id)}/bans`),
  unban: (id: string, userId: string) => request<null>('DELETE', `${base(id)}/bans/${userId}`),
  requests: (id: string) => request<{ requests: JoinRequest[] }>('GET', `${base(id)}/requests`),
  decide: (id: string, userId: string, approve: boolean) => request<Detail>('POST', `${base(id)}/requests/${userId}/${approve ? 'approve' : 'deny'}`),
  invite: (id: string, userIds: string[]) => request<{ invited: number }>('POST', `${base(id)}/invites`, { userIds }),
  links: (id: string) => request<{ links: ConstellationLink[] }>('GET', `${base(id)}/links`),
  addLink: (id: string, lifetime: LinkLifetime, maxUses: number | null = null) =>
    request<{ link: ConstellationLink }>('POST', `${base(id)}/links`, { lifetime, maxUses }),
  revokeLink: (id: string, linkId: string) => request<null>('DELETE', `${base(id)}/links/${linkId}`),
  moderation: (id: string, before?: string) =>
    request<{ entries: ModerationEntry[]; hasMore: boolean }>('GET', `${base(id)}/moderation${before ? `?before=${encodeURIComponent(before)}` : ''}`),

  // ---- My games ----
  myGames: () => request<{ visibility: MyGamesVisibility; games: MyGame[] }>('GET', '/games/me'),
  /** 0.9.1: "Find a game" (IGDB through Glofly; available false = not set up on this server) */
  searchGames: (q: string) => request<{ games: import('@glofly/shared').GameSearchResult[]; available: boolean }>('GET', `/games/search?q=${encodeURIComponent(q)}`),
  /** Communities round: the card under a cfx.re/join link */
  cfxCard: (code: string) => request<CfxServerCard>('GET', `/games/cfx/${encodeURIComponent(code)}`),
  setGamesVisibility: (visibility: MyGamesVisibility) => request<{ visibility: MyGamesVisibility }>('PUT', '/games/me/settings', { visibility }),
  setGame: (key: string, changes: { favorite?: boolean; hidden?: boolean }) => request<{ games: MyGame[] }>('PUT', `/games/me/${encodeKey(key)}`, changes),
  removeGame: (key: string) => request<{ games: MyGame[] }>('DELETE', `/games/me/${encodeKey(key)}`),
  gamesOf: (userId: string) => request<{ visibility: MyGamesVisibility; shared: boolean; games: MyGame[] }>('GET', `/games/user/${userId}`),
}

/** A game's key in a path, as hex (the same as the desktop app: the key is its lower-case name). */
export function encodeKey(key: string): string {
  let out = ''
  for (const b of new TextEncoder().encode(key)) out += b.toString(16).padStart(2, '0')
  return out
}

export type { ApiResult, ConstellationRole }
