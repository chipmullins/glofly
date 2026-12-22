// 1.0.2 demo round: Jordan's watch party. Jordan and Maya sit in Night Owls' Lounge voice room
// without a LiveKit connection (they're the server acting, nobody's microphone), so the call sweep
// (calls/service.ts) and the demo call cap (demo/live.ts) would take them out of the room after a
// minute. They're listed here while their party is running, and those two leave them be.
//
// A leaf module (no imports) so calls/service.ts can ask without an import loop. In memory only:
// after a server restart nobody is listed, and the sweep tidies the room as it would any other.

const guests = new Map<string, Set<string>>(); // callId → userIds

export function addPartyGuests(callId: string, userIds: string[]): void {
  const set = guests.get(callId) ?? new Set<string>();
  for (const id of userIds) set.add(id);
  guests.set(callId, set);
}

export function forgetPartyGuests(callId: string): void {
  guests.delete(callId);
}

/** A demo friend keeping a watch party going in this call: they count as in the room. */
export const isPartyGuest = (callId: string, userId: string): boolean => guests.get(callId)?.has(userId) ?? false;
