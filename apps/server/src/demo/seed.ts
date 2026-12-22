import { randomBytes, randomUUID } from "node:crypto";
import { dayIn } from "@glofly/shared";
import { TIME_ZONE } from "../timeZone";
import { eq, inArray, sql } from "drizzle-orm";
import { DEFAULT_ROLES, EMPTY_FOG, buildSheet, normalizeBuilt, normalizeGrid, sizeCells, type BuildChoices, type ForumTag } from "@glofly/shared";
import { pollFallback } from "../messages/polls";
import { db } from "../db";
import {
  attachments,
  campfireCampaigns,
  campfireCharacters,
  campfireMembers,
  campfireScenes,
  campfireTokens,
  constellationCategories,
  constellationEmoji,
  constellationMemberRoles,
  constellationMembers,
  constellationRoles,
  constellations,
  conversationMembers,
  conversations,
  friendships,
  messageReactions,
  messages,
  nebulaThreads,
  nebulas,
  pinnedMessages,
  pollVotes,
  threadFollows,
  users,
} from "../db/schema";
import { storage } from "../storage";
import { hashPassword } from "../auth/passwords";
import { pair } from "../friends/rules";
import { processUpload, storeUpload } from "../messages/attachments";
import { addMember } from "../constellations/members";
import { createNebula } from "../constellations/routes";
import { iconKeyOf } from "../constellations/community";
import { emojiKey } from "../emoji/routes";
import { builderData, itemById, monsterBySlug } from "../campfire/srd";
import { demoGif } from "../messages/gifs";
import { avatarPicture, emojiPicture, owlIcon, sunsetPhoto, trailPhoto } from "./images";
import { DEMO_EMAIL_DOMAIN } from "./guard";

// 1.0.1 demo worlds. One per visitor (or the App Store reviewer's): Riley (signed in), Sam (the
// second window), five demo friends, a welcome from Chip, chats with photos, reactions, a reply,
// a poll and a GIF, the "Friday Squad" group, the "Night Owls" constellation and a Campfire table.
// Written straight to the database in one go (well under a second); the pictures are drawn by
// images.ts. Nothing in a world can reach or be reached by anyone outside it (guard.ts).

export type DemoKind = "visitor" | "reviewer";
export type DemoWorld = { worldId: string; rileyId: string; samId: string; people: Map<string, string> };

/** The demo friends: name, colors, status (they "live" in live.ts). */
export const DEMO_FRIENDS = [
  { key: "maya", name: "Maya", from: "#ff7eb3", to: "#ff9a4d", status: "online" as const, text: "Finals week ☕" },
  { key: "jordan", name: "Jordan", from: "#4facfe", to: "#00c6a7", status: "online" as const, text: null },
  { key: "priya", name: "Priya", from: "#a18cd1", to: "#fbc2eb", status: "away" as const, text: "brb, dinner" },
  { key: "leo", name: "Leo", from: "#43e97b", to: "#38a169", status: "dnd" as const, text: "Raid night 🛡️" },
  { key: "ava", name: "Ava", from: "#f6d365", to: "#fda085", status: "online" as const, text: null },
] as const;

let unknownPassword: Promise<string> | null = null;
/** A password hash nobody knows: demo accounts sign in only through /demo (or the reviewer's own). */
const passwordNobodyKnows = () => (unknownPassword ??= hashPassword(randomBytes(32).toString("base64url")));

const hex = (n: number) => randomBytes(n).toString("hex");
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

type Insertable = typeof messages.$inferInsert;

export async function createDemoWorld(kind: DemoKind, expiresAt: Date | null, names?: { riley?: string; sam?: string }): Promise<DemoWorld> {
  const worldId = randomUUID();
  try {
    return await seedWorld(worldId, kind, expiresAt, names);
  } catch (err) {
    // Half a world is no use to anyone: whatever was made goes again.
    const { removeDemoWorld } = await import("./cleanup.js");
    await removeDemoWorld(worldId).catch(() => undefined);
    throw err;
  }
}

async function seedWorld(worldId: string, kind: DemoKind, expiresAt: Date | null, names?: { riley?: string; sam?: string }): Promise<DemoWorld> {
  const tag = hex(3);
  const passwordHash = await passwordNobodyKnows();

  // ───────────── People ─────────────
  const cast = [
    { key: "riley", name: "Riley", from: "#f47a1f", to: "#ffb347", status: "online" as const, text: null as string | null, username: names?.riley ?? `riley_${tag}` },
    { key: "sam", name: "Sam", from: "#6a5acd", to: "#9f7aea", status: "online" as const, text: null, username: names?.sam ?? `sam_${tag}` },
    { key: "chip", name: "Chip Mullins", from: "#24170f", to: "#f47a1f", status: "online" as const, text: "Built Glofly 🌟", username: `chip_${tag}` },
    ...DEMO_FRIENDS.map((f) => ({ ...f, text: f.text as string | null, username: `${f.key}_${tag}` })),
  ];
  const id = new Map<string, string>();
  const avatarVersions = new Map<string, string>();
  for (const p of cast) {
    id.set(p.key, randomUUID());
    avatarVersions.set(p.key, randomUUID());
  }
  const pictures = await Promise.all(cast.map((p) => avatarPicture(p.from, p.to)));
  await Promise.all(cast.map((p, i) => storage.put(`avatars/${id.get(p.key)}/${avatarVersions.get(p.key)}.webp`, pictures[i], "image/webp")));
  const me = id.get("riley")!;
  const sam = id.get("sam")!;
  const chip = id.get("chip")!;
  const P = (k: string) => id.get(k)!;

  // Pictures for the chats (stored like uploads: the same cleaning as a real photo).
  const [sunset, trail] = await Promise.all([sunsetPhoto(), trailPhoto()]);
  const gif = await demoGif("fireflies night").catch(() => null);

  await db.transaction(async (tx) => {
    await tx.insert(users).values(
      cast.map((p) => ({
        id: P(p.key),
        username: p.username,
        displayName: p.name,
        email: `${p.username}@${DEMO_EMAIL_DOMAIN}`,
        emailVerifiedAt: new Date(),
        passwordHash,
        birthday: "2000-01-01",
        termsAcceptedAt: new Date(),
        statusPreference: p.status,
        statusText: p.text,
        avatarVersion: avatarVersions.get(p.key)!,
        bio: p.key === "chip" ? "I made Glofly. Say hi!" : p.key === "riley" ? "Night owl. Tabletop fan." : null,
        demo: kind,
        demoWorld: worldId,
        demoRole: p.key === "riley" ? ("riley" as const) : p.key === "sam" ? ("sam" as const) : p.key === "chip" ? ("maker" as const) : ("friend" as const),
        demoExpiresAt: expiresAt,
        lastSeenAt: new Date(),
        // 1.0.2: it's Ava's birthday in every demo (the birthday glow; moments.ts celebrates).
        ...(p.key === "ava" ? { birthday: `2001-${dayIn(new Date(), TIME_ZONE).slice(5)}`, shareBirthday: true } : {}),
      })),
    );
    // Everyone in the world is friends with everyone else.
    const all = cast.map((p) => P(p.key));
    const pairs: (typeof friendships.$inferInsert)[] = [];
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) pairs.push({ ...pair(all[i], all[j]), requesterId: all[i], status: "accepted", acceptedAt: ago(60 * 24 * 30) });
    await tx.insert(friendships).values(pairs);
  });

  // ───────────── Chats ─────────────
  const dm = async (a: string, b: string, lastAt: Date): Promise<string> => {
    const low = a < b ? a : b;
    const high = a < b ? b : a;
    const [c] = await db.insert(conversations).values({ kind: "dm", dmKey: `${low}:${high}`, lastMessageAt: lastAt, createdAt: ago(60 * 24 * 20) }).returning({ id: conversations.id });
    await db.insert(conversationMembers).values([
      { conversationId: c.id, userId: a, lastReadAt: new Date(), joinedAt: ago(60 * 24 * 20) },
      { conversationId: c.id, userId: b, lastReadAt: new Date(), joinedAt: ago(60 * 24 * 20) },
    ]);
    return c.id;
  };
  /** Inserts messages oldest first; returns their ids in order. */
  const post = async (conversationId: string, rows: (Omit<Insertable, "conversationId"> & { minutesAgo: number })[]): Promise<string[]> => {
    const values = rows.map(({ minutesAgo, ...r }) => ({ ...r, id: r.id ?? randomUUID(), conversationId, createdAt: ago(minutesAgo) }));
    if (values.length) await db.insert(messages).values(values);
    return values.map((v) => v.id!);
  };
  const react = async (messageId: string, emoji: string, who: string[]) =>
    who.length ? db.insert(messageReactions).values(who.map((userId) => ({ messageId, userId, emoji }))) : undefined;
  const photo = async (conversationId: string, uploader: string, data: Buffer, name: string, messageId: string) => {
    const info = await storeUpload(conversationId, uploader, name, await processUpload(data));
    await db.update(attachments).set({ messageId }).where(eq(attachments.id, info.id));
  };
  /** Someone's read position in a chat (later messages are unread for them). */
  const readUpTo = (conversationId: string, userId: string, at: Date) =>
    db.update(conversationMembers).set({ lastReadAt: at }).where(sql`${conversationMembers.conversationId} = ${conversationId} and ${conversationMembers.userId} = ${userId}`);

  // The welcome from Chip: pinned at the top of Riley's (and Sam's) chats.
  const welcome = kind === "visitor" ? [
    "Hey, I'm Chip, and I built Glofly. Thanks for trying it! 👋",
    "",
    "The Things to try card in the corner walks you through the best parts in a few minutes, and your friends here will keep things busy while you look around.",
    "",
    "Want to see it across devices? Press Be Sam on your phone at the top and scan the code, then message yourself.",
    "",
    "Everything here is yours to poke at, and it all disappears in 24 hours.",
  ].join("\n") : [
    "Hey, I'm Chip, and I built Glofly. Thanks for trying it! 👋",
    "",
    "A few things to try:",
    "• Open a second window as Sam (the link in the banner) and message yourself live",
    "• React, reply, and send a voice message",
    "• Visit the Night Owls constellation: trails, the forum, custom emoji and roles",
    "• Join the Campfire voice nebula and open the tabletop",
    "• Vote in Friday Squad's poll",
    "",
    "Everything here is yours to poke at.",
  ].join("\n");
  for (const who of [me, sam]) {
    const c = await dm(chip, who, ago(90));
    const [w] = await post(c, [{ senderId: chip, body: welcome, minutesAgo: 90 }]);
    await db.insert(pinnedMessages).values({ conversationId: c, messageId: w, pinnedBy: chip, pinnedAt: ago(90) });
    await db.update(conversationMembers).set({ pinnedAt: ago(90) }).where(sql`${conversationMembers.conversationId} = ${c} and ${conversationMembers.userId} = ${who}`);
  }

  // Maya: photos, reactions, a reply, and two unread messages.
  {
    const c = await dm(me, P("maya"), ago(3));
    const [m1, m2, , m4] = await post(c, [
      { senderId: P("maya"), body: "Okay you HAVE to see the lake tonight", minutesAgo: 70 },
      { senderId: P("maya"), body: "", minutesAgo: 69 },
      { senderId: me, body: "Wait that's gorgeous 😍 where is that?", minutesAgo: 60 },
      { senderId: P("maya"), body: "The overlook past the boathouse. Sunset was unreal", minutesAgo: 58 },
      { senderId: me, body: "We're going this weekend. Not a question.", minutesAgo: 55 },
      { senderId: P("maya"), body: "Deal!! Bring snacks", minutesAgo: 5 },
      { senderId: P("maya"), body: "Also are you joining game night Friday?", minutesAgo: 3 },
    ]);
    await photo(c, P("maya"), sunset, "lake-sunset.png", m2);
    await react(m2, "😍", [me]);
    await react(m2, "🔥", [me]);
    await react(m1, "😂", [me]);
    // Riley's reply to a message
    await db.update(messages).set({ replyToId: m4 }).where(sql`${messages.conversationId} = ${c} and ${messages.senderId} = ${me} and ${messages.body} like 'We''re going%'`);
    await readUpTo(c, me, ago(50));
  }
  // Jordan: a night-trail photo, read.
  {
    const c = await dm(me, P("jordan"), ago(30));
    const [, j2, , r] = await post(c, [
      { senderId: P("jordan"), body: "Found the firefly trail from last summer", minutesAgo: 40 },
      { senderId: P("jordan"), body: "", minutesAgo: 39 },
      { senderId: me, body: "No way, it's still there?", minutesAgo: 35 },
      { senderId: P("jordan"), body: "Brighter than ever ✨", minutesAgo: 30 },
    ]);
    await photo(c, P("jordan"), trail, "firefly-trail.png", j2);
    await react(j2, "✨", [me]);
    await react(r, "❤️", [me]);
  }
  // Priya: one unread.
  {
    const c = await dm(me, P("priya"), ago(12));
    await post(c, [
      { senderId: me, body: "Did you finish the playlist?", minutesAgo: 200 },
      { senderId: P("priya"), body: "Almost! Adding the last three songs tonight 🎧", minutesAgo: 12 },
    ]);
    await readUpTo(c, me, ago(150));
  }
  // Sam and Riley: empty, waiting for the second window.
  await dm(me, sam, ago(1));

  // ───────────── Friday Squad (a group) ─────────────
  {
    const members = [me, sam, P("maya"), P("jordan"), P("priya"), P("leo")];
    const [g] = await db.insert(conversations).values({ kind: "group", name: "Friday Squad", createdBy: me, lastMessageAt: ago(8), createdAt: ago(60 * 24 * 9) }).returning({ id: conversations.id });
    await db.insert(conversationMembers).values(members.map((userId) => ({ conversationId: g.id, userId, lastReadAt: new Date(), joinedAt: ago(60 * 24 * 9) })));
    const pollId = randomUUID();
    const question = "Friday dinner?";
    const options = ["Pizza 🍕", "Tacos 🌮", "Ramen 🍜"];
    const ids = await post(g.id, [
      { senderId: P("leo"), body: "Game night is ON. 8pm, my place 🎲", minutesAgo: 180 },
      { senderId: P("maya"), body: "I'll bring the new co-op game", minutesAgo: 170 },
      { id: pollId, senderId: P("jordan"), body: pollFallback(question, options), poll: { question, options, multi: false, closedAt: null }, minutesAgo: 160 },
      ...(gif ? [{ senderId: P("priya"), body: `GIF: https://giphy.com/gifs/${gif.id}`, gif, minutesAgo: 150 }] : []),
      { senderId: P("leo"), body: "Reminder: bring your own controller", minutesAgo: 40 },
      { senderId: P("maya"), body: "@Riley you're on snacks duty 😄", mentions: [me], minutesAgo: 8 },
    ]);
    await db.insert(pinnedMessages).values({ conversationId: g.id, messageId: ids[0], pinnedBy: P("leo"), pinnedAt: ago(175) });
    await db.insert(pollVotes).values([
      { messageId: pollId, userId: P("maya"), option: 0 },
      { messageId: pollId, userId: P("leo"), option: 0 },
      { messageId: pollId, userId: P("priya"), option: 1 },
    ]);
    await react(ids[0], "🎲", [P("maya"), P("jordan"), P("priya")]);
    await react(ids[1], "🙌", [P("leo")]);
    await readUpTo(g.id, me, ago(45));
  }

  // ───────────── Night Owls (a constellation) ─────────────
  await seedNightOwls(me, sam, P, avatarVersions);

  return { worldId, rileyId: me, samId: sam, people: id };
}

async function seedNightOwls(me: string, sam: string, P: (k: string) => string, _avatars: Map<string, string>): Promise<void> {
  const iconVersion = randomUUID();
  const [c] = await db
    .insert(constellations)
    .values({
      name: "Night Owls",
      description: "Late-night games, clips and a weekly Campfire table. Hoot responsibly 🦉",
      color: "violet",
      accent: "violet",
      ownerId: me,
      visibility: "invite",
      iconVersion,
      rules: ["Be kind. Everyone here is a friend.", "Spoilers go in trails.", "Have fun!"],
      createdAt: ago(60 * 24 * 60),
    })
    .returning({ id: constellations.id });
  await storage.put(iconKeyOf(c.id, iconVersion), await owlIcon(), "image/webp");

  const roleIds = new Map<string, string>();
  const madeRoles = await db
    .insert(constellationRoles)
    .values([
      ...DEFAULT_ROLES.map((r) => ({ constellationId: c.id, kind: r.kind, name: r.name, color: r.color, position: r.kind === "admin" ? 4 : r.kind === "moderator" ? 3 : 0, permissions: [...r.permissions] })),
      { constellationId: c.id, kind: "custom" as const, name: "Game Master", color: "red", position: 2, permissions: ["runGames"], mentionable: true },
      { constellationId: c.id, kind: "custom" as const, name: "Night Owl", color: "lagoon", position: 1, permissions: [], selfAssign: true },
    ])
    .returning({ id: constellationRoles.id, name: constellationRoles.name });
  for (const r of madeRoles) roleIds.set(r.name, r.id);

  // Categories and nebulas (made before the members join, so everyone gets every nebula).
  const cats = await db
    .insert(constellationCategories)
    .values([
      { constellationId: c.id, name: "Hangout", position: 0 },
      { constellationId: c.id, name: "Ideas", position: 1 },
      { constellationId: c.id, name: "Voice", position: 2 },
    ])
    .returning({ id: constellationCategories.id, name: constellationCategories.name });
  const cat = (name: string) => cats.find((x) => x.name === name)!.id;
  const forumTags: ForumTag[] = [
    { id: "feature", name: "Feature idea", color: "violet", staffOnly: false },
    { id: "event", name: "Event", color: "amber", staffOnly: false },
    { id: "done", name: "Done", color: "green", staffOnly: true },
  ];
  const n = await db.transaction(async (tx) => ({
    announcements: await createNebula(tx, c.id, { name: "announcements", kind: "announcement", categoryId: cat("Hangout"), topic: "News from the owls", position: 0 }),
    general: await createNebula(tx, c.id, { name: "general", kind: "text", categoryId: cat("Hangout"), topic: "Say hi! Trails for anything long.", position: 1 }),
    lfg: await createNebula(tx, c.id, { name: "looking-for-group", kind: "text", categoryId: cat("Hangout"), topic: "Find people to play with tonight", position: 2 }),
    clips: await createNebula(tx, c.id, { name: "clips", kind: "text", categoryId: cat("Hangout"), topic: "Best moments", position: 3 }),
    ideas: await createNebula(tx, c.id, { name: "ideas", kind: "forum", categoryId: cat("Ideas"), topic: "Suggest events and features", position: 4, forumTags, forumGuidelines: "One idea per post. Tag it so it's easy to find." }),
    campfire: await createNebula(tx, c.id, { name: "Campfire", kind: "voice", categoryId: cat("Voice"), topic: "Tabletop nights", position: 5 }),
    lounge: await createNebula(tx, c.id, { name: "Lounge", kind: "voice", categoryId: cat("Voice"), topic: "Hang out and watch things together", position: 6 }),
  }));

  // Members (Riley owns it), and their roles.
  const order = [me, P("maya"), P("leo"), P("jordan"), P("priya"), P("ava"), sam, P("chip")];
  await db.transaction(async (tx) => {
    for (const u of order) await addMember(tx, c.id, u, { welcomed: true });
  });
  await db.update(constellationMembers).set({ joinedAt: ago(60 * 24 * 30), rulesAgreedAt: ago(60 * 24 * 30), onboardedAt: ago(60 * 24 * 30) }).where(eq(constellationMembers.constellationId, c.id));
  const give = (userId: string, role: string) => ({ constellationId: c.id, userId, roleId: roleIds.get(role)! });
  await db.insert(constellationMemberRoles).values([
    give(P("maya"), "Moderator"),
    give(P("leo"), "Game Master"),
    give(me, "Game Master"),
    give(P("jordan"), "Night Owl"),
    give(P("priya"), "Night Owl"),
    give(sam, "Night Owl"),
  ]);

  // Custom emoji.
  const emoji: { id: string; name: string; animated: boolean }[] = [];
  for (const name of ["owlhoot", "glowup", "moonnap"] as const) {
    const [row] = await db
      .insert(constellationEmoji)
      .values({ constellationId: c.id, kind: "emoji", name, width: 128, height: 128, createdBy: me })
      .returning({ id: constellationEmoji.id });
    await storage.put(emojiKey(c.id, row.id), await emojiPicture(name), "image/webp");
    emoji.push({ id: row.id, name, animated: false });
  }
  const em = (...names: string[]) => emoji.filter((e) => names.includes(e.name));

  const post = async (conversationId: string, rows: (Omit<Insertable, "conversationId"> & { minutesAgo: number })[]): Promise<string[]> => {
    const values = rows.map(({ minutesAgo, ...r }) => ({ ...r, id: r.id ?? randomUUID(), conversationId, createdAt: ago(minutesAgo) }));
    if (values.length) await db.insert(messages).values(values);
    const last = values.length ? values[values.length - 1].createdAt : null;
    if (last) await db.update(conversations).set({ lastMessageAt: last }).where(eq(conversations.id, conversationId));
    return values.map((v) => v.id!);
  };
  const react = (messageId: string, e: string, who: string[]) => db.insert(messageReactions).values(who.map((userId) => ({ messageId, userId, emoji: e })));

  // Announcement
  await post(n.announcements.conversationId, [
    { senderId: P("maya"), body: "Welcome to Night Owls! 🦉 Pick up the Night Owl role in Settings → Roles, and come hang in #general. Campfire table every Friday.", minutesAgo: 60 * 24 * 2 },
  ]);
  // #general, with a trail
  const g = await post(n.general.conversationId, [
    { senderId: P("jordan"), body: "Anyone else still awake? :owlhoot:", emojis: em("owlhoot"), minutesAgo: 240 },
    { senderId: P("ava"), body: "Always :moonnap:", emojis: em("moonnap"), minutesAgo: 236 },
    { senderId: P("leo"), body: "Campfire session Friday: we finally reach the old mill. Thoughts on the next arc?", minutesAgo: 200 },
    { senderId: P("priya"), body: "New clips are up in #clips, that last boss fight was wild", minutesAgo: 120 },
    { senderId: P("maya"), body: "Friendly reminder: be nice to the new owls :glowup:", emojis: em("glowup"), minutesAgo: 30 },
    { senderId: P("jordan"), body: "@Riley want to run the next one-shot?", mentions: [me], minutesAgo: 6 },
  ]);
  await react(g[0], ":owlhoot:", [P("ava"), P("maya"), P("leo")]);
  await db.update(messages).set({ emojis: em("owlhoot", "moonnap") }).where(eq(messages.id, g[0]));
  await react(g[2], "🔥", [P("maya"), P("jordan")]);
  await react(g[4], "💛", [P("priya"), P("ava")]);
  // The trail on Leo's message
  const trailId = randomUUID();
  await db.insert(nebulaThreads).values({
    id: trailId,
    constellationId: c.id,
    nebulaId: n.general.id,
    conversationId: n.general.conversationId,
    parentMessageId: g[2],
    title: "Next Campfire arc",
    authorId: P("leo"),
    replyCount: 3,
    createdAt: ago(199),
    lastMessageAt: ago(15),
  });
  await post(n.general.conversationId, [
    { senderId: P("maya"), body: "Haunted lighthouse. Please. 🏮", threadId: trailId, minutesAgo: 190 },
    { senderId: P("ava"), body: "Or a heist in the city of glass?", threadId: trailId, minutesAgo: 150 },
    { senderId: P("leo"), body: "Ooh. Lighthouse first, heist after. Voting at the table.", threadId: trailId, minutesAgo: 15 },
  ]);
  await db.update(conversations).set({ lastMessageAt: ago(6) }).where(eq(conversations.id, n.general.conversationId));
  await db.insert(threadFollows).values([
    { threadId: trailId, userId: me, following: true, lastReadAt: ago(160) },
    { threadId: trailId, userId: P("leo"), following: true, lastReadAt: ago(15) },
    { threadId: trailId, userId: P("maya"), following: true, lastReadAt: ago(15) },
  ]);

  // #looking-for-group
  await post(n.lfg.conversationId, [
    { senderId: P("ava"), body: "LF2 for co-op tonight, chill vibes, mics optional", minutesAgo: 90 },
    { senderId: P("priya"), body: "I'm in after 9!", minutesAgo: 80 },
    { senderId: P("leo"), body: "Need one more for the raid at 10. Ping me :glowup:", emojis: em("glowup"), minutesAgo: 20 },
  ]);
  // #clips
  {
    const [clip] = await post(n.clips.conversationId, [{ senderId: P("priya"), body: "Firefly trail run, no hits 😤", minutesAgo: 118 }]);
    const info = await storeUpload(n.clips.conversationId, P("priya"), "firefly-run.png", await processUpload(await trailPhoto()));
    await db.update(attachments).set({ messageId: clip }).where(eq(attachments.id, info.id));
    await react(clip, "🔥", [P("leo"), P("ava"), P("jordan")]);
    await react(clip, "👏", [P("maya")]);
  }
  // #ideas (a forum)
  const forumPost = async (title: string, author: string, tags: string[], opening: string, replies: [string, string][], minutes: number) => {
    const tid = randomUUID();
    const firstId = randomUUID();
    await db.insert(nebulaThreads).values({
      id: tid,
      constellationId: c.id,
      nebulaId: n.ideas.id,
      conversationId: n.ideas.conversationId,
      title,
      tagIds: tags,
      authorId: author,
      firstMessageId: firstId,
      replyCount: replies.length,
      createdAt: ago(minutes),
      lastMessageAt: ago(minutes - replies.length * 10),
    });
    await post(n.ideas.conversationId, [
      { id: firstId, senderId: author, body: opening, threadId: tid, minutesAgo: minutes },
      ...replies.map(([who, body], i) => ({ senderId: who, body, threadId: tid, minutesAgo: minutes - (i + 1) * 10 })),
    ]);
  };
  await forumPost("Monthly movie night?", P("ava"), ["event"], "We could watch something together in a voice nebula with Watch Together. First Friday of the month?", [[P("jordan"), "Yes! I'll bring the bad sci-fi picks"], [P("maya"), "Love this :owlhoot:"]], 600);
  await forumPost("A #screenshots nebula", P("priya"), ["feature"], "Clips is getting busy. Separate nebula for screenshots?", [[me, "Good idea, I'll set it up"]], 900);

  // The voice nebulas' Campfire table.
  await seedCampfire(c.id, n.campfire.conversationId, me, P);

  // A few unread for Riley: #general's last two and #looking-for-group's last one, and the trail.
  const unread = (conversationId: string, at: Date) =>
    db.update(conversationMembers).set({ lastReadAt: at }).where(sql`${conversationMembers.conversationId} = ${conversationId} and ${conversationMembers.userId} = ${me}`);
  await unread(n.general.conversationId, ago(25));
  await unread(n.lfg.conversationId, ago(60));
}

async function seedCampfire(constellationId: string, homeConversationId: string, me: string, P: (k: string) => string): Promise<void> {
  const [camp] = await db
    .insert(campfireCampaigns)
    .values({
      name: "The Lantern Road",
      constellationId,
      homeConversationId,
      createdBy: me,
      settings: { gmApprovesDamage: true, showMonsterHp: "bloodied", diceVisibility: "all", rules: "2024" } as never,
      pitch: "A road of lanterns that only lights at night, and the old mill where it ends.",
    })
    .returning({ id: campfireCampaigns.id });
  await db.insert(campfireMembers).values([
    { campaignId: camp.id, userId: me, role: "gm" },
    { campaignId: camp.id, userId: P("maya"), role: "player" },
    { campaignId: camp.id, userId: P("jordan"), role: "player" },
    { campaignId: camp.id, userId: P("leo"), role: "player" },
  ]);
  // A small built map: a clearing with the old mill (two rooms, a door) and a pond.
  const built = normalizeBuilt({
    floors: [
      { id: "f1", points: [[140, 140], [1960, 140], [1960, 1260], [140, 1260]], material: "grass" },
      { id: "f2", points: [[700, 350], [1260, 350], [1260, 770], [700, 770]], material: "wood" },
      { id: "f3", points: [[1260, 420], [1540, 420], [1540, 700], [1260, 700]], material: "stone" },
    ],
    walls: [
      { id: "w1", points: [[700, 350], [1260, 350], [1260, 520]] },
      { id: "w2", points: [[1260, 600], [1260, 770], [700, 770], [700, 350]] },
      { id: "w3", points: [[1260, 520], [1260, 600]], door: { state: "closed" } },
      { id: "w4", points: [[1260, 420], [1540, 420], [1540, 700], [1260, 700]] },
    ],
    terrain: [{ id: "t1", kind: "water", points: [[280, 900], [560, 860], [640, 1060], [380, 1140], [240, 1040]] }],
    objects: [],
    notes: [{ id: "n1", x: 1320, y: 460, text: "Millstone (it still turns at night)" }],
  });
  const [scene] = await db
    .insert(campfireScenes)
    .values({ campaignId: camp.id, name: "The Old Mill", widthPx: 2100, heightPx: 1400, grid: normalizeGrid({}), theme: "grass", built, fog: EMPTY_FOG })
    .returning({ id: campfireScenes.id });
  await db.update(campfireCampaigns).set({ activeSceneId: scene.id }).where(eq(campfireCampaigns.id, camp.id));

  // Maya's ranger (built with the 2024 SRD builder) and two goblins from the compendium.
  const items = ["studded-leather-armor", "scimitar", "longbow"].map((i) => itemById("2024", i)).filter((x): x is NonNullable<typeof x> => !!x);
  const choices: BuildChoices = {
    rules: "2024",
    name: "Lyra",
    speciesId: "elf",
    subId: "elven-lineage-wood-elf",
    classId: "ranger",
    subclassId: "hunter",
    level: 3,
    backgroundId: "soldier",
    base: { str: 10, dex: 15, con: 13, int: 8, wis: 14, cha: 12 },
    bonus: { dex: 2, con: 1 },
    skills: ["perception", "stealth", "survival", "insight"],
    asi: [],
    hp: "average",
    spells: [],
    equipment: items,
  } as unknown as BuildChoices;
  let sheet;
  try {
    sheet = buildSheet(builderData("2024"), choices);
  } catch {
    sheet = null;
  }
  const hpBar = (current: number, max: number) => ({ value: current, max, color: "#e0193a", show: "all" as const });
  if (sheet) {
    const [lyra] = await db.insert(campfireCharacters).values({ campaignId: camp.id, ownerId: P("maya"), kind: "pc", name: "Lyra", sheet }).returning({ id: campfireCharacters.id });
    await db.insert(campfireTokens).values({ sceneId: scene.id, characterId: lyra.id, name: "Lyra", x: 840, y: 560, bars: [hpBar(sheet.hp.current, sheet.hp.max), null, null], controlledBy: [P("maya")] } as never);
  }
  const goblin = monsterBySlug("goblin", "2024") ?? monsterBySlug("goblin", "2014");
  if (goblin) {
    for (const [i, [x, y]] of ([[1400, 490], [1400, 630]] as const).entries()) {
      const [g] = await db
        .insert(campfireCharacters)
        .values({ campaignId: camp.id, ownerId: null, kind: "npc", name: `${goblin.name} ${i + 1}`, sheet: goblin.sheet, srdMonster: goblin.slug })
        .returning({ id: campfireCharacters.id });
      const cells = sizeCells(goblin.size);
      await db.insert(campfireTokens).values({ sceneId: scene.id, characterId: g.id, name: `${goblin.name} ${i + 1}`, x, y, w: cells, h: cells, bars: [hpBar(goblin.sheet.hp.current, goblin.sheet.hp.max), null, null] } as never);
    }
  }
}

/** Everyone in a world (for the guard, live replies and cleanup). */
export async function worldPeople(worldId: string): Promise<{ id: string; username: string; displayName: string }[]> {
  return db.select({ id: users.id, username: users.username, displayName: users.displayName }).from(users).where(eq(users.demoWorld, worldId));
}

/** The world's chats (every DM, group and nebula someone in it is in). */
export async function worldChats(userIds: string[]): Promise<string[]> {
  if (!userIds.length) return [];
  const rows = await db.selectDistinct({ id: conversationMembers.conversationId }).from(conversationMembers).where(inArray(conversationMembers.userId, userIds));
  return rows.map((r) => r.id);
}
