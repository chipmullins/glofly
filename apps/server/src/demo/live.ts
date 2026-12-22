import { and, eq, gt, inArray, isNull, isNotNull, lt, or } from "drizzle-orm";
import { db } from "../db";
import { callParticipants, calls, conversationMembers, conversations, users } from "../db/schema";
import { emitToUser, emitToUsers, onlineNow } from "../realtime";
import { announcePresence, deviceHeartbeat, setDeviceActivity } from "../presence";
import { registerToolHooks } from "../toolHooks";
import { postScheduledText } from "../messages/routes";
import { closeCall, removeFromChatCall } from "../calls/service";
import { demoGameMoved, noteDemoTyping, runMoments } from "./moments";
import { chatterRound, demoActivity, reactToVisitor } from "./chatter";
import { noteOnlineWorlds } from "./party";
import { isPartyGuest } from "./partyGuests";
import { demoVisits } from "../db/schema";

// 1.0.1 demo worlds feel alive:
//   • the demo friends (and Chip) answer Riley and Sam with short canned replies, after a typing
//     indicator, in DMs, Friday Squad and Night Owls (not every message in a busy chat);
//   • they're online, away or busy while someone in their world is (a pretend device each), Jordan
//     is playing something, and now and then someone's status changes;
//   • calls with a demo account in them end after DEMO_CALL_MINUTES.
// Nothing here touches anyone outside a demo world.

const DEMO_CALL_MINUTES = 15;
const DEVICE = "demo-device";
const REPLIES_PER_WORLD_PER_HOUR = 60;

/** Riley and Sam of every live world (who the friends answer), refreshed every minute. */
let actors = new Map<string, string>(); // userId → worldId
/** Which actors are Riley (the moments run only while Riley is connected). */
let isRiley = new Set<string>();
async function loadActors(): Promise<void> {
  const rows = await db
    .select({ id: users.id, world: users.demoWorld, role: users.demoRole })
    .from(users)
    .where(and(inArray(users.demoRole, ["riley", "sam"]), isNotNull(users.demoWorld), or(isNull(users.demoExpiresAt), gt(users.demoExpiresAt, new Date()))));
  actors = new Map(rows.map((r) => [r.id, r.world!]));
  isRiley = new Set(rows.filter((r) => r.role === "riley").map((r) => r.id));
}

/** Worlds made in the last few minutes: their friends come online before Riley's app connects. */
const fresh = new Map<string, number>();
const FRESH_MS = 3 * 60_000;

/** A new world was made: its people count right away (not at the next refresh). */
export async function noteDemoWorld(worldId: string): Promise<void> {
  fresh.set(worldId, Date.now());
  await loadActors().catch(() => undefined);
  await liveRound().catch(() => undefined);
}

// ───────────── Replies ─────────────

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

const FRIEND_LINES: { when: RegExp; say: string[] }[] = [
  { when: /\b(game|play|raid|co-?op|tonight)\b/i, say: ["I'm in! What time?", "Count me in 🎮", "Only if I get to pick the map 😤", "Give me 10 min and I'm there"] },
  { when: /\b(campfire|d20|dice|roll|tabletop|one-shot|lantern)\b/i, say: ["The Lantern Road!! I've been waiting all week 🏮", "Rolling a nat 20 on showing up", "Lyra is ready. Lyra is always ready.", "GM, please be nice to my ranger 🙏"] },
  { when: /\b(food|pizza|tacos|ramen|snack|dinner|hungry)\b/i, say: ["Tacos. Always tacos 🌮", "I'll bring chips", "Now I'm hungry, thanks", "Pizza is a personality and I respect it"] },
  { when: /\b(lol|lmao|haha|😂|🤣)/i, say: ["😂😂", "STOP that's so good", "I'm crying", "lmaooo"] },
  { when: /\b(thanks|thank you|ty|thx)\b/i, say: ["Anytime 💛", "Of course!", "You got it", "🫶"] },
  { when: /\b(love|cute|nice|cool|awesome|amazing|gorgeous)\b/i, say: ["Right?? ✨", "I know!!", "Honestly yes", "Glow up 😌"] },
  { when: /^\W*(hi|hey|hello|yo|sup|hiya|howdy|heya)\b/i, say: ["Heyyy 👋", "Hi!! How's it going?", "Hey you ✨", "Oh hi! Didn't see you there 😄"] },
  { when: /\?\s*$/, say: ["Hmm, good question 🤔", "Yes! Definitely", "Probably? Let me check", "I think so!", "Ask me again after coffee ☕"] },
];
const FRIEND_DEFAULT = ["Haha yes", "Totally", "Wait really?", "Noted 📝", "Same tbh", "Love that", "Okay okay I see you", "✨", "🙌", "lol fair"];
const MAKER_LINES = [
  "Thanks for trying Glofly! 🌟 Anything you'd change? I'd love to hear it.",
  "Hi! I'm Chip. Glofly is my passion project. Have you tried a second window as Sam yet?",
  "Glad you're here! The Campfire table in Night Owls is my favorite part.",
  "Thanks for the message! (I'm a demo version of me, so I'll keep it short 😄)",
];

function replyFor(text: string, maker: boolean): string {
  if (maker) return pick(MAKER_LINES);
  for (const l of FRIEND_LINES) if (l.when.test(text)) return pick(l.say);
  return pick(FRIEND_DEFAULT);
}

const lastReply = new Map<string, number>(); // conversationId → when a friend last answered there
const worldReplies = new Map<string, { hour: number; n: number }>();

async function onChatMessage(conversationId: string, senderId: string, messageId: string, text: string): Promise<void> {
  if (!actors.size) return;
  const world = actors.get(senderId);
  if (!world) return;
  // 1.0.2: the scripted moments (moments.ts) wait while the visitor is chatting.
  noteDemoTyping(world);
  const now = Date.now();
  const hour = Math.floor(now / 3_600_000);
  const budget = worldReplies.get(world);
  if (budget && budget.hour === hour && budget.n >= REPLIES_PER_WORLD_PER_HOUR) return;

  const [chat] = await db.select({ kind: conversations.kind }).from(conversations).where(eq(conversations.id, conversationId));
  if (!chat) return;
  const people = await db
    .select({ id: users.id, name: users.displayName, role: users.demoRole, world: users.demoWorld })
    .from(conversationMembers)
    .innerJoin(users, eq(users.id, conversationMembers.userId))
    .where(eq(conversationMembers.conversationId, conversationId));
  const helpers = people.filter((p) => p.world === world && (p.role === "friend" || p.role === "maker"));
  if (!helpers.length) return;
  // 1.0.2: in a group or a nebula, a friend reacts to what the visitor said now and then.
  const friendIds = helpers.filter((h) => h.role === "friend").map((h) => h.id);
  if (chat.kind !== "dm" && friendIds.length && Math.random() < 0.35) {
    void reactToVisitor(conversationId, messageId, friendIds).catch(() => undefined);
  }
  if (now - (lastReply.get(conversationId) ?? 0) < 6000) return;
  let who = helpers.find((h) => new RegExp(`\\b${h.name.split(" ")[0]}\\b`, "i").test(text));
  if (!who) {
    // In a group or a nebula not everyone answers everything.
    if (chat.kind === "dm") who = helpers[0];
    else if (Math.random() < (chat.kind === "group" ? 0.6 : 0.35)) who = pick(helpers.filter((h) => h.role === "friend").length ? helpers.filter((h) => h.role === "friend") : helpers);
  }
  if (!who) return;
  lastReply.set(conversationId, now);
  worldReplies.set(world, budget && budget.hour === hour ? { hour, n: budget.n + 1 } : { hour, n: 1 });

  const reply = replyFor(text, who.role === "maker");
  const watchers = people.filter((p) => p.role === "riley" || p.role === "sam").map((p) => p.id);
  const nebula = chat.kind === "nebula";
  const typing = () => {
    const to = onlineNow(watchers);
    if (to.length) emitToUsers(to, "typing", { conversationId, userId: who!.id }, nebula);
  };
  const think = 1200 + Math.random() * 1500;
  const type = 1500 + Math.min(4000, reply.length * 60);
  setTimeout(typing, think);
  if (type > 3000) setTimeout(typing, think + 2500);
  setTimeout(() => {
    void postScheduledText(conversationId, who!.id, reply, null).catch((err) => console.error("Demo reply failed:", err));
  }, think + type);
}

// ───────────── Presence, statuses, calls ─────────────

const STATUS_LINES = ["Finals week ☕", "brb, dinner", "Raid night 🛡️", "Watching the meteor shower 🌠", "Lo-fi and homework", "At the lake 🌅", "Building a deck", "Back in 5", null, null];
// Leo is playing something (1.0.2: the background chatter changes who's playing what).
const GAME = "Hollow Knight";
let round = 0;

/** Every 30 seconds: the demo friends of worlds where Riley or Sam is online keep "a device" on. */
async function liveRound(): Promise<void> {
  if (!actors.size) return;
  const online = new Set(onlineNow(actors.keys()).map((id) => actors.get(id)!));
  for (const [w, at] of fresh) {
    if (Date.now() - at > FRESH_MS) fresh.delete(w);
    else online.add(w);
  }
  if (!online.size) return;
  // 1.0.2: the first few minutes play out on their own (moments.ts), only while Riley is here.
  const rileyHere = new Set(onlineNow(actors.keys()).filter((id) => actors.get(id) && isRiley.has(id)).map((id) => actors.get(id)!));
  void runMoments([...rileyHere]).catch((err) => console.error("Demo moments failed:", err));
  // The watch party (party.ts) leaves worlds nobody's in any more.
  noteOnlineWorlds(online);
  const friends = await db
    .select({ id: users.id, world: users.demoWorld, status: users.statusPreference, name: users.displayName, role: users.demoRole })
    .from(users)
    .where(and(inArray(users.demoWorld, [...online]), inArray(users.demoRole, ["friend", "maker"])));
  round++;
  for (const f of friends) {
    if (f.status === "invisible") continue;
    // "away" shows as away (an idle device); online and busy as themselves.
    await deviceHeartbeat(f.id, DEVICE, f.status === "away");
    const playing = demoActivity(f.world!, f.name.split(" ")[0].toLowerCase());
    if (playing !== undefined) await setDeviceActivity(f.id, DEVICE, playing);
    else if (f.name === "Leo") await setDeviceActivity(f.id, DEVICE, GAME);
    await announcePresence(f.id, emitToUser);
  }
  // Every ~5 minutes one friend per world changes their status.
  if (round % 10 === 0) {
    for (const world of online) {
      const mine = friends.filter((f) => f.world === world && f.role === "friend");
      if (!mine.length) continue;
      const f = pick(mine);
      const status = pick(["online", "online", "away", "dnd"] as const);
      await db.update(users).set({ statusPreference: status, statusText: pick(STATUS_LINES) }).where(eq(users.id, f.id));
      await deviceHeartbeat(f.id, DEVICE, status === "away");
      await announcePresence(f.id, emitToUser, true);
    }
  }
}

/** Calls with someone from a demo in them end after DEMO_CALL_MINUTES (each person, from when they joined). */
async function capCalls(): Promise<void> {
  const cutoff = new Date(Date.now() - DEMO_CALL_MINUTES * 60_000);
  const over = await db
    .select({ callId: calls.id, conversationId: calls.conversationId, userId: callParticipants.userId, kind: conversations.kind })
    .from(callParticipants)
    .innerJoin(calls, eq(calls.id, callParticipants.callId))
    .innerJoin(users, eq(users.id, callParticipants.userId))
    .innerJoin(conversations, eq(conversations.id, calls.conversationId))
    .where(and(isNotNull(users.demo), inArray(calls.status, ["ringing", "ongoing"]), isNotNull(callParticipants.joinedAt), isNull(callParticipants.leftAt), lt(callParticipants.joinedAt, cutoff)));
  for (const o of over) {
    // Jordan and Maya at a watch party stay (party.ts ends it when the visitor's gone).
    if (isPartyGuest(o.callId, o.userId)) continue;
    if (o.kind === "dm") await closeCall(o.callId, "hang_up");
    else await removeFromChatCall(o.conversationId, o.userId);
  }
}

export function startDemoLife(): void {
  registerToolHooks({
    onChatMessage,
    // 1.0.2: a demo friend plays their turn in a chat game (moments.ts).
    onGameMove: async (conversationId, messageId, moverId) => {
      if (actors.has(moverId)) await demoGameMoved(conversationId, messageId, moverId);
    },
  });
  void loadActors().catch(() => undefined);
  // 1.0.2: the background chatter (chatter.ts), checked every 5 seconds.
  const timer = setInterval(() => void chatterTick().catch((err) => console.error("Demo chatter failed:", err)), 5000);
  timer.unref?.();
}

/** When each world with Riley online started (for the chatter's pace), refreshed each minute. */
const started = new Map<string, number>();
let startedAt = 0;
async function chatterTick(): Promise<void> {
  if (!actors.size) return;
  const rileyHere = new Set(onlineNow(actors.keys()).filter((id) => isRiley.has(id)).map((id) => actors.get(id)!));
  if (!rileyHere.size) return;
  if ([...rileyHere].some((w) => !started.has(w)) || Date.now() - startedAt > 60_000) {
    startedAt = Date.now();
    const rows = await db.select({ worldId: demoVisits.worldId, at: demoVisits.startedAt }).from(demoVisits).where(inArray(demoVisits.worldId, [...rileyHere]));
    for (const r of rows) started.set(r.worldId, r.at.getTime());
  }
  // The scripted moments are checked here too, so each happens close to its time.
  await runMoments([...rileyHere]);
  await chatterRound(rileyHere, started);
}

/** index.ts runs these on timers. */
export async function sweepDemoLife(): Promise<void> {
  await loadActors();
  await liveRound();
}
export const sweepDemoCalls = capCalls;

/** For tests: forget the reply timers' memory. */
export const _demoReset = (): void => {
  lastReply.clear();
  worldReplies.clear();
};
