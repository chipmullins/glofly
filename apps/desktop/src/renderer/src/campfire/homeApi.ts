import type {
  CampfirePlaces,
  MyCampaign,
  MyCampaigns,
  TableInviteForMe,
  TableInviteInfo,
  TableInviteJoined
} from '@glofly/shared/campfire/invites'
import type { Campaign } from '@glofly/shared/campfire/types'
import type { RulesSet } from '@glofly/shared/campfire/rulesData'
import { cf } from './api'
import { openCampfire } from './store'

// The Campfire page's requests (my campaigns, a party without a constellation, invites).

const at = (id: string): string => `/campfire/campaigns/${id}/invite`
export type InviteFields = { days: number; maxUses: number; roleId?: string | null }

export const homeApi = {
  mine: () => cf.get<MyCampaigns>('/campfire/mine'),
  places: () => cf.get<CampfirePlaces>('/campfire/places'),
  startParty: (name: string, rules: RulesSet) =>
    cf.post<Campaign>('/campfire/parties', { name, rules }),
  startIn: (conversationId: string, name: string, rules: RulesSet) =>
    cf.post<Campaign>('/campfire/campaigns', {
      home: { kind: 'nebula', id: conversationId },
      name,
      rules
    }),
  invite: (id: string) => cf.get<TableInviteInfo>(at(id)),
  makeInvite: (id: string, f: InviteFields) => cf.post<TableInviteInfo>(at(id), f),
  changeInvite: (id: string, f: Partial<InviteFields>) => cf.patch<TableInviteInfo>(at(id), f),
  endInvite: (id: string) => cf.del<TableInviteInfo>(at(id)),
  lookUp: (code: string) => cf.get<TableInviteForMe>(`/campfire/invites/${code}`),
  join: (code: string) => cf.post<TableInviteJoined>(`/campfire/invites/${code}/join`)
}

/** Opens a campaign's table from wherever it lives (no call needed: a game master can prep alone). */
export function sitDown(
  c: Pick<MyCampaign, 'id' | 'home' | 'place'>,
  opts: { callId?: string | null; fresh?: boolean } = {}
): void {
  openCampfire({
    home: c.home,
    callId: opts.callId ?? null,
    campaignId: c.id,
    placeName: c.place.nebulaName ? `${c.place.name} · ${c.place.nebulaName}` : c.place.name,
    fresh: opts.fresh
  })
}
