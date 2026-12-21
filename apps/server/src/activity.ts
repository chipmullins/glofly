import { db } from "./db";
import { activeDays, appUsage, users } from "./db/schema";
import { eq, sql } from "drizzle-orm";
import { placeOf } from "./geo";
import { redis } from "./redis";
import { dayIn } from "@glofly/shared";
import { TIME_ZONE } from "./timeZone";

// Control → Insights: one row per person per day they used Glofly (active_days). Redis remembers
// who's already counted today, so this costs one Redis call per request and one insert per person
// per day. Never slows or fails a request. (Only leaf imports: auth/sessions.ts loads this early.)

export function noteActiveDay(userId: string, platform: string | null, ip?: string | null): void {
  const day = dayIn(new Date(), TIME_ZONE);
  void (async () => {
    const first = await redis.set(`active:${day}:${userId}`, "1", { NX: true, EX: 36 * 60 * 60 });
    if (first !== "OK") return;
    // 1.0.2: roughly where they were today (geo.ts: country and region only, never the address).
    const place = placeOf(ip);
    await db
      .insert(activeDays)
      .values({ userId, day, platform: platform ?? "desktop", country: place?.country ?? null, region: place?.region ?? null })
      .onConflictDoNothing();
  })().catch(() => undefined);
}

/**
 * 1.0.2 Control → Insights → Time in Glofly: adds time in use (and opens) to today's row for this
 * person and app (app_usage). Called by the live connection (realtime.ts). Never throws.
 */
export function noteUsage(userId: string, platform: string | null, seconds: number, opened = false): void {
  const secs = Math.max(0, Math.min(Math.round(seconds), 24 * 60 * 60));
  if (!secs && !opened) return;
  const day = dayIn(new Date(), TIME_ZONE);
  void db
    .insert(appUsage)
    .values({ userId, day, platform: platform ?? "desktop", seconds: secs, sessions: opened ? 1 : 0 })
    .onConflictDoUpdate({
      target: [appUsage.userId, appUsage.day, appUsage.platform],
      set: { seconds: sql`${appUsage.seconds} + ${secs}`, sessions: sql`${appUsage.sessions} + ${opened ? 1 : 0}` },
    })
    .catch(() => undefined);
}

/**
 * "Last seen" also moves when someone does something without Glofly open (a reply from a
 * notification, a message from a Shortcut): before, it only moved when an open app disconnected,
 * so a friend replying from their lock screen still showed "Last seen 17 hours ago". At most one
 * write a minute per person. Shown only while they're offline, and only if they share it.
 */
export function noteSeen(userId: string): void {
  void (async () => {
    const first = await redis.set(`seen:${userId}`, "1", { NX: true, EX: 60 });
    if (first !== "OK") return;
    await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, userId));
  })().catch(() => undefined);
}
