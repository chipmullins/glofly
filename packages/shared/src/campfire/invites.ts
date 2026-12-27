import type { CampaignSummary, CampaignHomeKind } from './types'
import type { PublicUser } from '../types'

// Campfire on its own, and one invite for everything (glofly.app/t/<code>). A game master's link
// takes someone from "never heard of Glofly" to a seat at the table: they sign up or sign in, join
// the campaign's constellation (or its party group), and sit down as a player.

/** `crypt-7Kq4mZpa`: a bit of the campaign's name, then 8 random characters (matched exactly). */
export const TABLE_INVITE_PATTERN = /^[a-z0-9]{1,12}-[A-Za-z0-9]{8}$/
export const TABLE_INVITE_RANDOM = 8
export const TABLE_INVITE_DAYS = [1, 7, 30] as const
export type TableInviteDays = (typeof TABLE_INVITE_DAYS)[number]
export const TABLE_INVITE_USES_MAX = 25
export const TABLE_INVITE_DEFAULT = { days: 7 as TableInviteDays, maxUses: 6 }

/** "The Sunken Crypt" → "sunkencrypt" */
export function tableInviteSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/^(the|a|an)\s+/, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12)
  return slug || 'campfire'
}
export const tableInviteText = (code: string): string => `glofly.app/t/${code}`
export const tableInviteUrl = (code: string): string => `https://${tableInviteText(code)}`

const CODE = '([a-z0-9]{1,12}-[A-Za-z0-9]{8})'
/**
 * The code in something pasted or opened: https://glofly.app/t/<code>, glofly://t/<code>,
 * chat.glofly.app/?table=<code>, or just the code. Null if there isn't one.
 */
export function tableInviteCodeFrom(text: string): string | null {
  const t = text.trim()
  if (t.length > 300) return null
  const m =
    t.match(new RegExp(`^(?:https?://)?(?:www\\.)?glofly\\.app/t/${CODE}/?(?:[?#].*)?$`)) ??
    t.match(new RegExp(`^(?:glofly://)?t/${CODE}/?(?:[?#].*)?$`, '')) ??
    t.match(new RegExp(`[?&]table=${CODE}(?:[&#].*)?$`)) ??
    t.match(new RegExp(`^${CODE}$`))
  return m ? m[1] : null
}

/** The invite code in a chat message (only real glofly.app/t/… links count). */
export function tableInviteCodeIn(text: string): string | null {
  const m = text.match(new RegExp(`(?:^|[\\s(])(?:https?://)?(?:www\\.)?glofly\\.app/t/${CODE}(?![A-Za-z0-9])`))
  return m ? m[1] : null
}

export const TABLE_INVITE_DEAD = "This invite doesn't work anymore. Ask your game master for a new one."
export const tableInviteMessage = (campaign: string, code: string): string => `Come play ${campaign} with us: ${tableInviteUrl(code)}`

/** Where a campaign lives, by name. */
export type CampaignPlace = {
  kind: CampaignHomeKind
  /** The constellation's name, or the group's */
  name: string
  conversationId: string
  constellationId: string | null
  nebulaId: string | null
  nebulaName: string | null
}

/** A campaign on the Campfire page. */
export type MyCampaign = CampaignSummary & {
  place: CampaignPlace
  pitch: string
  bannerFileId: string | null
  /** Sessions played (the ones before Glofly count) */
  sessionsPlayed: number
  nextSession: { id: string; number: number; title: string; startsAt: string; yes: number; maybe: number; myAnswer: 'yes' | 'maybe' | 'no' | null } | null
  /** Up to 5 people at the table, and how many there are */
  people: PublicUser[]
  peopleCount: number
}
/** Asked to join (the constellation lets people in one by one): the seat is saved. */
export type WaitingSeat = { campaignId: string; name: string; placeName: string }
/** GET /campfire/mine */
export type MyCampaigns = { campaigns: MyCampaign[]; waiting: WaitingSeat[] }

/** GET /campfire/places: constellations I can run games in, with their voice nebulas. */
export type CampfirePlaces = {
  constellations: { id: string; name: string; nebulas: { conversationId: string; nebulaId: string; name: string; full: boolean }[] }[]
}

/** A live invite link, as its game master sees it. */
export type TableInvite = {
  code: string
  createdAt: string
  expiresAt: string
  days: number
  maxUses: number
  uses: number
  /** Gives this role to whoever joins */
  role: { id: string; name: string } | null
}
/** GET /campfire/campaigns/:id/invite */
export type TableInviteInfo = {
  invite: TableInvite | null
  place: CampaignPlace
  /** I may not invite new people to the constellation: the link only works for people already in it */
  membersOnly: boolean
  /** The table is only for some roles: people without one would join and not see it */
  roleGate: { names: string[]; canGive: { id: string; name: string }[] } | null
  joined: { user: PublicUser; character: string | null; at: string; waiting: boolean }[]
}

/** What an invite shows before joining (signed in, or on its page and the sign-up screen). */
export type TableInvitePreview = {
  name: string
  pitch: string
  rules: '2014' | '2024'
  /** No username: anyone with the link sees this */
  by: { displayName: string }
  /** The constellation (null: it's just a party, or the constellation hides its name) */
  constellation: string | null
  people: number
  nextSession: string | null
  hasBanner: boolean
}
/** GET /campfire/invites/:code (signed in) */
export type TableInviteForMe = TableInvitePreview & { campaignId: string; already: boolean; mine: boolean; inConstellation: boolean; asks: boolean }

/** POST /campfire/invites/:code/join */
export type TableInviteJoined = {
  status: 'joined' | 'already' | 'asked'
  campaignId: string
  campaign: string
  place: CampaignPlace | null
  /** In, but the table is only for a role they don't have */
  hidden: boolean
}
