import type { CampfireEvents } from '@glofly/shared'

// Campfire's live events (they only come to apps that sent the `campfire` feature). A leaf file:
// api/realtime.ts imports it to forward them, so it must not import anything of the app.

export type CampfireEventName = keyof CampfireEvents

export const CAMPFIRE_EVENTS: readonly CampfireEventName[] = [
  'campfire:opened',
  'campfire:closed',
  'campfire:state',
  'campfire:token',
  'campfire:scene',
  'campfire:fog',
  // 1.1: what I see changed; locked-door requests
  'campfire:vision',
  'campfire:requests',
  'campfire:opportunity',
  'campfire:roll',
  'campfire:pending',
  'campfire:hit',
  'campfire:combat',
  'campfire:character',
  'campfire:handout',
  'campfire:music',
  'campfire:ping',
  'campfire:presence',
  'campfire:members',
  // The campaign hub changed
  'campfire:hub',
  // Round B
  'campfire:live',
  'campfire:view',
  'campfire:sound',
  'campfire:whisper',
  'campfire:notice',
  'campfire:removed',
  // Someone took a seat from an invite (not one of the table's numbered events)
  'campfire:joined',
]

export const isCampfireEvent = (name: string): name is CampfireEventName => (CAMPFIRE_EVENTS as readonly string[]).includes(name)
