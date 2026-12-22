import { Router } from "express";
import { and, count, eq, isNotNull } from "drizzle-orm";
import { isDemoCode } from "@glofly/shared";
import { db } from "../db";
import { users } from "../db/schema";
import { redis } from "../redis";
import { demoInfoFor, demoJoinKey, samCodeFor } from "./info";
import { rateLimit } from "../rateLimit";
import { appVersionFrom, platformColumn, requireAuth } from "../auth/sessions";
import { requireCurrentApp } from "../app-version";
import { finishSignIn } from "../auth/finish";
import { webSignIn } from "../auth/routes";
import { createDemoWorld } from "./seed";
import { noteDemoWorld } from "./live";
import { cleanReferrer, cleanSource, noteSamJoined, recordDemoStart } from "./visits";
import { demoRoundRoute } from "./round";
import { demoTriedRoute, demoTryRoute } from "./places";
import { placeOf } from "../geo";
import { clientIp } from "../integrations/ip";
import { raiseAlert } from "../admin/alerts";

// 1.0.1 Try the demo.
//   POST /demo/start           → a new world; signs in as Riley (token, or the web app's cookie)
//   POST /demo/join  { code }  → signs in as Sam (the link in Riley's banner opens this)
//   GET  /demo/me              → { demo: DemoInfo | null } for the signed-in account
// Mounted after the Pause gate (index.ts). Starting is limited per address and in total.

export const demoRouter = Router();

const HOURS = 24;
/** Worlds that may exist at once (each is ~8 accounts); past this, Try the demo says to come back. */
const MAX_WORLDS = Number(process.env.DEMO_MAX_WORLDS ?? 400);
const startLimiter = rateLimit("demo:start", {
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "too_many_requests", message: "You've started a few demos already. Try again in an hour." },
});
const joinLimiter = rateLimit("demo:join", {
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "too_many_requests", message: "Slow down a little and try again." },
});

const loginFor = (req: Parameters<typeof webSignIn>[0], web: "web" | null) => ({
  // A demo is one sitting: never "keep me signed in" past the day.
  keepSignedIn: false,
  deviceName: "Glofly demo",
  appVersion: appVersionFrom(req.headers["x-glofly-version"]),
  platform: web ?? platformColumn(req.headers["x-glofly-platform"]),
  web,
});

demoRouter.post("/demo/start", requireCurrentApp, startLimiter, async (req, res) => {
  const web = webSignIn(req, res);
  if (web === false) return;
  if (process.env.DEMO_OFF === "1") {
    res.status(503).json({ error: "demo_off", message: "The demo is taking a break. Try again later." });
    return;
  }
  const [{ n }] = await db.select({ n: count() }).from(users).where(and(eq(users.demo, "visitor"), isNotNull(users.demoExpiresAt), eq(users.demoRole, "riley")));
  if (n >= MAX_WORLDS) {
    res.status(503).json({ error: "demo_busy", message: "Lots of people are trying Glofly right now. Try the demo again in a little while." });
    return;
  }
  const expiresAt = new Date(Date.now() + HOURS * 60 * 60 * 1000);
  const world = await createDemoWorld("visitor", expiresAt);
  await samCodeFor(world.worldId, world.samId, expiresAt);
  await noteDemoWorld(world.worldId);
  // 1.0.2 Control → Insights → Demo, and a push to Control on the phone.
  const login = loginFor(req, web);
  const place = placeOf(clientIp(req));
  const source = cleanSource(req.body?.source);
  const referrer = cleanReferrer(req.body?.referrer);
  recordDemoStart({ worldId: world.worldId, source, referrer, platform: login.platform ?? "desktop", country: place?.country ?? null, region: place?.region ?? null });
  void announceDemo(source, referrer, place);
  await finishSignIn(res, world.rileyId, login, 201);
});

demoRouter.post("/demo/join", requireCurrentApp, joinLimiter, async (req, res) => {
  const web = webSignIn(req, res);
  if (web === false) return;
  const code = req.body?.code;
  const raw = isDemoCode(code) ? await redis.get(demoJoinKey(code)).catch(() => null) : null;
  const found = raw ? (JSON.parse(raw) as { samId: string; worldId: string }) : null;
  const [sam] = found ? await db.select({ id: users.id, world: users.demoWorld, expires: users.demoExpiresAt }).from(users).where(eq(users.id, found.samId)) : [];
  if (!sam || sam.world !== found!.worldId || (sam.expires && sam.expires.getTime() <= Date.now())) {
    res.status(404).json({ error: "not_found", message: "That demo has ended. Start a new one from glofly.app." });
    return;
  }
  noteSamJoined(found!.worldId);
  await finishSignIn(res, sam.id, loginFor(req, web));
});

/**
 * "Someone's trying the demo" on Control for iPhone (alert kind demo_new). A burst (a class, a
 * post going around) sends the first 3 in 10 minutes one by one, then one "and more" at most.
 */
async function announceDemo(source: string | null, referrer: string | null, place: { country: string; region: string | null } | null): Promise<void> {
  try {
    const bucket = `admin:alertstate:demos:${Math.floor(Date.now() / (10 * 60_000))}`;
    const n = await redis.incr(bucket);
    if (n === 1) await redis.expire(bucket, 20 * 60);
    const from = source ? `from your ${source} link` : referrer ? `from ${referrer}` : "from glofly.app";
    const where = place ? ` · ${[place.region, place.country].filter(Boolean).join(", ")}` : "";
    if (n <= 3) await raiseAlert("demo_new", "Someone's trying the demo", `A new demo started ${from}${where}.`, { open: "insights" });
    else if (n === 4) await raiseAlert("demo_new", "Demos are busy", "More demos started in the last few minutes. See Insights → Demo.", { open: "insights" });
  } catch {
    // an alert must never get in the way of a demo
  }
}

demoRouter.get("/demo/me", requireAuth, async (_req, res) => {
  res.json({ demo: await demoInfoFor((res.locals.user as { id: string }).id) });
});

// POST /demo/round — 1.0.2 Try a round on the demo's Campfire table (round.ts; also at
// POST /campfire/demo-round for the apps' Campfire gateway).
demoRouter.post("/demo/round", requireAuth, ...demoRoundRoute);
demoRouter.post("/demo/try", requireAuth, ...demoTryRoute);
demoRouter.post("/demo/tried", requireAuth, ...demoTriedRoute);
