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

// The first line that fits answers, so the particular ones come before the general ones (a hello
// with a question in it gets the question answered).
const FRIEND_LINES: { when: RegExp; say: string[] }[] = [
  { when: /\b(saturday|weekend|lake|trail)\b/i, say: ["Yes! Leaving around 4 so we catch the sunset 🌅", "I'm in. Jordan's driving, so we're surviving his playlist too", "Count me in for the lake. I'm bringing a blanket and zero snacks", "Saturday works! Want me to pick you up?"] },
  { when: /\b(friday|game night|co-?op|raid|controller)\b/i, say: ["Friday 8pm at Leo's. Bring your own controller!", "I'm there. Loser does the dishes", "Yep, and I've been practicing 😤", "Game night is sacred. Of course I'm coming"] },
  { when: /\b(campfire|d20|dice|tabletop|one-shot|lantern|crypt|skeletons?|lyra|bram|pip)\b/i, say: ["The Lantern Road!! I've been waiting all week 🏮", "Lyra is ready. Lyra is always ready.", "GM, please be nice to my ranger 🙏", "I still don't trust that door in the crypt"] },
  { when: /\b(food|pizza|tacos?|ramen|snacks?|dinner|hungry|eat)\b/i, say: ["Tacos. Always tacos 🌮 go vote in the poll", "I'll bring chips if you bring dip", "Now I'm hungry, thanks", "Pizza is winning the poll and I'm at peace with it"] },
  { when: /\b(photo|picture|pic|sunset|gorgeous|beautiful)\b/i, say: ["Right?? No filter, that's just what it looked like", "I'll send you the rest later!", "You have to see it in person"] },
  { when: /\b(movie|video|watch|show|stream)\b/i, say: ["Watch party in the Lounge, come hang 🍿", "Only if it's not another three hour one", "Jordan's picking, so brace yourself"] },
  { when: /\b(music|song|playlist)\b/i, say: ["Adding it to the playlist 🎧", "Send it over, I need something new", "Priya's in charge of music and I trust her completely"] },
  { when: /\b(birthday|ava)\b/i, say: ["We got her a cake shaped like an owl. Don't tell her 🤫", "Cake at the table Friday 🎂", "Did you sign the card yet?"] },
  { when: /\b(how are you|how's it going|how is it going|how are things|how you doing|what'?s up|wyd|what are you (doing|up to))\b/i, say: ["Good! Tired, but the good kind. You?", "Pretending to study. You?", "Can't complain! What's new with you?", "Just made tea and ignored my to-do list ☕"] },
  { when: /\b(test|testing)\b/i, say: ["Loud and clear 📡", "It works! 🎉", "Received, over"] },
  { when: /\b(real|bot|fake|human|ai)\b.*\?/i, say: ["I'm part of the demo, so my answers are pre-written. The messenger they travel through is the real one 😄"] },
  { when: /\b(when|what time)\b.*\?/i, say: ["Eight-ish? I'll be there at eight thirty, let's be honest", "Let me check and get back to you tonight"] },
  { when: /\b(where)\b.*\?/i, say: ["Usual place! I'll drop a pin", "Leo's, I think. Check the group"] },
  { when: /\b(who)\b.*\?/i, say: ["Me, Jordan, Leo and Priya so far. You?", "Everyone except Leo, who says he's busy (he isn't)"] },
  { when: /\b(can|could|would|will|want|coming|are you|do you|did you|wanna)\b.*\?/i, say: ["Yes! Definitely", "I'm in 🙌", "For you? Sure", "Yep, just tell me when"] },
  { when: /\b(lol|lmao|haha+|😂|🤣)/i, say: ["😂😂", "STOP that's so good", "I'm crying", "lmaooo"] },
  { when: /\b(thanks|thank you|ty|thx)\b/i, say: ["Anytime 💛", "Of course!", "You got it", "🫶"] },
  { when: /\b(love|cute|nice|cool|awesome|amazing|great|wow)\b/i, say: ["Right?? ✨", "I know!!", "Honestly yes", "It really is 😌"] },
  { when: /^\W*(hi+|hey+|hello|yo|sup|hiya|howdy|heya|good (morning|evening|afternoon))\b/i, say: ["Heyyy 👋 we were just talking about Saturday", "Hi!! Good timing, we're planning the lake", "Oh hi! Did you see the photo?", "Hey you ✨ are you coming Friday?"] },
  { when: /\?\s*$/, say: ["Hmm, good question 🤔", "Probably? Let me check", "I think so!", "Ask me again after coffee ☕"] },
];
const FRIEND_DEFAULT = ["Haha yes", "Totally", "Wait, really?", "Noted 📝", "Same, honestly", "Love that", "Okay okay I see you", "Tell me more", "🙌", "lol fair"];
/** Someone else in the group joins in after the first answer. */
const CHIME_IN = ["what they said ☝️", "seconded", "😂", "okay but who's bringing snacks", "I was about to say that", "🙌", "adding it to the group calendar"];

// Chip's: what someone looking at how it's built might ask. Facts about Glofly, short, all true.
const MAKER_FACTS: { when: RegExp; say: string }[] = [
  { when: /\b(hire|hiring|job|role|resume|cv|contact|email|linkedin|interview|available|reach you)\b/i, say: "I'd love that. The LinkedIn and GitHub links are at the top of this page, and that's the real me. (This is a demo version, so I can't take your number here 😄)" },
  { when: /\b(ai|claude|chatgpt|copilot|llm)\b/i, say: "That's one to ask the real me, on LinkedIn: I'm happy to talk about how I work and the tools I use." },
  { when: /\b(hard|hardest|difficult|challeng\w*|proud|tricky|interesting)\b/i, say: "One of the hardest parts: never breaking an older app. People update when they feel like it, so every server change has to work with last month's apps. Migrations only add, and new message types carry a plain-text version that older apps can show." },
  { when: /\b(real[- ]?time|live|socket|websocket|instant|latency)\b/i, say: "Every app holds one Socket.IO connection. A message is saved to Postgres, then pushed only to the people allowed to see it, and Redis keeps track of who's online. Open Behind the scenes at the top and send me something: you'll see the timing." },
  { when: /\b(secur\w*|auth\w*|password|encrypt\w*|permission\w*|hack\w*|safe)\b/i, say: "Every read and write is checked on the server, never just hidden in the app. Passwords use Argon2id, sessions are random tokens stored only as hashes, and the web app signs in with an httpOnly cookie plus a CSRF header." },
  { when: /\b(database|postgres\w*|sql|migrations?|data|schema|orm|redis)\b/i, say: "PostgreSQL on Amazon RDS, through Drizzle. More than 70 migrations so far, and each one only adds, so I can roll the server back without touching the data. Redis handles presence and rate limits." },
  { when: /\b(host\w*|deploy\w*|aws|server|docker|cloud|scal\w*|infra\w*|ci|cd)\b/i, say: "One EC2 machine runs everything in Docker behind Caddy, with RDS for the database and S3 for files. Keeping it to one server was on purpose: it's cheap, simple to reason about, and the first thing I'd change if it grew." },
  { when: /\b(tests?|testing|quality|bugs?)\b/i, say: "The shared rules have unit tests, and the server has end-to-end suites that run against a real Postgres and Redis. A lot of them check what a player must not be sent, not just what they should." },
  { when: /\b(stack|tech\w*|built|build|made|make|language|framework|typescript|react|node|code|how does|how do|architecture)\b/i, say: "TypeScript nearly everywhere, with a little Swift and Kotlin for calls on phones. React in Electron for Windows and Mac, the same screens in the browser, React Native for iPhone and Android, and Node with Express and Socket.IO on the server. The rules they all share live in one package." },
  { when: /\b(why|idea|inspir\w*|start\w*)\b/i, say: "I wanted one nice place for my friends to chat, call and run our tabletop nights, without features behind a paywall." },
  { when: /\b(game|table|campfire|tabletop)\b/i, say: "The game table is my favorite part. The server works out what each character can see and sends only that, so there's nothing hidden in a player's app to peek at. Try the scene from the card in the corner." },
];
const MAKER_LINES = [
  "Thanks for looking around! Ask me about the stack, security, the database, or what was hardest to build.",
  "Glad you're here! If you only have a minute, open Behind the scenes at the top and then play the scene at the game table.",
  "Thanks for the message! I'm a demo version of me, so I only know a few answers. Try \"how is it real time?\"",
];

const lastSaid = new Map<string, string>();
/** Something that fits, and not what they said last time. Exported for tests. */
export function replyFor(text: string, maker: boolean, key = "", speaker = ""): string {
  const fact = maker ? MAKER_FACTS.find((l) => l.when.test(text)) : undefined;
  if (fact) return fact.say;
  const from = maker ? MAKER_LINES : (FRIEND_LINES.find((l) => l.when.test(text))?.say ?? FRIEND_DEFAULT);
  // (Nobody talks about themselves by name.)
  const theirs = from.filter((l) => !speaker || !new RegExp(`\\b${speaker}\\b`).test(l));
  const fresh = theirs.filter((l) => l !== lastSaid.get(key));
  const say = pick(fresh.length ? fresh : theirs.length ? theirs : FRIEND_DEFAULT);
  if (lastSaid.size > 5000) lastSaid.clear();
  if (key) lastSaid.set(key, say);
  return say;
}

/** What the visitor has said in each group so far: the first few things always get an answer. */
const saidIn = new Map<string, number>();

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
  const nth = (saidIn.get(conversationId) ?? 0) + 1;
  if (saidIn.size > 5000) saidIn.clear();
  saidIn.set(conversationId, nth);
  const early = chat.kind === "group" && nth <= 3;
  if (chat.kind !== "dm" && friendIds.length && (nth === 1 || Math.random() < 0.35)) {
    void reactToVisitor(conversationId, messageId, friendIds).catch(() => undefined);
  }
  if (now - (lastReply.get(conversationId) ?? 0) < 6000) return;
  let who = helpers.find((h) => new RegExp(`\\b${h.name.split(" ")[0]}\\b`, "i").test(text));
  if (!who) {
    // In a group or a nebula not everyone answers everything.
    if (chat.kind === "dm") who = helpers[0];
    else if (early || Math.random() < (chat.kind === "group" ? 0.6 : 0.35)) who = pick(helpers.filter((h) => h.role === "friend").length ? helpers.filter((h) => h.role === "friend") : helpers);
  }
  if (!who) return;
  lastReply.set(conversationId, now);
  worldReplies.set(world, budget && budget.hour === hour ? { hour, n: budget.n + 1 } : { hour, n: 1 });

  const reply = replyFor(text, who.role === "maker", conversationId, who.name.split(" ")[0]);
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
  // In the group, someone else joins in now and then (always after the first thing they say).
  const others = helpers.filter((h) => h.role === "friend" && h.id !== who!.id);
  if (chat.kind === "group" && others.length && (nth === 1 || Math.random() < 0.3)) {
    const second = pick(others);
    setTimeout(() => {
      const to = onlineNow(watchers);
      if (to.length) emitToUsers(to, "typing", { conversationId, userId: second.id }, false);
    }, think + type + 1500);
    setTimeout(() => void postScheduledText(conversationId, second.id, pick(CHIME_IN), null).catch((err) => console.error("Demo reply failed:", err)), think + type + 3600);
  }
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
