import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import StudyBoard, {
  type BoardLine,
  type StudyBoardHandle,
} from '@/components/chess/StudyBoard';
import { GamesList, type GameRow } from '@/study/GamesList';
import { useStockfish } from '@/engine/useStockfish';
import { Chess } from 'chess.js';
import {
  fenAfterMoves,
  hashPgn,
  parsePgnHeaders,
  parsePgnText,
  STARTING_FEN,
  type PgnHeaders,
  type PgnLoadResult,
} from '@/chess/pgn';
import { type StoredEval } from '@/study/analysisCache';
import {
  addPgnFile,
  getEval,
  getEvals,
  getSetting,
  listFiles,
  listGames,
  positionKey,
  putEval,
  putEvals,
  removePgnFile,
  setGameFinalFen,
  setSetting,
  type LibraryFile,
  type PositionEval,
} from '@/study/db';
import { C, F } from '@/theme';

// Analysis depth defaults. Both are user-configurable (see the settings sheet);
// 12 balances accuracy against churning through a large database.
//   • move depth — the per-move sweep of the OPEN game, drives the eval bar
//   • scan depth — one eval per game for the Games list (its final position)
const DEFAULT_MOVE_DEPTH = 12;
const DEFAULT_SCAN_DEPTH = 12;
// Below ~6 the engine's verdicts are close to noise; above ~22 a whole-game
// sweep on a phone takes long enough to be impractical.
const MIN_DEPTH = 6;
const MAX_DEPTH = 22;
const DEPTH_STEP = 2;

// Persisted settings keys.
const SETTING_BEST_LINES = 'study.bestLines';
const SETTING_MOVE_DEPTH = 'study.moveDepth';
const SETTING_SCAN_DEPTH = 'study.scanDepth';

// Every search asks for this many lines and stores all of them, whatever the
// display setting says. The PRE-ANALYSIS sweep included: paying for three lines
// up front is what makes stepping instant later, since the alternatives are
// already in hand rather than costing a search on arrival. Changing "best
// lines" then only shows or hides what is already stored.
const MAX_BEST_LINES = 3;

// Stepping through moves shouldn't queue a live search per ply — wait until the
// board settles before spending the engine on the position you landed on.
const LIVE_SEARCH_DEBOUNCE_MS = 350;

// Pastel green for the "load a game" button — the one action that adds content,
// so it gets its own colour rather than the muted grey the gear uses. Distinct
// from the orange accent (selection) and the red/orange/yellow move glyphs.
const ADD_GREEN = '#8FD9A8';
const ADD_GREEN_PRESSED = '#7AC594';

// Stable empty array for the no-game case. StudyBoard remounts the board when
// its `moves` prop changes IDENTITY, so passing a fresh `[]` on every render
// would remount (and visibly flash) the board each time this screen re-renders —
// which it does repeatedly at startup as engine results arrive.
const NO_MOVES: string[] = [];

// A readable label for a single pasted game, since there's no filename to use.
function pgnDisplayName(headers: PgnHeaders, fallback: string): string {
  const w = headers.white;
  const b = headers.black;
  return w || b ? `${w ?? 'White'} vs ${b ?? 'Black'}` : fallback;
}

type StudyGame = {
  id: string;
  fileId: string;
  pgn: string;
  headers: PgnHeaders;
  // Stored final position, so the games scan can look up an eval without
  // parsing the game's moves (by far its most expensive step).
  finalFen: string | null;
};
type StudyTab = 'board' | 'games';

// The Study tab: a persistent PGN library plus a board. Imported files and
// their games live in SQLite (src/study/db.ts) so a PGN is picked once rather
// than re-uploaded every session; analysis is cached by POSITION, so re-opening
// a game costs nothing. The open game is analyzed per-move by the on-device
// Stockfish to drive the eval bar; the Games tab lists the library with one
// eval per game.
export default function Reader() {
  const [files, setFiles] = useState<LibraryFile[]>([]);
  const [games, setGames] = useState<StudyGame[]>([]);
  // The open game is tracked by ID, not by list index: adding or removing a
  // file shifts every index, which would silently switch the board's game.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<StudyTab>('board');
  const [evals, setEvals] = useState<Record<string, StoredEval>>({});
  const [scanId, setScanId] = useState<string | null>(null); // game being analyzed
  const [moveEvals, setMoveEvals] = useState<(number | null)[]>([]); // open game, per position
  // All candidate lines per position, filled by the pre-analysis sweep. This is
  // what makes stepping instant: by the time you reach a position its arrows and
  // panel lines are already here.
  const [moveLines, setMoveLines] = useState<(BoardLine[] | null)[]>([]);
  const [analyzingMoves, setAnalyzingMoves] = useState(false); // per-move loop in flight
  // Which positions array the cache read has finished for — gates the fill loop.
  const [cacheLoadedFor, setCacheLoadedFor] = useState<string[] | null>(null);

  // Board settings, reachable from the gear in the header.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showArrows, setShowArrows] = useState(true);
  const [bestLines, setBestLines] = useState(1); // MultiPV for the live search
  const [moveDepth, setMoveDepth] = useState(DEFAULT_MOVE_DEPTH);
  const [scanDepth, setScanDepth] = useState(DEFAULT_SCAN_DEPTH);
  const boardRef = useRef<StudyBoardHandle>(null);

  // The ply StudyBoard is displaying, and the MultiPV lines for it.
  const [boardIndex, setBoardIndex] = useState(0);

  // Restore saved settings. Degrades silently on a client without expo-sqlite —
  // getSetting returns null and the defaults stand.
  useEffect(() => {
    let cancelled = false;
    const readDepth = (raw: string | null, fallback: number) => {
      const n = Number(raw);
      return Number.isFinite(n) && n >= MIN_DEPTH && n <= MAX_DEPTH ? n : fallback;
    };
    Promise.all([
      getSetting(SETTING_BEST_LINES),
      getSetting(SETTING_MOVE_DEPTH),
      getSetting(SETTING_SCAN_DEPTH),
    ]).then(([lines, move, scan]) => {
      if (cancelled) return;
      const n = Number(lines);
      if (n >= 1 && n <= MAX_BEST_LINES) setBestLines(n);
      setMoveDepth(readDepth(move, DEFAULT_MOVE_DEPTH));
      setScanDepth(readDepth(scan, DEFAULT_SCAN_DEPTH));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Changing depth doesn't clear anything: the cache stores the depth each row
  // was searched at, so a deeper request simply misses and re-analyses, while a
  // shallower one keeps serving the deeper work it already has.
  const changeMoveDepth = useCallback((n: number) => {
    setMoveDepth(n);
    void setSetting(SETTING_MOVE_DEPTH, String(n));
  }, []);

  const changeScanDepth = useCallback((n: number) => {
    setScanDepth(n);
    void setSetting(SETTING_SCAN_DEPTH, String(n));
  }, []);

  // Purely presentational: the search always fetches and stores MAX_BEST_LINES,
  // so changing this shows or hides lines already in hand rather than
  // invalidating anything or triggering a re-search.
  const changeBestLines = useCallback((n: number) => {
    setBestLines(n);
    void setSetting(SETTING_BEST_LINES, String(n));
  }, []);

  // The sheet stays open so orientation can be toggled repeatedly (and other
  // settings changed) without reopening it — the board sits above the sheet, so
  // the flip is still visible behind the backdrop.
  const handleFlipBoard = useCallback(() => {
    boardRef.current?.flip();
  }, []);

  // The editor lives INSIDE StudyBoard, which is display:none on the Games tab —
  // opening it from there would set the state but show nothing. Switch to the
  // board first so the editor is actually on screen.
  const handleOpenEditor = useCallback(() => {
    setTab('board');
    boardRef.current?.openEditor();
  }, []);

  // One on-device engine, shared by the board (live eval) and the games scan.
  const engine = useStockfish();

  // Latest evals, readable inside the async scan loop without re-subscribing.
  const evalsRef = useRef(evals);
  useEffect(() => {
    evalsRef.current = evals;
  }, [evals]);

  // Same idea for the per-move arrays: the fill loop reads what's already known
  // so returning to the board resumes rather than restarting.
  const moveEvalsRef = useRef(moveEvals);
  const moveLinesRef = useRef(moveLines);
  useEffect(() => {
    moveEvalsRef.current = moveEvals;
  }, [moveEvals]);
  useEffect(() => {
    moveLinesRef.current = moveLines;
  }, [moveLines]);

  // Restore the library. On a client without expo-sqlite these return empty and
  // the tab simply starts blank, as it did before persistence existed.
  const reloadLibrary = useCallback(async () => {
    const [f, g] = await Promise.all([listFiles(), listGames()]);
    setFiles(f);
    setGames(
      g.map((row) => ({
        id: row.id,
        fileId: row.fileId,
        pgn: row.pgn,
        headers: row.headers as PgnHeaders,
        finalFen: row.finalFen,
      })),
    );
    return g;
  }, []);

  useEffect(() => {
    let cancelled = false;
    reloadLibrary().then((g) => {
      // Open the first game so the board isn't empty on a restart.
      if (!cancelled && g.length > 0) setSelectedId((prev) => prev ?? g[0].id);
    });
    return () => {
      cancelled = true;
    };
  }, [reloadLibrary]);

  // The currently-open game, fully parsed for the board.
  const current = useMemo<PgnLoadResult | null>(() => {
    const g = games.find((x) => x.id === selectedId);
    if (!g) return null;
    try {
      return parsePgnText(g.pgn);
    } catch {
      return null;
    }
  }, [games, selectedId]);

  // Every position of the open game (0 = initial, i = after move i) — the
  // per-move analysis evaluates each of these to fill the eval bar. With no game
  // loaded, this is just the starting position, so the empty-state board still
  // shows the start eval (matching move 0 of a loaded game) instead of a flat bar.
  const positions = useMemo(() => {
    const c = new Chess(current?.initialFen ?? STARTING_FEN);
    const fens = [c.fen()];
    for (const uci of current?.moves ?? []) {
      try {
        c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
        fens.push(c.fen());
      } catch {
        break;
      }
    }
    return fens;
  }, [current]);

  // The Board/Games tabs are always shown, even for a single game or none at
  // all, so the reader's shape doesn't change under you as files are loaded.
  const boardVisible = tab === 'board';

  // ── loading ────────────────────────────────────────────────────────────────

  // Import into the library. The board is deliberately left alone: adding a file
  // shouldn't yank you away from the game you were studying. Only an empty
  // board adopts the new file's first game, so a first import isn't a no-op.
  const importGames = useCallback(
    async (name: string, loaded: { pgn: string; headers: PgnHeaders }[]) => {
      if (loaded.length === 0) return;
      // File id is derived from its contents, so re-importing the same file
      // updates it in place rather than duplicating every game.
      const fileId = hashPgn(loaded.map((g) => g.pgn).join('\n'));
      const rows = loaded.map((g, i) => ({
        id: hashPgn(g.pgn),
        idx: i,
        headers: g.headers,
        pgn: g.pgn,
      }));
      try {
        await addPgnFile({ id: fileId, name }, rows);
      } catch {
        // No persistence available (old dev client). Fall back to showing the
        // import for this session only, so the Study tab still works.
        setFiles((prev) =>
          prev.some((f) => f.id === fileId)
            ? prev
            : [{ id: fileId, name, addedAt: Date.now(), gameCount: rows.length }, ...prev],
        );
        setGames((prev) => {
          const seen = new Set(prev.map((g) => g.id));
          const added = rows
            .filter((r) => !seen.has(r.id))
            .map((r) => ({
              id: r.id,
              fileId,
              pgn: r.pgn,
              headers: r.headers as PgnHeaders,
              // Not yet derived — the scan fills it the first time it runs.
              finalFen: null,
            }));
          return [...prev, ...added];
        });
        setSelectedId((prev) => prev ?? rows[0].id);
        return;
      }
      await reloadLibrary();
      setSelectedId((prev) => prev ?? rows[0].id);
    },
    [reloadLibrary],
  );

  const handlePgnLoad = useCallback(
    (result: PgnLoadResult) => {
      const headers = parsePgnHeaders(result.pgn);
      const name = pgnDisplayName(headers, 'Pasted game');
      void importGames(name, [{ pgn: result.pgn, headers }]);
      // A single game is what you asked to look at, so this one does open it.
      setSelectedId(hashPgn(result.pgn));
      setTab('board');
    },
    [importGames],
  );

  const handleGamesLoad = useCallback(
    (loaded: { pgn: string; headers: PgnHeaders }[], name?: string) => {
      void importGames(name ?? 'Imported games', loaded);
      setTab('games'); // show where it landed, without changing the board
    },
    [importGames],
  );

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setTab('board');
  }, []);

  const handleRemoveFile = useCallback(
    async (fileId: string) => {
      await removePgnFile(fileId);
      const remaining = await reloadLibrary();
      // If the open game lived in that file, fall back to whatever is left.
      setSelectedId((prev) =>
        prev && remaining.some((g) => g.id === prev) ? prev : (remaining[0]?.id ?? null),
      );
    },
    [reloadLibrary],
  );

  // ── games-list overview scan ─────────────────────────────────────────────
  // One quick eval per game (final position) for the Games list. Runs only while
  // the Games tab is open, so it never competes with the open game's per-move
  // analysis (below) for the single shared engine. One search at a time.
  useEffect(() => {
    // Runs for a single game too now that the Games tab is always reachable —
    // otherwise a one-game file would sit there showing a permanent "–".
    if (tab !== 'games' || !engine.ready || games.length === 0) {
      setScanId(null);
      return;
    }
    let cancelled = false;
    (async () => {
      for (let i = 0; i < games.length; i++) {
        if (cancelled) return;
        const g = games[i];
        // Depth-aware: an eval from earlier this session is only good enough if
        // it was searched at least as deep as the current setting, otherwise
        // raising the depth would leave the list showing shallow numbers.
        const known = evalsRef.current[g.id];
        if (known && known.depth >= scanDepth) continue;
        setScanId(g.id);

        // The scored position: normally the game's last one, but if it ended in
        // checkmate/stalemate the engine has nothing to search there, so back up
        // one ply to the last real position.
        //
        // Prefer the stored final position. Deriving it means parsing the game's
        // MOVES, which is by far the most expensive part of the scan — with it
        // stored, a library that has been scanned once costs nothing to revisit,
        // even when the evals themselves are cached.
        let fen = g.finalFen ?? null;
        let ply = 0;
        if (!fen) {
          let parsed;
          try {
            parsed = parsePgnText(g.pgn);
          } catch {
            continue;
          }
          fen = parsed.finalFen;
          ply = parsed.moves.length;
          try {
            if (new Chess(fen).moves().length === 0 && parsed.moves.length > 0) {
              fen = fenAfterMoves(parsed.initialFen, parsed.moves, parsed.moves.length - 1);
            }
          } catch {
            // keep finalFen
          }
          // Bank it so the next scan can skip the parse entirely.
          void setGameFinalFen(g.id, fen);
        }

        // Cached from a previous session? Then this game costs nothing.
        const hit = await getEval(fen, scanDepth);
        if (cancelled) return;
        if (hit) {
          setEvals((prev) => ({
            ...prev,
            [g.id]: { cp: hit.cp, mate: hit.mate, depth: hit.depth, ply },
          }));
          continue;
        }

        const res = await engine.evaluate(fen, { depth: scanDepth });
        if (cancelled) return;
        if (res) {
          const stored: StoredEval = {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            ply,
          };
          setEvals((prev) => ({ ...prev, [g.id]: stored }));
          void putEval(fen, {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            lines: res.lines.map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
          });
        }
      }
      if (!cancelled) setScanId(null);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, engine.ready, games, scanDepth]);

  // ── open-game per-move analysis ──────────────────────────────────────────
  // Split deliberately in two. Resetting the arrays belongs to the GAME
  // changing; running the engine belongs to the board being visible. Doing both
  // in one effect meant every Board/Games switch wiped the results and started
  // over, which is exactly the "why is it re-analyzing?" behaviour.
  useEffect(() => {
    let cancelled = false;
    setCacheLoadedFor(null);
    setMoveEvals(new Array(positions.length).fill(null));
    setMoveLines(new Array(positions.length).fill(null));
    (async () => {
      // Read the whole game's cached positions in one go. A game analyzed in an
      // earlier session fills its eval bar immediately instead of crawling
      // left-to-right while the engine redoes work it already did.
      const cached = await getEvals(positions, moveDepth);
      if (cancelled) return;
      if (cached.size === 0) {
        setCacheLoadedFor(positions);
        return;
      }
      const evalsArr: (number | null)[] = new Array(positions.length).fill(null);
      const linesArr: (BoardLine[] | null)[] = new Array(positions.length).fill(null);
      for (let i = 0; i < positions.length; i++) {
        const hit = cached.get(positionKey(positions[i]));
        if (hit) {
          evalsArr[i] = hit.cp ?? (hit.mate != null ? (hit.mate > 0 ? 1e5 : -1e5) : null);
          linesArr[i] = hit.lines.map((l) => ({ pv: l.pv, whiteCp: l.cp, mate: l.mate }));
        }
      }
      setMoveEvals(evalsArr);
      setMoveLines(linesArr);
      setCacheLoadedFor(positions);
    })();
    return () => {
      cancelled = true;
    };
  }, [positions, moveDepth]);

  // Fill whatever the cache didn't cover. Reads the CURRENT arrays through a ref
  // rather than resetting them, so leaving and returning to the board resumes
  // where it left off instead of restarting.
  useEffect(() => {
    // Wait for the cache read above to land. Both effects fire in the same
    // commit when the game changes, so starting here immediately would read the
    // PREVIOUS game's arrays out of the refs — and re-search positions the
    // cache was about to supply.
    if (!boardVisible || !engine.ready || positions.length === 0 || cacheLoadedFor !== positions) {
      setAnalyzingMoves(false);
      return;
    }
    let cancelled = false;
    setAnalyzingMoves(true);
    (async () => {
      const evalsArr = [...moveEvalsRef.current];
      const linesArr = [...moveLinesRef.current];
      const toCp = (cp: number | null, mate: number | null) =>
        cp ?? (mate != null ? (mate > 0 ? 100000 : -100000) : null);

      const pending: { fen: string; eval: PositionEval }[] = [];
      for (let i = 0; i < positions.length; i++) {
        if (cancelled) break;
        // Skip only positions whose FULL line set is known. A single-line entry
        // (from an older sweep or the games scan) still needs upgrading, or
        // stepping onto it would come up short of arrows.
        if ((linesArr[i]?.length ?? 0) >= MAX_BEST_LINES) continue;

        // Pre-analyse ALL lines, not just the best one. This is what makes
        // stepping instant: the alternatives are already in hand by the time
        // you arrive, instead of costing a live search per position.
        const res = await engine.evaluate(positions[i], {
          depth: moveDepth,
          multipv: MAX_BEST_LINES,
        });
        if (cancelled) break;
        const cp = res ? toCp(res.whiteCp, res.mate) : null;

        evalsArr[i] = cp;
        linesArr[i] = res
          ? res.lines
              .filter((l) => l.pv.length > 0)
              .map((l) => ({ pv: l.pv, whiteCp: l.whiteCp, mate: l.mate }))
          : null;
        setMoveEvals([...evalsArr]);
        setMoveLines([...linesArr]);

        if (res) {
          pending.push({
            fen: positions[i],
            eval: {
              cp: res.whiteCp,
              mate: res.mate,
              depth: res.depth,
              lines: res.lines.map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
            },
          });
          // Batch the writes: one transaction per position would mean a disk
          // write every few hundred ms for the whole sweep.
          if (pending.length >= 20) {
            void putEvals(pending.splice(0, pending.length));
          }
        }
      }
      if (pending.length) void putEvals(pending);
      if (!cancelled) setAnalyzingMoves(false);
    })();
    return () => {
      cancelled = true;
      // Leaving the board (or switching games) abandons the loop — don't leave
      // the spinner running for work that's no longer happening.
      setAnalyzingMoves(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, boardVisible, engine.ready, cacheLoadedFor, moveDepth]);

  // ── jump-ahead search ────────────────────────────────────────────────────
  // The sweep pre-analyses every position, so normally the board already has
  // its lines and stepping is instant. This only covers the gap when you get
  // AHEAD of the sweep — tapping a move deep in the list, or skipping to the
  // end — by filling that one position out of order rather than leaving you to
  // wait for the sweep to crawl there. It writes into the same moveLines array,
  // so the board reads from one source either way.
  useEffect(() => {
    if (!boardVisible || !engine.ready) return;
    const fen = positions[boardIndex];
    if (!fen) return;
    // Already covered (by the sweep or the cache) — nothing to do.
    if ((moveLinesRef.current[boardIndex]?.length ?? 0) >= MAX_BEST_LINES) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      engine
        .evaluate(fen, { depth: moveDepth, multipv: MAX_BEST_LINES })
        .then((res) => {
          if (cancelled || !res) return;
          const lines = res.lines.filter((l) => l.pv.length > 0);
          if (lines.length === 0) return;
          setMoveLines((prev) => {
            const next = [...prev];
            next[boardIndex] = lines.map((l) => ({
              pv: l.pv,
              whiteCp: l.whiteCp,
              mate: l.mate,
            }));
            return next;
          });
          setMoveEvals((prev) => {
            const next = [...prev];
            next[boardIndex] =
              res.whiteCp ?? (res.mate != null ? (res.mate > 0 ? 100000 : -100000) : null);
            return next;
          });
          void putEval(fen, {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            lines: lines.map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
          });
        })
        .catch(() => {
          /* the sweep will reach this position anyway */
        });
    }, LIVE_SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, boardIndex, boardVisible, engine.ready, moveLines, moveDepth]);

  const gameRows = useMemo<GameRow[]>(
    () =>
      games.map((g) => ({
        id: g.id,
        fileId: g.fileId,
        headers: g.headers,
        eval: evals[g.id] ?? null,
      })),
    [games, evals],
  );
  const scannedCount = useMemo(
    () => games.reduce((n, g) => (evals[g.id] ? n + 1 : n), 0),
    [games, evals],
  );

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.content}>
        {/* Hidden engine host — wrapped in an absolute, 0-size, clipped box so
            the WebView can never take layout space (it was pushing the board
            down and shrinking it). */}
        <View style={s.engineHost} pointerEvents="none">
          {engine.EngineView}
        </View>

        <View style={s.tabbar}>
          <Pressable
            style={({ pressed }) => [s.iconBtn, s.addBtn, pressed && s.addBtnPressed]}
            onPress={handleOpenEditor}
            accessibilityLabel="Load a PGN or FEN"
          >
            <Ionicons name="add-circle-outline" size={19} color="#1C1C1E" />
          </Pressable>
          <TabBtn label="Board" active={tab === 'board'} onPress={() => setTab('board')} />
          <TabBtn
            label={`Games (${games.length})`}
            active={tab === 'games'}
            onPress={() => setTab('games')}
          />
          <Pressable
            style={({ pressed }) => [s.iconBtn, pressed && s.iconBtnPressed]}
            onPress={() => setSettingsOpen(true)}
            accessibilityLabel="Board settings"
          >
            <Ionicons name="settings-outline" size={18} color={C.subtext} />
          </Pressable>
        </View>

        {/* Board pane — kept mounted (state preserved) and toggled via display. */}
        <View style={[s.pane, { display: boardVisible ? 'flex' : 'none' }]}>
          <StudyBoard
            ref={boardRef}
            showArrows={showArrows}
            moves={current?.moves ?? NO_MOVES}
            initialFen={current?.initialFen}
            whiteLabel={current?.whiteLabel}
            blackLabel={current?.blackLabel}
            onPgnLoad={handlePgnLoad}
            onGamesLoad={handleGamesLoad}
            moveEvals={moveEvals}
            moveLines={moveLines}
            analyzing={analyzingMoves}
            visibleLines={bestLines}
            onIndexChange={setBoardIndex}
          />
        </View>

        <View style={[s.pane, { display: tab === 'games' ? 'flex' : 'none' }]}>
          <GamesList
            files={files}
            games={gameRows}
            onRemoveFile={handleRemoveFile}
            selectedId={selectedId}
            scanId={scanId}
            scanning={scanId !== null}
            scannedCount={scannedCount}
            engineStatus={engine.status}
            engineError={engine.errorMsg}
            onSelect={handleSelect}
          />
        </View>

        <Modal
          visible={settingsOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setSettingsOpen(false)}
        >
          {/* Backdrop is a SIBLING of the sheet, not its parent, so a tap on a
              row inside the sheet can't fall through and dismiss it. */}
          <View style={s.modalRoot}>
            <Pressable style={s.backdrop} onPress={() => setSettingsOpen(false)} />
            <View style={s.sheet}>
              <View style={s.sheetHandle} />
              <Text style={s.sheetTitle}>Board settings</Text>

              <Pressable
                style={({ pressed }) => [s.settingRow, pressed && s.settingRowPressed]}
                onPress={handleFlipBoard}
              >
                <Ionicons name="swap-vertical-outline" size={20} color={C.text} />
                <Text style={s.settingLabel}>Flip board</Text>
              </Pressable>

              <View style={s.settingRow}>
                <Ionicons name="arrow-forward-outline" size={20} color={C.text} />
                <Text style={s.settingLabel}>Show move arrows</Text>
                <Switch
                  value={showArrows}
                  onValueChange={setShowArrows}
                  trackColor={{ false: C.border, true: C.accent }}
                  thumbColor="#F2F2F7"
                  ios_backgroundColor={C.border}
                />
              </View>

              {/* Segmented rather than a slider: a slider would mean pulling in
                  @react-native-community/slider, a native module and therefore
                  another rebuild, to pick between three discrete values. */}
              <View style={[s.settingRow, !showArrows && s.settingRowOff]}>
                <Ionicons name="git-branch-outline" size={20} color={C.text} />
                <Text style={s.settingLabel}>Best lines</Text>
                <View style={s.segmented}>
                  {[1, 2, 3].map((n) => (
                    <Pressable
                      key={n}
                      disabled={!showArrows}
                      onPress={() => changeBestLines(n)}
                      style={[s.segment, bestLines === n && s.segmentActive]}
                    >
                      <Text style={[s.segmentText, bestLines === n && s.segmentTextActive]}>
                        {n}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Raising either depth doesn't discard anything: rows store the
                  depth they were searched at, so deeper work is kept and only
                  the shallower positions are re-analysed. */}
              <View style={s.settingRow}>
                <Ionicons name="pulse-outline" size={20} color={C.text} />
                <Text style={s.settingLabel}>Move analysis depth</Text>
                <DepthStepper value={moveDepth} onChange={changeMoveDepth} />
              </View>

              <View style={[s.settingRow, s.settingRowLast]}>
                <Ionicons name="list-outline" size={20} color={C.text} />
                <Text style={s.settingLabel}>Games list depth</Text>
                <DepthStepper value={scanDepth} onChange={changeScanDepth} />
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
}

// A compact -/+ stepper. Depth is a range rather than a handful of choices, so
// a segmented control (as used for the line count) would be unwieldy here.
function DepthStepper({
  value,
  onChange,
}: {
  value: number;
  onChange: (n: number) => void;
}) {
  const clamp = (n: number) => Math.max(MIN_DEPTH, Math.min(MAX_DEPTH, n));
  return (
    <View style={s.stepper}>
      <Pressable
        style={[s.stepBtn, value <= MIN_DEPTH && s.stepBtnDisabled]}
        disabled={value <= MIN_DEPTH}
        onPress={() => onChange(clamp(value - DEPTH_STEP))}
      >
        <Ionicons name="remove" size={16} color={C.text} />
      </Pressable>
      <Text style={s.stepValue}>{value}</Text>
      <Pressable
        style={[s.stepBtn, value >= MAX_DEPTH && s.stepBtnDisabled]}
        disabled={value >= MAX_DEPTH}
        onPress={() => onChange(clamp(value + DEPTH_STEP))}
      >
        <Ionicons name="add" size={16} color={C.text} />
      </Pressable>
    </View>
  );
}

function TabBtn({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={[s.tabBtn, active && s.tabBtnActive]} onPress={onPress}>
      <Text style={[s.tabBtnText, active && s.tabBtnTextActive]}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  content: { flex: 1 },
  pane: { flex: 1 },
  // Keeps the hidden engine WebView completely out of the layout flow.
  engineHost: { position: 'absolute', width: 0, height: 0, overflow: 'hidden' },

  tabbar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.card,
  },
  tabBtnActive: { backgroundColor: C.accent },
  tabBtnText: { fontFamily: F.bold, fontSize: 13, color: C.subtext },
  tabBtnTextActive: { color: '#1C1C1E' },

  // The load and settings buttons bracket the two flexed tabs, so they keep a
  // fixed width rather than competing for space with them.
  iconBtn: {
    width: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: C.card,
  },
  iconBtnPressed: { backgroundColor: C.border },
  // Solid pastel green with dark ink — the same treatment as the active tab
  // beside it, so the header reads as one set of filled controls rather than
  // mixing an outlined button in among them.
  addBtn: { backgroundColor: ADD_GREEN },
  addBtnPressed: { backgroundColor: ADD_GREEN_PRESSED },

  // ── settings sheet ─────────────────────────────────────────────────────────
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 28,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    marginBottom: 12,
  },
  sheetTitle: {
    fontFamily: F.bold,
    fontSize: 13,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  // Fixed height rather than vertical padding: the Switch has a taller
  // intrinsic height than a text row, so equal padding still produced unequal
  // rows. Pinning the height makes every row identical whatever it contains.
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  settingRowPressed: { backgroundColor: C.card },
  settingRowLast: { borderBottomWidth: 0 },
  settingRowOff: { opacity: 0.4 }, // arrows switched off — line count is moot
  segmented: {
    flexDirection: 'row',
    borderRadius: 8,
    backgroundColor: C.card,
    overflow: 'hidden',
  },
  segment: { paddingHorizontal: 14, paddingVertical: 6 },
  segmentActive: { backgroundColor: C.accent },
  segmentText: { fontFamily: F.bold, fontSize: 14, color: C.subtext },
  segmentTextActive: { color: '#1C1C1E' },

  stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepBtn: {
    width: 30,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: C.card,
  },
  stepBtnDisabled: { opacity: 0.35 },
  // Fixed width so the row doesn't shift as the number goes 8 -> 10 -> 12.
  stepValue: {
    minWidth: 26,
    textAlign: 'center',
    fontFamily: F.bold,
    fontSize: 15,
    color: C.text,
  },
  // flex:1 pushes the Switch to the far edge and lets long labels wrap.
  settingLabel: { flex: 1, fontFamily: F.semiBold, fontSize: 15, color: C.text },
});
