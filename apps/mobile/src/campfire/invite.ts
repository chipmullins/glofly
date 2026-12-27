import { router } from 'expo-router'
import { create } from 'zustand'
import { useSession } from '@/state/session'
import { finishWelcome } from '@/lib/welcome'
import { markWhatsNewSeen } from '@/lib/whatsNew'

// A Campfire invite opened while signed out (app/t/[code].tsx): it waits here through signing up or
// logging in, then opens again. Someone who signed up from it has already said yes (`auto`).

export const useWaitingInvite = create<{ waiting: { code: string; auto: boolean } | null }>(() => ({ waiting: null }))

export const waitWithInvite = (code: string): void => useWaitingInvite.setState({ waiting: { code, auto: false } })

/** The sign-up form was sent with an invite waiting. */
export function noteSigningUp(): void {
  const w = useWaitingInvite.getState().waiting
  if (w) useWaitingInvite.setState({ waiting: { ...w, auto: true } })
}

/** Takes the waiting invite (once), when it's this one or any. */
export function takeWaitingInvite(code?: string): { code: string; auto: boolean } | null {
  const w = useWaitingInvite.getState().waiting
  if (!w || (code && w.code !== code)) return null
  useWaitingInvite.setState({ waiting: null })
  // They're on their way to a table: the welcome steps and What's new would be in the way.
  const id = useSession.getState().user?.id
  if (w.auto && id) {
    void finishWelcome(id)
    void markWhatsNewSeen()
  }
  return w
}

/** Signed in with an invite waiting: opens it. (If its page was still underneath, that page took it already.) */
export function openWaitingInvite(): void {
  const w = takeWaitingInvite()
  if (!w) return
  router.push({ pathname: '/t/[code]', params: { code: w.code, ...(w.auto ? { auto: '1' } : {}) } })
}
