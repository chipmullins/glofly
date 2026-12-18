import { Router, type Response } from "express";
import { rateLimit } from "../rateLimit";
import { and, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { blocks, friendships, users } from "../db/schema";
import { requireAuth } from "../auth/sessions";
import { emitToFeatureSockets, emitToUser } from "../realtime";
import { endCallsBetween } from "../calls/service";
import { activityFromSteamOnly, announcePresence, cleanActivityName, liveStatusText, presenceOf } from "../presence";
import { blockedEitherWay, chatPartnersOf, isRestricted, MANAGED_BY_FAMILY, pair, pairIs } from "./rules";
import { lockedDown, LOCKDOWN_MESSAGE } from "../admin/lockdown";

export { chatPartnersOf };
import { STATUS_CLEAR_AFTER, STATUS_TEXT_MAX, isTimeZone, statusClearEndsAt } from "@glofly/shared";
import { TIME_ZONE } from "../social/glows";
import { inBackground, notifyFriendRequest } from "../push/notify";
import { alertTargetsOf, clearOnlineAlerts, setOnlineAlert } from "./online-alerts";
import { FRIEND_INVITES_PER_DAY, sendFriendInvite } from "./invites";
import { emailSchema } from "../auth/validation";

// Everything here needs a signed-in user.
export const usersRouter = Router();
export const friendsRouter = Router();
export const blocksRouter = Router();
usersRouter.use(requireAuth);
friendsRouter.use(requireAuth);
blocksRouter.use(requireAuth);

type Me = { id: string; username: string; displayName: string; avatarVersion: string | null };
const me = (res: Response): Me => res.locals.user as Me;

// Limits are per account, not per connection.
const perUser = (name: string, windowMs: number, limit: number, message: string) =>
  rateLimit(name, {
    windowMs,
    limit,
    keyGenerator: (_req, res) => me(res).id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "too_many_requests", message },
  });
const searchLimiter = perUser("friends:search", 60 * 1000, 60, "Slow down a little and try again.");
const requestLimiter = perUser("friends:request", 60 * 60 * 1000, 30, "You've sent a lot of requests. Try again later.");

const userIdParam = z.uuid();

/** New friends see each other's status right away. */
async function shareNewFriendPresence(a: string, b: string): Promise<void> {
  await announcePresence(a, emitToUser, true);
  await announcePresence(b, emitToUser, true);
}

/** Tells both people's apps to refresh their friends lists right away. */
function friendsChanged(...userIds: string[]): void {
  for (const id of userIds) emitToUser(id, "friends:changed", {});
}
const publicUser = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  avatarVersion: users.avatarVersion,
};

/** Escapes characters that mean "anything" in a LIKE search, so they're matched literally. */
const likeSafe = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const statusSchema = z.object({
  status: z.enum(["online", "away", "dnd", "invisible"]).optional(),
  statusText: z
    .string()
    .trim()
    .max(STATUS_TEXT_MAX, `Custom status can be up to ${STATUS_TEXT_MAX} characters.`)
    // eslint-disable-next-line no-control-regex
    .refine((t) => !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(t), "That status has hidden characters.")
    .transform((t) => (t === "" ? null : t))
    .nullable()
    .optional(),
  // When the custom status clears itself; the end time is worked out here, never trusted
  // from the app. Older apps don't send it: their text stays until changed (as before).
  statusClearAfter: z.enum(STATUS_CLEAR_AFTER).optional(),
  // The app's IANA time zone, for "Today" and "This week" (Glofly's own zone if missing).
  timeZone: z.string().max(64).refine(isTimeZone, "That isn't a time zone.").optional(),
});

async function myStatus(userId: string) {
  const [row] = await db
    .select({
      status: users.statusPreference,
      statusText: users.statusText,
      statusTextExpiresAt: users.statusTextExpiresAt,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (!row) return row;
  // A status past its end (the sweep hasn't reached it yet) is already gone.
  const expired = !!row.statusText && !liveStatusText(row.statusText, row.statusTextExpiresAt);
  // 0.11.4 "See what you're playing": your game exactly as friends see it (none while you're
  // invisible), and whether it comes from Steam rather than a Glofly computer. Older apps ignore both.
  const seen = (await presenceOf([userId])).get(userId);
  const activity = seen && seen.status !== "offline" ? (seen.activity ?? null) : null;
  return {
    status: row.status,
    statusText: expired ? null : row.statusText,
    // Only ever sent to you (friends just see the text).
    statusTextEndsAt: !expired && row.statusText ? (row.statusTextExpiresAt?.toISOString() ?? null) : null,
    activity,
    activityFromSteam: activity ? await activityFromSteamOnly(userId) : false,
  };
}

// PUT /users/me/activity-sharing  { share?: boolean, hide?: string }
// From a phone: turn "Show what I'm playing" on or off, or stop showing one game, on your open
// Glofly computers (the setting lives on each computer). 409 when none can take it.
const sharingSchema = z
  .object({ share: z.boolean().optional(), hide: z.string().max(200).optional() })
  .refine((b) => b.share !== undefined || b.hide !== undefined);
usersRouter.put("/me/activity-sharing", searchLimiter, async (req, res) => {
  const parsed = sharingSchema.safeParse(req.body);
  const hide = parsed.success && parsed.data.hide !== undefined ? cleanActivityName(parsed.data.hide) : undefined;
  if (!parsed.success || hide === null) {
    res.status(400).json({ error: "invalid" });
    return;
  }
  const sent = await emitToFeatureSockets(me(res).id, "activity:remote", "activityRemote", {
    ...(parsed.data.share !== undefined ? { share: parsed.data.share } : {}),
    ...(hide ? { hide } : {}),
  });
  if (!sent) {
    res.status(409).json({
      error: "no_computer",
      message: "Open Glofly on your computer (0.11.4 or newer) to change this, or change it there in Settings → Activity.",
    });
    return;
  }
  res.json({ ok: true });
});

// GET /users/me/status — the status you picked and your custom status.
usersRouter.get("/me/status", async (_req, res) => {
  res.json(await myStatus(me(res).id));
});

// PATCH /users/me/status  { status?, statusText?, statusClearAfter?, timeZone? } — change them.
// Friends see it instantly.
usersRouter.patch("/me/status", searchLimiter, async (req, res) => {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid", message: parsed.error.issues[0].message });
    return;
  }
  const { status, statusText, statusClearAfter, timeZone } = parsed.data;
  const changes: {
    statusPreference?: typeof status;
    statusText?: string | null;
    statusTextExpiresAt?: Date | null;
  } = {};
  if (status !== undefined) changes.statusPreference = status;
  if (statusText !== undefined) {
    changes.statusText = statusText;
    // New text without a "Clear after" = Never; clearing the text clears its end too.
    changes.statusTextExpiresAt = statusText
      ? statusClearEndsAt(statusClearAfter ?? "never", new Date(), timeZone ?? TIME_ZONE)
      : null;
  } else if (statusClearAfter !== undefined) {
    // Only the "Clear after" changed: it applies to the text you have now (if any), from now.
    const [row] = await db.select({ statusText: users.statusText }).from(users).where(eq(users.id, me(res).id));
    changes.statusTextExpiresAt = row?.statusText
      ? statusClearEndsAt(statusClearAfter, new Date(), timeZone ?? TIME_ZONE)
      : null;
  }
  if (Object.keys(changes).length) {
    await db.update(users).set(changes).where(eq(users.id, me(res).id));
    // A change of end time alone looks the same to friends, but your other devices refresh
    // your status when they hear your own presence, so it's sent anyway.
    await announcePresence(me(res).id, emitToUser, "statusTextExpiresAt" in changes);
  }
  res.json(await myStatus(me(res).id));
});

const settingsSchema = z
  .object({
    readReceipts: z.boolean(),
    showLastSeen: z.boolean(),
    showTyping: z.boolean(),
    friendRequests: z.enum(["everyone", "nobody"]),
    onlineAlerts: z.boolean(),
    // All friends / Selected friends / None (newer apps; older ones send onlineAlerts).
    onlineAlertsMode: z.enum(["all", "selected", "none"]),
    showGlows: z.boolean(),
  })
  .partial()
  .strict();

async function mySettings(userId: string) {
  const [row] = await db
    .select({
      readReceipts: users.readReceipts,
      showLastSeen: users.showLastSeen,
      showTyping: users.showTyping,
      friendRequests: users.friendRequests,
      onlineAlerts: users.onlineAlerts,
      onlineAlertsMode: users.onlineAlertsMode,
      showGlows: users.showGlows,
    })
    .from(users)
    .where(eq(users.id, userId));
  return row;
}

// GET /users/me/settings — privacy settings.
usersRouter.get("/me/settings", async (_req, res) => {
  res.json(await mySettings(me(res).id));
});

// PATCH /users/me/settings  { readReceipts?, showLastSeen?, showTyping?, friendRequests? }
usersRouter.patch("/me/settings", searchLimiter, async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data).length) {
    res.status(400).json({ error: "invalid", message: "Something about that setting was off." });
    return;
  }
  const myId = me(res).id;
  const before = await mySettings(myId);
  // "Friends coming online": the mode and the older on/off switch always agree. An older app's
  // switch: off = None, on = Selected friends (or All, if that was already picked).
  const changes = { ...parsed.data };
  if (changes.onlineAlertsMode !== undefined) changes.onlineAlerts = changes.onlineAlertsMode !== "none";
  else if (changes.onlineAlerts === false) changes.onlineAlertsMode = "none";
  else if (changes.onlineAlerts === true && before.onlineAlertsMode === "none") changes.onlineAlertsMode = "selected";
  await db.update(users).set(changes).where(eq(users.id, myId));
  const after = await mySettings(myId);

  // Friends see the change right away.
  if (before.showLastSeen !== after.showLastSeen) await announcePresence(myId, emitToUser, true);
  // Glows appear or disappear on your other devices at once.
  if (before.showGlows !== after.showGlows) emitToUser(myId, "social:changed", {});
  if (before.readReceipts !== after.readReceipts) {
    for (const id of [myId, ...(await chatPartnersOf(myId))]) emitToUser(id, "conversations:changed", {});
  }
  res.json(after);
});

// GET /users/search?q=ja — live search for the Add friend dialog.
// Matches the start of a username, or the start of any word in a display name.
usersRouter.get("/search", searchLimiter, async (req, res) => {
  const q = z.string().trim().min(2).max(32).safeParse(req.query.q);
  if (!q.success) {
    res.json({ results: [] });
    return;
  }
  const myId = me(res).id;
  // A restricted account doesn't look people up: their family adds friends for them.
  if (await isRestricted(myId)) {
    res.json({ results: [] });
    return;
  }
  const term = likeSafe(q.data.toLowerCase());

  const found = await db
    .select(publicUser)
    .from(users)
    .where(
      and(
        ne(users.id, myId),
        isNull(users.deleteAfter), // accounts being deleted are hidden
        eq(users.restricted, false), // restricted (family-managed) accounts never show up
        eq(users.bot, false), // nor constellation bots
        or(
          ilike(users.username, `${term}%`),
          ilike(users.displayName, `${term}%`),
          ilike(users.displayName, `% ${term}%`),
        ),
        // Blocked users never appear, in either direction.
        sql`not exists (select 1 from ${blocks} where (${blocks.blockerId} = ${myId} and ${blocks.blockedId} = ${users.id}) or (${blocks.blockerId} = ${users.id} and ${blocks.blockedId} = ${myId}))`,
        // 1.0.1 demo worlds: people only find others in their own world (everyone else: no demo).
        sql`${users.demoWorld} is not distinct from (select u.demo_world from users u where u.id = ${myId})`,
      ),
    )
    .orderBy(
      // Exact username first, then usernames that start with it, then display names.
      sql`case when lower(${users.username}) = ${q.data.toLowerCase()} then 0 when lower(${users.username}) like ${`${term}%`} then 1 else 2 end`,
      users.username,
    )
    .limit(8);

  // What each result is to me: a friend, a sent or received request, or nobody yet.
  const ids = found.map((u) => u.id);
  const links = ids.length
    ? await db
        .select()
        .from(friendships)
        .where(
          or(
            and(eq(friendships.userLow, myId), inArray(friendships.userHigh, ids)),
            and(eq(friendships.userHigh, myId), inArray(friendships.userLow, ids)),
          ),
        )
    : [];

  const results = found.map((u) => {
    const link = links.find((l) => l.userLow === u.id || l.userHigh === u.id);
    const relationship = !link
      ? "none"
      : link.status === "accepted"
        ? "friends"
        : link.requesterId === myId
          ? "outgoing"
          : "incoming";
    return { ...u, relationship };
  });
  res.json({ results });
});

// GET /friends — friends, requests in both directions, and blocked people.
friendsRouter.get("/", async (_req, res) => {
  const myId = me(res).id;
  const otherId = sql`case when ${friendships.userLow} = ${myId} then ${friendships.userHigh} else ${friendships.userLow} end`;

  const rows = await db
    .select({
      ...publicUser,
      status: friendships.status,
      requesterId: friendships.requesterId,
      createdAt: friendships.createdAt,
      acceptedAt: friendships.acceptedAt,
    })
    .from(friendships)
    .innerJoin(users, eq(users.id, otherId))
    .where(
      and(
        or(eq(friendships.userLow, myId), eq(friendships.userHigh, myId)),
        // Someone deleting their account disappears until they restore it.
        isNull(users.deleteAfter),
      ),
    )
    .orderBy(users.displayName);

  const blocked = await db
    .select({ ...publicUser, since: blocks.createdAt })
    .from(blocks)
    .innerJoin(users, eq(users.id, blocks.blockedId))
    .where(eq(blocks.blockerId, myId))
    .orderBy(users.displayName);

  const strip = (r: (typeof rows)[number]) => ({
    id: r.id,
    username: r.username,
    avatarVersion: r.avatarVersion,
    displayName: r.displayName,
  });
  const friendRows = rows.filter((r) => r.status === "accepted");
  const presence = await presenceOf(friendRows.map((r) => r.id));
  const alerts = new Set(await alertTargetsOf(myId));
  const offline = { status: "offline", statusText: null, lastSeenAt: null, activity: null };
  res.json({
    friends: friendRows.map((r) => ({
      ...strip(r),
      since: r.acceptedAt ?? r.createdAt,
      presence: presence.get(r.id) ?? offline,
      onlineAlert: alerts.has(r.id),
    })),
    incoming: rows
      .filter((r) => r.status === "pending" && r.requesterId !== myId)
      .map((r) => ({ ...strip(r), since: r.createdAt })),
    outgoing: rows
      .filter((r) => r.status === "pending" && r.requesterId === myId)
      .map((r) => ({ ...strip(r), since: r.createdAt })),
    blocked,
  });
});

// POST /friends/requests  { username } — send a friend request.
// If they already sent you one, this accepts it instead.
friendsRouter.post("/requests", requestLimiter, async (req, res) => {
  const parsed = z.object({ username: z.string().trim().min(1).max(40) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid", message: "Enter a username." });
    return;
  }
  const myId = me(res).id;
  if (await isRestricted(myId)) {
    res.status(403).json(MANAGED_BY_FAMILY);
    return;
  }
  // Lockdown (Glofly Control) holds back accounts under a day old.
  if (await lockedDown(myId)) {
    res.status(403).json(LOCKDOWN_MESSAGE);
    return;
  }

  const [found] = await db
    .select({
      ...publicUser,
      friendRequests: users.friendRequests,
      deleteAfter: users.deleteAfter,
      restricted: users.restricted,
    })
    .from(users)
    .where(and(sql`lower(${users.username}) = ${parsed.data.username.toLowerCase()}`, eq(users.bot, false)))
    .limit(1);
  const target = found && {
    id: found.id,
    username: found.username,
    displayName: found.displayName,
    avatarVersion: found.avatarVersion,
  };

  // A block looks exactly like "not found", so blocking never reveals itself.
  if (!found || !target || found.deleteAfter || (await blockedEitherWay(myId, target.id))) {
    res.status(404).json({ error: "not_found", message: "No one has that username." });
    return;
  }
  if (target.id === myId) {
    res.status(400).json({ error: "self", message: "That's you! Try a friend's username." });
    return;
  }

  const [existing] = await db.select().from(friendships).where(pairIs(myId, target.id)).limit(1);
  if (existing?.status === "accepted") {
    res.status(409).json({ error: "already_friends", message: "You're already friends." });
    return;
  }
  // A restricted (family-managed) account looks like no account at all: only their family adds
  // their friends (Glofly Control).
  if (found.restricted) {
    res.status(404).json({ error: "not_found", message: "No one has that username." });
    return;
  }
  if (existing && existing.requesterId === myId) {
    res.status(409).json({ error: "already_sent", message: "You already sent a request." });
    return;
  }
  if (existing) {
    // They asked first, so this is a yes.
    await db
      .update(friendships)
      .set({ status: "accepted", acceptedAt: new Date() })
      .where(eq(friendships.id, existing.id));
    friendsChanged(myId, target.id);
    await shareNewFriendPresence(myId, target.id);
    res.json({ status: "accepted", user: target });
    return;
  }

  // "Who can send me friend requests: No one". (Someone they asked first can still say yes, above.)
  if (found.friendRequests === "nobody") {
    res.status(403).json({
      error: "not_accepting",
      message: `@${target.username} isn't accepting friend requests.`,
    });
    return;
  }

  await db
    .insert(friendships)
    .values({ ...pair(myId, target.id), requesterId: myId, status: "pending" })
    .onConflictDoNothing();
  friendsChanged(myId, target.id);
  res.status(201).json({ status: "pending", user: target });
  inBackground(notifyFriendRequest(target.id, me(res)));
});

// POST /friends/requests/:userId/accept — accept a request they sent you.
friendsRouter.post("/requests/:userId/accept", async (req, res) => {
  const them = userIdParam.safeParse(req.params.userId);
  if (!them.success) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const myId = me(res).id;
  if ((await isRestricted(myId)) || (await isRestricted(them.data))) {
    res.status(403).json(MANAGED_BY_FAMILY);
    return;
  }
  const updated = await db
    .update(friendships)
    .set({ status: "accepted", acceptedAt: new Date() })
    .where(
      and(
        pairIs(myId, them.data),
        eq(friendships.status, "pending"),
        eq(friendships.requesterId, them.data),
      ),
    )
    .returning({ id: friendships.id });
  if (!updated.length) {
    res.status(404).json({ error: "not_found", message: "That request isn't there anymore." });
    return;
  }
  friendsChanged(myId, them.data);
  await shareNewFriendPresence(myId, them.data);
  res.json({ status: "accepted" });
});

// DELETE /friends/requests/:userId — decline a request to you, or cancel one you sent.
friendsRouter.delete("/requests/:userId", async (req, res) => {
  const them = userIdParam.safeParse(req.params.userId);
  if (them.success) {
    await db
      .delete(friendships)
      .where(and(pairIs(me(res).id, them.data), eq(friendships.status, "pending")));
    friendsChanged(me(res).id, them.data);
  }
  res.status(204).end();
});

// DELETE /friends/:userId — remove a friend.
friendsRouter.delete("/:userId", async (req, res) => {
  const them = userIdParam.safeParse(req.params.userId);
  // Restricted accounts: friends are removed by their family (Control). Blocking still works.
  if (them.success && (await isRestricted(me(res).id))) {
    res.status(403).json(MANAGED_BY_FAMILY);
    return;
  }
  if (them.success) {
    await db
      .delete(friendships)
      .where(and(pairIs(me(res).id, them.data), eq(friendships.status, "accepted")));
    friendsChanged(me(res).id, them.data);
    await endCallsBetween(me(res).id, them.data); // only friends can call each other
    await clearOnlineAlerts(me(res).id, them.data);
  }
  res.status(204).end();
});

// POST /friends/invite  { email } — "Invite your friends": emails them a link to join.
// Always says "Invite sent" for an address that already has an account (see friends/invites.ts).
const inviteLimiter = perUser("friends:invite", 24 * 60 * 60 * 1000, FRIEND_INVITES_PER_DAY * 2, "You've sent a lot of invites today. Try again tomorrow.");
friendsRouter.post("/invite", inviteLimiter, async (req, res) => {
  if (await isRestricted(me(res).id)) {
    res.status(403).json(MANAGED_BY_FAMILY);
    return;
  }
  const parsed = z.object({ email: emailSchema }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid", message: parsed.error.issues[0]?.message ?? "Enter a valid email address." });
    return;
  }
  const result = await sendFriendInvite(me(res), parsed.data.email);
  if (result.ok) {
    res.json({ sent: true });
    return;
  }
  const errors = {
    own_email: [400, "That's your own email address."],
    too_many: [429, `You can send up to ${FRIEND_INVITES_PER_DAY} invites a day. Try again tomorrow.`],
    already_invited: [409, "You already invited them. The link in that email still works."],
    send_failed: [502, "Couldn't send the email right now. Try again in a few minutes."],
  } as const;
  const [status, message] = errors[result.reason];
  res.status(status).json({ error: result.reason, message });
});

// PUT /friends/:userId/online-alert  { on } — "Notify me when they come online".
friendsRouter.put("/:userId/online-alert", searchLimiter, async (req, res) => {
  const them = userIdParam.safeParse(req.params.userId);
  const body = z.object({ on: z.boolean() }).safeParse(req.body);
  const myId = me(res).id;
  if (!them.success || !body.success || them.data === myId) {
    res.status(400).json({ error: "invalid" });
    return;
  }
  const [friends] = await db
    .select({ low: friendships.userLow })
    .from(friendships)
    .where(and(pairIs(myId, them.data), eq(friendships.status, "accepted")))
    .limit(1);
  if (body.data.on && !friends) {
    res.status(403).json({ error: "not_friends", message: "You can only get alerts for your friends." });
    return;
  }
  await setOnlineAlert(myId, them.data, body.data.on);
  // Ringing the bell while "Friends coming online" is None switches it to Selected
  // friends, so the bell always does what it shows.
  let mode: "all" | "selected" | "none" | undefined;
  if (body.data.on) {
    const [mine] = await db.select({ mode: users.onlineAlertsMode }).from(users).where(eq(users.id, myId));
    mode = mine?.mode;
    if (mode === "none") {
      mode = "selected";
      await db.update(users).set({ onlineAlertsMode: "selected", onlineAlerts: true }).where(eq(users.id, myId));
    }
  }
  emitToUser(myId, "friends:changed", {}); // your other devices show the bell too
  res.json({ on: body.data.on, ...(mode ? { mode } : {}) });
});

// POST /blocks/:userId — block someone. Also removes any friendship or request between you.
blocksRouter.post("/:userId", async (req, res) => {
  const them = userIdParam.safeParse(req.params.userId);
  const myId = me(res).id;
  if (!them.success || them.data === myId) {
    res.status(400).json({ error: "invalid" });
    return;
  }
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.id, them.data));
  if (!exists) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  await blockPerson(myId, them.data);
  res.status(204).end();
});

/** Blocks someone: any friendship or request between you goes, and any call between you ends. */
export async function blockPerson(myId: string, themId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(blocks).values({ blockerId: myId, blockedId: themId }).onConflictDoNothing();
    await tx.delete(friendships).where(pairIs(myId, themId));
  });
  friendsChanged(myId, themId);
  await endCallsBetween(myId, themId);
  await clearOnlineAlerts(myId, themId);
}

// DELETE /blocks/:userId — unblock.
blocksRouter.delete("/:userId", async (req, res) => {
  const them = userIdParam.safeParse(req.params.userId);
  if (them.success) {
    await db
      .delete(blocks)
      .where(and(eq(blocks.blockerId, me(res).id), eq(blocks.blockedId, them.data)));
    friendsChanged(me(res).id);
  }
  res.status(204).end();
});
