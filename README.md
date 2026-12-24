<p align="center">
  <img src="site/logo.svg" width="96" alt="Glofly logo">
</p>

<h1 align="center">Glofly</h1>

<p align="center">A cross-platform messenger with voice and video calls, communities and a 5e tabletop.</p>

<p align="center">
  <a href="https://glofly.app"><b>glofly.app</b></a> ·
  <a href="https://chat.glofly.app/?demo=github"><b>Try the demo</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20iOS%20%7C%20Android%20%7C%20Web-f7841f" alt="Platform: Windows, macOS, iOS, Android, Web">
</p>

## Why I built this

Part of it was practical. My family is spread out across iPhones, Android phones and computers, so FaceTime never worked for everyone. My friends also wanted one place to chat, hang out and run their 5e campaigns, without a chat app in one window and a tabletop site in another.

The other part is that I've always wanted to know how real-time apps actually work. A message showing up instantly, or someone going from Online to Away, looks simple. Behind it are questions like: what happens when the Wi-Fi drops halfway through sending, how do three of your devices agree on what's unread, and how does a new server keep working with the app someone installed last month? Glofly is how I learned the answers, by building all of it: chats, calls, communities, and Campfire, a 5e tabletop you can open during a call.

<p align="center">
  <img src="docs/screenshots/chat.png" alt="Chatting one-on-one in Glofly">
  <br><sub>The desktop app</sub>
</p>

## What it does

- **Chats.** One-on-one and group chats with replies, reactions, photos, files, voice messages, GIFs, polls, formatting, search and "send later."
- **Calls.** Voice and video calls with up to 25 people, screen sharing with computer sound, and ringing on the lock screen for phones.
- **Watch Together.** YouTube, Twitch, Vimeo, Dailymotion and Kick kept in sync for everyone in a call.
- **Constellations.** Communities of up to 25,000 members with roles, text, voice, forum, stage and announcement channels, folders, moderation tools and custom emoji.
- **Campfire.** A 5e tabletop inside calls: maps with fog of war, tokens, a character builder, shared dice and initiative.
- **Connections.** A two-way Discord bridge (messages, voice messages and who's in voice), Steam for "what I'm playing" and game time, live alerts from Twitch, Kick and YouTube, a bot API, and "Sign in with Glofly," which my roommate expense app, Gloslate, uses for its accounts.

## Tech stack

Everything is TypeScript. The server and all of the apps share one package of types and rules (`@glofly/shared`), so a change to the API shows up as a type error everywhere it matters.

| Part | Tech | Why |
|---|---|---|
| Server | Node.js, Express 5, Socket.IO | I already knew TypeScript, and using it on the server too means every app shares the same types. Socket.IO's reconnect handling saved me from writing my own. |
| Database | PostgreSQL + Drizzle ORM, Redis | Messages, memberships and permissions are relational, so Postgres was the obvious fit. Drizzle gives typed queries and plain SQL migration files I can read. Redis holds what changes every few seconds: who's online, rate limits. |
| Calls | LiveKit (WebRTC) | Writing my own media server wasn't realistic. LiveKit Cloud's free tier covered testing, and it's open source, so I can host it myself later without changing the apps. |
| Desktop | Electron + React + Vite | Electron uses more memory than a native app, but one codebase for Windows and Mac was worth it as one person. |
| Web | The desktop screens in the browser | Same React code as desktop, so the web version costs very little to keep up. The few differences (cookie sign-in, touch layouts) sit behind one `isWeb` check. |
| Phones | React Native (Expo), plus Swift and Kotlin | Most fixes ship over the air without waiting on store review. Lock-screen call ringing and some audio needed native code, and those changes still need a store build. |
| Hosting | AWS (EC2, RDS, S3), Docker Compose, Caddy | I already had an AWS account. One EC2 server keeps costs down, RDS handles database backups, and I picked Caddy so I'd never renew an HTTPS certificate by hand. |

## How it works

```mermaid
flowchart LR
  D["Desktop + web (Electron / browser)"] --> S
  M["Phones (Expo: iPhone, Android)"] --> S
  C["Glofly Control (admin apps)"] --> S
  S["API server (Express + Socket.IO)"] --> P[("PostgreSQL: accounts, chats, communities")]
  S --> R[("Redis: presence, rate limits")]
  S --> F[("S3: photos, files")]
  S --> N["Push (Apple, Google, web push)"]
  S --> X["Discord bridge (bot + webhooks)"]
  D -. voice + video .-> L["LiveKit (apps join with a token from the API)"]
  M -. voice + video .-> L
```

### How a few key pieces work

**Signing in.** Passwords are hashed with Argon2id, and two-step sign-in (an emailed code) and QR-code sign-in from your phone are both available. Each sign-in creates a random session token. The server stores only a SHA-256 hash of it, so a database leak doesn't hand out working sessions. Desktop and phones keep the token in the operating system's secure storage. The browser version uses an httpOnly cookie with CSRF protection.

**Permissions.** The server never trusts the app about who you are or what you can see. Every request is identified from its session, and every read or write checks membership on the server. Asking for a chat you're not in gets "not found," so changing an ID in a request reveals nothing.

**Sending a message.** The app sends an HTTP request. The server checks your session, your membership, the rate limit and the content, then saves the message in a database transaction. It then pushes it over Socket.IO to every member's private room, which reaches all their signed-in devices. Phones that aren't open get a push notification.

**Presence.** Each connected device keeps a key alive in Redis with a heartbeat. Idle devices count as Away. A clean disconnect waits a few seconds before showing "offline," so a Wi-Fi blip doesn't flicker your status. A crashed device is caught when its key expires.

**Shipping safely.** Database migrations only add things, and the server keeps working with the previous app versions, since people update at different times. One command (`npm run release`) versions, tags and builds a release.

**Scaling.** Constellations go up to 25,000 members. I load-tested that size, and member lists load in pages so a big community doesn't send everyone the whole list. Calls run on LiveKit Cloud today, and because LiveKit is open source, they can move to my own servers later without changing the apps.

**Getting updates to people.** The desktop app checks for an update every time it opens and installs it before the window appears. If it has been open for more than 4 hours, it asks the user to update. The web version always loads the newest release. On phones, most updates arrive over the air in the background, with no App Store or Play Store review. Only changes to native code need a new store build. That was one of the main reasons I chose React Native and Expo: one codebase for iPhone and Android, and fixes that reach everyone the same day.

## Glofly Control: the admin side

Admin tools aren't hidden pages in the main app. They're two separate apps, Glofly Control for desktop and iPhone, with their own sign-in and stricter security than a normal account.

- **What it does.** Account support, moderation and reports, a live dashboard of usage and costs, error reports from every app, uptime tracking, and push alerts to my phone if the server goes down.
- **Emergency controls.** "Pause Glofly" for maintenance, "Lockdown" to stop new joins and posts during an attack, and "End all calls."
- **Security.** Every admin sign-in needs a password plus an authenticator code, and sessions are short. Control only works from my home network or from devices I've approved: my iPhone and my other computers sign every request with a key that never leaves the device, so a stolen password alone gets nowhere.
- **Audit log.** Every admin action is recorded, and the database itself refuses to change or delete those records.

## Problems I ran into

### Call layouts took the most trial and error

This is the part of Glofly I rebuilt the most. The rules sound easy: cameras fill their box with no black bars, and a shared screen is never cropped, because people need to read it. Making that hold in a window of any size, on any monitor, took several rounds:

- **Round 1: fill everything.** Every tile used `object-fit: cover`, and a shared screen read the video's real width and height to size its own box, so code and text stayed readable. It looked right on my test setup.
- **Round 2: my 32" monitor broke it.** On my first real calls, the call panel stretched into a wide, short strip. Cameras set to "cover" got cropped down to a sliver of someone's face, and the people beside a shared screen turned into thin bands. The problem was that tiles were sized from the window, not from the space they actually had. The layouts use CSS container queries (`container-type: size` with `cqw` and `cqh` units), tiles never get wider than 16:9, and full-frame video is never more than twice as wide as it is tall.
- **Round 3: the empty band.** The tiles were finally the right shape, but now there was dead space under them and the call buttons floated far below the video. Side-by-side, pinned and screen-share views now use `aspect-ratio` with the area's height as the limit, so the call shrinks to fit its tiles and the chat gets the rest of the window.
- **Your own camera.** Your small self-view can be dragged anywhere and snaps to corners. Its spot is saved as a fraction of the free space (0 to 1 across and down), not in pixels, so it lands in the same place at any window size.
- **Phones flickered.** On iPhone, group-call video went black for a moment every time the speaker changed. The floating picture-in-picture window followed whoever was talking, and moving it swapped that person's tile between two different native video views. Every tile now keeps one native view, picture-in-picture is just switched on and off, and it stays on one person while their camera is on.

By the end, the layouts had their own automated tests that run a real call across several windows: 48 checks for two-person calls and 25 for groups, run at a 32" monitor's size and in a small 1000×700 window.

### Discord showed everyone with the default picture

The Discord bridge posts Glofly messages into Discord through a webhook, with each sender's name and photo. Discord kept showing its generic avatar instead. The webhook's `avatar_url` pointed at Glofly's normal photo route, which requires a signed-in session, so Discord's servers couldn't load it.

Making photos public would have exposed everyone's pictures to anyone with the URL pattern. Instead, the bridge sends a URL like `/bridge/glofly-avatars/<user>/<version>/<signature>.png`, where the signature is an HMAC of the user and photo version with a key derived from the bot token. The server only serves it if the signature matches, only for that person's current photo, and always as a PNG. Change your photo and the old link stops working.

### A stream title could ping a whole community

Constellations can post a card when a streamer goes live, and the card includes the stream's title. That title comes from Twitch or Kick, so anyone could set it to "@everyone" and ping every member of a big community. Mentions are now never parsed from outside text. The only ping that goes out is the one the community's owner picked in settings, and it's limited to mentions that person is already allowed to use.

## Known limitations

- **No end-to-end encryption.** Messages are encrypted in transit and the server enforces who can read what, but the server can technically read them. Adding it would mean rethinking search, link previews and moderation.
- **One server.** The API, Redis and the web app run on a single EC2 instance (the database is on RDS). If that box goes down, Glofly goes down until it's back. Fine at this size, but it's the first thing to change if usage grows.
- **Windows code signing is still being set up**, so until the first signed build, new users see a SmartScreen warning the first time they install.
- **Some connections** (Twitch, Kick, parts of the Discord bridge) have mostly been tested against stand-in servers rather than heavy real-world use.
- **Two-step sign-in by text is built but switched off** until there's a paid sending number. Email codes work today.

## What I'd do differently

- **Set up code signing on day one.** Windows auto-updates are tied to the publisher's signature, so switching from unsigned to signed later is more work than starting signed.
- **Design call layouts around container size from the start**, instead of finding out on a big monitor that window-based sizing breaks.
- **Plan for apps that update at different times from day one.** Desktop, web and phones never all update together, so every server change has to keep working with last month's apps. I ended up with rules for it (migrations only add things, and new kinds of messages fall back to plain text on older apps), but I put them in place after the first few releases instead of before.

## Run it locally

Requires Node.js 24 and Docker.

```bash
npm install
docker compose up -d                 # PostgreSQL + Redis
cp .env.example .env                 # then fill in your values
npm run db:migrate -w apps/server
npm run dev -w apps/server           # API on http://localhost:4000
npm run dev -w apps/desktop          # desktop app
```

Calls need a LiveKit project (the free LiveKit Cloud plan works). Without one, everything else still runs.

## Project structure

```
apps/
  server/          API, real-time events, database, push notifications
  desktop/         Windows + Mac app (Electron)
  web/             The browser version (reuses the desktop screens)
  mobile/          iPhone + Android app (Expo)
  control/         Admin app for desktop
  control-mobile/  Admin app for iPhone
packages/
  shared/          Types, rules and helpers shared by every app
deploy/            Docker, Caddy and server setup
site/              The glofly.app website
```

## Status

Glofly is live, with a small group of users, mostly friends and people they've invited, and a group of my friends runs their 5e campaigns in Campfire.

I built it solo, starting in October 2026, with heavy use of Claude Code. I decide what gets built, design the screens, make the architecture calls, and test and run it in production. [`CLAUDE.md`](CLAUDE.md) holds the rules the AI has to follow in this codebase.

Version 1.0 shipped in December 2026. Next up: signed Windows builds, custom map imports for Campfire, and more real-world testing of the integrations.

## Credits

Campfire includes material from the System Reference Documents 5.1 and 5.2 by Wizards of the Coast LLC, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

© 2026 Chip Mullins. All rights reserved. This repository is shared for review and isn't licensed for reuse.
