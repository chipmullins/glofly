import { DEMO_WATCH_VIDEO } from "@glofly/shared";
import { joinVoiceRoom, leaveCall, openVoiceRoom, peopleInCall } from "../calls/service";
import { watchOf } from "../calls/watch";
import { actAs } from "./actAs";
import { addPartyGuests, forgetPartyGuests } from "./partyGuests";
import { noteDemoMilestone } from "./visits";
import { worldNebula, type World } from "./where";

// 1.0.2 demo round: Jordan's watch party. Jordan and Maya sit in Night Owls → Lounge (a voice
// nebula) with a short video playing through Watch Together, so the visitor can join and see it
// play in sync: the real feature, started through the real API (POST /calls/:id/watch). Jordan and
// Maya have no microphone or LiveKit connection; partyGuests.ts keeps the call sweep from taking
// them out. When the video ends Jordan starts it again; when the visitor has been gone a while the
// two leave and the room closes.
//
// Nobody's player is open until the visitor joins (and only a player can tell the server how long
// the video is), so the video waits at the start, paused, until Riley or Sam is in the room; then
// Jordan presses play. Checked every few seconds.

type Party = {
  worldId: string;
  callId: string;
  conversationId: string;
  guests: string[];
  lastSeen: number;
  endedAt: number | null;
  /** The visitor (Riley or Sam) is in the room */
  visitorIn: boolean;
};
const parties = new Map<string, Party>(); // worldId → party
const LINK = `https://www.youtube.com/watch?v=${DEMO_WATCH_VIDEO}`;
const REPLAY_AFTER_MS = 25_000;
const LEAVE_AFTER_MS = 10 * 60_000;

/** Starts (or restarts) the world's watch party. True when it's running. Never throws. */
export async function startWatchParty(w: World): Promise<boolean> {
  try {
    const lounge = await worldNebula(w.worldId, "Lounge");
    const jordan = w.people.get("jordan");
    const maya = w.people.get("maya");
    if (!lounge || !jordan || !maya) return false;
    const open = await openVoiceRoom(lounge.conversationId);
    let callId = open?.id ?? null;
    const inIt = callId ? await peopleInCall(callId) : [];
    if (!callId || !inIt.includes(jordan)) {
      const row = await joinVoiceRoom(lounge.conversationId, jordan);
      if (!row) return false;
      callId = row.id;
    }
    addPartyGuests(callId, [jordan, maya]);
    if (!(await peopleInCall(callId)).includes(maya)) await joinVoiceRoom(lounge.conversationId, maya);
    const party: Party = { worldId: w.worldId, callId, conversationId: lounge.conversationId, guests: [jordan, maya], lastSeen: Date.now(), endedAt: null, visitorIn: false };
    parties.set(w.worldId, party);
    visitorsOf.set(w.worldId, [w.riley, ...(w.sam ? [w.sam] : [])]);
    if (!watchOf(callId)) {
      const r = await actAs(jordan, "POST", `/calls/${callId}/watch`, { link: LINK, control: "everyone" });
      if (!r.ok) console.error(`Demo watch party couldn't start the video (${r.status}):`, r.json?.message ?? "");
    }
    await tendParty(party);
    if (!party.visitorIn) await waitAtStart(party);
    startPartyLoop();
    return true;
  } catch (err) {
    console.error("Demo watch party failed:", err);
    return false;
  }
}

/** Is the world's party running right now? */
export async function partyRunning(worldId: string): Promise<boolean> {
  const p = parties.get(worldId);
  if (!p) return false;
  const open = await openVoiceRoom(p.conversationId);
  return open?.id === p.callId;
}

async function endParty(p: Party): Promise<void> {
  parties.delete(p.worldId);
  forgetPartyGuests(p.callId);
  for (const id of p.guests) await leaveCall(p.callId, id).catch(() => undefined);
}

const control = (p: Party, action: "play" | "pause" | "seek", to?: number) =>
  actAs(p.guests[0], "POST", `/calls/${p.callId}/watch/control`, { action, ...(to !== undefined ? { to } : {}) });

/** Paused at the start, ready for whoever comes in next. */
async function waitAtStart(p: Party): Promise<void> {
  await control(p, "pause");
  await control(p, "seek", 0);
}

/** Who counts as "the visitor" in each world with a party (Riley and Sam). */
const visitorsOf = new Map<string, string[]>();
/** Worlds where Riley or Sam is online (live.ts, every 30 seconds). */
let onlineWorlds = new Set<string>();
export function noteOnlineWorlds(online: Set<string>): void {
  onlineWorlds = online;
}

async function tendParty(p: Party): Promise<void> {
  const open = await openVoiceRoom(p.conversationId);
  if (open?.id !== p.callId) {
    parties.delete(p.worldId);
    forgetPartyGuests(p.callId);
    return;
  }
  if (onlineWorlds.has(p.worldId)) p.lastSeen = Date.now();
  else if (Date.now() - p.lastSeen > LEAVE_AFTER_MS) {
    await endParty(p);
    return;
  }
  const inRoom = await peopleInCall(p.callId);
  const visitorIn = (visitorsOf.get(p.worldId) ?? []).some((id) => inRoom.includes(id));
  if (visitorIn !== p.visitorIn) {
    p.visitorIn = visitorIn;
    p.endedAt = null;
    if (visitorIn) {
      // Things to try → Watch a video with Jordan. From the top, for them.
      noteDemoMilestone(p.worldId, "watch");
      if (!watchOf(p.callId)) await actAs(p.guests[0], "POST", `/calls/${p.callId}/watch`, { link: LINK, control: "everyone" });
      else {
        await control(p, "seek", 0);
        await control(p, "play");
      }
    } else await waitAtStart(p);
    return;
  }
  if (!visitorIn) return;
  // The video ended: Jordan plays it again after a little while.
  const watch = watchOf(p.callId);
  if (watch && !watch.playing && watch.last?.action === "ended") {
    p.endedAt ??= Date.now();
    if (Date.now() - p.endedAt > REPLAY_AFTER_MS) {
      p.endedAt = null;
      await control(p, "play");
    }
  } else p.endedAt = null;
}

let loop: ReturnType<typeof setInterval> | null = null;
let busy = false;
function startPartyLoop(): void {
  if (loop) return;
  loop = setInterval(() => {
    if (busy) return;
    if (!parties.size) {
      clearInterval(loop!);
      loop = null;
      return;
    }
    busy = true;
    void (async () => {
      for (const p of [...parties.values()]) await tendParty(p).catch((err) => console.error("Demo watch party check failed:", err));
    })().finally(() => (busy = false));
  }, 3000);
  loop.unref?.();
}
