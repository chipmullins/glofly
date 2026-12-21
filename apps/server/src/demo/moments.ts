import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "../db";
import { conversationMembers, conversations, demoVisits, linkedAccounts, messages, users } from "../db/schema";
import { redis } from "../redis";
import { emitToUser } from "../realtime";
import { friendIdsOf } from "../presence";
import { tellFriendsLive } from "../connections/live";
import { actAs } from "./actAs";
import { sunsetPhoto } from "./images";
import { leoMove } from "./visitRules";

// 1.0.2 demo round: the first few minutes of a demo play out on their own, so the world feels
// alive instead of waiting to be poked. Each moment happens once per world, in order, only while
// Riley is connected (live.ts calls runMoments every 30 seconds for those worlds), and never while
// the visitor is typing. The friends act through Glofly's own API (actAs.ts), so every app sees
// the real thing: a photo, reactions, a game, a lantern, poll votes, a birthday and a live stream.

type World = { worldId: string; riley: string; people: Map<string, string> };
type Moment = { at: number; id: string; run: (w: World) => Promise<void> };

const SECONDS = 1000;
const P = (w: World, key: string): string => w.people.get(key)!;

/** A DM between two people in the world, or a group by name (the seed made them). */
async function dmOf(a: string, b: string): Promise<string | null> {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  const [c] = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.dmKey, `${low}:${high}`));
  return c?.id ?? null;
}
async function groupOf(member: string, name: string): Promise<string | null> {
  const [c] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .innerJoin(conversationMembers, eq(conversationMembers.conversationId, conversations.id))
    .where(and(eq(conversationMembers.userId, member), sql`${conversations.name} = ${name}`, sql`${conversations.kind} in ('group', 'nebula')`))
    .limit(1);
  return c?.id ?? null;
}
const say = (who: string, conversationId: string, body: string, extra: Record<string, unknown> = {}) =>
  actAs(who, "POST", `/conversations/${conversationId}/messages`, { body, clientId: randomUUID(), ...extra });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MOMENTS: Moment[] = [
  {
    // Maya shares a photo in Friday Squad; Jordan and Leo react.
    at: 30 * SECONDS,
    id: "photo",
    async run(w) {
      const squad = await groupOf(w.riley, "Friday Squad");
      if (!squad) return;
      const up = await actAs(P(w, "maya"), "POST", `/conversations/${squad}/attachments?name=lake-at-night.png`, undefined, {
        data: await sunsetPhoto(),
        type: "image/png",
      });
      const fileId = (up.json?.attachment as { id?: string } | undefined)?.id ?? (up.json?.id as string | undefined);
      if (!fileId) return;
      const sent = await say(P(w, "maya"), squad, "The lake again tonight 🌅 who's coming Saturday?", { attachmentIds: [fileId] });
      const id = (sent.json?.message as { id?: string } | undefined)?.id;
      if (!id) return;
      await wait(4000);
      await actAs(P(w, "jordan"), "PUT", `/conversations/${squad}/messages/${id}/reactions/${encodeURIComponent("🔥")}`);
      await wait(2500);
      await actAs(P(w, "leo"), "PUT", `/conversations/${squad}/messages/${id}/reactions/${encodeURIComponent("😍")}`);
    },
  },
  {
    // Jordan goes live (the LIVE badge and the alert card), for a few minutes.
    at: 75 * SECONDS,
    id: "live",
    async run(w) {
      const jordan = P(w, "jordan");
      const live = {
        title: "Night trail speedrun, no hits allowed",
        game: "Hollow Knight",
        startedAt: new Date().toISOString(),
        // Not a real channel: the demo's stream opens glofly.app.
        url: "https://glofly.app/",
        viewers: 12,
      };
      await db
        .insert(linkedAccounts)
        .values({ userId: jordan, provider: "twitch", externalId: `demo-${w.worldId}`, login: "jordan_glows", displayName: "Jordan", live })
        .onConflictDoUpdate({ target: [linkedAccounts.userId, linkedAccounts.provider], set: { live } });
      await tellFriendsLive(jordan, "twitch", live);
    },
  },
  {
    // Leo challenges everyone in Friday Squad to tic-tac-toe and takes the middle (live.ts plays on).
    at: 120 * SECONDS,
    id: "game",
    async run(w) {
      const squad = await groupOf(w.riley, "Friday Squad");
      if (!squad) return;
      await say(P(w, "leo"), squad, "Bored. Tic-tac-toe, anyone? Winner picks Friday's game 🎮");
      await wait(1500);
      const made = await actAs(P(w, "leo"), "POST", `/conversations/${squad}/games`, { kind: "tictactoe" });
      const id = (made.json?.message as { id?: string } | undefined)?.id;
      if (id) await actAs(P(w, "leo"), "POST", `/conversations/${squad}/messages/${id}/move`, { square: 4 });
    },
  },
  {
    // Priya sends a lantern: a message that fades away after it's read.
    at: 165 * SECONDS,
    id: "lantern",
    async run(w) {
      const c = await dmOf(w.riley, P(w, "priya"));
      if (c) await say(P(w, "priya"), c, "psst 🏮 this is a lantern. it fades away once you've read it, so: you're my favorite owl", { lantern: true });
    },
  },
  {
    // Votes come in on the Friday Squad poll; Jordan's stream ends.
    at: 210 * SECONDS,
    id: "votes",
    async run(w) {
      const squad = await groupOf(w.riley, "Friday Squad");
      if (squad) {
        const [poll] = await db
          .select({ id: messages.id })
          .from(messages)
          .where(and(eq(messages.conversationId, squad), isNotNull(messages.poll)))
          .limit(1);
        if (poll) {
          await actAs(P(w, "jordan"), "PUT", `/conversations/${squad}/messages/${poll.id}/vote`, { options: [1] });
          await wait(3000);
          await say(P(w, "jordan"), squad, "Tacos are making a comeback 👀 vote!");
        }
      }
      await endStream(P(w, "jordan"));
    },
  },
  {
    // It's Ava's birthday (the glow is on since the start): Night Owls celebrates.
    at: 255 * SECONDS,
    id: "birthday",
    async run(w) {
      const general = await groupOf(w.riley, "general");
      if (!general) return;
      await say(P(w, "maya"), general, "Happy birthday @Ava!! 🎂🎉 the owls love you", { mentions: [P(w, "ava")] });
      await wait(5000);
      await say(P(w, "ava"), general, "AAA thank you all 🥹 cake at the Campfire table Friday");
    },
  },
];

async function endStream(userId: string): Promise<void> {
  const ended = await db
    .update(linkedAccounts)
    .set({ live: null })
    .where(and(eq(linkedAccounts.userId, userId), eq(linkedAccounts.provider, "twitch"), isNotNull(linkedAccounts.live)))
    .returning({ userId: linkedAccounts.userId });
  if (!ended.length) return;
  for (const id of await friendIdsOf(userId)) emitToUser(id, "friend:live", { userId, source: "twitch", live: null }, true);
}

/** Whoever's typing in the world right now (live.ts notes Riley's and Sam's typing). */
const typingUntil = new Map<string, number>();
export function noteDemoTyping(worldId: string): void {
  typingUntil.set(worldId, Date.now() + 6000);
}

/** The next moment that's due in each world, at most one per world per call. Never throws. */
export async function runMoments(worldIds: string[]): Promise<void> {
  if (!worldIds.length) return;
  const visits = await db
    .select({ worldId: demoVisits.worldId, startedAt: demoVisits.startedAt })
    .from(demoVisits)
    .where(inArray(demoVisits.worldId, worldIds));
  for (const v of visits) {
    if ((typingUntil.get(v.worldId) ?? 0) > Date.now()) continue;
    const elapsed = Date.now() - v.startedAt.getTime();
    // A demo older than an hour has had its moments (or the visitor left long ago).
    if (elapsed > 60 * 60_000) continue;
    const doneKey = `demo:moments:${v.worldId}`;
    const done = Number((await redis.get(doneKey).catch(() => "0")) ?? 0) || 0;
    const next = MOMENTS[done];
    if (!next || elapsed < next.at) continue;
    // One at a time per world, even with two server timers racing.
    if ((await redis.set(`${doneKey}:lock`, "1", { NX: true, EX: 60 }).catch(() => null)) !== "OK") continue;
    await redis.set(doneKey, String(done + 1), { EX: 2 * 24 * 60 * 60 }).catch(() => undefined);
    const people = await db.select({ id: users.id, role: users.demoRole, name: users.displayName }).from(users).where(eq(users.demoWorld, v.worldId));
    const riley = people.find((p) => p.role === "riley");
    if (!riley) continue;
    const map = new Map(people.filter((p) => p.role === "friend" || p.role === "maker").map((p) => [p.name.split(" ")[0].toLowerCase(), p.id]));
    void next
      .run({ worldId: v.worldId, riley: riley.id, people: map })
      .catch((err) => console.error(`Demo moment ${next.id} failed:`, err))
      .finally(() => void redis.del(`${doneKey}:lock`).catch(() => undefined));
  }
}

// ───────────── Leo plays tic-tac-toe ─────────────

/** Someone moved in a tic-tac-toe game: if it's a demo friend's turn now, they answer. */
export async function demoGameMoved(conversationId: string, messageId: string, moverId: string): Promise<void> {
  const [m] = await db.select({ game: messages.game }).from(messages).where(eq(messages.id, messageId));
  const g = m?.game as { kind?: string; x?: string; o?: string | null; board?: string[]; turn?: "X" | "O"; winner?: string | null } | null;
  if (!g || g.kind !== "tictactoe" || g.winner || !g.board || !g.turn) return;
  const next = g.turn === "X" ? g.x : g.o;
  if (!next || next === moverId) return;
  const [player] = await db.select({ role: users.demoRole }).from(users).where(eq(users.id, next));
  if (player?.role !== "friend") return;
  await wait(1200 + Math.random() * 1500);
  const square = leoMove(g.board, g.turn);
  if (square !== null) await actAs(next, "POST", `/conversations/${conversationId}/messages/${messageId}/move`, { square });
}
