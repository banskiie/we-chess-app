import { useCallback, useEffect, useRef, useState } from 'react';
import { WebView } from 'react-native-webview';
import { Asset } from 'expo-asset';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import engineAsset from '../../assets/engine/sf-loader.enginejs';
import wasmAsset from '../../assets/engine/stockfish.wasm';

// ─────────────────────────────────────────────────────────────────────────────
// useStockfish — runs Stockfish ON-DEVICE for the Study tab.
//
// The bundled Stockfish build (loader JS + wasm) is copied to a cache folder and
// loaded from a real file:// page in a hidden WebView, so the loader can spawn
// its worker and fetch its wasm the way it's designed to. We speak the UCI text
// protocol to it over the RN⇄WebView bridge:
//   • RN → engine: injectJavaScript(window.__sfSend('<cmd>'))  (robust on iOS,
//     unlike the WebView `message` event)
//   • engine → RN: window.ReactNativeWebView.postMessage('<uci line>')
//
// Works on Android AND iOS (WKWebView runs WASM with JIT). EAS/dev-client only —
// not Expo Go. If the bundled engine is still the placeholder (no real build
// dropped in), `available` stays false and the caller falls back to server-side
// analysis; the app never crashes.
// ─────────────────────────────────────────────────────────────────────────────

// One candidate line. With MultiPV > 1 the engine reports several per depth,
// tagged `multipv 1..N` and ordered best-first.
export type EngineLine = {
  depth: number;
  // White's-point-of-view centipawns (UCI reports side-to-move POV; we flip it).
  whiteCp: number | null; // null when the line is a forced mate
  mate: number | null; // white-POV mate distance (+ = white mates, - = black)
  pv: string[]; // principal variation, UCI moves
};

export type EngineAnalysis = {
  fen: string; // the position this eval is for (caller matches against its own)
  depth: number;
  // The BEST line, flattened onto the result. Kept so single-line callers read
  // exactly as they did before MultiPV existed.
  whiteCp: number | null;
  mate: number | null;
  pv: string[];
  // Every line the engine reported, best first. Length 1 unless MultiPV > 1.
  lines: EngineLine[];
  bestmove?: string;
};

// Name the engine expects for its sibling wasm — the loader derives this from
// its own <script src> filename, so both files must be copied out under these
// exact names into one folder (see the load effect).
const ENGINE_JS = 'stockfish-18-lite-single.js';
// This build hardcodes its wasm filename to `stockfish.wasm` (not derived from
// the JS name), so it MUST be copied out under exactly this name.
const ENGINE_WASM = 'stockfish.wasm';

// Android's WebView blocks the `fetch()` API for file:// URLs (that's the
// "Failed to fetch" the wasm load hits), but XHR of file:// works with the
// allowFileAccessFromFileURLs flag. Route file:// fetches through XHR so the
// engine's wasm load succeeds. Runs before the engine script.
const FETCH_PATCH = `
(function(){
  var of = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function(input, init){
    var url = (typeof input === 'string') ? input : (input && input.url);
    if (url && url.indexOf('file:') === 0) {
      return new Promise(function(resolve, reject){
        var xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.responseType = 'arraybuffer';
        xhr.onload = function(){
          if (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) {
            var ct = url.indexOf('.wasm') >= 0 ? 'application/wasm' : 'application/octet-stream';
            resolve(new Response(xhr.response, { status: 200, headers: { 'Content-Type': ct } }));
          } else { reject(new TypeError('xhr ' + xhr.status + ' for ' + url)); }
        };
        xhr.onerror = function(){ reject(new TypeError('xhr failed for ' + url)); };
        xhr.send();
      });
    }
    return of ? of(input, init) : Promise.reject(new TypeError('fetch unavailable'));
  };
})();
`;

// Runs inside the WebView AFTER the engine <script> has loaded from a real file
// URL. This stockfish.js build doesn't use postMessage — it's an emscripten
// module. Mirror the stockfish npm package's index.js: read the export off the
// script element's \`_exports\` (its UMD footer stashes it there), call it to get
// the emscripten factory, invoke that with a Module config (locateFile + a print
// callback for UCI output), wait for _isReady, then send commands via
// \`engine.ccall("command", …)\`.
const BRIDGE = `
(function(){
  function tell(m){ try { window.ReactNativeWebView.postMessage(String(m)); } catch (e) {} }
  try {
    var el = document.getElementById('sf-engine');
    var initEngine = (el && el._exports) || (typeof Stockfish === 'function' ? Stockfish : null);
    if (typeof initEngine !== 'function') { tell('wechess:no-engine'); return; }

    var engine = {
      locateFile: function(path){ return path.indexOf('.wasm') > -1 ? '${ENGINE_WASM}' : '${ENGINE_JS}'; },
      print: function(line){ tell(line); },
      printErr: function(line){ tell(line); },
      listener: function(line){ tell(line); }
    };

    var factory = initEngine();
    var promise = (typeof factory === 'function') ? factory(engine) : factory;

    Promise.resolve(promise).then(function(mod){
      // The emscripten module may be the resolved value OR our config object,
      // depending on the build — use whichever actually has ccall.
      var m = (mod && typeof mod.ccall === 'function') ? mod
            : (typeof engine.ccall === 'function') ? engine
            : null;
      if (!m) {
        var keys = mod ? Object.keys(mod).slice(0, 20).join(',') : 'null';
        tell('wechess:error no ccall — module keys: ' + keys);
        return;
      }
      // The build's print/printErr route every engine line through m.listener,
      // read dynamically — set it on the ACTUAL module so UCI output reaches us
      // (the config object we passed in isn't the resolved module here).
      m.listener = function(line){ tell(line); };
      (function checkReady(){
        if (m._isReady && !m._isReady()) { setTimeout(checkReady, 20); return; }
        window.__sfSend = function(cmd){
          // NB: no {async:true} — this lite build isn't ASYNCIFY-compiled, so the
          // async ccall traps ("memory access out of bounds"). It runs the search
          // non-blocking via its own callback mechanism regardless.
          try { m.ccall('command', null, ['string'], [cmd]); }
          catch (e) { tell('wechess:error send '+e); }
        };
        tell('wechess:ready');
      })();
    })['catch'](function(e){ tell('wechess:error '+e); });
  } catch (e) { tell('wechess:error '+e); }
})();
true;
`;

const sideToMove = (fen: string): 'w' | 'b' => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

// Collapse the per-multipv buckets into a result, ordered best-first by the
// engine's own ranking (multipv 1 is always its best). The top line is also
// flattened onto the result so single-line callers are unaffected by MultiPV.
function buildAnalysis(
  fen: string,
  byIndex: Map<number, EngineLine>,
): EngineAnalysis | null {
  if (byIndex.size === 0) return null;
  const lines = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l);
  const top = lines[0];
  return {
    fen,
    depth: top.depth,
    whiteCp: top.whiteCp,
    mate: top.mate,
    pv: top.pv,
    lines,
  };
}

export type EngineStatus = 'loading' | 'ready' | 'unavailable' | 'error';

export function useStockfish() {
  const webRef = useRef<WebView>(null);
  const [htmlUri, setHtmlUri] = useState<string | null>(null);
  const [available, setAvailable] = useState(false);
  const [ready, setReady] = useState(false);
  const [analysis, setAnalysis] = useState<EngineAnalysis | null>(null);
  // Diagnostics — surfaced in the UI so a failed init isn't silent.
  const [status, setStatus] = useState<EngineStatus>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // The position the current search is for — info lines are POV-normalized and
  // tagged against it (a search's output keeps arriving after `analyze`).
  const searchFenRef = useRef<string | null>(null);
  // Set while a one-shot `evaluate()` search is in flight. When present, engine
  // output routes to it (resolving the promise on bestmove) instead of the live
  // `analysis` state, so the background games scan and the board eval don't
  // clobber each other on the single shared engine.
  const evalPendingRef = useRef<{
    fen: string;
    // Keyed by the UCI `multipv` index (1-based). Deeper iterations overwrite
    // shallower ones for the same index, so this ends up holding the deepest
    // report per line — NOT merely the last line the engine happened to print.
    lines: Map<number, EngineLine>;
    resolve: (a: EngineAnalysis | null) => void;
  } | null>(null);
  // Same, for the live (non-one-shot) `analyze()` path.
  const liveLinesRef = useRef<Map<number, EngineLine>>(new Map());
  // Serializes evaluate() calls: a new position/go is only sent AFTER the
  // previous search has fully finished (its bestmove arrived), so commands can
  // never overlap and trap the wasm ("memory access out of bounds").
  const evalChainRef = useRef<Promise<unknown>>(Promise.resolve());

  const send = useCallback((cmd: string) => {
    webRef.current?.injectJavaScript(
      `window.__sfSend && window.__sfSend(${JSON.stringify(cmd)}); true;`,
    );
  }, []);

  // UCI options currently applied on the engine, so an unchanged value costs
  // nothing to "re-apply".
  const optionsRef = useRef<Record<string, string | number>>({});

  // Send a setoption immediately. ONLY safe when the engine is idle, i.e. from
  // inside the eval chain — a setoption arriving mid-search is undefined
  // behaviour in UCI and, on this wasm build, has previously been the shape of
  // bug that traps with "memory access out of bounds".
  const applyOption = useCallback(
    (name: string, value: string | number) => {
      if (optionsRef.current[name] === value) return;
      optionsRef.current[name] = value;
      send(`setoption name ${name} value ${value}`);
    },
    [send],
  );

  // Public setoption: queued on the same chain as searches, so it can never
  // land between a `position` and its `go`.
  const setOption = useCallback(
    (name: string, value: string | number): Promise<void> => {
      const run = () => {
        applyOption(name, value);
        return Promise.resolve();
      };
      const p = evalChainRef.current.then(run, run);
      evalChainRef.current = p.catch(() => undefined);
      return p;
    },
    [applyOption],
  );

  // Set the engine up ONCE: copy the loader JS + its wasm out of the bundled
  // assets into a single cache folder — under the exact names the loader derives
  // for its sibling wasm — then write an index.html that loads the engine from a
  // real file URL. The WebView loads THAT file (with file access), so the
  // engine's loader can spawn its worker and fetch the wasm the normal way,
  // instead of us trying to inline megabytes into the page (which Android's
  // WebView chokes on) or hand it wasm bytes an API it doesn't accept.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const dir = LegacyFileSystem.cacheDirectory + 'sf-engine/';
        await LegacyFileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});

        const jsPath = dir + ENGINE_JS;
        const wasmPath = dir + ENGINE_WASM;
        const engine = Asset.fromModule(engineAsset);
        const wasm = Asset.fromModule(wasmAsset);
        await Promise.all([engine.downloadAsync(), wasm.downloadAsync()]);

        // Copy only if not already present (the 7 MB wasm shouldn't be re-copied
        // on every mount).
        const jsInfo = await LegacyFileSystem.getInfoAsync(jsPath);
        if (!jsInfo.exists) {
          await LegacyFileSystem.copyAsync({ from: engine.localUri || engine.uri, to: jsPath });
        }
        const wasmInfo = await LegacyFileSystem.getInfoAsync(wasmPath);
        if (!wasmInfo.exists) {
          await LegacyFileSystem.copyAsync({ from: wasm.localUri || wasm.uri, to: wasmPath });
        }

        const indexHtml =
          `<!doctype html><html><head><meta charset="utf-8"></head><body>` +
          `<script>${FETCH_PATCH}</script>` +
          `<script src="${ENGINE_JS}" id="sf-engine"></script>` +
          `<script>${BRIDGE}</script></body></html>`;
        const indexPath = dir + 'index.html';
        await LegacyFileSystem.writeAsStringAsync(indexPath, indexHtml);

        if (cancelled) return;
        setHtmlUri(indexPath);
      } catch (err) {
        if (!cancelled) {
          setHtmlUri('');
          setStatus('error');
          setErrorMsg('engine setup failed: ' + String(err));
          console.warn('[stockfish] setup failed:', err);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onMessage = useCallback(
    (e: { nativeEvent: { data: string } }) => {
      const s = e.nativeEvent.data;

      if (s.startsWith('wechess:')) {
        if (s === 'wechess:ready') {
          console.log('[stockfish] engine created, handshaking…');
          setAvailable(true);
          send('uci');
        } else if (s === 'wechess:no-engine') {
          console.warn('[stockfish] no engine — sf-loader.enginejs did not define Stockfish()');
          setAvailable(false);
          setStatus('unavailable');
        } else if (s.startsWith('wechess:error')) {
          console.warn('[stockfish]', s);
          setStatus('error');
          setErrorMsg(s.replace('wechess:error ', ''));
        }
        return;
      }

      if (s.startsWith('uciok')) {
        send('isready');
        return;
      }
      if (s.startsWith('readyok')) {
        console.log('[stockfish] ready');
        setReady(true);
        setStatus('ready');
        return;
      }

      if (s.startsWith('info') && s.includes(' pv ')) {
        const fen = searchFenRef.current;
        if (!fen) return;
        const depth = Number(/ depth (\d+)/.exec(s)?.[1] ?? 0);
        const cpMatch = /score cp (-?\d+)/.exec(s);
        const mateMatch = /score mate (-?\d+)/.exec(s);
        const pv = s.split(' pv ')[1]?.trim().split(/\s+/) ?? [];
        const flip = sideToMove(fen) === 'b' ? -1 : 1;
        // With MultiPV > 1 each depth emits one line per candidate, tagged
        // `multipv K`. Bucketing by K is essential: without it the last line
        // printed wins, which is the WORST candidate, not the best. MultiPV 1
        // omits the field entirely, hence the default.
        const mpv = Number(/ multipv (\d+)/.exec(s)?.[1] ?? 1);
        const line: EngineLine = {
          depth,
          whiteCp: cpMatch ? Number(cpMatch[1]) * flip : null,
          mate: mateMatch ? Number(mateMatch[1]) * flip : null,
          pv,
        };

        // Route to the pending one-shot eval, else update the live board eval.
        if (evalPendingRef.current && evalPendingRef.current.fen === fen) {
          evalPendingRef.current.lines.set(mpv, line);
        } else {
          liveLinesRef.current.set(mpv, line);
          setAnalysis(buildAnalysis(fen, liveLinesRef.current));
        }
        return;
      }

      if (s.startsWith('bestmove')) {
        const best = s.split(/\s+/)[1];
        if (evalPendingRef.current) {
          const p = evalPendingRef.current;
          evalPendingRef.current = null;
          const built = buildAnalysis(p.fen, p.lines);
          p.resolve(built ? { ...built, bestmove: best } : null);
          return;
        }
        setAnalysis((prev) =>
          prev && prev.fen === searchFenRef.current ? { ...prev, bestmove: best } : prev,
        );
      }
    },
    [send],
  );

  const stop = useCallback(() => {
    if (ready) send('stop');
  }, [ready, send]);

  // Analyze a position: time-boxed search (Lichess-style interactive eval).
  const analyze = useCallback(
    (fen: string, opts?: { movetimeMs?: number; multipv?: number }) => {
      if (!ready) return;
      searchFenRef.current = fen;
      liveLinesRef.current = new Map(); // stale lines must not survive a new search
      send('stop');
      applyOption('MultiPV', opts?.multipv ?? 1);
      send(`position fen ${fen}`);
      send(`go movetime ${opts?.movetimeMs ?? 800}`);
    },
    [ready, send, applyOption],
  );

  // One-shot evaluation that RESOLVES when the search finishes (bestmove). Every
  // call is CHAINED onto the previous one, so no two searches ever run at once —
  // the engine only receives a new `position`/`go` once the prior search has
  // completed. This is what keeps overlapping calls (tab/game switches) from
  // trapping the wasm.
  const evaluate = useCallback(
    (
      fen: string,
      opts?: { depth?: number; movetimeMs?: number; multipv?: number },
    ): Promise<EngineAnalysis | null> => {
      const run = (): Promise<EngineAnalysis | null> => {
        if (!ready) return Promise.resolve(null);
        return new Promise((resolve) => {
          searchFenRef.current = fen;
          evalPendingRef.current = { fen, lines: new Map(), resolve };
          // Explicit even when 1, so a search after a MultiPV-3 one resets the
          // engine rather than quietly returning three lines to a caller that
          // asked for one. applyOption no-ops when the value is unchanged.
          applyOption('MultiPV', opts?.multipv ?? 1);
          send(`position fen ${fen}`);
          send(opts?.depth ? `go depth ${opts.depth}` : `go movetime ${opts?.movetimeMs ?? 400}`);
        });
      };
      const p = evalChainRef.current.then(run, run);
      evalChainRef.current = p.catch(() => undefined);
      return p;
    },
    [ready, send, applyOption],
  );

  // Hidden WebView that hosts the engine, loaded from the file:// index.html so
  // the loader can fetch its sibling wasm. File-access flags are required for
  // that fetch (and the worker it spawns) to resolve from file URLs.
  const EngineView =
    htmlUri && htmlUri.length > 0 ? (
      <WebView
        ref={webRef}
        source={{ uri: htmlUri }}
        onMessage={onMessage}
        // Contain the engine; 0-size + absolute so it never affects layout.
        style={{ width: 0, height: 0, position: 'absolute', opacity: 0 }}
        javaScriptEnabled
        domStorageEnabled
        originWhitelist={['*']}
        allowFileAccess
        allowFileAccessFromFileURLs
        allowUniversalAccessFromFileURLs
        // iOS: grant read access to the engine folder (the index.html's dir).
        allowingReadAccessToURL={htmlUri.replace(/index\.html$/, '')}
        onError={(e) =>
          console.warn('[stockfish] webview error:', e.nativeEvent?.description)
        }
      />
    ) : null;

  return {
    EngineView,
    available,
    ready,
    status,
    errorMsg,
    analysis,
    analyze,
    evaluate,
    setOption,
    stop,
  };
}
