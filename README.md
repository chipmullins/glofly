<p align="center">
  <img src="site/logo.svg" width="96" alt="Glofly logo">
</p>

<h1 align="center">Glofly</h1>

<p align="center">
  A real-time messenger for Windows, Mac, iPhone, Android and the web.<br>
  Designed, built and run by Chip Mullins.
</p>

<p align="center">
  <a href="https://chat.glofly.app/?demo=github"><b>Live demo, no sign-up</b></a> ·
  <a href="https://glofly.app/how-its-built"><b>How it's built</b></a> ·
  <a href="https://www.linkedin.com/in/chipmullins"><b>LinkedIn</b></a>
</p>

<p align="center">
  <img src="docs/screenshots/chat.png" alt="A group chat in Glofly's demo, with a poll and a photo">
</p>

Glofly started with two problems. My family is spread across iPhones, Android phones and computers, so FaceTime never worked for everyone. My friends were running their 5e campaigns with a chat app in one window and a tabletop site in another.

I also wanted to know how real-time apps work underneath: how three devices agree on what's unread, or what happens when the Wi-Fi drops halfway through sending. So I built one, starting in October 2026. It has chats, group video calls, communities (called Constellations) and a 5e tabletop called Campfire. It's been on the App Store since November. The people using it are mostly my friends and people they've invited, and one group runs its campaigns on it.

**If you have three minutes,** open the [demo](https://chat.glofly.app/?demo=github) and pick "Play a scene at the game table." It shows the first problem below as it happens.

## Problems worth reading about

### Keeping secrets from a player's own app

<table>
  <tr>
    <th width="50%">What a player sees</th>
    <th width="50%">What the game master sees</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/campfire-player.png" alt="A torchlit room with an open door. Three characters are visible and most of the map is black."></td>
    <td><img src="docs/screenshots/campfire-gm.png" alt="The same moment with the whole map visible, including two skeletons waiting in the dark."></td>
  </tr>
</table>

Those are the same table a second or two apart. There are two skeletons in the next room, and the player shouldn't know that yet.

Drawing black over the hidden parts would look right, but the skeletons would still be in the data sent to the player's computer, where anyone with browser dev tools could find them. So the server works out what each character can see from the walls, doors, torches and darkvision, and sends each player only that.

The less obvious leaks each needed their own rule:

- **Moving a hidden creature sends the player nothing.** Even an event with only an ID in it would tell them something is there.
- **You can't peek by dragging.** Sight is worked out from where a character was last put down, so waving your token past a doorway reveals nothing.
- **Guessing doesn't work.** Attacking a creature you can't see gets the same "not found" as one that doesn't exist.
- **It's hard to forget.** The function that sends a map needs the viewer's sight as an argument, so leaving it out is a type error.

The tests connect as a player and check that the hidden creature's ID never shows up in anything they receive.

Code: [`vision.ts`](apps/server/src/campfire/vision.ts), [`view.ts`](apps/server/src/campfire/view.ts), [`campfire-light.e2e.ts`](apps/server/test/campfire-light.e2e.ts)

### Call layouts that broke on a bigger monitor

I rebuilt this more than anything else in Glofly. The rules sound easy: cameras fill their tile with no black bars, and a shared screen is never cropped, because people need to read it.

My first version looked right on my test setup. Then I made real calls on a 32" monitor. The call panel stretched into a wide, short strip, and everyone's camera was cropped to a sliver of their face. I had sized the tiles from the window instead of from the space they actually had.

I switched to CSS container queries, so each layout measures its own area, and stopped tiles from going wider than 16:9. That fixed the shape but left a band of dead space under the video. The last round made the call shrink to fit its tiles and gave the rest of the window back to the chat.

iPhones had a different bug. In group calls, the video went black for a moment whenever a new person spoke. Picture-in-picture follows the speaker, and moving it swapped that person's tile between two kinds of native video view. Now every tile keeps the same view, and picture-in-picture is only switched on or off.

Code: [`CallPanel.css`](apps/desktop/src/renderer/src/components/CallPanel.css), [`media.tsx`](apps/mobile/src/calls/media.tsx)

### Changing the server without breaking old apps

The web version updates when I deploy. Phones and desktops update when people open them, or later, so the server is always talking to several versions at once.

- **Database migrations only add things.** There are more than 70 so far, and none of them drops a table or a column.
- **Apps say what they understand when they connect.** New live events only go to apps that list the matching feature.
- **New kinds of messages carry a plain-text version.** An app from before Watch Together shows "started watching … together in the call" as a normal line of text.

I put these rules in place after the first few releases. I should have started with them.

Code: [`realtime.ts`](apps/server/src/realtime.ts), [`events.ts`](packages/shared/src/events.ts), [`drizzle/`](apps/server/drizzle)

### Communities with 25,000 members

Constellations were first limited to 250 people. When I raised that, I wrote a script that fills a database with made-up members and messages and times the requests an app makes.

At 12,000 members, opening a community took 536 ms and downloaded 3.2 MB, because it sent the whole member list. Now it sends the staff and whoever is around, and the rest loads in pages. That brought it down to 112 ms and 6 KB.

At the current limit of 25,000 members it takes about 140 ms, still 6 KB, and sending a message to all of them takes about 180 ms. These are median times from a local test setup, not production.

Code: [`bigConstellation.ts`](apps/server/test/load/bigConstellation.ts), [`memberPages.ts`](apps/server/src/constellations/memberPages.ts)

### Profile photos Discord couldn't load

Glofly can bridge a channel to Discord. Messages arrived there with the right name but Discord's default picture, because Glofly's photo addresses need a signed-in session and Discord's servers don't have one.

Making photos public would have fixed it and exposed everyone's picture. Instead the bridge gives Discord a signed address for one person's current photo. Only the server can create one, and it stops working when that person changes their photo.

Code: [`avatars.ts`](apps/server/src/bridge/avatars.ts)

## How it fits together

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

Almost everything is TypeScript. The server and all of the apps share one package of types and rules, so changing the API shows up as a type error in every app that uses it. The web version is the desktop app's React code running in a browser.

| Part | What I used | Why |
|---|---|---|
| Server | Node.js, Express 5, Socket.IO | I already knew TypeScript, and Socket.IO's reconnect handling saved me from writing my own. |
| Data | PostgreSQL, Drizzle, Redis | Messages, memberships and permissions are relational. Drizzle gives me typed queries and SQL migrations I can read. Redis holds what changes every few seconds, like who's online. |
| Calls | LiveKit (WebRTC) | Writing my own media server wasn't realistic. LiveKit is open source, so I can host it myself later without changing the apps. |
| Desktop | Electron, React, Vite | It uses more memory than a native app, but one codebase for Windows and Mac was worth it as one person. |
| Phones | React Native (Expo), Swift, Kotlin | Most fixes go out over the air without a store review. Lock-screen calls needed native code. |
| Hosting | AWS (EC2, RDS, S3), Docker, Caddy | One EC2 server keeps costs down, RDS handles backups, and Caddy renews the HTTPS certificates. |

## Where to look in the code

| If you're interested in | Start with |
|---|---|
| Sign-in and sessions (only a hash of each token is stored) | [`auth/sessions.ts`](apps/server/src/auth/sessions.ts) |
| Roles and permissions | [`constellations/perms.ts`](apps/server/src/constellations/perms.ts) |
| Online, away and offline across several devices | [`presence.ts`](apps/server/src/presence.ts) |
| Fetching link previews without exposing the server's network | [`messages/links.ts`](apps/server/src/messages/links.ts) |
| The admin app's sign-in, where each approved device signs its requests with its own key | [`admin/devices.ts`](apps/server/src/admin/devices.ts) |
| The demo, which builds a private world for each visitor | [`demo/seed.ts`](apps/server/src/demo/seed.ts) |
| End-to-end tests, run against a real server and database | [`apps/server/test`](apps/server/test) |

## How I worked

I built this on my own with heavy use of Claude Code. I decide what gets built, design the screens, make the architecture calls, and test and run it in production. [`CLAUDE.md`](CLAUDE.md) has the rules the AI follows in this codebase.

## What I'd do differently

- **Set up code signing on day one.** Windows ties auto-updates to the publisher's signature, so moving from unsigned to signed is more work than starting signed. I'm still finishing it, and until then new Windows users see a SmartScreen warning the first time they install.
- **Design call layouts around container size from the start,** instead of finding out on a big monitor that window-based sizing breaks.
- **Plan for old app versions from the first release,** for the reasons above.

## Known limitations

- **No end-to-end encryption.** Messages are encrypted in transit, but the server can technically read them. Changing that would mean rethinking search, link previews and moderation.
- **One server.** The API, Redis and the web app run on a single EC2 instance. If it goes down, so does Glofly. That's fine at this size, and it's the first thing I'd change if usage grew.
- **Some integrations have had little real use.** Twitch, Kick and parts of the Discord bridge were mostly tested against stand-in servers.

## Run it locally

You need Node.js 24 and Docker.

```bash
npm install
cp .env.example .env                 # then fill in your values
docker compose up -d                 # PostgreSQL + Redis
npm run db:migrate -w apps/server
npm run dev -w apps/server           # API on http://localhost:4000
npm run dev -w apps/desktop          # desktop app
```

Calls need a LiveKit project (the free LiveKit Cloud plan works). Everything else runs without one.

<details>
<summary>Folder layout</summary>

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

</details>

## Credits

Campfire includes material from the System Reference Documents 5.1 and 5.2 by Wizards of the Coast LLC, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

© 2026 Chip Mullins. All rights reserved. This repository is shared for review and isn't licensed for reuse.
