import { Router } from "express";
import { z } from "zod";
import { and, asc, count, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  CAMPFIRE_LIMITS,
  DEFAULT_CAMPAIGN_SETTINGS,
  GROUP_NAME_MAX,
  isRulesSet,
  normalizeProgress,
  type CampaignPlace,
  type CampfirePlaces,
  type MyCampaign,
  type MyCampaigns,
} from "@glofly/shared";
import { db } from "../db";
import {
  campfireCampaigns,
  campfireInviteUses,
  campfireMembers,
  campfireRsvps,
  campfireSessions,
  constellationMembers,
  constellations,
  conversationMembers,
  conversations,
  nebulas,
  users,
} from "../db/schema";
import { can, frozen, standingOf } from "../constellations/perms";
import { visibleNebulaIds } from "../constellations/access";
import { deletionPending, isRestricted, MANAGED_BY_FAMILY } from "../friends/rules";
import { lockedDown, LOCKDOWN_MESSAGE } from "../admin/lockdown";
import { announce, postEvent } from "../messages/routes";
import { bad, cleanText, firstIssue, limiter, me } from "./http";
import { campaignOut } from "./view";
import { tableFor, type CampaignRow } from "./perms";
import { membersOf } from "./state";
import { myCharacterIn } from "./routes";
import { settleSeats } from "./invites";

// Campfire on its own: every campaign I run or play in, wherever it lives, and starting one
// without a constellation. "Just my party" is a group chat made with the campaign, so chats, calls,
// permissions and saving all work the way they do for any group.
//
//   GET    /campfire/mine
//   GET    /campfire/places                    constellations (and voice nebulas) I can run games in
//   POST   /campfire/parties                   { name, rules? }  a campaign with its own group

export const mineRouter = Router();

const mineLimiter = limiter("campfire:mine", 90, 60 * 1000, "Slow down a little and try again.");
const partyLimiter = limiter("campfire:party", 10, 60 * 60 * 1000, "That's a lot of new campaigns. Try again later.");
const MINE_MAX = 60;

/** Where a campaign lives, by name (null: it's gone). */
export async function placeOfCampaign(c: CampaignRow): Promise<CampaignPlace | null> {
  if (c.homeConversationId) {
    const [n] = await db
      .select({ nebulaId: nebulas.id, nebulaName: nebulas.name, constellationId: constellations.id, name: constellations.name })
      .from(nebulas)
      .innerJoin(constellations, eq(constellations.id, nebulas.constellationId))
      .where(eq(nebulas.conversationId, c.homeConversationId));
    return n ? { kind: "nebula", conversationId: c.homeConversationId, ...n } : null;
  }
  if (!c.conversationId) return null;
  const [g] = await db.select({ name: conversations.name }).from(conversations).where(eq(conversations.id, c.conversationId));
  return g ? { kind: "chat", name: g.name?.trim() || "Group", conversationId: c.conversationId, constellationId: null, nebulaId: null, nebulaName: null } : null;
}

/** The next planned session, and who's coming. */
async function nextSessionOf(campaignId: string, userId: string): Promise<MyCampaign["nextSession"]> {
  // One that started in the last 3 hours is still "next" (people join late).
  const [s] = await db
    .select()
    .from(campfireSessions)
    .where(and(eq(campfireSessions.campaignId, campaignId), eq(campfireSessions.before, false), gte(campfireSessions.startsAt, new Date(Date.now() - 3 * 60 * 60 * 1000))))
    .orderBy(asc(campfireSessions.startsAt))
    .limit(1);
  if (!s?.startsAt) return null;
  const answers = await db.select({ userId: campfireRsvps.userId, answer: campfireRsvps.answer }).from(campfireRsvps).where(eq(campfireRsvps.sessionId, s.id));
  const mine = answers.find((a) => a.userId === userId)?.answer;
  return {
    id: s.id,
    number: s.number,
    title: s.title,
    startsAt: s.startsAt.toISOString(),
    yes: answers.filter((a) => a.answer === "yes").length,
    maybe: answers.filter((a) => a.answer === "maybe").length,
    myAnswer: mine === "yes" || mine === "maybe" || mine === "no" ? mine : null,
  };
}

mineRouter.get("/mine", mineLimiter, async (_req, res) => {
  const myId = me(res).id;
  // Let into a constellation since asking: the saved seat becomes a real one.
  await settleSeats(myId);
  const seats = db
    .select({ id: campfireMembers.campaignId })
    .from(campfireMembers)
    .where(and(eq(campfireMembers.userId, myId), isNull(campfireMembers.removedAt)));
  const rows = await db
    .select()
    .from(campfireCampaigns)
    .where(and(isNull(campfireCampaigns.deletedAt), or(inArray(campfireCampaigns.id, seats), eq(campfireCampaigns.createdBy, myId))))
    .orderBy(desc(campfireCampaigns.updatedAt))
    .limit(MINE_MAX);
  const campaigns: MyCampaign[] = [];
  for (const row of rows) {
    const t = await tableFor(row, myId);
    const place = t ? await placeOfCampaign(row) : null;
    if (!t || !place) continue;
    const { settings: _s, createdAt: _c, live: _l, ...summary } = campaignOut(row, t);
    const people = await membersOf(row);
    const [{ n }] = await db
      .select({ n: count() })
      .from(campfireSessions)
      .where(and(eq(campfireSessions.campaignId, row.id), eq(campfireSessions.before, false), sql`(${campfireSessions.startsAt} < now() or ${campfireSessions.recapPostedAt} is not null)`));
    campaigns.push({
      ...summary,
      myCharacter: await myCharacterIn(row.id, myId),
      place,
      pitch: row.pitch,
      bannerFileId: row.bannerFileId,
      sessionsPlayed: n + normalizeProgress(row.progress).sessionsBefore,
      nextSession: await nextSessionOf(row.id, myId),
      people: people.flatMap((p) => (p.user ? [p.user] : [])).slice(0, 5),
      peopleCount: people.length,
    });
  }
  const waiting = await db
    .select({ campaignId: campfireCampaigns.id, name: campfireCampaigns.name, placeName: constellations.name })
    .from(campfireInviteUses)
    .innerJoin(campfireCampaigns, eq(campfireCampaigns.id, campfireInviteUses.campaignId))
    .innerJoin(constellations, eq(constellations.id, campfireCampaigns.constellationId))
    .where(and(eq(campfireInviteUses.userId, myId), eq(campfireInviteUses.status, "asked"), isNull(campfireCampaigns.deletedAt)));
  res.set("Cache-Control", "no-store");
  res.json({ campaigns, waiting } satisfies MyCampaigns);
});

mineRouter.get("/places", mineLimiter, async (_req, res) => {
  const myId = me(res).id;
  const out: CampfirePlaces = { constellations: [] };
  if (await isRestricted(myId)) return res.json(out);
  const mine = await db
    .select({ id: constellations.id, name: constellations.name })
    .from(constellationMembers)
    .innerJoin(constellations, eq(constellations.id, constellationMembers.constellationId))
    .where(and(eq(constellationMembers.userId, myId), isNull(constellations.takenDownAt)))
    .orderBy(asc(constellations.name));
  for (const c of mine) {
    const s = await standingOf(c.id, myId);
    if (!s || !can(s, "runGames") || s.timedOutUntil || (await frozen(c.id))) continue;
    const seen = await visibleNebulaIds(c.id, myId);
    const rooms = await db
      .select({ nebulaId: nebulas.id, name: nebulas.name, conversationId: nebulas.conversationId })
      .from(nebulas)
      .where(and(eq(nebulas.constellationId, c.id), eq(nebulas.kind, "voice")))
      .orderBy(asc(nebulas.position));
    const list = [];
    for (const r of rooms) {
      if (!seen.has(r.nebulaId)) continue;
      const n = await db.$count(campfireCampaigns, and(eq(campfireCampaigns.homeConversationId, r.conversationId), isNull(campfireCampaigns.deletedAt)));
      list.push({ ...r, full: n >= CAMPFIRE_LIMITS.campaignsPerHome });
    }
    out.constellations.push({ ...c, nebulas: list });
  }
  res.json(out);
});

mineRouter.post("/parties", partyLimiter, async (req, res) => {
  const myId = me(res).id;
  const parsed = z.object({ name: cleanText(CAMPFIRE_LIMITS.campaignName, "The name"), rules: z.string().optional() }).safeParse(req.body);
  if (!parsed.success) return bad(res, firstIssue(parsed.error));
  if (await isRestricted(myId)) return res.status(403).json(MANAGED_BY_FAMILY);
  if (await lockedDown(myId)) return bad(res, LOCKDOWN_MESSAGE.message, 403, LOCKDOWN_MESSAGE.error);
  if (await deletionPending(myId)) return bad(res, "Your account is being deleted, so you can't change anything here.", 403);
  const { name, rules } = parsed.data;
  const groupName = name.slice(0, GROUP_NAME_MAX).trim();
  const { row, line } = await db.transaction(async (tx) => {
    const [group] = await tx.insert(conversations).values({ kind: "group", name: groupName, createdBy: myId }).returning({ id: conversations.id });
    await tx.insert(conversationMembers).values({ conversationId: group.id, userId: myId, joinedAt: new Date() });
    const line = await postEvent(tx, group.id, myId, { type: "created", name: groupName });
    const [row] = await tx
      .insert(campfireCampaigns)
      .values({ name, conversationId: group.id, createdBy: myId, settings: { ...DEFAULT_CAMPAIGN_SETTINGS, ...(isRulesSet(rules) ? { rules } : {}) } })
      .returning();
    await tx.insert(campfireMembers).values({ campaignId: row.id, userId: myId, role: "gm" });
    return { row, line };
  });
  await announce(line, [myId]);
  res.status(201).json(campaignOut(row, { role: "gm" }));
});
