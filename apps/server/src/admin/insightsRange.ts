import { sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { TIME_ZONE } from "../timeZone";
import type { AppPlatform } from "../app-version";

// 1.0.2 Control → Insights: the date range and app filter every section uses, and the rule that
// demo accounts never count (each Try the demo makes about eight accounts with their own chats,
// calls and friendships, deleted a day later: counting them made Glofly look busier than it is
// and then made those days shrink).

export const DAY_MS = 24 * 60 * 60_000;
export const MAX_RANGE_DAYS = 366;
export const PRESET_DAYS = [7, 30, 90, 365] as const;

export type Range = {
  /** First and last day, in Glofly's time zone ("2026-12-01") */
  from: string;
  to: string;
  days: number;
  /** null: all apps */
  platform: AppPlatform | null;
  since: Date;
  until: Date;
  /** The same number of days just before, for "compared with the period before" */
  prevSince: Date;
  prevUntil: Date;
};

/** Accounts made by Try the demo (and the App Store reviewer's): left out of every number. */
export const DEMO_IDS: SQL = sql`(select id from users where demo is not null)`;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
export const todayInZone = (now = new Date()): string => fmt.format(now);

/** "2026-12-01" plus n days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= MAX_RANGE_DAYS; d = addDays(d, 1)) out.push(d);
  return out;
}

const PLATFORMS = new Set(["desktop", "web", "ios", "android"]);

/** The range a request asks for: ?days=7|30|90|365, or ?from=&to= (days), plus ?platform=. */
export async function rangeFrom(query: Record<string, unknown>, now = new Date()): Promise<Range> {
  const today = todayInZone(now);
  let from: string;
  let to: string;
  const qf = typeof query.from === "string" ? query.from : "";
  const qt = typeof query.to === "string" ? query.to : "";
  if (DAY_RE.test(qf) && DAY_RE.test(qt) && qf <= qt && !Number.isNaN(Date.parse(qf)) && !Number.isNaN(Date.parse(qt))) {
    to = qt > today ? today : qt;
    from = qf > to ? to : qf;
    if (daysBetween(from, to).length > MAX_RANGE_DAYS) from = addDays(to, -(MAX_RANGE_DAYS - 1));
  } else {
    const days = (PRESET_DAYS as readonly number[]).includes(Number(query.days)) ? Number(query.days) : 30;
    to = today;
    from = addDays(today, -(days - 1));
  }
  const days = daysBetween(from, to).length;
  const platform = typeof query.platform === "string" && PLATFORMS.has(query.platform) ? (query.platform as AppPlatform) : null;
  const prevFrom = addDays(from, -days);
  const r = (
    await db.execute<{ since: string; until: string; prev_since: string }>(sql`
      select (${from}::date::timestamp at time zone ${TIME_ZONE}) as since,
        ((${to}::date + 1)::timestamp at time zone ${TIME_ZONE}) as until,
        (${prevFrom}::date::timestamp at time zone ${TIME_ZONE}) as prev_since`)
  ).rows[0];
  const since = new Date(r.since);
  return { from, to, days, platform, since, until: new Date(r.until), prevSince: new Date(r.prev_since), prevUntil: since };
}

/** For a column holding an app name: "true" when no app is picked. */
export const onPlatform = (r: Range, column: SQL): SQL => (r.platform ? sql`${column} = ${r.platform}` : sql`true`);
