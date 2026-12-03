# Glofly: working notes

## Git
- Commits are authored as `Chip Mullins <62738705+chipmullins@users.noreply.github.com>`, with no
  `Co-Authored-By` or `Claude-Session` trailers.
- Everyday work goes on `dev`. `main` is what's live (the server deploys from it); only push to `main`
  for a release. `main` must always be an ancestor of `dev`, or `npm run release` stops.
- Native code (Kotlin, Swift) can't be compiled locally in a sandbox. Push to a `ci/<name>` branch and
  let the Android/iOS build Actions check it, then delete the branch.

## Layout
- `apps/server`: Express + Socket.IO API, Postgres (Drizzle), Redis. `apps/desktop`: Electron (Windows +
  Mac). `apps/web`: the desktop renderer built for the browser (chat.glofly.app). `apps/mobile`: Expo
  (iPhone + Android). `apps/control`, `apps/control-mobile`: the admin apps. `packages/shared`
  (`@glofly/shared`): API types, rules and pure helpers every app uses.
- The server builds `packages/shared` to `dist/`; desktop (Vite) and mobile (Metro) read its source. A change
  there counts as a server change for releases. Tests: `npm test -w @glofly/shared`.
- The web app's Dockerfile copies only some folders: anything the renderer imports from outside
  `src/renderer` / `src/preload` needs a COPY line in `deploy/web.Dockerfile`. A new workspace needs a COPY
  line in both Dockerfiles.

## Rules that keep older apps working
- Server changes must work with the previous app versions. Migrations only add (drop things a release later).
- New message fields are optional and carry a plain-text `body`. New event types need a plain-text fallback
  in `legacyEvent` (`packages/shared/src/events.ts`); newer ones travel as `eventLine2`/`3`/`4`.
- New live events go only to apps that announce the matching feature (`auth.features`, `emitToUserByFeature`,
  `modernOnly`). Phones send `X-Glofly-Platform`; no header means desktop. Platform "web" counts as desktop.
- Every release adds an entry at the top of `WHATS_NEW` in `packages/shared/src/whatsNew.ts`.

## Server rules
- Every read and write checks access on the server. Constellation actions go through `perms.ts` (you only
  act on people ranked below you).
- New routes go after the Pause gate in `index.ts` (it answers 503 to everything but /admin, /health, /status).
- Restricted (family) accounts: any new way to add friends, find people or join groups must check
  `isRestricted` / `groupBreaksRestriction`. Lockdown: new ways to add friends, join or post must check
  `lockedDown(userId)`.
- Anything showing a nebula's timeline filters with `inNebulaTimeline()`. Anything counting "mentions me"
  uses `mentionsUserSql`. Anything showing a person's own messages uses `notClearedBy(userId)`.
- Campfire: fog and GM-only filtering happen on the server; `sceneOut` is the only way a scene leaves it.
- Keep `activity.ts` imports to leaf modules (an import cycle through it once crashed the server at start).
- Sign in with Glofly is first-party only (apps are created in Control; the server refuses others).
- Only the server talks to IGDB, GIPHY and link previews (`messages/links.ts` is the SSRF-safe fetcher).
  Show "Game info by IGDB" wherever covers appear.
- Any new kind of data shared with friends, apps, bots, game servers or bridges goes in `site/privacy.html`.

## Desktop and web
- Browser-only differences go behind `isWeb` (`lib/platform.ts`); narrow/touch CSS in `apps/web/src/web.css`.
  The web signs in with an httpOnly cookie plus a CSRF header; a web session token never works as a Bearer token.
- Desktop Control's main process only allows listed routes (`main/api.ts ALLOWED`): add new Control routes there.
- New colors use the theme tokens so High contrast and the constellation looks (`--cx-*`) follow them.
- `.avatar-photo` is absolutely positioned: its container needs `position: relative`.

## Builds
- Windows is case-insensitive: never two files whose names differ only in capitals. Check that this prints
  nothing: `git ls-files | grep -E '\.(ts|tsx|js)$' | sed -E 's/\.[a-z]+$//' | sort -f | uniq -di`
- Packaged Electron apps flip the fuses (no run-as-Node, asar integrity). The game overlay never injects into
  games (anti-cheat), so exclusive full screen isn't supported.

## Product
- Screens follow the designs in `docs/design/`; keep built screens matching them.
- Never say "D&D" in the product (say 5e). SRD content only, with the CC BY 4.0 credit.
