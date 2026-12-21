import { sql } from "drizzle-orm";
import { db } from "../db";
import { geoReady } from "../geo";
import { TIME_ZONE } from "../timeZone";
import { DEMO_IDS, daysBetween, onPlatform, type Range } from "./insightsRange";

// 1.0.2 Control → Insights, the new sections: where people come from, where they are, time in
// Glofly, Demo, deeper feature stats (Campfire, Watch Together, the busiest nebulas) and
// reliability by app version; and the detail lists behind a tapped number. Read-only. Demo
// accounts never count (except in the Demo section, which is about them). Family (restricted)
// accounts count in totals but never appear by name next to a place.

const rows = async <T>(q: ReturnType<typeof sql>): Promise<T[]> => (await db.execute(q)).rows as T[];
const one = async <T>(q: ReturnType<typeof sql>): Promise<T> => (await rows<T>(q))[0];
const realUsers = sql`not u.bot and u.demo is null`;

// ───────────── Where new people come from ─────────────

async function sourceCounts(since: Date, until: Date, r: Range) {
  return rows<{ source: string; people: number }>(sql`
    select coalesce(u.signup_source, 'unknown') as source, count(*)::int as people
    from users u where u.created_at >= ${since} and u.created_at < ${until} and ${realUsers}
      and ${r.platform ? sql`u.signup_platform = ${r.platform}` : sql`true`}
    group by 1`);
}

export async function sourceInsights(r: Range) {
  const [now, before, apps] = await Promise.all([
    sourceCounts(r.since, r.until, r),
    sourceCounts(r.prevSince, r.prevUntil, r),
    rows<{ platform: string; people: number }>(sql`
      select coalesce(u.signup_platform, 'unknown') as platform, count(*)::int as people
      from users u where u.created_at >= ${r.since} and u.created_at < ${r.until} and ${realUsers}
      group by 1`),
  ]);
  const prev = new Map(before.map((s) => [s.source, s.people]));
  const order = ["invite", "direct", "demo", "oauth", "unknown"];
  return {
    total: now.reduce((n, s) => n + s.people, 0),
    prevTotal: before.reduce((n, s) => n + s.people, 0),
    sources: order
      .map((source) => ({ source, people: now.find((s) => s.source === source)?.people ?? 0, prevPeople: prev.get(source) ?? 0 }))
      .filter((s) => s.people || s.prevPeople),
    apps: apps.sort((a, b) => b.people - a.people),
  };
}

// ───────────── Where people are ─────────────

export async function placeInsights(r: Range) {
  const days = sql`a.day between ${r.from}::date and ${r.to}::date and a.user_id not in ${DEMO_IDS} and ${onPlatform(r, sql`a.platform`)}`;
  const [countries, regions, known, signups] = await Promise.all([
    // Each person once, in the country they were in most recently in the range.
    rows<{ country: string; people: number }>(sql`
      select country, count(*)::int as people from (
        select distinct on (a.user_id) a.user_id, a.country from active_days a
        where ${days} and a.country is not null order by a.user_id, a.day desc) latest
      group by country order by people desc, country limit 40`),
    rows<{ country: string; region: string; people: number }>(sql`
      select country, region, count(*)::int as people from (
        select distinct on (a.user_id) a.user_id, a.country, a.region from active_days a
        where ${days} and a.country is not null and a.region is not null order by a.user_id, a.day desc) latest
      group by country, region order by people desc, country, region limit 20`),
    one<{ located: number; people: number }>(sql`
      select count(distinct a.user_id) filter (where a.country is not null)::int as located,
        count(distinct a.user_id)::int as people from active_days a where ${days}`),
    rows<{ country: string; people: number }>(sql`
      select u.signup_country as country, count(*)::int as people from users u
      where u.created_at >= ${r.since} and u.created_at < ${r.until} and ${realUsers} and u.signup_country is not null
        and ${r.platform ? sql`u.signup_platform = ${r.platform}` : sql`true`}
      group by 1 order by people desc limit 20`),
  ]);
  return {
    // false: the location database isn't loaded on the server (yet), so nothing new gets a place
    ready: geoReady(),
    people: known.people,
    located: known.located,
    countries,
    regions,
    signups,
    credit: { text: "IP Geolocation by DB-IP", url: "https://db-ip.com" },
  };
}

// ───────────── Time in Glofly ─────────────

export async function timeInsights(r: Range) {
  const where = sql`g.day between ${r.from}::date and ${r.to}::date and g.user_id not in ${DEMO_IDS} and ${onPlatform(r, sql`g.platform`)}`;
  const [overall, byApp, perDay, prev, since] = await Promise.all([
    // Per person per day (all their apps together): the typical day.
    one<{ person_days: number; people: number; avg_sec: number; median_sec: number; avg_sessions: number; total_sec: number }>(sql`
      with d as (select user_id, day, sum(seconds)::int as s, sum(sessions)::int as n from app_usage g where ${where} group by user_id, day)
      select count(*)::int as person_days, count(distinct user_id)::int as people,
        coalesce(avg(s), 0)::float as avg_sec,
        coalesce(percentile_cont(0.5) within group (order by s), 0)::float as median_sec,
        coalesce(avg(n), 0)::float as avg_sessions, coalesce(sum(s), 0)::float as total_sec from d`),
    rows<{ platform: string; people: number; avg_sec: number; avg_sessions: number }>(sql`
      select g.platform, count(distinct g.user_id)::int as people, coalesce(avg(g.seconds), 0)::float as avg_sec,
        coalesce(avg(g.sessions), 0)::float as avg_sessions
      from app_usage g where ${where} group by g.platform order by people desc`),
    rows<{ day: string; people: number; avg_sec: number }>(sql`
      with d as (select user_id, day, sum(seconds)::int as s from app_usage g where ${where} group by user_id, day)
      select to_char(day, 'YYYY-MM-DD') as day, count(*)::int as people, coalesce(avg(s), 0)::float as avg_sec from d group by day`),
    one<{ avg_sec: number }>(sql`
      with d as (select user_id, day, sum(seconds)::int as s from app_usage g
        where g.day between (${r.from}::date - ${r.days}::int) and (${r.from}::date - 1)
          and g.user_id not in ${DEMO_IDS} and ${onPlatform(r, sql`g.platform`)} group by user_id, day)
      select coalesce(avg(s), 0)::float as avg_sec from d`),
    one<{ day: string | null }>(sql`select to_char(min(day), 'YYYY-MM-DD') as day from app_usage`),
  ]);
  const byDay = new Map(perDay.map((d) => [d.day, d]));
  const min = (sec: number) => Math.round((sec / 60) * 10) / 10;
  return {
    people: overall.people,
    avgMinutesPerDay: min(overall.avg_sec),
    medianMinutesPerDay: min(overall.median_sec),
    prevAvgMinutesPerDay: min(prev.avg_sec),
    opensPerDay: Math.round(overall.avg_sessions * 10) / 10,
    totalHours: Math.round(overall.total_sec / 360) / 10,
    byApp: byApp.map((a) => ({ platform: a.platform, people: a.people, avgMinutesPerDay: min(a.avg_sec), opensPerDay: Math.round(a.avg_sessions * 10) / 10 })),
    daily: daysBetween(r.from, r.to).map((day) => {
      const d = byDay.get(day);
      return { day, people: d?.people ?? 0, avgMinutes: d ? min(d.avg_sec) : 0 };
    }),
    // Time in Glofly started being counted on this day (1.0.2)
    countingSince: since.day,
  };
}

// ───────────── Demo ─────────────

export async function demoInsights(r: Range) {
  const where = sql`v.started_at >= ${r.since} and v.started_at < ${r.until} and ${onPlatform(r, sql`v.platform`)}`;
  const [totals, prev, sources, milestones, perDay, recent, places] = await Promise.all([
    one<{ started: number; avg_sec: number; median_sec: number; stayed: number; sam: number; converted: number }>(sql`
      select count(*)::int as started, coalesce(avg(active_seconds), 0)::float as avg_sec,
        coalesce(percentile_cont(0.5) within group (order by active_seconds), 0)::float as median_sec,
        count(*) filter (where active_seconds >= 120)::int as stayed,
        count(*) filter (where sam_joined_at is not null)::int as sam,
        count(*) filter (where converted_at is not null)::int as converted
      from demo_visits v where ${where}`),
    one<{ started: number }>(sql`
      select count(*)::int as started from demo_visits v
      where v.started_at >= ${r.prevSince} and v.started_at < ${r.prevUntil} and ${onPlatform(r, sql`v.platform`)}`),
    rows<{ source: string; demos: number; avg_sec: number; converted: number }>(sql`
      select coalesce(v.source, v.referrer, 'direct') as source, count(*)::int as demos,
        coalesce(avg(v.active_seconds), 0)::float as avg_sec, count(*) filter (where v.converted_at is not null)::int as converted
      from demo_visits v where ${where} group by 1 order by demos desc limit 12`),
    rows<{ milestone: string; demos: number }>(sql`
      select m as milestone, count(*)::int as demos from demo_visits v, unnest(v.milestones) m where ${where} group by m`),
    rows<{ day: string; demos: number }>(sql`
      select to_char((v.started_at at time zone ${TIME_ZONE})::date, 'YYYY-MM-DD') as day, count(*)::int as demos
      from demo_visits v where ${where} group by 1`),
    rows<{
      id: string;
      started_at: string;
      source: string | null;
      referrer: string | null;
      platform: string | null;
      country: string | null;
      region: string | null;
      active_seconds: number;
      milestones: string[];
      sam: boolean;
      converted: boolean;
    }>(sql`
      select v.id, v.started_at, v.source, v.referrer, v.platform, v.country, v.region, v.active_seconds, v.milestones,
        v.sam_joined_at is not null as sam, v.converted_at is not null as converted
      from demo_visits v where ${where} order by v.started_at desc limit 25`),
    rows<{ country: string; demos: number }>(sql`
      select v.country, count(*)::int as demos from demo_visits v where ${where} and v.country is not null
      group by 1 order by demos desc limit 10`),
  ]);
  const byDay = new Map(perDay.map((d) => [d.day, d.demos]));
  const min = (sec: number) => Math.round((sec / 60) * 10) / 10;
  return {
    started: totals.started,
    prevStarted: prev.started,
    avgMinutes: min(totals.avg_sec),
    medianMinutes: min(totals.median_sec),
    stayedTwoMinutes: totals.stayed,
    samJoined: totals.sam,
    madeAccounts: totals.converted,
    sources: sources.map((s) => ({ source: s.source, demos: s.demos, avgMinutes: min(s.avg_sec), madeAccounts: s.converted })),
    tried: milestones.sort((a, b) => b.demos - a.demos),
    daily: daysBetween(r.from, r.to).map((day) => ({ day, demos: byDay.get(day) ?? 0 })),
    countries: places,
    recent: recent.map((v) => ({
      id: v.id,
      startedAt: new Date(v.started_at).toISOString(),
      source: v.source ?? v.referrer ?? null,
      platform: v.platform,
      place: v.country ? [v.region, v.country].filter(Boolean).join(", ") : null,
      minutes: min(v.active_seconds),
      tried: v.milestones,
      samJoined: v.sam,
      madeAccount: v.converted,
    })),
  };
}

// ───────────── Deeper: Campfire, Watch Together, busiest nebulas ─────────────

async function campfireCounts(since: Date, until: Date) {
  return one<{ tables: number; made: number; rolls: number; players: number; initiative: number; sessions: number }>(sql`
    select
      (select count(distinct r.campaign_id)::int from campfire_rolls r where r.created_at >= ${since} and r.created_at < ${until}
         and (r.user_id is null or r.user_id not in ${DEMO_IDS})) as tables,
      (select count(*)::int from campfire_campaigns c where c.created_at >= ${since} and c.created_at < ${until}
         and (c.created_by is null or c.created_by not in ${DEMO_IDS})) as made,
      (select count(*)::int from campfire_rolls r where r.created_at >= ${since} and r.created_at < ${until}
         and (r.user_id is null or r.user_id not in ${DEMO_IDS})) as rolls,
      (select count(distinct r.user_id)::int from campfire_rolls r where r.created_at >= ${since} and r.created_at < ${until}
         and r.user_id not in ${DEMO_IDS}) as players,
      (select count(*)::int from campfire_rolls r where r.created_at >= ${since} and r.created_at < ${until}
         and lower(coalesce(r.label, '')) like '%initiative%' and (r.user_id is null or r.user_id not in ${DEMO_IDS})) as initiative,
      (select count(*)::int from campfire_sessions s where s.starts_at >= ${since} and s.starts_at < ${until}) as sessions`);
}

async function watchCounts(since: Date, until: Date) {
  // From each "started watching" until the call ended (or the next video), at most 3 hours each.
  return one<{ videos: number; people: number; minutes: number }>(sql`
    select count(*)::int as videos, count(distinct m.sender_id)::int as people,
      coalesce(sum(least(extract(epoch from coalesce(
        (select min(n.created_at) from messages n where n.conversation_id = m.conversation_id and n.created_at > m.created_at and n.event->>'type' = 'watch'),
        (select c.ended_at from calls c where c.conversation_id = m.conversation_id and c.created_at <= m.created_at order by c.created_at desc limit 1),
        now()) - m.created_at), 3 * 3600)) / 60, 0)::float as minutes
    from messages m where m.created_at >= ${since} and m.created_at < ${until} and m.event->>'type' = 'watch'
      and m.sender_id not in ${DEMO_IDS}`);
}

export async function depthInsights(r: Range) {
  const [campfire, campfirePrev, watch, watchPrev, nebulas] = await Promise.all([
    campfireCounts(r.since, r.until),
    campfireCounts(r.prevSince, r.prevUntil),
    watchCounts(r.since, r.until),
    watchCounts(r.prevSince, r.prevUntil),
    rows<{ nebula_id: string; conversation_id: string; nebula: string; constellation: string; messages: number; people: number; prev_messages: number }>(sql`
      with m as (
        select m.conversation_id, m.sender_id, m.created_at from messages m
        where m.created_at >= ${r.prevSince} and m.created_at < ${r.until} and m.event is null and m.sender_id not in ${DEMO_IDS}
      )
      select n.id as nebula_id, n.conversation_id, n.name as nebula, c.name as constellation,
        count(*) filter (where m.created_at >= ${r.since})::int as messages,
        count(distinct m.sender_id) filter (where m.created_at >= ${r.since})::int as people,
        count(*) filter (where m.created_at < ${r.since})::int as prev_messages
      from m join nebulas n on n.conversation_id = m.conversation_id join constellations c on c.id = n.constellation_id
      group by n.id, n.conversation_id, n.name, c.name
      having count(*) filter (where m.created_at >= ${r.since}) > 0
      order by messages desc limit 10`),
  ]);
  return {
    campfire: { ...campfire, prev: campfirePrev },
    watch: { videos: watch.videos, people: watch.people, minutes: Math.round(watch.minutes), prevMinutes: Math.round(watchPrev.minutes), prevVideos: watchPrev.videos },
    nebulas: nebulas.map((n) => ({
      id: n.nebula_id,
      conversationId: n.conversation_id,
      name: n.nebula,
      constellation: n.constellation,
      messages: n.messages,
      people: n.people,
      prevMessages: n.prev_messages,
    })),
  };
}

// ───────────── Reliability by app version ─────────────

export async function reliabilityInsights(r: Range) {
  const [versions, sends, calls] = await Promise.all([
    // Each app version seen in the range: the people on it, and the problems reported from it.
    rows<{ app: string; version: string; people: number; problems: number; reports: number; crashes: number; affected: number }>(sql`
      with on_version as (
        select coalesce(s.platform, 'desktop') as app, s.app_version as version, count(distinct s.user_id)::int as people
        from sessions s where s.last_used_at >= ${r.since} and s.app_version is not null and s.user_id not in ${DEMO_IDS}
          and ${onPlatform(r, sql`coalesce(s.platform, 'desktop')`)}
        group by 1, 2
      ), problems as (
        select e.app, e.app_version as version, count(*)::int as problems, sum(e.count)::int as reports,
          coalesce(sum(e.count) filter (where e."where" like '%(crash)%' or e."where" in ('window', 'render')), 0)::int as crashes,
          coalesce(max(cardinality(e.user_ids)), 0)::int as affected
        from app_errors e where e.last_at >= ${r.since} and e.first_at < ${r.until} and e.app_version is not null
          and e.app not in ('server', 'control') and ${onPlatform(r, sql`e.app`)}
        group by 1, 2
      )
      select coalesce(v.app, p.app) as app, coalesce(v.version, p.version) as version, coalesce(v.people, 0) as people,
        coalesce(p.problems, 0) as problems, coalesce(p.reports, 0) as reports, coalesce(p.crashes, 0) as crashes,
        coalesce(p.affected, 0) as affected
      from on_version v full join problems p on p.app = v.app and p.version = v.version
      order by 1, string_to_array(regexp_replace(coalesce(v.version, p.version), '[^0-9.]', '', 'g'), '.')::int[] desc nulls last
      limit 40`),
    one<{ reports: number; people: number }>(sql`
      select coalesce(sum(e.count), 0)::int as reports, coalesce(sum(cardinality(e.user_ids)), 0)::int as people from app_errors e
      where e."where" = 'send' and e.last_at >= ${r.since} and e.first_at < ${r.until} and ${onPlatform(r, sql`e.app`)}`),
    one<{ started: number; connected: number; problems: number }>(sql`
      select
        (select count(*)::int from calls c where c.created_at >= ${r.since} and c.created_at < ${r.until} and c.caller_id not in ${DEMO_IDS}) as started,
        (select count(*)::int from calls c where c.created_at >= ${r.since} and c.created_at < ${r.until} and c.answered_at is not null
           and c.caller_id not in ${DEMO_IDS}) as connected,
        (select coalesce(sum(e.count), 0)::int from app_errors e where (e."where" = 'call' or e.message like 'Call:%')
           and e.last_at >= ${r.since} and e.first_at < ${r.until} and ${onPlatform(r, sql`e.app`)}) as problems`),
  ]);
  const messages = await one<{ n: number }>(sql`
    select count(*)::int as n from messages m where m.created_at >= ${r.since} and m.created_at < ${r.until}
      and m.event is null and m.sender_id not in ${DEMO_IDS}`);
  return {
    // reports count every time a problem happened (since it was first seen); problems are distinct ones
    versions,
    sends: { failed: sends.reports, people: sends.people, sent: messages.n },
    calls,
  };
}

export async function moreInsights(r: Range) {
  const [sources, places, time, demos, depth, reliability] = await Promise.all([
    sourceInsights(r),
    placeInsights(r),
    timeInsights(r),
    demoInsights(r),
    depthInsights(r),
    reliabilityInsights(r),
  ]);
  return { sources, places, time, demos, depth, reliability };
}

// ───────────── What's behind a number ─────────────

export type DetailRow = {
  /** An account to open in Accounts (null: not a person, or a family account next to a place) */
  userId: string | null;
  title: string;
  sub: string | null;
  at: string | null;
  value: string | null;
};
export type Detail = { title: string; rows: DetailRow[]; note: string | null };

type PersonRow = { id: string; username: string; display_name: string; restricted: boolean; at: string | null; value: string | null };

const LIMIT = 200;
const person = (p: PersonRow, value: string | null = p.value): DetailRow => ({
  userId: p.id,
  title: p.display_name,
  sub: `@${p.username}`,
  at: p.at ? new Date(p.at).toISOString() : null,
  value,
});

const SOURCE_SQL: Record<string, ReturnType<typeof sql>> = {
  invite: sql`u.signup_source = 'invite'`,
  direct: sql`u.signup_source = 'direct'`,
  demo: sql`u.signup_source = 'demo'`,
  oauth: sql`u.signup_source = 'oauth'`,
  unknown: sql`u.signup_source is null`,
};

const FUNNEL_SQL: Record<string, ReturnType<typeof sql>> = {
  signed_up: sql`true`,
  verified: sql`u.email_verified_at is not null`,
  friend: sql`exists (select 1 from friendships f where f.status = 'accepted' and (f.user_low = u.id or f.user_high = u.id))`,
  messaged: sql`exists (select 1 from messages m where m.sender_id = u.id and m.event is null)`,
  called: sql`exists (select 1 from call_participants p where p.user_id = u.id and p.joined_at is not null)`,
  came_back: sql`(select count(*) from active_days a where a.user_id = u.id) >= 2`,
};

/** Who's behind a number on the Insights page. */
export async function insightDetail(r: Range, what: string, key: string | null): Promise<Detail | null> {
  const inRange = sql`u.created_at >= ${r.since} and u.created_at < ${r.until} and ${realUsers}
    and ${r.platform ? sql`u.signup_platform = ${r.platform}` : sql`true`}`;
  switch (what) {
    case "active": {
      // key: a day ("2026-12-01") or null for the whole range
      const day = key && /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : null;
      const list = await rows<PersonRow>(sql`
        select u.id, u.username, u.display_name, u.restricted, max(a.day)::text as at, string_agg(distinct a.platform, ', ') as value
        from active_days a join users u on u.id = a.user_id
        where ${day ? sql`a.day = ${day}::date` : sql`a.day between ${r.from}::date and ${r.to}::date`}
          and ${realUsers} and ${onPlatform(r, sql`a.platform`)}
        group by u.id order by max(a.day) desc, u.display_name limit ${LIMIT}`);
      return { title: day ? `People who used Glofly on ${day}` : "People who used Glofly", rows: list.map((p) => person(p)), note: null };
    }
    case "signups": {
      const cond = key && SOURCE_SQL[key] ? SOURCE_SQL[key] : sql`true`;
      const list = await rows<PersonRow>(sql`
        select u.id, u.username, u.display_name, u.restricted, u.created_at as at,
          concat_ws(' · ', u.signup_source, u.signup_platform) as value
        from users u where ${inRange} and ${cond} order by u.created_at desc limit ${LIMIT}`);
      return { title: key ? `New accounts · ${key}` : "New accounts", rows: list.map((p) => person(p)), note: null };
    }
    case "funnel": {
      const cond = key && FUNNEL_SQL[key] ? FUNNEL_SQL[key] : null;
      if (!cond) return null;
      const list = await rows<PersonRow>(sql`
        select u.id, u.username, u.display_name, u.restricted, u.created_at as at, null as value
        from users u where ${inRange} and ${cond} order by u.created_at desc limit ${LIMIT}`);
      return { title: "New people at this step", rows: list.map((p) => person(p)), note: null };
    }
    case "country": {
      if (!key || !/^[A-Z]{2}$/.test(key)) return null;
      const list = await rows<PersonRow & { region: string | null }>(sql`
        select u.id, u.username, u.display_name, u.restricted, latest.day::text as at, latest.region as value, latest.region
        from (select distinct on (a.user_id) a.user_id, a.country, a.region, a.day from active_days a
              where a.day between ${r.from}::date and ${r.to}::date and ${onPlatform(r, sql`a.platform`)}
              order by a.user_id, a.day desc) latest
        join users u on u.id = latest.user_id
        where latest.country = ${key} and ${realUsers} order by latest.day desc limit ${LIMIT}`);
      // Family accounts count, but aren't listed by name next to where they are.
      const hidden = list.filter((p) => p.restricted).length;
      return {
        title: `People in ${key}`,
        rows: list.filter((p) => !p.restricted).map((p) => person(p)),
        note: hidden ? `${hidden} family account${hidden === 1 ? " isn't" : "s aren't"} listed.` : null,
      };
    }
    case "demos": {
      const list = await rows<{ id: string; started_at: string; source: string | null; referrer: string | null; country: string | null; region: string | null; active_seconds: number; milestones: string[]; sam: boolean; converted_user_id: string | null }>(sql`
        select v.id, v.started_at, v.source, v.referrer, v.country, v.region, v.active_seconds, v.milestones,
          v.sam_joined_at is not null as sam, v.converted_user_id
        from demo_visits v where v.started_at >= ${r.since} and v.started_at < ${r.until} and ${onPlatform(r, sql`v.platform`)}
          and ${key ? sql`coalesce(v.source, v.referrer, 'direct') = ${key}` : sql`true`}
        order by v.started_at desc limit ${LIMIT}`);
      return {
        title: key ? `Demos from ${key}` : "Demos",
        rows: list.map((v) => ({
          userId: v.converted_user_id,
          title: `${v.source ?? v.referrer ?? "glofly.app"}${v.country ? ` · ${[v.region, v.country].filter(Boolean).join(", ")}` : ""}`,
          sub: [v.milestones.length ? `Tried ${v.milestones.join(", ")}` : "Looked around", v.sam ? "Sam joined" : null, v.converted_user_id ? "Made an account" : null]
            .filter(Boolean)
            .join(" · "),
          at: new Date(v.started_at).toISOString(),
          value: `${Math.round(v.active_seconds / 6) / 10} min`,
        })),
        note: null,
      };
    }
    case "version": {
      // key: "ios@1.1.2"
      const [app, version] = (key ?? "").split("@");
      if (!app || !version) return null;
      const list = await rows<{ id: string; message: string; where: string | null; count: number; people: number; last_at: string }>(sql`
        select e.id, e.message, e."where", e.count, coalesce(cardinality(e.user_ids), 0)::int as people, e.last_at from app_errors e
        where e.app = ${app} and e.app_version = ${version} and e.last_at >= ${r.since} order by e.count desc limit ${LIMIT}`);
      return {
        title: `Problems in ${app} ${version}`,
        rows: list.map((e) => ({ userId: null, title: e.message, sub: [e.where, `${e.people} ${e.people === 1 ? "person" : "people"}`].filter(Boolean).join(" · "), at: new Date(e.last_at).toISOString(), value: `${e.count}×` })),
        note: "Open Errors to mark them fixed.",
      };
    }
    case "nebula": {
      if (!key || !/^[0-9a-f-]{36}$/i.test(key)) return null;
      const list = await rows<PersonRow>(sql`
        select u.id, u.username, u.display_name, u.restricted, max(m.created_at) as at, count(*)::text as value
        from messages m join users u on u.id = m.sender_id
        where m.conversation_id = ${key} and m.created_at >= ${r.since} and m.created_at < ${r.until} and m.event is null and ${realUsers}
        group by u.id order by count(*) desc limit 50`);
      return { title: "Who's talking there", rows: list.map((p) => person(p, `${p.value} messages`)), note: null };
    }
    case "time": {
      const list = await rows<PersonRow>(sql`
        select u.id, u.username, u.display_name, u.restricted, max(g.day)::text as at,
          round(sum(g.seconds)::numeric / 60 / greatest(count(distinct g.day), 1), 1)::text as value
        from app_usage g join users u on u.id = g.user_id
        where g.day between ${r.from}::date and ${r.to}::date and ${realUsers} and ${onPlatform(r, sql`g.platform`)}
        group by u.id order by sum(g.seconds) desc limit ${LIMIT}`);
      return { title: "Time in Glofly, most first", rows: list.map((p) => person(p, `${p.value} min a day`)), note: null };
    }
    default:
      return null;
  }
}
