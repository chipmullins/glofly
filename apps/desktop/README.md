# Glofly desktop

The Windows and Mac app: Electron + React + TypeScript, built with electron-vite. The same renderer
also builds the browser version (`apps/web`).

- `src/main`: the main process (windows, notifications, auto-update, the game overlay, screen sound)
- `src/preload`: the bridge the renderer uses (`window.glofly`), limited to listed routes
- `src/renderer`: the app's screens

## Scripts

Run from the repo root with `-w apps/desktop`:

| Script | What it does |
|---|---|
| `npm run dev` | Starts the app against the local server (`http://localhost:4000`) |
| `npm run second` | A second copy with its own profile, for testing calls and chats between two accounts |
| `npm run typecheck` | Type-checks the main process and the renderer |
| `npm run lint` | ESLint |
| `npm run build:win` / `build:mac` | Installers for the live server |
| `npm run updater-preview` | Shows the update-on-launch window on its own |

Releases go through `npm run release` at the repo root, which versions, tags and builds everything.
