import { useEffect } from 'react'
import { useCalls } from '../calls/callState'
import { sitDown } from './homeApi'
import { starting } from './session'
import { useCampfireOpen } from './store'

/** Lights the table once the call is up (rendered inside the calls provider). */
export function SessionStarter(): null {
  const { current } = useCalls()
  const table = useCampfireOpen()
  useEffect(() => {
    const waiting = starting.now
    if (!waiting) return
    // They left the table, or the call never came to be.
    if (table?.campaignId !== waiting.campaign.id || (waiting.sawCall && !current)) {
      starting.now = null
      return
    }
    if (current) waiting.sawCall = true
    if (current?.call && current.conversationId === waiting.campaign.place.conversationId) {
      const { campaign } = waiting
      starting.now = null
      sitDown(campaign, { callId: current.call.id })
    }
  }, [current, table])
  return null
}
