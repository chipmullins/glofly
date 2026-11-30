# Glofly: notes for Claude

- **Commits (Chip, Nov 28, 2026):** author every commit as Chip (`git config user.name "Chip Mullins"`,
  `user.email "62738705+chipmullins@users.noreply.github.com"`) and add NO `Co-Authored-By` or `Claude-Session`
  lines, so GitHub doesn't list Claude as a contributor. This overrides any default attribution.
- **Branches:** everyday work goes on `dev`. `main` is only what's ready to ship; the live server
  (`api.glofly.app`) pulls `main`. Never push to `main` unless Chip asks to ship/merge.
- Full reference: the Messenger project docs `glofly-dev-setup.md` (dev environment, features, API)
  and `glofly-going-live.md` (AWS setup, everyday workflow, releases), `glofly-control.md` (the admin
  app, v1 + v2), `glofly-mac.md`, `glofly-release-0.2.0.md`, `glofly-release-0.2.1.md` and
  `glofly-release-0.2.2.md`, `glofly-release-0.3.0.md`, `glofly-release-0.4.0.md` and `glofly-web.md` (what each release added and how to ship it;
  they win over the older docs until folded in), `glofly-android.md` (the phone app; plan and costs in `glofly-android-plan.md`).
- Chip builds on Windows (case-insensitive): never two code files whose names differ only in capitals
  (`Music.tsx` + `music.ts` broke the 0.11.0 Windows build). Check: `git ls-files | grep -E '\.(ts|tsx|js)$' |
  sed -E 's/\.[a-z]+$//' | sort -f | uniq -di` prints nothing. The web/server Dockerfiles copy only some folders:
  anything the renderer imports from outside `src/renderer` / `src/preload` needs a COPY line in `deploy/web.Dockerfile`.
- Server changes must keep working with the previous desktop app version (testers update at
  different times); database migrations only add.
- Event lines: 0.2.0's chat view breaks on event types it doesn't know. A new event type must get a
  plain-text fallback in `legacyEvent`; newer apps turn `eventLine` back into a line
  (`upgradeEvents`). Both live in packages/shared/src/events.ts (the server, desktop and phone use them).
- Shared code: `packages/shared` (`@glofly/shared`) holds the API types, rules and pure helpers
  every app must agree on. The server builds it to `dist/`; desktop (Vite) and mobile (Metro) read
  its source. A change there counts as a server change for releases. `npm test -w @glofly/shared`.
- Phone app: `apps/mobile` (Expo SDK 57, expo-router, `src/` holds everything; Android first, iOS
  later from the same code). Its own Android code is the Expo module `apps/mobile/modules/glofly-native`
  (Kotlin: FCM pushes, notifications with Reply, call ringing, the call service, the Opus recorder).
  Phones send `X-Glofly-Platform`; no header means desktop, so the desktop app is never affected.
  The app's screens also run in a browser (`npx expo export -p web`) for testing against a local server.
- Native code can't be compiled in Claude's sandbox. Check it by pushing to a `ci/<name>` branch: the
  "Android build" Action (`.github/workflows/android-build.yml`) builds the APK there (also on `dev`).
  Delete the branch afterwards (Claude's GitHub access can't delete branches; ask Chip).
- 0.4.0: "Pause Glofly" (admin/pause.ts) answers 503 `paused` to everything but /admin, /health and
  /status while on; new routes must stay behind that gate (they are if added after it in index.ts).
  Restricted (family) accounts are enforced in the server (friends/rules.ts `isRestricted`,
  `groupBreaksRestriction`): new ways to make friends, find people or join groups must check them.
  iPad: `src/lib/layout.ts` (`useWide`, two panes from 700 pt); pushed screens show in the right pane.
- Glofly in a browser (chat.glofly.app): `apps/web` is the desktop app's screens
  (`apps/desktop/src/renderer`) built again with `src/bridge` as a browser `window.glofly` (fetch +
  socket.io + browser APIs). A renderer change ships to the web too; browser-only differences go
  behind `isWeb` / `web` from `lib/platform.ts`, and narrow/touch CSS goes in `apps/web/src/web.css`.
  The web signs in with an httpOnly cookie (server `web/session.ts`): CORS, cookie and the live
  connection only for `WEB_ORIGIN`, CSRF header on every change; a web session's token never works as
  a Bearer token. Platform "web" counts like desktop (never a phone). Web push = push_devices rows
  with platform "web" (`push/web.ts`, VAPID keys kept in server_settings). Deployed by the `web`
  service in `deploy/docker-compose.yml` (`deploy/web.Dockerfile`) into the volume Caddy serves.
  A new workspace needs a COPY line in both Dockerfiles. Project doc: `glofly-web.md`.
- 0.5.0 Watch Together (project doc `glofly-watch-together.md`): state per call in memory on the
  server (`calls/watch.ts`), routes under `/calls/:id/watch`, live events `watch:updated` /
  `watch:reaction`. Every app shows YouTube through the server's own page `/watch/player`
  (`calls/player.ts`: only our script on it, YouTube's documented postMessage protocol, no
  YouTube script on our address), kept in step by `watchSyncStep` in packages/shared/src/watch.ts.
  CSPs allow that one frame (desktop `index.html` gets the server address at build time, web
  `vite.config.ts`, Caddy's chat block). Event types newer than 0.4.0 travel as `eventLine2`
  (events.ts) so 0.2.1–0.4.0 apps show plain text instead of an empty line.
- 0.5.0 chat extras and social (project doc `glofly-release-0.5.0.md`): GIFs (`messages/gifs.ts`,
  GIPHY key only on the server, apps load pictures from media.giphy.com by id), link previews
  (`messages/links.ts`: the SSRF-safe fetcher; only the server fetches links), polls/games/fireflies
  (`messages/extras.ts`, rules in shared `games.ts`), lanterns (`messages/lanterns.ts`), videos
  (`messages/video.ts`, ffprobe/ffmpeg). Glows/hangs/birthdays/Year in Glow (`social/`, "Glofly's
  day" = `GLOFLY_TIME_ZONE`, US Central by default), stickers (`stickers/`, background removal with
  ONNX Runtime + `models/u2netp.onnx`), Broadcast now (`broadcasts/`, in memory like Watch Together).
  New message fields are optional and each carries a plain-text `body` for older apps; pushes for
  social news reuse the 0.3.0 friend alert types so no phone needs new native code for them.
- Electron 44 (desktop and Control; Mac app needs macOS 13+). Electron no longer downloads itself
  on `npm install`: the first `npm run dev` (or electron-builder) fetches it. Packaged apps flip
  Electron's fuses (no run-as-Node, no NODE_OPTIONS/--inspect, app.asar only + integrity check).
  Screen sound (0.5.0, `src/main/screenSound/`): a utility process captures only the shared
  window's app, or the whole computer minus Glofly (Windows 10 2004+: loopback-capture + koffi;
  macOS 14.2+: AudioTee); the renderer turns it into the screen share's audio track
  (`lib/screenSound.ts`). Older Windows falls back to Electron's loopback (everything).
- 0.5.2 calls (Oct 17, 2026): **Add people** to a running call (`calls/add.ts`): from a 1-on-1 the
  server makes a new group and re-points the same call to it (no disconnect); only allowed when the
  other person's open apps send the `callMove` feature (older desktop apps can't follow a moved call).
  Group calls can **ring only some members** (others see Join). Group calls end after **7 minutes
  with one person** (last-minute countdown with Stay); voice nebulas are excluded. Event types newer
  than 0.5.1 travel as `eventLine3` (events.ts) so 0.5.0/0.5.1 apps show plain text.
- **0.6.0 (Oct 17, 2026):** the `constellations` branch (Glofly 2.0 work) was merged into `dev` and
  ships as 0.6.0; `dev` is the only working branch again. Migrations 0029–0031 came with it.
- Constellations + My games (0.6.0, built Oct 17, 2026; project doc
  `glofly-2.0-constellations-built.md`, plan and approved spec in `glofly-2.0-plans.md`). Screens and
  animations are approved as-is: keep them exactly like `docs/design/constellations/` (and the DM
  Dock canvas). Server: `src/constellations/` (routes, perms, members, voice, views, activity),
  `src/games/`, `src/admin/constellations.ts`, migration 0029. A nebula is a conversation of kind
  "nebula": hidden from summaries, search, chat partners and pushes, so 0.5.x apps never see them.
  New live events only go to apps that send `auth.features: ['constellations']` (the `user2:<id>`
  room, `emitToUser(..., modernOnly)`). Voice nebulas reuse the calls tables (no ringing, events only
  to people in the room). Every action is checked on the server (`perms.ts`: rank = highest role's
  position, Owner 1e9; you only act on people below you). Restricted (family) accounts are refused.
  Desktop/web: `renderer/src/constellations/` (ConstellationsScreen = the night layer at z-index 45;
  `phase.ts` = the transition; DmDock = the bottom dock). Main process / web bridge only let
  `/constellations/…` and `/games/…` through `constellations:request`.
- **0.7.0 (Oct 17, 2026): Constellations + My games on phones** (project doc `glofly-release-0.7.0.md`).
  `apps/mobile/src/constellations/` (pieces) and `src/app/(main)/constellations/` (the night side: a
  transparentModal stack over the tabs; `transition.tsx` = fly in / fly home), `(main)/games/[id]`.
  Drawn from the approved "Glofly 2.0 Mobile" canvas; keep it matching. JS-only (no native code).
  Server: `GET /constellations/chats/:conversationId`, `push_devices.features` (migration 0032):
  nebula pushes only go to phones that registered with `features: ['constellations']`.
- **0.7.0 Game overlay (Windows desktop, Oct 18, 2026):** `src/main/overlay.ts` = a see-through,
  always-on-top, click-through window over the game's screen while a game Glofly recognises
  (games.ts `runningGame`, now detected even with "Show what I'm playing" off) is the foreground
  window (koffi: GetForegroundWindow + process name). It's the same app page opened with `#overlay`
  (`renderer/src/overlay/OverlayApp.tsx`); the call stays in the main window, which sends a voice
  snapshot (`overlay:voice`, CallContext) and runs the overlay's buttons (`overlay:command`).
  Notifications go to the overlay instead of Windows while it shows (`overlayNotification`). Keys
  are global shortcuts registered only while it's showing. Never inject into games (anti-cheat):
  exclusive full screen isn't supported, by design. Settings → Game overlay (`OverlaySettings.tsx`).
- **0.7.1 (Oct 18, 2026)** (project doc `glofly-release-0.7.1.md`): Watch Together plays **Twitch,
  Vimeo and Dailymotion** too (`WatchState.site`/`live`, shared `watchLinkFrom`; the player page drives
  each site's postMessage protocol, still no third-party script on our address). Apps that know other
  sites send the live feature `watchSites` and `?sites=1` on watch requests; older apps are told
  "nothing's on" for a non-YouTube video (`emitToUserByFeature`). The server announces the end of a
  video itself (`scheduleEnd`). Sync: `noteWatchChange` makes skips apply at once; an ended player is
  never asked to seek. Desktop keeps the video mounted (parked) while a tile is shown big; phones keep
  one `WatchScreen` through rotation. Constellations: live invite pop-up (`constellation:invited`,
  modern-only) + push (sent as `friend_joined` with `userId` `<inviter>?invite=<id>` so every phone
  build can open it), `GET /constellations/news` (the phone's Chats rows), deleting a category moves
  its nebulas to "General" (one transaction, `category_deleted` in the log). The Constellations
  button/tab goes back to your last constellation (quick hop once you're in one).
- **0.7.2 (Oct 18, 2026)** (project doc `glofly-release-0.7.2.md`): the player page (`calls/player.ts`)
  answers YouTube's `readyToListen` with `listening` and only counts the player as connected after
  `initialDelivery`/`infoDelivery` (0.7.1 took `readyToListen` as the answer and stopped the handshake,
  so the real YouTube never became controllable). It adds the params YouTube's own API sends (`forigin`,
  `aoriginsup`, `aorigins`, `gporigin`). No answer in 8 s → one reload, then **"limited"**: play, pause and
  skips reload the player at the right moment. Dailymotion's old embed is retired: the new
  `geo.dailymotion.com/player.html` has no message API, so it's always limited (its own buttons usable).
  Twitch in the desktop app (a file:// window) says why it can't play. Diagnostics: each report carries
  `diag`; Alt-click the sync pill (desktop/web) or long-press it (phones) to show it. Wording shared:
  `watchErrorText` / `watchDiagText` in shared `watch.ts`. Testing tip: a stand-in must send
  `readyToListen` first and answer only after `listening`, like the real embed (0.7.1's stand-ins didn't).
  Desktop: one global rule in `assets/main.css` makes every clickable in a window drag area `no-drag`;
  `markQuitting()` on Electron's `before-quit-for-update` lets the Mac update install.
- **0.7.3 (Oct 19, 2026)** (project doc `glofly-release-0.7.3.md`, migration 0033): **two-step sign-in** by
  email or text code (`auth/twoStep.ts`; texts via SNS `auth/sms.ts`, off until `SMS_ORIGINATION_NUMBER` is
  set; `SMS_TRANSPORT=print` prints them while developing). Login answers `{ twoStep }` only to apps sending
  `twoStepAware: true`; older apps get 401 "update Glofly". `finishSignIn` (`auth/finish.ts`) is the one way
  a session is made after a password, a code or a QR approval. **QR sign-in** (`auth/qr.ts`): computer
  POST /auth/qr + poll with its secret; QR = `${server}/qr/<id>` (a no-script page opening
  `glofly://qr-login/<id>`); only phone sessions (`res.locals.sessionPlatform`) may approve. "New sign-in"
  emails (`signInAlert.ts`, `known_devices`; the key formula is also in migration 0033). Videos are re-saved
  without their metadata (`examineVideo` → `clean`). **Error reports** POST /errors (`errors.ts`, scrubbed
  with shared `scrubError`, grouped by fingerprint) → Control → Errors; server 500s are recorded too.
  **Chat tools** (`messages/chatTools.ts`, mounted before conversationsRouter): pins, mark unread, send later
  (sweep every 15 s via `postScheduledText`). **Quiet hours** (`users.quiet_hours`): phones' pushes treat
  them like Do not disturb (`push/quiet.ts`); desktop/web/phone apps silence sounds themselves. Desktop:
  one allow-listed gateway `window.glofly.tools.request` for these routes; the chat view draws only the
  newest 150 messages (more on scroll up) and has scroll anchoring off.
- **0.7.4 (Oct 20, 2026): the polish round** (project doc `glofly-release-0.7.4.md`, migration 0034 with hand-added
  data backfills at the end). Approved mockups: "Glofly 0.7.5 Polish Mockups" and "Glofly Constellations Polish
  Mockups" canvases; keep screens matching them. App-wide: welcome flow (`WelcomeFlow`, `lib/welcome.ts`), one motion
  system (`lib/motion.ts`, phones `ui/motion.tsx`), dark depth tokens + light `--glo-faint` ≥ 4.5:1 (`assets/main.css`,
  phones `ui/theme.ts`), empty scenes (`EmptyScene`), Ctrl+K `QuickSwitcher` + Ctrl+/ `ShortcutSheet`, outbox with
  optional `clientId` dedupe on POST messages (Redis `sendclient:*`), photo viewer, camera-off `TileGlow`, Reply in
  desktop notifications + Jump List/Dock menu (`main/shortcuts.ts`, `taskbar-core.ts`). Constellations:
  `server/src/constellations/community.ts` (accent/banner/rules/welcome, `/c/:code` public invite page via Caddy,
  join/milestone/birthday lines as `eventLine4`), `communityTools.ts` + `automod.ts`/`events.ts`/`inbox.ts` (search,
  events + `events` permission, AutoMod in the nebula send path, Inbox), voice preview pass (`previewToken`,
  subscribe-only). Self-assigned roles are labels only (never permissions). Sounds are ON HOLD (`glofly-on-hold.md`).
- **0.8.2 (Oct 21, 2026): Control for iPhone + new Control tools** (project doc `glofly-release-0.8.2.md`, migration 0036).
  `apps/control-mobile` = Glofly Control for iPhone (Expo, iOS only, `com.glofly.control`, TestFlight internal only,
  JS only). It reuses `apps/control/src/renderer/src/lib/api.ts` (supplies its own `window.control.call`). Phones are
  approved once from desktop Control at home (`admin/devices.ts`: pair code → the phone's P-256 public key); every phone
  request is signed (`X-Control-Device/Time/Nonce/Signature`, spec at the top of devices.ts), which lets it past the
  ADMIN_IPS check (server `admin/network.ts` and Caddy's `not header X-Control-Device *`). Phone sessions: 30 min,
  bound to that phone (`admin_sessions.device_id`), never to a network; desktop sessions stay IP-bound. Alerts
  (`admin/alerts.ts`: APNs `sendControlAlert` to topic com.glofly.control, minute sweep, `admin_alerts` table) +
  the `watchdog` compose service (`src/watchdog.ts`, pushes "server down/back"). Uptime: heartbeat in server_settings,
  `uptime_events` (gap at startup = outage unless `noteStopping` said restart/update). `admin/ops.ts`: quick notes,
  Lockdown (state in `admin/lockdown.ts`; `lockedDown(userId)` must be checked by new ways to add friends, join or post
  in constellations), end all calls, uptime. `admin/inbox.ts`: "Message as Glofly team" = user_notices kind "message"
  (+ allow_reply), replies POST /notices/:id/reply → team_replies → Control Inbox; apps show "Glofly Team · Official"
  with a reply box, older apps show it like a warning. Constellations: `frozen_at` (read-only, no joins:
  `perms.ts frozen`) and `invites_off_at` (links dead, none made). Add a friend works for any account now.
- **0.8.5 Control round (Oct 28, 2026)** (project doc `glofly-release-0.8.5.md`, migrations 0038–0039): Control → Insights
  (`admin/insights.ts`: calls, people, features, funnel; also `/admin/live`, `/admin/deletions`, account Support view and
  data export), cost alerts + monthly budget + GIF meter (`admin/usage.ts`, `sweepCosts`, `messages/gifMeter.ts`).
  `active_days` is written from requireAuth via `activity.ts`: keep its imports to leaves (an import of social/glows
  made a cycle that crashed the server at start; the time zone is in `src/timeZone.ts`). Desktop Control's main
  process only allows listed routes (`main/api.ts ALLOWED`): add new Control routes there too. Control for iPhone:
  Face ID sign-in for 14 days (`POST /admin/auth/resume`, `admin_devices.remember_*`, test `test/faceid.e2e.ts`).
- **Next (Nov 11, 2026):** 0.10.0 (communities round 2) is released. Campfire is merged into `dev` and ships as 0.11.0
  (project doc `glofly-release-0.11.0.md`); then Campfire Round C (`glofly-campfire-next.md`).
- **0.8.6 (Oct 28, 2026): update on every launch, Windows + Mac** (project doc `glofly-release-0.8.6.md`).
  `src/main/launchUpdate.ts` runs before Glofly's window opens (`openGlofly` in index.ts starts everything
  else, once); the window is its own page `src/renderer/updater.html` + `src/renderer/src/updater/` (no
  preload: the main process calls `window.gfUpdate(view)`; view type in `src/preload/launch-update.d.ts`).
  Approved design: the "Glofly Desktop Updater" canvas; keep it matching. Never blocks opening (5 s check
  timeout, 30 s stall, slow downloads finish in the background); `launch-update.json` in the user folder counts
  install tries (2 failures → skipped at launch, reported as where "updater"); sign-in launches show no window.
  `updater.ts setUpUpdates()` configures electron-updater once for both. `npm run updater-preview` shows it.
- **0.8.7 (Oct 29–30, 2026)** (project doc `glofly-release-0.8.7.md`, migration 0040): new call/message/login/log-off
  sounds + "Message sent" row (`ROW_CHOICES` in desktop `lib/sounds.ts`, shared `PHONE_MESSAGE_SOUNDS`); generators in
  `tools/sounds/`. Friends coming online = `users.online_alerts_mode` all/selected/none (old boolean kept in step).
  Desktop: login sound on a restored session (not `--glofly-hidden` launches, not web); quitting plays the log-off
  sound first (`src/main/goodbye.ts`; skipped for update installs via `markQuitting` and for shutdown).
  Also 0.8.7: Go live `notify` (POST /broadcasts, default true), viewer names + "started watching" toast; "Free to hang"
  (was "Want to hang?"); Mac welcome notification once (`glofly.macNotifyAsked`) so macOS asks for permission (no
  permission = no pop-ups and no Dock badge); screen sound problems report to Control → Errors (where "screen sound").
- **0.9.0 communities release (Nov 7, 2026)** (project docs `glofly-release-0.9.0.md`, `glofly-communities-round-progress.md`, migrations 0041–0050):
  API keys/bot API (`/api/v1`, `integrations/`), webhooks, Glofly tools (`tools/`), Sign in with Glofly (`oauth/`),
  Linked game servers (`integrations/gameLinks.ts`), bridges (`messages:read`, `integrations/readers.ts`), docs `/docs/api`.
  **Threads + forum nebulas** (`threads/`): replies are messages in the nebula's own conversation with `thread_id`; anything
  that shows a nebula's timeline must filter with `inNebulaTimeline()` (threads/timeline.ts). Apps that know forums send
  `X-Glofly-Features: threads`; for others `threads/legacy.ts` turns forum nebulas into read-only text in every JSON answer.
  **Notifications 4.2**: per-constellation window (`PUT /constellations/:id/notify` takes mute/ignoreEveryone/
  ignoreRoles/followAlerts; `laterMute` = nebula or constellation mute). @everyone/@here/@Role only count with the
  `mentionEveryone` permission or a `mentionable` role (`constellations/groupMentions.ts`); who it reached is kept in
  `messages.group_mentions` (server only): anything counting "mentions me" must use `mentionsUserSql`.
  **Onboarding 4.3** (`constellations/onboarding.ts`): with it on, `nebulas.optional` nebulas are only seen by
  people who picked them (`constellation_members.shown_nebulas`), enforced in `access.ts` like role-only nebulas.
  **FiveM/RedM** (project doc `glofly-fivem-redm.md`): `KNOWN_GAME_PATTERNS` (desktop), cfx.re/join cards (`games/cfx.ts`,
  lookup OFF until `CFX_SERVER_LOOKUP=on`), the Glofly Whitelist resource in `game-integrations/fivem/` (test: `test/run.py`).
  **Sign in with Glofly is only for Glofly's own apps** (Gloslate, Tablespin; Chip, Nov 7): apps are made only in Glofly
  Control → Sign-in apps (`admin/oauthApps.ts`, `owner_id` null, migration 0051); the Glofly apps have no Developer page;
  the server refuses any app not `first_party`. Don't reopen it to outside developers without Chip.
  **Legal (0.9.0):** `site/developer-terms.html` covers bots, webhooks, bridges and game servers (API keys show the notice).
  A new kind of data shared with apps, bots or game servers must be added to `site/privacy.html`.
  Member counts leave out bots (`users.bot`). Next: roadmap 4.4 moderation, 4.5 stage/announcement nebulas, 4.6 scale (mockups first).
- **0.9.1 (Nov 8, 2026): polish + profiles 2.0** (project doc `glofly-release-0.9.1.md`, migration 0052). Approved canvas
  "Glofly profiles"; keep screens matching it. Server `profile/board.ts` (privacy, board checks, mutuals, activity) +
  `profile/routes.ts` (`/users/me/header`, `/headers/:userId/:version`, `/users/:id/mutuals`, `/users/:id/activity`); shared
  `profiles.ts`. A new kind of profile data must follow `shows()` (board/activity/mutuals privacy; restricted = friends
  only) and be added to `site/privacy.html`. Desktop: `ProfileBoard.tsx` (card tabs), `ProfileSettings.tsx` (Settings →
  Profile); phones: `src/profiles/`, `app/(main)/edit-board.tsx`. **Game pictures** (`games/igdb.ts`, migration 0053
  `game_art`): only the server talks to IGDB (IGDB_CLIENT_ID/SECRET), only game names; covers served by Glofly at
  `/games/cover/:id` (desktop `glofly-media://game-covers/<id>`); show "Game info by IGDB" wherever covers or search
  results appear. IGDB is free for non-commercial use: a paid Glofly needs a Twitch partnership first. The sandbox can't
  reach Twitch/IGDB: test with `test/igdb.e2e.ts` (stand-in, see its header).
- **0.9.2 bulk round (Nov 8, 2026; code comments call it "0.9.3")** (project doc `glofly-release-0.9.2.md`, migrations 0054–0057).
  Windows: Glofly's own toasts (`main/toastXml.ts`; presses come back through `Notification.handleActivation`;
  buttons in `TOAST_BUTTONS`, keys like `live:<userId>` / `golive:<userId>`). Formatting: shared `format.ts`
  (parser + code highlighter; previews use `plainFormatted`). Forwarding: `messages.forwarded`, POST
  `/conversations/messages/:id/forward`, `constellations.forwarding_off`. Sidebar pins: `constellation_members.sidebar_pin`.
  **Connections** (`src/connections/`: providers, live, steam, youtube, routes, hooks): Steam OpenID + Web API, Twitch
  and Kick OAuth (tokens used once, then revoked), `linked_accounts`, `stream_watches` (shared listening per channel),
  `users.muted_live_alerts`; webhooks `/hooks/twitch` (HMAC), `/hooks/kick` (RSA), `/hooks/youtube` (WebSub, HMAC-SHA1);
  index.ts keeps `rawBody` for the first two. Stand-ins via `*_URL` env (see `test/connections.e2e.ts`). Live events
  `connections:changed`, `friend:live` (modern-only). **Live alerts** (`constellations/liveAlerts.ts`): `messages.live_card`
  + a link preview for older apps; pings checked when chosen (`groupMentionsFor(..., trusted)`); members' streams
  respect Lockdown. **Kick in Watch Together** (`WatchSite` 'kick', feature `watchKick`, `?sites=2`, `siteLevel` in
  calls/watch.ts). Desktop Twitch/Kick play in a `<webview>` of the player page (`main/watchView.ts` locks it down;
  preload `watchHost.ts`). A new kind of linked data must be added to `site/privacy.html`.
- **Communities round 2 (Nov 11, 2026; suggested 0.10.0, on `dev`)** (project doc `glofly-communities-round-2.md`,
  migrations 0058–0062; the `campfire` branch's 0058–0060 get renumbered when it merges). Approved canvas "Glofly
  communities round 2"; keep screens matching it. **Night watch** (`constellations/nightwatch.ts`, `safety.ts`,
  `raid.ts`): reports, mod log (180 days), ban reasons + appeals, raid protection, verification, mention cap.
  **Custom emoji + stickers** (`emoji/routes.ts`, `/emoji/…` passes the apps' gateways). **Stage + announcement
  nebulas** (`stages/`): listeners get receive-only hidden LiveKit passes (`stageToken`), presence in memory with
  30 s pings; announcement posts are copied into followers' nebulas (`crosspost`), edits/deletes follow; apps that
  don't send feature `round2` get both kinds as read-only text (`threads/legacy.ts`). `toolHooks` now allows several
  listeners per hook. **Big constellations**: up to 25,000 members; over 1,000 the detail lists staff + people
  around (`membersPartial`, `memberCount`) and `GET …/members` pages/searches; send fan-out through `emitToUsers`
  (one encode) and `onlineNow`; per-nebula/per-constellation limits (`constellations/busy.ts`); unread capped at
  1,000. Control → Insights → Big constellations (`admin/bigConstellations.ts`). Load test:
  `test/load/bigConstellation.ts`. **Discord bridge** (`bridge/`): one Glofly Bridge bot (needs DISCORD_CLIENT_ID,
  DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN; stand-in `test/discordStandIn.ts`), acts as a bot member with an API key
  so the "shared with" notice shows; bridged messages carry `bridged` (body starts "name: " for older apps).
  New kinds of data shared with others → `site/privacy.html`.
- **0.9.3 (Nov 9, 2026)** (project doc `glofly-release-0.9.3.md`): fixes after 0.9.2 (desktop webview queues player
  commands until dom-ready; live streams get the tap-to-start path in `watchSyncStep`; any change request bumps
  "last seen", `noteSeen`) + **Hop** (approved canvas "Glofly Dock Hop"): faces hop on a new message
  (`data-hop` + desktop `lib/hop.ts`; phones `src/lib/hop.ts` + `ui/HopFace.tsx`), off per device in Settings.
  **Contrast** (Settings → Appearance; Match system/Standard/High, per device): desktop/web `:root[data-contrast='high']`
  token overrides in `main.css` (set by `lib/appearance.ts`, follows `prefers-contrast: more`); phones `useHighContrast()`
  overlays in `ui/theme.ts` (follows iOS Increase Contrast / Android high text contrast). New colors: use the tokens so
  they follow it. The night sky's own approved colors are unchanged.
- **Campfire (Nov 9–11, 2026; merged into `dev` Nov 11, ships as 0.11.0):** a 5e virtual tabletop inside calls (project
  docs `glofly-campfire.md` = what's built, `glofly-campfire-next.md` = next rounds, `glofly-release-0.11.0.md`). Spec
  `docs/campfire/SPEC.md`, approved boards `docs/design/campfire/`. Server `src/campfire/` (all fog/GM-only filtering is
  server-side; players never receive hidden things), shared `packages/shared/src/campfire/`, desktop
  `renderer/src/campfire/`, phones `src/campfire/`. Migrations 0063–0065 (renumbered from the branch's 0058–0060 at the
  merge); Round C's is 0067 (0066 = the Nov 14 robustness indexes). Apps send feature `campfire` (with `threads, round2`). Never "D&D" in the product (say 5e);
  SRD content only with the CC BY 4.0 credit. The `campfire` branch is no longer needed (Round C goes on `dev`).
- **0.11.2 (Nov 11, 2026): Campfire fixes after the first play test** (project doc `glofly-release-0.11.2.md`). Built
  pieces can carry `hidden: true` and `layer` (named `BuiltMap.layers`, hidden layers hide their pieces): shared
  `shownToPlayers` / `builtForPlayer` drop them, the layer list and both marks for players (`sceneOut` is the only
  way a scene leaves the server; keep it that way). Apps that keep the marks send feature `campfire2`; for older apps
  the scene PATCH runs `carryHidden` so saving never unhides. No migration (it's all in `campfire_scenes.built`).
  Builder: multi-select (Shift-click / Shift-drag), move any piece, corner handles resize, Ctrl+C/X/V/D/A, H hides
  (`campfire/pieces.ts`); GM table: `HiddenMenu.tsx`. Shift or Alt places freely (no snapping). Drags let go when the
  button is up but the release was lost (`buttons === 0`, lost capture). The Glofly dock (DmDock) is on the table
  (`CampfireLayer dock`, "Chats" raises it with `glofly:dock-show`) and its chats send and show pictures.
  `.avatar-photo` is absolutely placed: any box holding one needs `position: relative` (a global `:where()` rule
  now does it; Campfire's top bar showed a profile photo across the whole window).
- **What's new (0.11.3):** every release adds an entry at the TOP of `WHATS_NEW` in `packages/shared/src/whatsNew.ts`
  (plain words, what people can do now; `on: [...]` limits an item to desktop/web/phone). Every app shows newer notes
  once after an update (desktop/web `lib/whatsNew.ts` + `components/WhatsNew.tsx`, phones `lib/whatsNew.ts` +
  `ui/WhatsNew.tsx`), never to brand-new accounts; Settings → About → What's new shows them again.
- **0.11.4 (on `dev`, Nov 24, 2026)** (project doc `glofly-release-0.11.4.md`): GIPHY results are cached in Redis per rating
  (`messages/gifs.ts`; family accounts keep their own G-only entries). Campfire's attack range rules live in shared
  `campfire/attackFlow.ts` (desktop and phones both use them); phones arm an attack, then tap the target (`startAttack` in
  `apps/mobile/src/campfire/actions.ts`), and game masters hide/show the picked token (`layer` 'gm'/'tokens').
  **See what you're playing** (approved canvas "Glofly: See what you're playing"): desktop/web `components/MyGame.tsx`
  (name panel line + card), phones `src/ui/MyGame.tsx` (Settings card + sheet). Windows always looks for games now
  (shared only while "Show what I'm playing" is on). `GET /users/me/status` adds `activity`/`activityFromSteam`;
  `PUT /users/me/activity-sharing` reaches open Windows computers only (feature `activityRemote`, event `activity:remote`).
- **Discord bridge round (Nov 28, 2026; ships in 0.12.0)** (project doc `glofly-discord-bridge-nov28.md`, migration 0067,
  so Campfire Round C's planned 0067 becomes 0068). Approved canvas "Glofly Discord bridge setup"; keep screens matching
  it. Desktop/web: `DiscordSetup.tsx` (opens when the bot joins with nothing paired, and from "Set up channels"; shared
  `suggestNebula` pre-picks same-name nebulas), `DiscordBridgePage.tsx` (Discord channels beside nebulas, `+ New #name`).
  `POST …/discord/pairs` also takes `{ discordChannelId, newNebula: true }` (`newNebulaName`; category named like the
  Discord one, else the first open one). **Who's in voice** (`bridge/voice.ts`, table `discord_bridge_voice`): a Discord
  voice channel pairs with a voice nebula (presence only, no sound). Gateway intent GUILD_VOICE_STATES; Discord people go
  on `VoiceNebulaState.discord` (kept by `setDiscordVoice` in constellations/voice.ts, present while paired, even empty;
  apps must keep a voice state that has `discord` even with no Glofly people). Glofly people go to Discord as one bot
  message in the voice channel's chat, edited in place (`onVoiceAnnounced`). Webhook avatars use signed public addresses
  (`bridge/avatars.ts`, `/bridge/glofly-avatars/...`): Discord can't sign in to load `/avatars/...`. Pictures/files go to
  Discord as attachments (`discordFiles`, up to 10 MB). Control's new-account alerts and morning summary leave out bots.
- **0.12.0 (Nov 28, 2026): the visual overhaul** (project docs `glofly-release-0.12.0.md`, `glofly-sidebar-round-brief.md`;
  migrations 0067 Discord voice, 0068 `conversation_members.cleared_at` + `discord_bridges.new_channels`, 0069
  `users.constellation_folders`). Approved canvas "Glofly constellation sidebar ideas" (boards 1–5, 2b, 8); keep screens
  matching it. **Clear chat (just for you)**: `messages/cleared.ts notClearedBy(userId)` filters history, search, the
  sidebar's last message and pins for every app version; unread counts skip it too. Anything new that shows a person's own
  messages must use it. `POST /conversations/:id/clear` and `/clear/undo` (chatTools; desktop/web gateways allow them),
  live `conversation:cleared`. **Discord auto-bridge** (`settings.autoBridge`, default on): `CHANNEL_CREATE` pairs an
  unbridged same-name nebula; no match → `discord_bridges.new_channels` + `discord:newChannel` to managers
  (`DiscordNewChannels.tsx`); channels hidden from @everyone (shared `hiddenFromEveryone`) never; all pairing goes
  through `pairChannel()`. **Folders**: shared `cleanFolders` / `railItems` / `railOrder`, `GET/PUT /constellations/folders`,
  `GET /constellations` returns `folders`; joins land at the bottom once someone has arranged (members.ts). Desktop
  `constellations/StripRail.tsx` (drag, folders, swirl); phones `constellations/Folders.tsx` (folder cards, Arrange).
  **Looks**: `constellations/Looks.css` sets the rail/sidebar `--cx-*` variables per `:root[data-cx-look]`
  (`lib/appearance.ts`, per device); use the variables for any new rail/sidebar color. Quiet banner in the sidebar; the
  colored banner stays on the welcome screen, invite page and dashboard card. Board 1: Manage/Options + You buttons.
  **Main sidebar** (board 4): tabs, sections (`components/SidebarSections.tsx`, prefs in `lib/sectionPrefs.ts`),
  nebulas open in `components/MainNebulaView.tsx`. **Phones**: chat style Rows (default) / Moments
  (`usePhonePrefs().chatStyle`; `chat/MessageRow.tsx`, `constellations/NebulaRow.tsx`), no bubbles.
- **0.12.1 (Nov 28, 2026): the cleaner phone layout** (project doc `glofly-release-0.12.1.md`; phones only, JS only, ships as an
  over-the-air update). Approved canvas "Glofly cleaner phone layout" (boards E and F); keep screens matching it. Tabs are a
  floating dock (`ui/Dock.tsx`: `dockColors` follows accent + light/dark + high contrast; `useDockSpace()` = the bottom room
  every tab list needs; `useChipColors()` for picked filter chips): Chats · Friends · Constellations (tap = fly in, hold/swipe
  up = nebula dock) · Settings. Groups moved inside Friends (switch Friends / Groups / Constellations, `useFriendsSide`;
  `GroupsList` exported from `(tabs)/groups.tsx`, whose route stays for links and the iPad). Friends → Constellations =
  `constellations/NewsReplies.tsx` (nebula news + quick reply via `sendText`). Chats: search pill + pencil, chips All /
  Unread / Friends / Groups / Nebulas, no FAB. Night side: `NightTabBar` is a floating dark dock (night colors, not the
  accent), `FireflyMark` is the real firefly image, dashboard cards redone (`Card` in constellations/index.tsx). The What's
  new entry 0.12.1 covers both: the phone layout (phone items) and the desktop/web polish below.
- **0.12.1 desktop/web (Nov 28, 2026; same release as the phone layout): polish before 1.0.** Approved canvas "Glofly sidebar constellation bubbles"
  (option A). `constellations/SidebarBubbles.tsx` = every constellation as a bubble under the sidebar's Constellations
  heading (ChatList `nebulas.bubbles`); a click opens a side menu that reuses HomeDock's exported `NebulaList` /
  `NebulaMini` (text nebulas open their chat right there); bubbles hop via `queueHop('cx:<id>')` when a card's
  unread+mentions go up. Sidebar-pinned constellations (`sidebarPin`, max 5) come first in the row (SidebarPins.tsx is
  gone; right-click a bubble to pin/unpin/move). Drag a nebula from the home dock onto the sidebar to pin it (`NEBULA_DRAG` in HomeDock,
  drop in MainScreen). Sidebar tabs: the picked tab is a sliding pill in `--glo-accent` (`.sidebar-tabs-pill`,
  positioned from MainScreen), Constellations has no colour of its own. Dock mini chats show Discord-bridged
  authors. What's new 0.12.1 is on top of 0.12.0's notes, with the FiveM/RedM line for everyone (project doc
  `glofly-release-0.12.1.md`).
- **0.12.2 (Nov 28, 2026, desktop/web; project doc `glofly-release-0.12.2.md`):** a nebula's chat opens BESIDE its
  constellation's list (sidebar bubbles' side menu and the home dock, `besideLeft` in HomeDock; narrow windows swap
  instead) and closing it leaves the list open. `.hd-mini` is dark in dark mode (overrides at the end of HomeDock.css).
  The folder swirl is portalled to body at the folder's spot (`cx-swirl--fixed`, `data-folder-id`) so the rail's
  scrolling list can't clip it. The quick hop home (`.cx-night.leave.cx-quick`) closes the night back into the circle it
  opened from (`cxNightClose`) while home settles in (`cxHomeSettle`); no sliding apart, no blur. What's new: the 0.12.1
  notes became the 0.12.2 entry (shown again) with "New: the Discord bridge" first, for everyone.
- **0.12.3 (Nov 28, 2026, phones only, over the air; project doc `glofly-release-0.12.3.md`):** canvas "Glofly cleaner
  phone layout" row G. Night dock (`NightTabBar`): firefly (tap/hold/swipe up = the chat sheet, `openDmDock`) ·
  Constellations (galaxy: last constellation, else the first; `ConstellationsTab` flies there from Chats too) · Activity
  (bell, the old Inbox, `mentions.tsx`) · Explore (compass, the old dashboard `constellations/index.tsx`) · You. The phone
  constellation screen: `IconStrip` starts with the firefly (tap = `flyHome` closing into the tap point) and
  `ConstellationBanner` is a compact card (Invite + Manage/Options as round buttons). The chat sheet (`ChatHeads` in
  dock.tsx) has "Open Glofly", staggered faces and the newest unread with Reply; `InlineSheet grow` springs it out of the
  firefly. The way home: `NightClip` (transition.tsx) closes the night into a circle (`nightClose`, `flyHome(..., { from })`)
  while home settles (`homeSettle`); no slide.
- **0.12.4 (Nov 30, 2026, desktop/web; project doc `glofly-release-0.12.4.md`):** the main sidebar's bubble row shows the
  rail's folders (`useConstellationCards().folders` from GET /constellations; `railItems` after the pinned ones): a
  closed folder is a tinted 2×2 tile, a click opens it in place (this device only; the rail keeps its own open state).
  StripRail fires `glofly:folders-changed` after saving folders so the sidebar reloads. The folder swirl follows the
  folder with requestAnimationFrame for its 1.6 s (it was measured before the rail re-flowed and landed off the folder).
