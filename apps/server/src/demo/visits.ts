import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { demoVisits } from "../db/schema";

// 1.0.2 Control → Insights → Demo: how each Try the demo went (demo_visits). Everything here is
// best effort and never throws: a demo must work even if recording it fails. A leaf module (only
// db imports), so the live connection and message routes can call it without import cycles.

import type { DemoMilestone } from "./visitRules";
export { DEMO_MILESTONES, cleanReferrer, cleanSource, milestoneFor, type DemoMilestone } from "./visitRules";

const quietly = (p: Promise<unknown>): void => void p.catch(() => undefined);

export function recordDemoStart(v: {
  worldId: string;
  source: string | null;
  referrer: string | null;
  platform: string;
  country: string | null;
  region: string | null;
}): void {
  quietly(db.insert(demoVisits).values(v).onConflictDoNothing());
}

/** Time with the demo open and in use (Riley's connection). */
export function noteDemoTime(worldId: string, seconds: number): void {
  const secs = Math.max(0, Math.min(Math.round(seconds), 24 * 60 * 60));
  quietly(
    db
      .update(demoVisits)
      .set({ activeSeconds: sql`${demoVisits.activeSeconds} + ${secs}`, lastActiveAt: new Date() })
      .where(eq(demoVisits.worldId, worldId)),
  );
}

/** Something the visitor tried, once per demo. */
export function noteDemoMilestone(worldId: string | null | undefined, m: DemoMilestone): void {
  if (!worldId) return;
  quietly(
    db
      .update(demoVisits)
      .set({ milestones: sql`array_append(${demoVisits.milestones}, ${m}::text)` })
      .where(and(eq(demoVisits.worldId, worldId), sql`not (${m}::text = any(${demoVisits.milestones}))`)),
  );
}

export function noteSamJoined(worldId: string): void {
  quietly(
    db
      .update(demoVisits)
      .set({ samJoinedAt: sql`coalesce(${demoVisits.samJoinedAt}, now())` })
      .where(eq(demoVisits.worldId, worldId)),
  );
}

export function noteDemoConverted(worldId: string, userId: string): void {
  quietly(
    db
      .update(demoVisits)
      .set({ convertedUserId: userId, convertedAt: new Date() })
      .where(and(eq(demoVisits.worldId, worldId), sql`${demoVisits.convertedAt} is null`)),
  );
}

