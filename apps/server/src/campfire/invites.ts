import { randomInt } from "node:crypto";
import { Router, type Response } from "express";
import { z } from "zod";
import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  canSeeNebula,
  isPermission,
  rulesOf,
  TABLE_INVITE_DAYS,
  TABLE_INVITE_DEAD,
  TABLE_INVITE_PATTERN,
  TABLE_INVITE_RANDOM,
  TABLE_INVITE_USES_MAX,
  tableInviteSlug,
  type CampaignPlace,
  type TableInvite,
  type TableInviteForMe,
  type TableInviteInfo,
  type TableInviteJoined,
  type TableInvitePreview,
  type VisibilityGate,
} from "@glofly/shared";
import { db } from "../db";
import {
  campfireCampaigns,
  campfireCharacters,
  campfireInvites,
  campfireInviteUses,
  campfireMembers,
  campfireSessions,
  constellationCategories,
  constellationJoinRequests,
  constellationMemberRoles,
  constellationRoles,
  constellations,
  conversationMembers,
  nebulas,
  users,
} from "../db/schema";
import { can, standingOf, type Standing } from "../constellations/perms";
import { seesNebulaChat, syncNebulaAccess } from "../constellations/access";
import { joinConstellation, whyCantJoin } from "../constellations/join";
import { constellationChanged, logModeration } from "../constellations/activity";
import { setNebulaShown } from "../constellations/onboarding";
import { welcomeOf } from "../constellations/views";
import { fireConstellationEvent } from "../integrations/events";
import { blockedEitherWay, deletionPending, groupBreaksRestriction, isRestricted, MANAGED_BY_FAMILY } from "../friends/rules";
import { lockedDown, LOCKDOWN_MESSAGE } from "../admin/lockdown";
import { addGroupMembers, announce, groupFull, RESTRICTED_GROUP } from "../messages/routes";
import { emitToCampfire, emitToUser } from "../realtime";
import { inBackground, notifyCampaignNews } from "../push/notify";
import { bad, firstIssue, idParam, limiter, me, tableOr } from "./http";
import { currentSeq } from "./live";
import { campaignRow, ensureMember, recordedGms, tableFor, type CampaignRow } from "./perms";
import { broadcast, forgetAudience, membersOf } from "./state";
import { placeOfCampaign } from "./mine";

// One invite for everything: glofly.app/t/<code> (the page: invitePage.ts).
//
//   GET    /campfire/campaigns/:id/invite      my live link, who joined, what could go wrong (GM)
//   POST   /campfire/campaigns/:id/invite      { days, maxUses, roleId? }  a new link (the old one stops)
//   PATCH  /campfire/campaigns/:id/invite      the same fields, on the live link
//   DELETE /campfire/campaigns/:id/invite      turns it off
//   GET    /campfire/invites/:code             what it is, for me
//   POST   /campfire/invites/:code/join        constellation (or party group), then a seat
//
// Never a way around anything. The link is as good as its game master: it dies when they stop
// running the campaign, and only brings new people into a constellation while they may invite there
// (otherwise it works for people already in it). Bans, paused joins, freezes, Lockdown and "asks
// first" constellations all count (constellations/join.ts). Someone the game master removed from
// the table can't come back with it. A block between the two looks like a dead link. Restricted
// (family) accounts can't use or make one. The role a link gives has to be one its game master could
// give by hand, that carries no powers, checked again each time someone joins.

export const inviteRouter = Router();

type InviteRow = typeof campfireInvites.$inferSelect;
const DAY = 24 * 60 * 60 * 1000;
const BASE62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const makeLimiter = limiter("campfire:invite-make", 30, DAY, "You've made a lot of invites today. Try again tomorrow.");
const seeLimiter = limiter("campfire:invite-see", 120, 60 * 1000, "Slow down a little and try again.");
const lookupLimiter = limiter("campfire:invite-lookup", 200, DAY, "That's a lot of invites for one day. Try again tomorrow.");
const joinLimiter = limiter("campfire:invite-join", 30, DAY, "That's a lot of invites for one day. Try again tomorrow.");

const newCode = (name: string): string => {
  let random = "";
  for (let i = 0; i < TABLE_INVITE_RANDOM; i++) random += BASE62[randomInt(BASE62.length)];
  return `${tableInviteSlug(name)}-${random}`;
};
const dead = (res: Response) => bad(res, TABLE_INVITE_DEAD, 404);

const alive = (i: InviteRow) => !i.revokedAt && i.expiresAt.getTime() > Date.now();

/** The campaign's link that hasn't been turned off or run out of time (it may be used up). */
async function currentInvite(campaignId: string): Promise<InviteRow | null> {
  const rows = await db.select().from(campfireInvites).where(and(eq(campfireInvites.campaignId, campaignId), isNull(campfireInvites.revokedAt)));
  return rows.filter(alive).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
}

// ───────────── Roles ─────────────

/** Roles a link may hand out: harmless ones (no powers beyond a plain member's). */
const HARMLESS = new Set(["invite", "events"]);
type Role = typeof constellationRoles.$inferSelect;
const canGive = (s: Standing, r: Role): boolean =>
  r.kind === "custom" && can(s, "manageRoles") && (s.owner || r.position < s.rank) && r.permissions.every((p) => !isPermission(p) || HARMLESS.has(p));

/** A table only some roles can see: which ones, and which this game master could hand out. */
async function roleGateOf(campaign: CampaignRow, s: Standing | null): Promise<TableInviteInfo["roleGate"]> {
  if (!campaign.homeConversationId) return null;
  const [n] = await db
    .select({ visibility: nebulas.visibility, roleIds: nebulas.roleIds, cVisibility: constellationCategories.visibility, cRoleIds: constellationCategories.roleIds, constellationId: nebulas.constellationId })
    .from(nebulas)
    .leftJoin(constellationCategories, eq(constellationCategories.id, nebulas.categoryId))
    .where(eq(nebulas.conversationId, campaign.homeConversationId));
  if (!n) return null;
  const gate = (visibility: string | null, roleIds: string[] | null): VisibilityGate => ({ visibility: visibility === "roles" ? "roles" : "everyone", roleIds: roleIds ?? [] });
  const own = gate(n.visibility, n.roleIds);
  const category = gate(n.cVisibility, n.cRoleIds);
  if (own.visibility !== "roles" && category.visibility !== "roles") return null;
  const roles = await db.select().from(constellationRoles).where(eq(constellationRoles.constellationId, n.constellationId)).orderBy(asc(constellationRoles.position));
  // Members hold the Member role without a row for it, so a gate naming it is open to everyone.
  const opens = (r: Role) => canSeeNebula(false, new Set([r.id]), own, category);
  const named = new Set([...(own.visibility === "roles" ? (own.roleIds ?? []) : []), ...(category.visibility === "roles" ? (category.roleIds ?? []) : [])]);
  return {
    names: roles.filter((r) => named.has(r.id)).map((r) => r.name),
    canGive: s ? roles.filter((r) => opens(r) && canGive(s, r)).map((r) => ({ id: r.id, name: r.name })) : [],
  };
}

/** Gives the link's role (checked again: the game master may have lost the right since). */
async function giveRole(invite: InviteRow, campaign: CampaignRow, userId: string): Promise<void> {
  const constellationId = campaign.constellationId;
  if (!invite.roleId || !constellationId) return;
  const gm = await standingOf(constellationId, invite.createdBy);
  const [role] = await db.select().from(constellationRoles).where(and(eq(constellationRoles.id, invite.roleId), eq(constellationRoles.constellationId, constellationId)));
  if (!gm || !role || !canGive(gm, role)) return;
  const added = await db.insert(constellationMemberRoles).values({ constellationId, userId, roleId: role.id }).onConflictDoNothing().returning({ roleId: constellationMemberRoles.roleId });
  if (!added.length) return;
  await syncNebulaAccess(constellationId, { userIds: [userId] });
  await logModeration(constellationId, invite.createdBy, "roles_changed", userId, { roles: [role.name] });
  await constellationChanged(constellationId);
  emitToUser(userId, "constellations:changed", {}, true);
  const held = await db.select({ id: constellationMemberRoles.roleId }).from(constellationMemberRoles).where(and(eq(constellationMemberRoles.constellationId, constellationId), eq(constellationMemberRoles.userId, userId)));
  fireConstellationEvent(constellationId, "member.roles", userId, held.map((h) => h.id));
}

// ───────────── The game master's side ─────────────

const mayInvite = async (campaign: CampaignRow, userId: string): Promise<{ standing: Standing | null; membersOnly: boolean }> => {
  if (!campaign.constellationId) return { standing: null, membersOnly: false };
  const standing = await standingOf(campaign.constellationId, userId);
  return { standing, membersOnly: !standing || !can(standing, "invite") };
};

async function inviteOut(i: InviteRow): Promise<TableInvite> {
  const [role] = i.roleId ? await db.select({ id: constellationRoles.id, name: constellationRoles.name }).from(constellationRoles).where(eq(constellationRoles.id, i.roleId)) : [];
  return { code: i.code, createdAt: i.createdAt.toISOString(), expiresAt: i.expiresAt.toISOString(), days: i.days, maxUses: i.maxUses, uses: i.uses, role: role ?? null };
}

async function infoFor(campaign: CampaignRow, userId: string, place: CampaignPlace): Promise<TableInviteInfo> {
  const { standing, membersOnly } = await mayInvite(campaign, userId);
  const current = await currentInvite(campaign.id);
  const used = await db
    .select({ status: campfireInviteUses.status, at: campfireInviteUses.createdAt, id: users.id, username: users.username, displayName: users.displayName, avatarVersion: users.avatarVersion })
    .from(campfireInviteUses)
    .innerJoin(users, eq(users.id, campfireInviteUses.userId))
    .where(eq(campfireInviteUses.campaignId, campaign.id))
    .orderBy(asc(campfireInviteUses.createdAt));
  const heroes = await db
    .select({ ownerId: campfireCharacters.ownerId, name: campfireCharacters.name })
    .from(campfireCharacters)
    .where(and(eq(campfireCharacters.campaignId, campaign.id), eq(campfireCharacters.kind, "pc")))
    .orderBy(asc(campfireCharacters.createdAt));
  const here = new Set((await membersOf(campaign)).map((m) => m.userId));
  return {
    invite: current ? await inviteOut(current) : null,
    place,
    membersOnly,
    roleGate: await roleGateOf(campaign, standing),
    // People who left since aren't listed.
    joined: used
      .filter((u) => u.status === "asked" || here.has(u.id))
      .map((u) => ({
        user: { id: u.id, username: u.username, displayName: u.displayName, avatarVersion: u.avatarVersion },
        character: heroes.find((h) => h.ownerId === u.id)?.name ?? null,
        at: u.at.toISOString(),
        waiting: u.status === "asked",
      })),
  };
}

const inviteInput = z.object({
  days: z.union([z.literal(TABLE_INVITE_DAYS[0]), z.literal(TABLE_INVITE_DAYS[1]), z.literal(TABLE_INVITE_DAYS[2])], { message: "Pick how long it works." }),
  maxUses: z.number().int().min(1, "At least one person.").max(TABLE_INVITE_USES_MAX, `Up to ${TABLE_INVITE_USES_MAX} people.`),
  roleId: z.uuid().nullable(),
});

/** The table, for its invites: a GM who may write, and isn't a family account. */
async function inviteTable(res: Response, id: unknown) {
  const t = await tableOr(res, id, { gm: true });
  if (!t) return null;
  if (await isRestricted(t.userId)) {
    res.status(403).json(MANAGED_BY_FAMILY);
    return null;
  }
  const place = await placeOfCampaign(t.campaign);
  if (!place) {
    bad(res, "That campaign isn't available.", 404);
    return null;
  }
  return { ...t, place };
}

/** Is this a role the link may give here? (Answers when it isn't.) */
async function roleOk(res: Response, campaign: CampaignRow, userId: string, roleId: string | null | undefined): Promise<boolean> {
  if (!roleId) return true;
  const { standing } = await mayInvite(campaign, userId);
  const gate = await roleGateOf(campaign, standing);
  if (gate?.canGive.some((r) => r.id === roleId)) return true;
  bad(res, "You can't give that role with an invite.", 403);
  return false;
}

inviteRouter.get("/campaigns/:id/invite", seeLimiter, async (req, res) => {
  const t = await inviteTable(res, req.params.id);
  if (!t) return;
  res.set("Cache-Control", "no-store");
  res.json(await infoFor(t.campaign, t.userId, t.place));
});

inviteRouter.post("/campaigns/:id/invite", makeLimiter, async (req, res) => {
  const t = await inviteTable(res, req.params.id);
  if (!t) return;
  const d = inviteInput.partial({ roleId: true }).safeParse(req.body);
  if (!d.success) return bad(res, firstIssue(d.error));
  if (await lockedDown(t.userId)) return bad(res, LOCKDOWN_MESSAGE.message, 403, LOCKDOWN_MESSAGE.error);
  if (!(await roleOk(res, t.campaign, t.userId, d.data.roleId))) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"campfire-invite:" + t.campaign.id}))`);
    await tx.update(campfireInvites).set({ revokedAt: new Date() }).where(and(eq(campfireInvites.campaignId, t.campaign.id), isNull(campfireInvites.revokedAt)));
    await tx.insert(campfireInvites).values({
      campaignId: t.campaign.id,
      createdBy: t.userId,
      code: newCode(t.campaign.name),
      roleId: d.data.roleId ?? null,
      days: d.data.days,
      expiresAt: new Date(Date.now() + d.data.days * DAY),
      maxUses: d.data.maxUses,
    });
  });
  res.status(201).json(await infoFor(t.campaign, t.userId, t.place));
});

inviteRouter.patch("/campaigns/:id/invite", seeLimiter, async (req, res) => {
  const t = await inviteTable(res, req.params.id);
  if (!t) return;
  const d = inviteInput.partial().safeParse(req.body);
  if (!d.success) return bad(res, firstIssue(d.error));
  const current = await currentInvite(t.campaign.id);
  if (!current) return bad(res, "That invite has ended. Make a new one.", 409);
  if (!(await roleOk(res, t.campaign, t.userId, d.data.roleId))) return;
  await db
    .update(campfireInvites)
    .set({
      ...(d.data.days ? { days: d.data.days, expiresAt: new Date(Date.now() + d.data.days * DAY) } : {}),
      ...(d.data.maxUses ? { maxUses: d.data.maxUses } : {}),
      // A role is given in the name of whoever picked it.
      ...(d.data.roleId !== undefined ? { roleId: d.data.roleId, ...(d.data.roleId ? { createdBy: t.userId } : {}) } : {}),
    })
    .where(eq(campfireInvites.id, current.id));
  res.json(await infoFor(t.campaign, t.userId, t.place));
});

inviteRouter.delete("/campaigns/:id/invite", seeLimiter, async (req, res) => {
  const t = await inviteTable(res, req.params.id);
  if (!t) return;
  await db.update(campfireInvites).set({ revokedAt: new Date() }).where(and(eq(campfireInvites.campaignId, t.campaign.id), isNull(campfireInvites.revokedAt)));
  res.json(await infoFor(t.campaign, t.userId, t.place));
});

// ───────────── Using one ─────────────

export type LiveInvite = { invite: InviteRow; campaign: CampaignRow; membersOnly: boolean };

/** An invite that works right now: not turned off, out of time or used up, and its game master still runs the campaign. */
export async function liveInvite(code: string, forUser?: string): Promise<LiveInvite | null> {
  if (!TABLE_INVITE_PATTERN.test(code)) return null;
  const [invite] = await db.select().from(campfireInvites).where(eq(campfireInvites.code, code));
  if (!invite || !alive(invite)) return null;
  if (invite.uses >= invite.maxUses) {
    // Used up, but it still opens for someone it already let in.
    const [mine] = forUser ? await db.select({ u: campfireInviteUses.userId }).from(campfireInviteUses).where(and(eq(campfireInviteUses.campaignId, invite.campaignId), eq(campfireInviteUses.userId, forUser))) : [];
    if (!mine) return null;
  }
  const campaign = await campaignRow(invite.campaignId);
  const gm = campaign ? await tableFor(campaign, invite.createdBy) : null;
  if (!campaign || !gm?.gm || gm.readOnly) return null;
  const [by] = await db.select({ suspendedAt: users.suspendedAt }).from(users).where(eq(users.id, invite.createdBy));
  if (!by || by.suspendedAt || (await isRestricted(invite.createdBy))) return null;
  if (campaign.constellationId) {
    const [c] = await db.select({ off: constellations.invitesOffAt, down: constellations.takenDownAt }).from(constellations).where(eq(constellations.id, campaign.constellationId));
    if (!c || c.off || c.down) return null;
  }
  return { invite, campaign, membersOnly: (await mayInvite(campaign, invite.createdBy)).membersOnly };
}

export async function previewOf({ invite, campaign }: LiveInvite): Promise<TableInvitePreview> {
  const [by] = await db.select({ displayName: users.displayName, username: users.username }).from(users).where(eq(users.id, invite.createdBy));
  let constellation: string | null = null;
  if (campaign.constellationId) {
    const [c] = await db.select().from(constellations).where(eq(constellations.id, campaign.constellationId));
    // An invite-only constellation can keep its name off pages.
    if (c && (c.visibility !== "invite" || welcomeOf(c.welcome).preview)) constellation = c.name;
  }
  const [next] = await db
    .select({ at: campfireSessions.startsAt })
    .from(campfireSessions)
    .where(and(eq(campfireSessions.campaignId, campaign.id), eq(campfireSessions.before, false), sql`${campfireSessions.startsAt} > now()`))
    .orderBy(asc(campfireSessions.startsAt))
    .limit(1);
  return {
    campaignId: campaign.id,
    name: campaign.name,
    pitch: campaign.pitch,
    rules: rulesOf(campaign.settings as { rules?: unknown }),
    by,
    constellation,
    people: (await membersOf(campaign)).length,
    nextSession: next?.at?.toISOString() ?? null,
    hasBanner: !!campaign.bannerFileId,
  };
}

const removedFrom = async (campaignId: string, userId: string): Promise<boolean> => {
  const [m] = await db.select({ removedAt: campfireMembers.removedAt }).from(campfireMembers).where(and(eq(campfireMembers.campaignId, campaignId), eq(campfireMembers.userId, userId)));
  return !!m?.removedAt;
};

inviteRouter.get("/invites/:code", lookupLimiter, async (req, res) => {
  const user = me(res);
  if (await isRestricted(user.id)) return res.status(403).json(MANAGED_BY_FAMILY);
  const live = await liveInvite(String(req.params.code), user.id);
  if (!live || (live.invite.createdBy !== user.id && (await blockedEitherWay(live.invite.createdBy, user.id)))) return dead(res);
  const { campaign } = live;
  const inside = campaign.constellationId ? !!(await standingOf(campaign.constellationId, user.id)) : false;
  const [c] = campaign.constellationId ? await db.select({ visibility: constellations.visibility }).from(constellations).where(eq(constellations.id, campaign.constellationId)) : [];
  const [seat] = await db.select({ role: campfireMembers.role }).from(campfireMembers).where(and(eq(campfireMembers.campaignId, campaign.id), eq(campfireMembers.userId, user.id)));
  const body: TableInviteForMe = {
    ...(await previewOf(live)),
    already: !!seat && !!(await tableFor(campaign, user.id)),
    mine: live.invite.createdBy === user.id,
    inConstellation: inside,
    asks: !inside && c?.visibility === "approval",
  };
  res.set("Cache-Control", "no-store");
  res.json(body);
});

/** Counts a use, unless they'd used one already. False: someone else took the last seat. */
async function claim(invite: InviteRow, userId: string, status: "joined" | "asked"): Promise<boolean> {
  return db.transaction(async (tx) => {
    const fresh = await tx
      .insert(campfireInviteUses)
      .values({ campaignId: invite.campaignId, userId, inviteId: invite.id, status })
      .onConflictDoNothing()
      .returning({ userId: campfireInviteUses.userId });
    if (!fresh.length) {
      await tx.update(campfireInviteUses).set({ inviteId: invite.id, status }).where(and(eq(campfireInviteUses.campaignId, invite.campaignId), eq(campfireInviteUses.userId, userId)));
      return true;
    }
    const counted = await tx
      .update(campfireInvites)
      .set({ uses: sql`${campfireInvites.uses} + 1` })
      .where(and(eq(campfireInvites.id, invite.id), isNull(campfireInvites.revokedAt), lt(campfireInvites.uses, campfireInvites.maxUses)))
      .returning({ id: campfireInvites.id });
    if (!counted.length) throw new UsedUp();
    return true;
  }).catch((err) => {
    if (err instanceof UsedUp) return false;
    throw err;
  });
}
class UsedUp extends Error {}
/** Gives a claimed seat back (the join didn't go through after all). */
async function unclaim(invite: InviteRow, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const gone = await tx
      .delete(campfireInviteUses)
      .where(and(eq(campfireInviteUses.campaignId, invite.campaignId), eq(campfireInviteUses.userId, userId), eq(campfireInviteUses.inviteId, invite.id)))
      .returning({ userId: campfireInviteUses.userId });
    if (gone.length) await tx.update(campfireInvites).set({ uses: sql`greatest(${campfireInvites.uses} - 1, 0)` }).where(eq(campfireInvites.id, invite.id));
  });
}

/** They're in the campaign's place: a seat, and everyone hears about it. */
async function sitDown(invite: InviteRow, campaign: CampaignRow, user: { id: string; displayName: string }): Promise<{ hidden: boolean }> {
  await giveRole(invite, campaign, user.id);
  if (campaign.homeConversationId && campaign.constellationId && !(await seesNebulaChat(user.id, campaign.homeConversationId))) {
    // An optional nebula they'd otherwise have to pick first.
    const [n] = await db.select({ id: nebulas.id, optional: nebulas.optional }).from(nebulas).where(eq(nebulas.conversationId, campaign.homeConversationId));
    if (n?.optional) {
      await setNebulaShown(campaign.constellationId, user.id, n.id, true);
      await syncNebulaAccess(campaign.constellationId, { userIds: [user.id] });
      emitToUser(user.id, "constellations:changed", {}, true);
    }
  }
  await ensureMember(campaign.id, user.id);
  const t = await tableFor(campaign, user.id);
  if (!t) return { hidden: true };
  forgetAudience(campaign.id);
  const members = await membersOf(campaign);
  await broadcast(campaign, "campfire:members", () => ({ members }));
  const gms = (await recordedGms(campaign)).filter((id) => id !== user.id);
  const running: string[] = [];
  for (const id of gms) if ((await tableFor(campaign, id))?.gm) running.push(id);
  // Not numbered as one of the table's events: it's for wherever the game master is.
  for (const id of running) emitToCampfire(id, "campfire:joined", { campaignId: campaign.id, seq: currentSeq(campaign.id, id), name: campaign.name, who: user.displayName });
  const conversationId = campaign.homeConversationId ?? campaign.conversationId;
  if (conversationId && running.length) {
    inBackground(
      notifyCampaignNews(running, {
        campaignName: campaign.name,
        text: `${user.displayName} joined your campaign`,
        conversationId,
        nebula: !!campaign.constellationId,
        constellationId: campaign.constellationId,
      }),
    );
  }
  return { hidden: false };
}

inviteRouter.post("/invites/:code/join", joinLimiter, async (req, res) => {
  const user = me(res);
  if (await isRestricted(user.id)) return res.status(403).json(MANAGED_BY_FAMILY);
  const live = await liveInvite(String(req.params.code), user.id);
  if (!live) return dead(res);
  const { invite, campaign, membersOnly } = live;
  const answer = async (status: TableInviteJoined["status"], hidden = false) =>
    res.json({ status, campaignId: campaign.id, campaign: campaign.name, place: status === "asked" ? null : await placeOfCampaign(campaign), hidden } satisfies TableInviteJoined);
  if (invite.createdBy === user.id) return answer("already");
  if (await blockedEitherWay(invite.createdBy, user.id)) return dead(res);
  if (await removedFrom(campaign.id, user.id)) return bad(res, "The game master took you off this table. Ask them to let you back in.", 403, "removed");
  if (await deletionPending(user.id)) return bad(res, "Your account is set to be deleted.", 403);
  const [seat] = await db.select({ role: campfireMembers.role }).from(campfireMembers).where(and(eq(campfireMembers.campaignId, campaign.id), eq(campfireMembers.userId, user.id)));
  if (seat && (await tableFor(campaign, user.id))) return answer("already");

  if (campaign.constellationId) {
    const inside = await standingOf(campaign.constellationId, user.id);
    if (!inside) {
      if (membersOnly) return bad(res, "This invite only works for people who are already in the constellation.", 403, "members_only");
      const why = await whyCantJoin(campaign.constellationId, user.id);
      if (why) return bad(res, why.message, why.status, why.error);
      const [c] = await db.select({ visibility: constellations.visibility }).from(constellations).where(eq(constellations.id, campaign.constellationId));
      if (c?.visibility === "approval") {
        // It asks first: their request goes to whoever lets people in, and the seat is saved.
        if (!(await claim(invite, user.id, "asked"))) return dead(res);
        await db
          .insert(constellationJoinRequests)
          .values({ constellationId: campaign.constellationId, userId: user.id, note: `Invited to play ${campaign.name}` })
          .onConflictDoNothing();
        await constellationChanged(campaign.constellationId);
        return answer("asked");
      }
      if (!(await claim(invite, user.id, "joined"))) return dead(res);
      const joined = await joinConstellation(campaign.constellationId, user.id).catch(async (err) => {
        await unclaim(invite, user.id);
        throw err;
      });
      if (!joined.ok) {
        await unclaim(invite, user.id);
        return bad(res, joined.message, joined.status, joined.error);
      }
    } else if (!(await claim(invite, user.id, "joined"))) return dead(res);
  } else {
    if (await lockedDown(user.id)) return bad(res, LOCKDOWN_MESSAGE.message, 403, LOCKDOWN_MESSAGE.error);
    const chatId = campaign.conversationId!;
    const members = (await db.select({ userId: conversationMembers.userId }).from(conversationMembers).where(eq(conversationMembers.conversationId, chatId))).map((m) => m.userId);
    if (!members.includes(user.id)) {
      if (await groupBreaksRestriction([...members, user.id])) return bad(res, RESTRICTED_GROUP, 403, "restricted");
      if (!(await claim(invite, user.id, "joined"))) return dead(res);
      const added = await addGroupMembers(chatId, invite.createdBy, [user.id]);
      if (!added) {
        await unclaim(invite, user.id);
        return bad(res, groupFull(), 409, "group_full");
      }
      if (added.fresh.length) await announce(added.row, added.memberIds);
    } else if (!(await claim(invite, user.id, "joined"))) return dead(res);
  }
  const { hidden } = await sitDown(invite, campaign, user);
  return answer("joined", hidden);
});

/** Seats saved while a constellation was deciding: once they're in, they sit down (with the link's role). */
export async function settleSeats(userId: string): Promise<void> {
  const asked = await db.select().from(campfireInviteUses).where(and(eq(campfireInviteUses.userId, userId), eq(campfireInviteUses.status, "asked")));
  for (const a of asked) {
    const campaign = await campaignRow(a.campaignId);
    const [invite] = await db.select().from(campfireInvites).where(eq(campfireInvites.id, a.inviteId));
    if (!campaign?.constellationId || !invite) continue;
    const at = and(eq(campfireInviteUses.campaignId, a.campaignId), eq(campfireInviteUses.userId, userId));
    if (await standingOf(campaign.constellationId, userId)) {
      // Only one request does it (two devices opening Campfire together).
      const mine = await db.update(campfireInviteUses).set({ status: "joined" }).where(and(at, eq(campfireInviteUses.status, "asked"))).returning({ userId: campfireInviteUses.userId });
      const [u] = await db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.id, userId));
      if (mine.length && u && !(await removedFrom(campaign.id, userId))) await sitDown(invite, campaign, u);
      continue;
    }
    // Turned down (or they took it back): the seat isn't saved any more.
    const [still] = await db
      .select({ userId: constellationJoinRequests.userId })
      .from(constellationJoinRequests)
      .where(and(eq(constellationJoinRequests.constellationId, campaign.constellationId), eq(constellationJoinRequests.userId, userId)));
    if (!still) await unclaim(invite, userId);
  }
}
