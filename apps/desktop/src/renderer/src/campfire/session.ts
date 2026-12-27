import type { MyCampaign } from '@glofly/shared/campfire/invites'
import type { ConversationSummary } from '../../../preload/api-types'
import type { CallsValue } from '../calls/callState'
import { sitDown } from './homeApi'

// Start session, from the Campfire page: rings the party (or drops into the voice nebula), opens
// the table straight away, and lights it for the call as soon as there is one (SessionStarter.tsx).

/** The session whose call is on its way. */
export const starting: { now: { campaign: MyCampaign; sawCall: boolean } | null } = { now: null }

export function startSession(
  campaign: MyCampaign,
  calls: CallsValue | null,
  conversations: ConversationSummary[],
  say: (message: string) => void
): void {
  if (!calls) return
  const { place } = campaign
  const current = calls.current
  if (current) {
    if (current.call && current.conversationId === place.conversationId)
      sitDown(campaign, { callId: current.call.id })
    else say('You’re in another call. Hang up first, then start the session.')
    return
  }
  if (place.kind === 'nebula' && place.constellationId && place.nebulaId) {
    starting.now = { campaign, sawCall: false }
    calls.joinVoice({
      kind: 'nebula',
      title: place.nebulaName ?? place.name,
      people: campaign.people,
      nebula: { constellationId: place.constellationId, nebulaId: place.nebulaId }
    })
    sitDown(campaign)
    return
  }
  const group = conversations.find((c) => c.id === place.conversationId)
  if (!group || group.kind !== 'group' || !group.members.length) {
    sitDown(campaign)
    say('Nobody else is in this party yet, so the table is just for you. Invite some players!')
    return
  }
  starting.now = { campaign, sawCall: false }
  calls.start(group, false)
  sitDown(campaign)
}
