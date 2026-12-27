import { router } from 'expo-router'
import type { MyCampaign } from '@glofly/shared'
import { joinVoiceNebula, startCallIn, useCall } from '@/calls/controller'
import { useStore } from '@/state/store'
import { inform } from '@/ui/dialogs'
import { campfireApi } from './api'

// Start session, from the campaigns list: rings the party (or drops into the voice nebula), lights
// the table for the call, and sits down at it.

export const openTable = (id: string): void => router.push({ pathname: '/campfire/[id]', params: { id } })

export async function startSession(c: MyCampaign): Promise<void> {
  const { place } = c
  const here = () => {
    const call = useCall.getState().call
    return call?.conversationId === place.conversationId ? call : null
  }
  if (!here()) {
    if (place.kind === 'nebula' && place.constellationId && place.nebulaId)
      await joinVoiceNebula({ constellationId: place.constellationId, nebulaId: place.nebulaId, nebulaName: place.nebulaName ?? place.name, constellationName: place.name })
    else {
      const group = useStore.getState().conversations[place.conversationId]
      if (group?.kind === 'group' && !group.members.length) {
        await inform('Just you so far', 'Nobody else is in this party yet, so the table is only for you. Invite some players!')
        return openTable(c.id)
      }
      if (useCall.getState().call) return void inform('You’re in another call', 'Hang up first, then start the session.')
      await startCallIn(place.conversationId, false)
    }
  }
  const call = here()
  if (!call) return // it didn't start (and said why)
  if (c.myRole === 'gm' && c.openInCallId !== call.id) {
    const r = await campfireApi.open(c.id, call.id)
    if (!r.ok) void inform("Couldn't light it for the call", r.message)
  }
  openTable(c.id)
}
