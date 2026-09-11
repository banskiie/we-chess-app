# We Chess Live — Handoff

Everything needed to pick this project up on a machine that has never seen it.
Start here, then follow the links at the bottom for depth.

> **These repos are private.** This file names infrastructure (host, paths,
> domains) because of that. It contains **no secrets** — passwords, JWT secrets
> and signing keys are listed by *name and location only*, never by value. Keep
> it that way if you edit it.

---

## What this is

A live online chess platform in three separate repositories — not a monorepo,
not npm workspaces. Three independent `git` repos that happen to sit side by
side in one folder:

```
we-chess/
├── CLAUDE.md      # workspace notes (NOT tracked — root is not a repo)
├── app/           # git@github.com:banskiie/we-chess-app.git
├── server/        # git@github.com:banskiie/we-chess-node.git
└── web/           # git@github.com:banskiie/we-chess-web.git
```

Cloning one of them gives you a third of the system. For anything involving
gameplay you need at least **`server` + `app`**.

| Repo | What it is | Stack |
|---|---|---|
| `app/` | Where people **play**. Matchmaking, live games, clocks, PGN study. | Expo SDK 56, React Native 0.85, expo-router, Zustand, TanStack Query |
| `server/` | The **canonical** API. Owns game state, clocks, legality, outcome. | Node 20 ESM, Express 5, Prisma 7 + Postgres, Redis + BullMQ, Socket.IO, Stockfish |
| `web/` | Where people **watch**. Read-only live spectator. | Next.js 16, React 19, Tailwind v4, shadcn/ui |

**The server is the single source of truth.** Both clients are thin: they render
what the server pushes and forward intent (moves, resign). Clients never decide
game-over, never own the clock, never validate legality as the final word. If
you find yourself adding authority to a client, stop — that is the one
architectural rule this project has.

There was once a duplicate backend clone at `E:\Sidelines\we-chess-node`. It
caused real bugs (edits landing in a copy that was not the running process) and
has been deleted. **`server/` is the only backend.** Before debugging a backend
change that "isn't taking effect", confirm which process is actually serving the
port.

---

## Access you need

Nothing here is a secret; these are the accounts that hold the secrets.

| Thing | Where | Notes |
|---|---|---|
| GitHub | `banskiie` | All three repos, private. Push access required. |
| Expo / EAS | `ivansinohon` | Builds, and the Android **keystore**. See warning below. |
| VPS | `root@68.178.168.222` | Docker host for the API. SSH key required. |
| Postgres (prod) | inside the VPS Docker network | Credentials live in `~/repos/we-chess-node/.env.production` on the VPS. |
| Domains | `api-wcl.we-chess.com`, `live.we-chess.com` | See the domain table below. |

> **The Android keystore lives on EAS, not in the repo.** It is managed remotely
> ("Build Credentials 5D2hV2G8dP"). Losing access to the `ivansinohon` Expo
> account means **you can no longer ship an update to an already-installed app**
> — Play Store signing is tied to that key. Before handing this project to a
> different account, either transfer the Expo project or export the keystore
> (`eas credentials`) and store it somewhere durable.

### Domains — read this before changing any URL

| Host | Points at | Careful |
|---|---|---|
| `api-wcl.we-chess.com` | **This project's API** (`server/`) | |
| `live.we-chess.com` | The spectator site (`web/`) | Share links use this. |
| `we-chess.com` | Marketing/landing | **Not** the spectator site. |
| `api.we-chess.com` | **A different project entirely** | **Do not touch.** |

`api.we-chess.com` and `api-wcl.we-chess.com` differ by four characters and
belong to different systems. Getting this wrong points the app at someone else's
backend.

---

## Local bootstrap

Bring things up in this order. The app and web are both useless without the API.

### 0. Prerequisites

- **Node 20+** and npm
- **Docker Desktop** (Postgres + Redis run in containers; nothing else does locally)
- **Android Studio** with an emulator, or a physical device with Expo Go
- Optional: `adb` on PATH — on Windows it lives at
  `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`

### 1. `server/` — start here

```bash
git clone https://github.com/banskiie/we-chess-node.git server && cd server && npm install
```

Create `.env` (it is gitignored — copy the shape from `.env.production.example`,
but use the **local** values below, not the production ones):

```
NODE_ENV=development
PORT=8000
JWT_SECRET=<any long random string for local>
JWT_ACCESS_EXPIRES=90d
DATABASE_URL="postgresql://chess_user:chess_password@localhost:5433/chess_node_db?schema=public"
REDIS_URL=redis://localhost:6380/0
CORS_ORIGIN=http://localhost:8081
STOCKFISH_PATH=stockfish
```

Note the ports: local Postgres is published on **5433** and Redis on **6380**,
deliberately off the defaults so they don't collide with anything else already
installed. Production uses 5432/6379 *inside* the Docker network.

```bash
docker compose up -d && npx prisma migrate deploy && npm run dev
```

The analysis worker is a **separate process** — run it in its own terminal when
you need engine analysis:

```bash
npm run worker
```

### 2. `app/`

```bash
git clone https://github.com/banskiie/we-chess-app.git app && cd app && npm install
```

`npm install` runs `patch-package` via `postinstall`. If you see a patch failure,
stop and fix it — the chessboard is patched and will render wrong without it.

```bash
npx expo start
```

The app defaults to `http://localhost:8000`. On an Android **emulator** that
resolves to the emulator itself, so for a physical device set your machine's LAN
IP in `.env`:

```
EXPO_PUBLIC_API_URL=http://192.168.1.237:8000
```

### 3. `web/`

```bash
git clone https://github.com/banskiie/we-chess-web.git web && cd web && npm install
```

```bash
cp .env.local.example .env.local && npm run dev
```

Serves on `http://localhost:3000` and expects the API on `8000`.

### Port map

| Port | What |
|---|---|
| 8000 | API (local dev) |
| 8001 | API (production, inside and published from the container) |
| 8081 | Expo Metro bundler |
| 3000 | Next.js spectator site |
| 5433 | Postgres (local, published) |
| 6380 | Redis (local, published) |

The 8000/8001 split is a genuine inconsistency, not a typo: `src/config/env.js`
defaults to 8001 and the local `.env` overrides it to 8000. Both clients default
to 8000. Left as-is because changing it would break every existing local setup.

---

## Deploying

The full runbook is **[`server/docs/DEPLOYMENT.md`](../../server/docs/DEPLOYMENT.md)**.
The short version:

```bash
ssh root@68.178.168.222 'cd ~/repos/we-chess-node && ./deploy.sh'
```

That pulls `main`, rebuilds the images and restarts. Migrations apply
automatically — the api container's command is `npx prisma migrate deploy && npm
start`.

**The one thing it cannot do** is update `.env.production`, which is gitignored.
When a change adds or alters an environment variable, edit that file on the VPS
by hand *before* deploying, or the new code boots against stale config.

The mobile app is built separately:

```bash
npx eas-cli@latest build --platform android --profile production
```

The `production` profile points the app at `https://api-wcl.we-chess.com`, so
**deploy the server before distributing a build**.

---

## The parts most likely to surprise you

Roughly in order of how much time they have cost.

**Socket.IO namespaces share a Manager.** `/lobby` and `/game` share one
socket.io-client Manager per host. `query` is Manager-level and gets locked by
whichever namespace connects first, so per-connection params (like `gameId`)
**must** go through `auth`, never `query`. This was the root cause of a "Missing
gameId" bug. See `app/src/socket/socketClient.ts`.

**The chessboard cannot flip after mount.** `react-native-chessboard@0.2.0` is
patched via `patch-package`. Toggling `flipped` at runtime races the board's
internal FEN/reset effects and puts pieces on wrong-coloured squares. Mount it
already-oriented, or force a remount with a changing `boardKey`. Also: the
checker pattern must **not** change when the board flips — a1 is dark from either
end, so flipping moves the pieces and edge labels only. That is what lichess and
chess.com do, and it was previously "fixed" the wrong way. See `CLAUDE.md`.

**Editing `node_modules` needs a cache clear.** After changing
`node_modules/react-native-chessboard` and regenerating the patch
(`npx patch-package react-native-chessboard`), run `npx expo start -c`. Plain
fast refresh will not pick it up.

**The server owns the clock.** The client ticks a local display clock between
syncs purely for feel. Clock authority is server-side and must stay there. The
live clock measures from `lastMoveAt`, **not** `updatedAt` — Prisma bumps
`updatedAt` on any row write, which once let a player on move refill their own
clock by toggling an unrelated setting.

**Every ongoing game is publicly watchable by default.** There is no broadcast
opt-in any more; the old `Game.isBroadcast` consent flag is bypassed for public
viewing. Users control this per-account with `allowLiveSpectate` and
`hideBroadcastName`, both defaulting to "watchable but anonymous".

**There is no paid tier.** All features are free. The `isPremium` column is still
in the schema but is dormant — left in place to avoid a destructive migration.
Do not build against it.

---

## Where the rest of the docs are

| Doc | Covers |
|---|---|
| [`app/README.md`](../README.md) | App setup, layout, scripts, building |
| [`app/docs/AUTH.md`](AUTH.md) | Sign-in, sessions, the PIN. Read before touching auth. |
| [`app/docs/TESTING.md`](TESTING.md) | How to test this codebase — there is no test runner in `app/` |
| [`server/README.md`](../../server/README.md) | API setup, endpoints, schema, jobs |
| [`server/docs/DEPLOYMENT.md`](../../server/docs/DEPLOYMENT.md) | Production runbook |
| [`web/README.md`](../../web/README.md) | Spectator site |
| [`CLAUDE.md`](../../CLAUDE.md) | Workspace-level architecture notes (untracked — root is not a repo) |

`app/AGENTS.md` and `web/AGENTS.md` hold agent-specific instructions. Note that
Expo 56 changed meaningfully from earlier versions — read the versioned docs at
`docs.expo.dev/versions/v56.0.0` rather than assuming older API shapes.

---

## Known open items

Carried forward — none of these are blocking, all are real.

- **Custom online rooms are half-wired.** `createCustomGame` / `joinCustomGame`
  exist in the API layer, but the "Custom" card on the home screen still only
  launches a local game.
- **Bottom tab bar tap targets measure 29×82dp**, under the 48dp minimum. Wide
  enough, too short.
- **The "Abandon game?" confirmation is a stock Android `AlertDialog`** and
  ignores the app's theme entirely.
- **A UI sweep is unfinished.** The Live tab, Study board settings sheet, Profile
  tab, Settings tab and the Account page have not had a visual audit pass.
- **The PIN is device-local.** It never reaches the server, so it does not follow
  an account to a new phone. Making it server-side would turn it into a real
  credential needing hashing and rate limiting — a deliberate open question, not
  an oversight.
- **The PIN is asked for on a fresh start only** — after the app was closed, or
  cleared from memory by the system. Switching to another app and back does not
  lock it; an earlier version did, and that threw away whatever screen was open
  every time someone stepped out to pick a file. The gate is set by
  `authStore.hydrate()`, which runs when the root layout mounts.
- **Every text field sits inside `KeyboardAvoid`** (`src/components/KeyboardAvoid.tsx`).
  Android does not resize an edge-to-edge window for the keyboard, Modals
  included, so React Native's KeyboardAvoidingView with Android's `behavior`
  left undefined did nothing there. A new screen or sheet with a text field
  needs one around it.
- **`web/privacy` wording may be stale** now that accounts default to
  `allowLiveSpectate: true`.
- **Backend containerisation for local dev** was deferred. Only Postgres and
  Redis run in Docker locally; the API runs on the host.
