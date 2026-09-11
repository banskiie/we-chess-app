# We Chess Live — Handoff

Everything needed to pick this project up on a machine, or an account, that has
never seen it. **Read "Where things stand" first** — it is the state of play as of
12 September 2026 — then the rules, then whatever section you need.

> **These repos are private.** This file names infrastructure (host, paths,
> domains, account names) because of that. It contains **no secrets** —
> passwords, PINs, JWT secrets, signing keys and API keys are listed by *name
> and location only*, never by value. Keep it that way if you edit it.

---

## Where things stand (12 September 2026)

The app is **production-ready and awaiting store submission**. Backend and
website are deployed and live. The latest code is on `main` in all three repos.

| Repo | Latest commit | Deployed? |
|---|---|---|
| `app/` | `4bf00ce` — logo sizing, Android splash, Settings scrolls, bigger tab icons | Built (below); not yet in either store |
| `web/` | `86284b6` — the WE CHESS LIVE logo | **Not yet.** Run the web `deploy.sh` (see Deploying) |
| `server/` | `be9cc28` — checkmate/draw no longer leave a side to move | Yes |

### Latest production builds — all from `4bf00ce`, all on the `banskiie17` Expo account

| Build | Number | Use | Build page |
|---|---|---|---|
| Android `.aab` | versionCode **8** | Upload to Play Console | [9e16cc00](https://expo.dev/accounts/banskiie17/projects/we-chess-app/builds/9e16cc00-15cf-437a-a257-0624083768ca) |
| Android `.apk` | versionCode 9 | Sideloading / testers only — Play rejects APKs | [fa22ff95](https://expo.dev/accounts/banskiie17/projects/we-chess-app/builds/fa22ff95-c3f5-44d6-b1f7-3299de5687f2) |
| iOS `.ipa` | buildNumber **12** | Submit to App Store Connect | [4b52066c](https://expo.dev/accounts/banskiie17/projects/we-chess-app/builds/4b52066c-b60a-4f3e-8c81-a01bfc77bb79) |

Each build page has the download. EAS artifacts expire 30 days after the build;
every build is on the
[project's build list](https://expo.dev/accounts/banskiie17/projects/we-chess-app/builds).
**Do not ship anything older:** Android ≤ 7 and iOS ≤ 11 either carry the old
logo or draw the new one at full size on login, cut off on the Android splash.

### What is left, in order

1. **Submit iOS build 12.** Automatic submit fails because `eas.json` has no
   `ascAppId`. Either the owner runs this interactively (EAS asks which app):
   ```bash
   npx eas-cli@latest submit -p ios --id 4b52066c-b60a-4f3e-8c81-a01bfc77bb79
   ```
   or get the app's **Apple ID** (a number, App Store Connect → the app → App
   Information → General Information) and add it to `eas.json` under
   `submit.production.ios.ascAppId`; after that, submits run unattended.
   Builds 9–11 may already be in TestFlight — App Store Connect refused a second
   upload of 9, and **build 11 was made outside these sessions** (probably by
   the owner). None of them should go to review; 12 supersedes them.
2. **Upload Android versionCode 8** in Play Console → Production (or a testing
   track) → Create new release. Play only accepts a higher versionCode than any
   previously uploaded file. As of 12 Sep the owner had created the Play app
   (`We Chess Live`, `com.wechess.app`, Game, Free) and was filling in the
   setup tasks — *Sign in details* needs a dedicated reviewer account, typed
   in by the owner. Suggested release notes and reviewer instructions were
   drafted in the session; rewrite as needed.
3. **Rename both store listings to "We Chess Live."** The builds carry the name;
   the listings do not follow automatically.
4. **Deploy the website** (the new colours shipped earlier; the new logo has not).
5. **Store-listing chores that are the owner's to do in the consoles:** Play
   *App content* + *Data safety*, screenshots and a 1024×500 feature graphic;
   App Store privacy "nutrition label", screenshots (**iPad screenshots too** —
   `ios.supportsTablet` is `true`; set it to `false` instead to skip them), and a
   **demo account for Apple's reviewer** (the app requires sign-in). Create a
   dedicated reviewer account; the owner types its credentials into App Store
   Connect themselves.
6. **Checks still owed on a real phone** (the emulator cannot do them — see
   "Testing on the emulator"):
   - install the new build and watch the **splash**: the whole WE CHESS LIVE
     lockup should show, nothing clipped (it was only checked by simulating
     Android's circle mask);
   - press Home mid-study, come back → same screen, **no** PIN prompt;
   - a real keyboard over each text field (login, register, account, local-game
     names, Join Room, Save sheet, Study notes, Paste PGN) → field and its button
     stay visible.
7. **`eas.json` has an uncommitted edit nobody on this side made:** the
   `ios-simulator` profile's `autoIncrement` flipped `false` → `true`. It affects
   no production build. Ask the owner whether to keep or revert it before
   committing.

### What changed most recently (so you recognise it)

- **Name:** the app is **We Chess Live** everywhere a person reads it — launcher
  label, every screen, all ten languages, the website and its policies.
  Identifiers are unchanged and permanent: package / bundle ID
  `com.wechess.app`, EAS slug `we-chess-app`.
- **Look:** a light theme after the owner's other We Chess app — cream page
  `#F4F1EA`, white cards, warm-grey borders `#CFC7B8`, ink `#2B2622`, orange
  `#EF7030` for anything actionable. The single source is `app/src/theme.ts`;
  `web/src/app/globals.css` mirrors it by hand. **Change both together.**
- **Logo:** the panda over "WE CHESS LIVE" — WE CHESS black, LIVE orange. The
  master transparent file is `app/assets/images/logo-mark.png` (964×808). On
  login and welcome the logo *is* the heading (no text title under it). LIVE
  was built from the logo's own letters (E reused; I and L from E's stem and
  arm; V from the W's stroke, mirrored), so it matches the typeface.
- **Settings scrolls** (it did not, and the bottom rows were unreachable), and
  the **tab bar icons are 26dp** (were 21).
- **PIN:** asked for only on a fresh start (app closed, or cleared from memory
  by the OS). Switching apps no longer locks it. Required at registration.
- **Keyboard:** every text field is wrapped in `KeyboardAvoid` (see gotchas).
- **Opening a `.pgn`** from a file manager, mail or chat → imported into the
  Study library, opened on the board, analysed automatically.

---

## Rules for whoever picks this up

These are standing instructions from the owner. They are not suggestions.

- **Never type a password, PIN, API key or any credential into anything** —
  login screens, the emulator's PIN pad, App Store Connect, EAS prompts. Hand the
  owner the step and let them do it. This holds even for test accounts, even
  when the owner supplies the value.
- **Never SSH to the VPS or run anything against the production database.**
  Give the owner copy-pasteable commands; they run them (usually via PuTTY).
- **Never ask for key file contents in chat** (e.g. a Google service-account
  JSON). Ask for the path of the saved file instead.
- **No purchases** — EAS plan upgrades, developer fees and the like are the
  owner's to make.
- **`api.we-chess.com` belongs to a different project. Do not touch it.** This
  project's API is `api-wcl.we-chess.com`.
- **Build from the `banskiie17` Expo account only** (see Access).
- **Protected colours — do not change without asking:** the chessboard squares
  and last-move highlight, anything drawn on the board (engine arrows, eval
  bar), the move-quality glyph colours, and the semantic `danger` `#FF6B6B` /
  `live` `#5BD68A` tokens.
- **Commit or push only when asked**, and do not touch changes you did not make
  (see the `eas.json` note above).
- **Test before building.** The owner prefers bugs found and fixed on the
  emulator first, and a build only after.

---

## What this is

A live online chess platform in three separate repositories — not a monorepo,
not npm workspaces. Three independent `git` repos that happen to sit side by
side in one folder:

```
we-chess/
├── CLAUDE.md      # workspace notes (NOT tracked — root is not a repo)
├── app/           # github.com/banskiie/we-chess-app
├── server/        # github.com/banskiie/we-chess-node
└── web/           # github.com/banskiie/we-chess-web
```

| Repo | What it is | Stack |
|---|---|---|
| `app/` | Where people **play** and **study**. Matchmaking, custom rooms, local pass-and-play, live games, PGN study with an on-device engine. | Expo SDK 56, React Native 0.85, expo-router, Zustand, TanStack Query, i18n-js (10 languages) |
| `server/` | The **canonical** API. Owns game state, clocks, legality, outcome. | Node 20 ESM, Express 5, Prisma 7 + Postgres, Redis + BullMQ, Socket.IO, Stockfish |
| `web/` | Where people **watch** (read-only spectator), plus the privacy, terms and delete-account pages the stores link to. | Next.js 16, React 19, Tailwind v4, shadcn/ui |

**The server is the single source of truth.** Both clients are thin: they render
what the server pushes and forward intent (moves, resign). Clients never decide
game-over, never own the clock, never validate legality as the final word.

There was once a duplicate backend clone at `E:\Sidelines\we-chess-node`. It
caused real bugs and has been deleted. **`server/` is the only backend.**

---

## Access you need

Nothing here is a secret; these are the accounts that hold the secrets.

| Thing | Where | Notes |
|---|---|---|
| GitHub | `banskiie` | All three repos, private. |
| Expo / EAS | **`banskiie17`** | Project `@banskiie17/we-chess-app`, id `1d723b23-366b-4f3d-950a-6f364bffd49b` (set in `app.json` as `owner` + `extra.eas.projectId`). |
| Android signing | EAS, "Build Credentials VXz327bDnz (default)" | The Play **upload key**. |
| iOS signing | EAS, remote credentials | Apple team **We Chess FZ LLE** (`PQ59CSJR92`, organization). Distribution certificate and provisioning profile expire **11 Sep 2027**. An App Store Connect API key is stored on EAS too. |
| Google Play Console | organization account | App `com.wechess.app`, target API 36. Organization accounts skip the 12-tester closed-test rule. |
| App Store Connect | team above | App record with bundle ID `com.wechess.app`. |
| VPS | `root@68.178.168.222` | Docker host for the API and website. Owner-operated (see Rules). |
| Postgres (prod) | inside the VPS Docker network | Credentials in `~/repos/we-chess-node/.env.production` on the VPS. |

> **Build from `banskiie17`, never `ivansinohon`.** The project moved from
> `ivansinohon` (whose free build quota ran out). That old project holds a
> **different** Android key and its own versionCode counter; an `.aab` built
> there will not be accepted as an update to the Play listing. Check with
> `npx eas-cli@latest whoami` before any build.

> **Losing the `banskiie17` Expo account means losing the signing keys** — Play
> updates are tied to the upload key it holds. Before handing the project to a
> different Expo account, transfer the project or export the credentials
> (`eas credentials`) and store them somewhere durable.

### Domains — read this before changing any URL

| Host | Points at | Careful |
|---|---|---|
| `api-wcl.we-chess.com` | **This project's API** (`server/`) | |
| `live.we-chess.com` | The website (`web/`) | Share links, privacy/terms/delete-account URLs given to the stores. |
| `we-chess.com` | Marketing/landing | **Not** the spectator site. |
| `api.we-chess.com` | **A different project entirely** | **Do not touch.** |

Store-facing URLs (must stay reachable): `https://live.we-chess.com/privacy`,
`/terms`, `/delete-account`.

---

## Local bootstrap

Bring things up in this order. The app and web are both useless without the API.

### 0. Prerequisites

- **Node 20+** (24 works) and npm
- **Docker Desktop** — Postgres + Redis run in containers; nothing else does locally
- **Android Studio** with an emulator (the one used here is `Phone_1`, API 37)
- `adb` is not on PATH on the owner's machine; it is at
  `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`

### 1. `server/` — start here

```bash
git clone https://github.com/banskiie/we-chess-node.git server && cd server && npm install
```

Create `.env` (gitignored — copy the shape from `.env.production.example`, but
use **local** values):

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

Local Postgres is on **5433** and Redis on **6380**, deliberately off the
defaults. Then:

```bash
docker compose up -d && npx prisma migrate deploy && npm run dev
```

The analysis worker is a separate process: `npm run worker`.

`scripts/reset-and-seed.js --yes` wipes the **local** database and seeds two
test accounts, `player1` and `player2`. Ask the owner for their passwords —
and remember you do not type them (see Rules).

### 2. `app/`

```bash
git clone https://github.com/banskiie/we-chess-app.git app && cd app && npm install
```

`npm install` runs `patch-package`. A patch failure is a real problem — the
chessboard renders wrong without it.

The app is a **development build** (`expo-dev-client`), not Expo Go:

```bash
npx expo start --dev-client
```

A dev client for `com.wechess.app` is built with
`npx eas-cli@latest build -p android --profile development`. Any native change
(`app.json` plugins, intent filters, icons, splash, new native modules) needs a
new one; JS changes do not.

For a physical device, point the app at your machine: `EXPO_PUBLIC_API_URL=http://<LAN IP>:8000`.
On the emulator, `adb reverse tcp:8000 tcp:8000` and `adb reverse tcp:8081 tcp:8081`.

### 3. `web/`

```bash
git clone https://github.com/banskiie/we-chess-web.git web && cd web && npm install
cp .env.local.example .env.local && npm run dev
```

Serves on `http://localhost:3000`, expects the API on `8000`.

### Port map

| Port | What |
|---|---|
| 8000 | API (local dev) |
| 8001 | API (production, inside and published from the container) |
| 8081 | Metro bundler |
| 3000 | Next.js website |
| 5433 | Postgres (local, published) |
| 6380 | Redis (local, published) |

---

## Deploying

### Backend and website — the owner runs these on the VPS

Both repos carry a `deploy.sh` that pulls `main`, rebuilds the Docker images and
restarts. Database migrations apply on boot.

```bash
cd ~/repos/we-chess-node && ./deploy.sh
```

```bash
cd ~/repos/we-chess-web && ./deploy.sh
```

**Neither can update `.env.production`** (gitignored). When a change adds or
alters an environment variable, the owner edits that file on the VPS *before*
deploying. Deploy the server before distributing an app build that depends on it.

### Mobile builds — from `app/`, on the `banskiie17` account

| Command | Produces |
|---|---|
| `npx eas-cli@latest build -p android --profile production --non-interactive --no-wait` | `.aab` for Play |
| `npx eas-cli@latest build -p android --profile production-apk --non-interactive --no-wait` | `.apk` for sideloading |
| `npx eas-cli@latest build -p ios --profile production --non-interactive --no-wait` | `.ipa` for the App Store |
| `npx eas-cli@latest build -p android --profile development` | dev client |

Build numbers are **remote** (`appVersionSource: "remote"` + `autoIncrement`):
EAS bumps them on every build — never set `versionCode` / `buildNumber` in
`app.json`. As of this writing Android is at **9**, iOS at **12**. Check with
`npx eas-cli@latest build:version:get -p android` (or `-p ios`).

A build takes about 20 minutes; `npx eas-cli@latest build:view <id> --json`
reports status and the artifact URL.

The production profile points the app at `https://api-wcl.we-chess.com` and the
website at `https://live.we-chess.com`.

---

## The parts most likely to surprise you

Roughly in order of how much time they have cost.

**Android never resizes an edge-to-edge window for the keyboard.** RN 0.85 makes
the app — Modals included — edge-to-edge, so React Native's
`KeyboardAvoidingView` with Android's `behavior` left undefined does nothing.
Every text field sits inside `app/src/components/KeyboardAvoid.tsx`, which pads
by exactly how much the keyboard covers it. **A new screen or sheet with a text
field needs one.** It measures with `measure()`, not `measureInWindow()`: on
Android the latter subtracts the status-bar height on ordinary screens but not
in Modals.

**Size an `<Image>` from `require()` with width AND height.** React Native
gives it the file's pixel size as a default width and height; a style with
only `width` + `aspectRatio` keeps the default height and sizes the width off
it, so the logo drew at 964dp — wider than the screen. Set both.

**The Android splash shows only a 192dp circle of a 288dp icon** (Android 12+
SplashScreen API). Anything wider than it is tall loses its corners. The
lockup is therefore 150dp on Android (`expo-splash-screen` →
`android.imageWidth` in `app.json`) and 220dp on iOS, which has no mask. The
adaptive launcher icon has the same constraint (a 66% safe circle).

**Socket.IO namespaces share a Manager.** `/lobby` and `/game` share one
socket.io-client Manager per host; `query` is locked by whichever namespace
connects first, so per-connection params (like `gameId`) **must** go through
`auth`. See `app/src/socket/socketClient.ts`.

**The chessboard cannot flip after mount.** `react-native-chessboard@0.2.0` is
patched. Mount it already-oriented, or force a remount with a changing
`boardKey`. The checker pattern must **not** change when the board flips — a1 is
dark from either end. After editing the library and regenerating the patch
(`npx patch-package react-native-chessboard`), run `npx expo start -c`.

**The server owns the clock.** The client ticks a display clock between syncs
for feel only. The live clock measures from `lastMoveAt`, not `updatedAt`.
Abandoned timed games are settled by a server-side flag sweeper when the clock
runs out, even with nobody connected.

**Incoming `.pgn` files arrive through `src/app/+native-intent.tsx`,** not
Linking events. It queues the file (`src/study/pendingPgn.ts`) and returns a
route; `src/study/useIncomingPgn.ts` imports it once the session is signed in,
unlocked and has a PIN. It must never throw — expo-router renders "Unmatched
Route" outside the root layout otherwise. Files are read with the **new**
`expo-file-system` `File` API; the legacy reader rejects most `content://` URIs.

**Auth routing lives in one effect** in `src/app/_layout.tsx`, branching on
`token` → `unlocked` → `needsPin` → pending file → one-time `/welcome`.
`authStore.hydrate()` decides `unlocked` once per launch; nothing else locks the
app. Logging out clears the token, the PIN and every cache.

**Right-to-left.** Arabic is translated but **hidden** in
`src/i18n/languages.ts` pending a layout pass. `I18nManager.isRTL` is fixed at
launch, so switching direction needs `Updates.reloadAsync()`
(`LanguageSheet.tsx`).

**Every ongoing game is publicly watchable by default**, controlled per account
by `allowLiveSpectate` and `hideBroadcastName`.

**There is no paid tier.** `isPremium` is dormant in the schema. Do not build
against it.

---

## Testing on the emulator

- **The API 37 emulator cannot show a docked keyboard.** Gboard appears only as a
  floating toolbar or floating keyboard, whatever `hw.keyboard` says, so keyboard
  avoidance cannot be seen there. To test layout, temporarily emit a fake event
  from dev-only code —
  `DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { screenY: 560, height: 354, screenX: 0, width: 411 } })`
  — screenshot, then **remove the code**.
- **Expo Go is also installed** on that emulator and can grab the Metro session.
  If the app suddenly shows a signed-out login screen, check which app is in
  front before assuming a sign-out.
- **Screenshots:** `adb shell screencap -p /sdcard/s.png && adb pull /sdcard/s.png`.
- **The study database** of a debuggable build:
  `adb shell run-as com.wechess.app` gives access to its files.
- **The app does not run on the web** (`expo start --web`): the Skia board
  cannot load there. The website is the only browser client.
- **Test sockets and flows from Node** with `socket.io-client` against the local
  API — faster than two emulators for online play.

---

## Where the rest of the docs are

| Doc | Covers |
|---|---|
| [`app/README.md`](../README.md) | App setup, layout, scripts |
| [`web/README.md`](../../web/README.md) | Website |
| `we-chess/CLAUDE.md` | Workspace-level architecture notes (untracked — the root is not a repo; copy it across by hand) |
| `app/AGENTS.md`, `web/AGENTS.md` | Agent instructions. Expo 56 and Next.js 16 both changed meaningfully — read the versioned docs (`docs.expo.dev/versions/v56.0.0`, `web/node_modules/next/dist/docs/`) rather than assuming older APIs. |

`server/` has no README or deployment doc yet; the Deploying section above is
the runbook.

---

## Known open items

None blocking; all real.

- **Some screens are still English-only:** the in-game screen, much of the Study
  board, the watch screen, and a few Account-screen hints and alerts.
- **Arabic is hidden** pending a right-to-left layout pass.
- **On the light theme the protected `live` green `#5BD68A` and `danger` red
  `#FF6B6B` look pale on white.** They were kept unchanged by instruction; a
  darker pair needs the owner's say-so.
- **A checkmated final position shows "M1"** as its eval in the Games list.
- **The share sheet offers We Chess Live for generic `application/octet-stream`
  files** — deliberate: that is how most mail and chat apps label a `.pgn`. A
  non-PGN file is refused with a message.
- **The "Abandon game?" confirmation is a stock Android `AlertDialog`** and
  ignores the app's theme.
- **The PIN is device-local.** It never reaches the server and does not follow an
  account to a new phone — a deliberate open question.
- **`web/src/components/game-viewer.tsx` has three pre-existing lint errors**
  (`react-hooks/refs`: a ref read during render for the display clock).
- **Backend containerisation for local dev** was deferred; only Postgres and
  Redis run in Docker locally.
