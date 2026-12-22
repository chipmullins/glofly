import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { constellations, conversationMembers, conversations, nebulas, users } from "../db/schema";
import { emitToUsers, onlineNow } from "../realtime";
import { actAs } from "./actAs";

// 1.0.2 demo round: finding things in a demo world (its people, chats and nebulas) and the friends'
// way of talking (a typing indicator first, then the message through Glofly's own API). Used by
// the scripted moments, the background chatter, the watch party and Take me there.

/** A demo world: Riley, Sam, and the friends by first name ("maya", "jordan", …, "chip"). */
export type World = { worldId: string; riley: string; sam: string | null; people: Map<string, string> };

export const P = (w: World, key: string): string => w.people.get(key)!;
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

export async function loadWorld(worldId: string): Promise<World | null> {
  const people = await db.select({ id: users.id, role: users.demoRole, name: users.displayName }).from(users).where(eq(users.demoWorld, worldId));
  const riley = people.find((p) => p.role === "riley");
  if (!riley) return null;
  const sam = people.find((p) => p.role === "sam");
  const map = new Map(people.filter((p) => p.role === "friend" || p.role === "maker").map((p) => [p.name.split(" ")[0].toLowerCase(), p.id]));
  return { worldId, riley: riley.id, sam: sam?.id ?? null, people: map };
}

/** A DM between two people in the world. */
export async function dmOf(a: string, b: string): Promise<string | null> {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  const [c] = await db.select({ id: conversations.id }).from(conversations).where(eq(conversations.dmKey, `${low}:${high}`));
  return c?.id ?? null;
}

/** A group (Friday Squad) or a nebula's chat (general, Lounge) by name, one this person is in. */
export async function groupOf(member: string, name: string): Promise<string | null> {
  const [c] = await db
    .select({ id: conversations.id })
    .from(conversations)
    .innerJoin(conversationMembers, eq(conversationMembers.conversationId, conversations.id))
    .where(and(eq(conversationMembers.userId, member), sql`${conversations.name} = ${name}`, sql`${conversations.kind} in ('group', 'nebula')`))
    .limit(1);
  return c?.id ?? null;
}

/** A nebula of the world's constellation (Night Owls) by name. */
export async function worldNebula(worldId: string, name: string): Promise<{ constellationId: string; nebulaId: string; conversationId: string } | null> {
  const owners = await db.select({ id: users.id }).from(users).where(eq(users.demoWorld, worldId));
  if (!owners.length) return null;
  const [n] = await db
    .select({ constellationId: nebulas.constellationId, nebulaId: nebulas.id, conversationId: nebulas.conversationId })
    .from(nebulas)
    .innerJoin(constellations, eq(constellations.id, nebulas.constellationId))
    .where(and(inArray(constellations.ownerId, owners.map((o) => o.id)), eq(nebulas.name, name)))
    .limit(1);
  return n ?? null;
}

/** Sends a message as a demo friend, through the API (every app sees the real thing). */
export async function say(who: string, conversationId: string, body: string, extra: Record<string, unknown> = {}) {
  return actAs(who, "POST", `/conversations/${conversationId}/messages`, { body, clientId: randomUUID(), ...extra });
}

/** The friend types for a moment (Riley and Sam see the dots), then sends. */
export async function typeThenSay(w: World, who: string, conversationId: string, body: string, extra: Record<string, unknown> = {}) {
  const [chat] = await db.select({ kind: conversations.kind }).from(conversations).where(eq(conversations.id, conversationId));
  const watchers = onlineNow([w.riley, ...(w.sam ? [w.sam] : [])]);
  const typing = () => {
    if (watchers.length) emitToUsers(watchers, "typing", { conversationId, userId: who }, chat?.kind === "nebula");
  };
  typing();
  const ms = 1200 + Math.min(3500, body.length * 45);
  if (ms > 2800) setTimeout(typing, 2500);
  await wait(ms);
  return say(who, conversationId, body, extra);
}
