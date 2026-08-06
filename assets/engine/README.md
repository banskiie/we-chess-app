# Local Stockfish engine (Study tab)

The Study board runs Stockfish **on-device** — no server round-trip — by hosting
a WebAssembly build inside a hidden WebView and talking to it over the UCI
protocol (see `src/engine/useStockfish.tsx`). Works on **Android and iOS**
(WKWebView runs WASM with JIT), but only in a real **dev-client / EAS build** —
not Expo Go.

## What's installed here

- `stockfish.enginejs` — the **Stockfish.js 18 "lite-single"** loader (single-
  threaded), copied from the `stockfish` npm package that the server already
  depends on (`server/node_modules/stockfish/bin/stockfish-18-lite-single.js`).
- `stockfish.wasm` — its matching wasm (`stockfish-18-lite-single.wasm`, ~7 MB).

`useStockfish` loads both at runtime, base64-decodes the wasm in-page, and hands
the bytes to the loader via emscripten's `wasmBinary` option — so nothing is
fetched from a server (fully offline, and safe on iOS/WKWebView which is strict
about local file access).

**Single-threaded on purpose:** multi-threaded builds need `SharedArrayBuffer` +
cross-origin isolation (COOP/COEP), which a local WebView can't provide.

## ⚠️ Licensing — read before shipping

Stockfish (and Stockfish.js) is **GPLv3**. Bundling it into a distributed app
brings the app under GPLv3 obligations (offer the corresponding source, keep the
license/attribution). The header is preserved at the top of `stockfish.enginejs`.
Make sure your distribution complies before releasing — this is a real
obligation, not just a formality.

## Updating / swapping the build

To change engines, replace both files with another **single-file, single-
threaded** build that exposes a global `Stockfish` factory (`Stockfish(opts)` →
engine or a promise of one, with `postMessage` + `addMessageListener`/`onmessage`).
Keep the filenames (`stockfish.enginejs` + `stockfish.wasm`); Metro is configured
to bundle `.enginejs`/`.wasm` as assets in `metro.config.js`. If a build inlines
its own wasm (pure asm.js), you can drop the `.wasm` and the `wasmBinary` wiring.

## Verifying it works

Run the Study tab in a dev client / EAS build. If the engine initialized you'll
see a live local eval bar + best line (SAN) + depth that update as you step
through moves. If you see nothing engine-related, check the Metro logs for
`wechess:` messages (`wechess:ready`, `wechess:no-engine`, `wechess:error …`).
