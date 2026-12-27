import { createServer } from "node:http";
import { startGeo } from "./geo";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { sql } from "drizzle-orm";
import { db, pool } from "./db";
import { qrAccountRouter, qrAuthRouter, qrPageRouter } from "./auth/qr";
import { twoStepRouter } from "./auth/twoStep";
import { errorReportsRouter, recordServerError } from "./errors";
import { chatToolsRouter, sendDueMessages } from "./messages/chatTools";
import { authRouter } from "./auth/routes";
import { accountRouter } from "./account/routes";
import { purgeDeletedAccounts } from "./account/deletion";
import { demoGuard } from "./demo/guard";
import { demoRouter } from "./demo/routes";
import { startDemoLife, sweepDemoCalls, sweepDemoLife } from "./demo/live";
import { sweepDemoWorlds } from "./demo/cleanup";
import { blocksRouter, friendsRouter, usersRouter } from "./friends/routes";
// Shareable friend invite links (/friends/link, and the page glofly.app/i/<code>).
import { friendLinkPageRouter, friendLinkRouter } from "./friends/links";
import { conversationsRouter } from "./messages/routes";
import { extrasRouter } from "./messages/extras";
import { gifsRouter, gifsConfigured } from "./messages/gifs";
import { sweepLanterns } from "./messages/lanterns";
import { socialRouter, sweepHangs } from "./social/routes";
import { sweepBirthdays } from "./social/birthdays";
import { stickersRouter } from "./stickers/routes";
import { broadcastsRouter, sweepBroadcasts } from "./broadcasts/routes";
import { callsRouter } from "./calls/routes";
import { constellationsRouter } from "./constellations/routes";
import { nightWatchRouter, purgeOldModeration } from "./constellations/nightwatch";
import { emojiRouter } from "./emoji/routes";
import { stagesRouter } from "./stages/routes";
import { memberPagesRouter } from "./constellations/memberPages";
import { discordRouter, startDiscordBridge, stopDiscordBridge } from "./bridge/discord";
import { announcementsRouter, startAnnouncements } from "./stages/announcements";
import { ready as loadStages, sweepStages } from "./stages/state";
import { invitePageRouter, sweepConstellationBirthdays } from "./constellations/community";
// 0.8.0 community tools: search, events with RSVP, AutoMod lite, the Inbox.
import { communityToolsRouter } from "./constellations/communityTools";
import { sweepEvents } from "./constellations/events";
import { myGamesRouter, sweepPlaytime } from "./games/routes";
import { watchPageRouter } from "./calls/player";
import { sweepCalls } from "./calls/service";
import { saveSentBytes } from "./admin/usage";
import { livekitConfigured } from "./calls/livekit";
import { avatarsRouter, headersRouter, profileRouter } from "./profile/routes";
import { igdbConfigured } from "./games/igdb";
import { sweepUnsentUploads } from "./messages/attachments";
import { startRealtime, stopRealtime } from "./realtime";
import { connectRedis, redis } from "./redis";
import { storageKind } from "./storage";
import { pausedPage, webRouter } from "./web/pages";
import { WEB_ORIGIN, webCors } from "./web/session";
import { getPause, refuseWhilePaused } from "./admin/pause";
import { emailKind } from "./email/send";
import { sweepEmailTokens } from "./email/tokens";
import { controlRouter } from "./admin";
import { heartbeat, noteStopping, recordStartup } from "./admin/ops";
import { sweepAlerts } from "./admin/alerts";
import { sweepExpiredStatuses } from "./statusSweep";
import { devicesRouter } from "./push/devices";
import { pushKind } from "./push/fcm";
import { voipKind } from "./push/apns";
import { integrationsRouter } from "./integrations/routes";
import { botApiRouter } from "./integrations/api";
import { incomingHooksRouter } from "./integrations/webhooks";
import { interactionsRouter } from "./integrations/interactions";
import { toolsRouter } from "./tools/routes";
import { sweepGiveaways } from "./tools/tools";
import { startToolHooks } from "./tools/hooks";
import { sweepIntegrationActivity } from "./integrations/keys";
import { gameLinksRouter, sweepGameLinkCodes } from "./integrations/gameLinks";
import { startReaderPushes } from "./integrations/readers";
import { docsRouter } from "./docs/api";
import { sweepUnfinishedPosts, threadsRouter } from "./threads/routes";
import { legacyForums } from "./threads/legacy";
import { connectedAppsRouter, oauthRouter, sweepOAuth } from "./oauth/routes";
import { noticesRouter, purgeOldReports, reportsRouter } from "./safety/routes";
import { connectionsReturnRouter, connectionsRouter } from "./connections/routes";
import { youtubeHooksRouter, sweepYoutube } from "./connections/youtube";
import { liveAlertsRouter, startLiveAlerts, sweepUnusedWatches } from "./constellations/liveAlerts";
import { liveHooksRouter } from "./connections/hooks";
import { publicBase, sweepStreamWatches } from "./connections/live";
import { sweepSteamPlaying, sweepSteamSync } from "./connections/steam";
import { tableInvitePageRouter } from "./campfire/invitePage";
import { campfireRouter, sweepCampfirePresence, sweepDeletedCampaigns, sweepSessionReminders } from "./campfire";

/** Runs a background job every so often, never two runs of it at once. */
function every(ms: number, name: string, job: () => Promise<void>): void {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    job()
      .catch((err) => console.error(`${name} failed`, err))
      .finally(() => {
        running = false;
      });
  }, ms);
}

const app = express();
const PORT = Number(process.env.PORT) || 4000;

// Live server: Caddy sits in front and handles https, so the real visitor's address
// arrives in X-Forwarded-For. Trusting exactly one hop keeps per-IP rate limits
// working without letting anyone fake their address. Off when developing.
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);

// Standard security headers; also hides that this is Express. Photos and voice messages may be
// shown by other glofly.app pages (the web app at chat.glofly.app), never by other websites.
app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
// Glofly in a browser: CORS for chat.glofly.app only (off unless WEB_ORIGIN is set). Before the
// pause gate, so the web app can read "Glofly is paused" too.
app.use(webCors);
const jsonBodies = express.json({
  limit: "10kb", // rejects oversized request bodies
  // Control for iPhone signs its requests, body included (admin/devices.ts).
  verify: (req, _res, buf) => {
    const url = (req as { url?: string }).url ?? "";
    // Twitch and Kick sign their live notices (connections/hooks.ts).
    if (url.startsWith("/admin/") || url === "/hooks/twitch" || url === "/hooks/kick") (req as { rawBody?: Buffer }).rawBody = buf;
  },
});
// Campfire reads its own bodies (bigger sheets and maps, after its sign-in check: campfire/index.ts).
app.use((req, res, next) => (req.path.startsWith("/campfire/") ? next() : jsonBodies(req, res, next)));

app.get("/health", async (_req, res) => {
  try {
    await db.execute(sql`select 1`);
    res.json({ status: "ok", app: "Glofly", database: "connected" });
  } catch {
    res.status(503).json({ status: "error", app: "Glofly", database: "unreachable" });
  }
});

// Is Glofly paused? (Control → Server → Pause Glofly.) Apps showing "Glofly is paused" ask this
// every 30 seconds; it's the one public question that's always answered.
app.get("/status", async (_req, res) => {
  const pause = await getPause();
  res.set("Cache-Control", "no-store");
  res.json(pause.paused ? { paused: true, message: pause.message, since: pause.since } : { paused: false });
});

// While paused, everything below answers 503 "paused" (except Control).
app.use(refuseWhilePaused(pausedPage));
// Forum nebulas look like read-only text nebulas to apps from before forums.
app.use(legacyForums);
// 1.0.1 demo accounts: what they can't do (demo/guard.ts), and Try the demo itself.
app.use(demoGuard);
app.use(demoRouter);

app.use("/auth/qr", qrAuthRouter);
app.use("/auth", authRouter);
// two-step sign-in settings and approving a QR code sign-in (from a phone).
app.use("/account/two-step", twoStepRouter);
app.use("/account/qr", qrAccountRouter);
// Settings → Connected apps (Sign in with Glofly), before the account router.
app.use("/account/connected-apps", connectedAppsRouter);
app.use("/account/game-links", gameLinksRouter);
app.use("/account", accountRouter);
// What a phone's camera opens from a sign-in QR code.
app.use("/qr", qrPageRouter);
app.use(docsRouter);
// The apps' error reports (Control → Errors).
app.use("/errors", errorReportsRouter);
app.use("/users", usersRouter);
app.use("/users", profileRouter);
app.use("/avatars", avatarsRouter);
app.use("/headers", headersRouter);
// 0.8.0 (before friendsRouter: /friends/link isn't a friend's id).
app.use("/friends/link", friendLinkRouter);
app.use("/friends", friendsRouter);
app.use("/blocks", blocksRouter);
// pins, mark as unread, send later (before conversationsRouter: /conversations/scheduled).
app.use("/conversations", chatToolsRouter);
app.use("/conversations", conversationsRouter);
// polls, mini games, link preview pictures, firefly swarms (messages/extras.ts); GIFs.
app.use("/conversations", extrasRouter);
app.use("/gifs", gifsRouter);
// glows, "Want to hang?", birthdays, Year in Glow; custom stickers; Broadcast now.
app.use("/social", socialRouter);
app.use("/stickers", stickersRouter);
app.use("/broadcasts", broadcastsRouter);
app.use("/calls", callsRouter);
// Constellations (communities with nebulas, roles, voice rooms) and My games.
// /constellations/inbox and the community tools (before the main router, so "inbox" isn't
// taken for a constellation id).
// Constellation settings → Integrations (API keys for bots and game
// servers), before the main router so "integrations" is never taken for anything else.
app.use("/constellations", integrationsRouter);
app.use("/constellations", interactionsRouter);
// Glofly tools (tickets, welcome, button roles, logging, giveaways).
app.use("/constellations", toolsRouter);
app.use("/constellations", threadsRouter);
app.use("/constellations", communityToolsRouter);
// Constellation settings → Live alerts (Twitch, Kick, YouTube).
app.use("/constellations", liveAlertsRouter);
// Night watch (before the main router so /constellations/bans/mine isn't taken).
app.use("/constellations", nightWatchRouter);
// Custom emoji + stickers (/emoji/… and /constellations/:id/emoji).
app.use(emojiRouter);
// Stage nebulas and announcement nebulas you can follow.
app.use("/constellations", stagesRouter);
// The member list page by page (big constellations).
app.use("/constellations", memberPagesRouter);
// The Discord bridge (/constellations/:id/discord…, /bridge/…).
app.use(discordRouter);
app.use("/constellations", announcementsRouter);
app.use("/constellations", constellationsRouter);
app.use("/games", myGamesRouter);
// Campfire (phase 1): the tabletop for fifth edition games in calls.
app.use("/campfire", campfireRouter);
// The bot API (/api/v1, "Authorization: Bot gfk_…"), for game servers and bots.
app.use(botApiRouter);
// Settings → Connections (Steam, Twitch, Kick), the pages a sign-in comes back to, and
// Twitch's and Kick's live notices (before incomingHooksRouter's /hooks/<id>/<token>).
app.use("/connections", connectionsReturnRouter);
app.use("/connections", connectionsRouter);
app.use(liveHooksRouter);
app.use(youtubeHooksRouter);
// Incoming webhooks (POST /hooks/<id>/<token> posts into one nebula).
app.use(incomingHooksRouter);
// Sign in with Glofly (OAuth 2.0 + OpenID Connect) and Settings → Developer.
app.use(oauthRouter);
// A constellation invite link's page (glofly.app/c/<code>; Caddy sends /c/* here).
app.use("/c", invitePageRouter);
// A friend invite link's page (glofly.app/i/<code>; Caddy sends /i/* here).
app.use("/i", friendLinkPageRouter);
// A Campfire invite's page (glofly.app/t/<code>; Caddy sends /t/* here).
app.use("/t", tableInvitePageRouter);
// Watch Together's video player page (the apps show the shared YouTube video through it).
app.use("/watch", watchPageRouter);
app.use("/reports", reportsRouter);
app.use("/notices", noticesRouter);
// Phones: where to send push notifications.
app.use("/devices", devicesRouter);
// Glofly Control (admin app): only from the admin's network, separate sign-in with a code.
app.use("/admin", controlRouter);
// Pages opened from emails (glofly.app/reset, /confirm). Plain HTML, not JSON.
app.use(webRouter);

app.use((_req, res) => {
  res.status(404).json({ error: "not_found" });
});

// Last stop for anything that went wrong. Details go to the server log,
// never to the user, so internal information doesn't leak.
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = typeof err?.status === "number" && err.status < 500 ? err.status : 500;
  if (status === 500) {
    console.error(err);
    recordServerError(err, `${_req.method} ${_req.route?.path ?? _req.baseUrl ?? ""}`.slice(0, 60));
  }
  if (status === 413) {
    res.status(413).json({ error: "too_large", message: "That file is too big." });
    return;
  }
  if (status === 429 && typeof err.say === "string") {
    res.status(429).json({ error: "too_many_requests", message: err.say });
    return;
  }
  res.status(status).json({ error: status === 500 ? "server_error" : "bad_request" });
};
app.use(errorHandler);

// One server handles both the API and the real-time connection.
const server = createServer(app);
startRealtime(server);

// A promise someone forgot to catch is logged, never allowed to take the whole server down.
process.on("unhandledRejection", (err) => console.error("Unhandled promise rejection:", err));

// Docker stops the server with SIGTERM (a deploy, a restart): stop taking new requests, close the
// live connections, let requests already running finish, then close the database and Redis.
// Anything still going after 10 seconds is cut off.
let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log(`${signal}: shutting down.`);
  setTimeout(() => process.exit(0), 10_000).unref();
  // Control's uptime history counts this as an update, not an outage.
  await noteStopping("update");
  stopDiscordBridge();
  try {
    // Closing the live connections also closes the HTTP server, once its requests are done.
    await stopRealtime();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // A moment for the disconnected devices' presence updates to reach Redis and the database.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await pool.end().catch(() => undefined);
    await redis.quit().catch(() => undefined);
  } catch (err) {
    console.error("Shutdown didn't go cleanly:", err);
  }
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

// Glofly tools hear about joins, moderation and message changes.
startToolHooks();
startReaderPushes();
startLiveAlerts();
startAnnouncements();
startDiscordBridge();
startDemoLife();
// 1.0.2: the location database for Control's analytics (geo.ts; downloaded monthly, kept on disk).
startGeo();

connectRedis()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`Glofly server running at http://localhost:${PORT} (files: ${storageKind}; emails: ${emailKind})`);
      console.log(WEB_ORIGIN ? `Glofly in a browser: ${WEB_ORIGIN}` : "Glofly in a browser is off: set WEB_ORIGIN to turn it on.");
      if (!livekitConfigured) console.log("Calls are off: add the LIVEKIT_ settings to .env to turn them on.");
      console.log(gifsConfigured ? "GIFs: GIPHY" : "GIFs are off: set GIPHY_API_KEY to turn them on.");
      console.log(igdbConfigured ? "Game pictures: IGDB" : "Game pictures are off: set IGDB_CLIENT_ID and IGDB_CLIENT_SECRET to turn them on.");
      console.log(
        pushKind === "off"
          ? "Push notifications are off: set FCM_SERVICE_ACCOUNT_FILE to turn them on."
          : `Push notifications: ${pushKind}`,
      );
      console.log(
        voipKind === "off"
          ? "iPhone lock-screen calls are off: set APNS_KEY_FILE, APNS_KEY_ID and APNS_TEAM_ID to turn them on."
          : `iPhone lock-screen calls: ${voipKind}`,
      );
    });
    // 0.8.2 Control: uptime history (a heartbeat every 30 s; a gap found at startup is an outage)
    // and Control's alerts (new reports, failures, sign-ups, fast-growing constellations, the
    // morning summary), checked every minute.
    recordStartup().catch((err) => console.error("Uptime history failed", err));
    every(30_000, "Heartbeat", heartbeat);
    every(60_000, "Control alerts", sweepAlerts);
    // Calls nobody answered become missed; calls someone dropped out of are ended.
    every(15_000, "Call check", sweepCalls);
    // who's watching broadcasts (and ending abandoned ones), hangs that ran out, birthday
    // reminders, and lantern messages fading once read. Each runs one at a time (never on top of
    // itself if a run takes longer than its interval).
    every(15_000, "Broadcast check", sweepBroadcasts);
    every(60_000, "Hang check", sweepHangs);
    every(60_000, "Birthday check", () => sweepBirthdays());
    every(5_000, "Lantern check", sweepLanterns);
    // 0.7.3 Send later: messages whose time has come.
    every(15_000, "Send later", async () => void (await sendDueMessages()));
    // 2.0 My games: a minute of playtime for everyone playing something right now.
    every(60_000, "Playtime", sweepPlaytime);
    every(60_000, "Usage count", saveSentBytes);
    // Custom statuses whose "Clear after" time has come (cheap: a partial index).
    every(15_000, "Status clear", async () => void (await sweepExpiredStatuses()));
    // constellations' birthdays ("Firefly Guild turns 1 today!").
    every(10 * 60_000, "Constellation birthdays", () => sweepConstellationBirthdays());
    // Event reminders (15 minutes before) and starts.
    every(30_000, "Constellation events", () => sweepEvents());
    // Files added to a chat but never sent are cleared out after an hour.
    every(10 * 60 * 1000, "Upload cleanup", sweepUnsentUploads);
    // Deleted accounts are removed for good once their 30 days are up (checked hourly).
    const purge = () =>
      purgeDeletedAccounts().catch((err) => console.error("Account removal failed", err));
    purge();
    setInterval(purge, 60 * 60 * 1000);
    // Expired email links are cleared out (hourly).
    const sweepLinks = () =>
      sweepEmailTokens().catch((err) => console.error("Email link cleanup failed", err));
    sweepLinks();
    setInterval(sweepLinks, 60 * 60 * 1000);
    // Integrations → Activity is kept 30 days (hourly).
    every(60 * 60 * 1000, "Integration activity cleanup", sweepIntegrationActivity);
    every(15 * 60 * 1000, "Game link code cleanup", sweepGameLinkCodes);
    every(60 * 60 * 1000, "Sign in with Glofly cleanup", sweepOAuth);
    every(60_000, "Giveaways", sweepGiveaways);
    every(10 * 60_000, "Unfinished forum posts", sweepUnfinishedPosts);
    // The mod log, finished reports and appeals keep 180 days.
    every(60 * 60_000, "Mod log cleanup", purgeOldModeration);
    // Stages (who's still on them; quiet stages end by themselves).
    void loadStages().catch((err) => console.error("Couldn't load live stages", err));
    every(15_000, "Stages", sweepStages);
    // 0.9.3 Connections: Steam games (each account every 6 hours), what's playing on Steam, and
    // live notices Twitch or Kick stopped sending.
    every(5 * 60_000, "Steam games", sweepSteamSync);
    every(60_000, "Steam playing", sweepSteamPlaying);
    every(10 * 60_000, "Live channels", () => sweepStreamWatches(publicBase(`http://localhost:${PORT}`)));
    every(60 * 60_000, "YouTube channels", () => sweepYoutube(publicBase(`http://localhost:${PORT}`)));
    // Campfire: who's at each table (apps say so every 30 s), and deleted campaigns' files.
    every(15_000, "Campfire presence", sweepCampfirePresence);
    every(10 * 60_000, "Campfire cleanup", sweepDeletedCampaigns);
    every(60_000, "Campfire session reminders", sweepSessionReminders);
    every(6 * 60 * 60_000, "Unused live channels", () => sweepUnusedWatches(publicBase(`http://localhost:${PORT}`)));
    // 1.0.1 demo worlds: the friends' presence and statuses, calls' time limit, and removing
    // worlds whose 24 hours are up.
    every(30_000, "Demo life", sweepDemoLife);
    every(60_000, "Demo calls", sweepDemoCalls);
    every(60 * 60_000, "Demo cleanup", sweepDemoWorlds);
    // Resolved reports are removed a year after they were resolved (hourly).
    const sweepReports = () =>
      purgeOldReports().catch((err) => console.error("Report cleanup failed", err));
    sweepReports();
    setInterval(sweepReports, 60 * 60 * 1000);
  })
  .catch((err) => {
    console.error("Couldn't connect to Redis. Is Docker running? (docker compose up -d)", err);
    process.exit(1);
  });
