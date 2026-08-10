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

// Background scan: analyze each WHOLE game once — one eval per game (the final
// position, i.e. the game played out). Depth 12 balances accuracy against
// churning through a large database in succession.
const SCAN_DEPTH = 12;
// Per-move analysis of the OPEN game (drives the eval bar): every position is
// evaluated. Slightly shallower so a full game fills the bar reasonably fast.
const MOVE_DEPTH = 12;

// Persisted settings keys.
const SETTING_BEST_LINES = 'study.bestLines';

// The live search ALWAYS asks for this many lines and stores all of them,
// whatever the display setting says. Changing "best lines" then just shows or
// hides what is already there, instead of invalidating the cache and
// re-searching. Applies to the viewed position only — the whole-game sweep
// stays single-line, since MultiPV costs roughly 1.5-2x per position and the
// sweep only needs a score for the eval bar and the blunder glyphs.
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

type StudyGame = { id: string; fileId: string; pgn: string; headers: PgnHeaders };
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
  const [movePvs, setMovePvs] = useState<(string[] | null)[]>([]); // open game best line per position
  const [analyzingMoves, setAnalyzingMoves] = useState(false); // per-move loop in flight
  // Which positions array the cache read has finished for — gates the fill loop.
  const [cacheLoadedFor, setCacheLoadedFor] = useState<string[] | null>(null);

  // Board settings, reachable from the gear in the header.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showArrows, setShowArrows] = useState(true);
  const [bestLines, setBestLines] = useState(1); // MultiPV for the live search
  const boardRef = useRef<StudyBoardHandle>(null);

  // The ply StudyBoard is displaying, and the MultiPV lines for it.
  const [boardIndex, setBoardIndex] = useState(0);
  const [boardLines, setBoardLines] = useState<BoardLine[]>([]);

  // Restore the saved line count. Degrades silently on a client without
  // expo-sqlite — getSetting returns null and the default stands.
  useEffect(() => {
    let cancelled = false;
    getSetting(SETTING_BEST_LINES).then((v) => {
      const n = Number(v);
      if (!cancelled && n >= 1 && n <= 3) setBestLines(n);
    });
    return () => {
      cancelled = true;
    };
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
  const movePvsRef = useRef(movePvs);
  useEffect(() => {
    moveEvalsRef.current = moveEvals;
  }, [moveEvals]);
  useEffect(() => {
    movePvsRef.current = movePvs;
  }, [movePvs]);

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
            .map((r) => ({ id: r.id, fileId, pgn: r.pgn, headers: r.headers as PgnHeaders }));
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
        if (evalsRef.current[g.id]) continue; // already analyzed this session
        setScanId(g.id);
        let parsed;
        try {
          parsed = parsePgnText(g.pgn);
        } catch {
          continue;
        }
        // Evaluate the final position — but if the game ended in checkmate/
        // stalemate (no legal moves), the engine has nothing to search there, so
        // back up one ply to the last real position instead.
        let fen = parsed.finalFen;
        try {
          if (new Chess(fen).moves().length === 0 && parsed.moves.length > 0) {
            fen = fenAfterMoves(parsed.initialFen, parsed.moves, parsed.moves.length - 1);
          }
        } catch {
          // keep finalFen
        }
        // We had to parse the game to get here; bank the position so a later
        // scan can look its eval up without parsing again (task #18).
        void setGameFinalFen(g.id, fen);
        // Cached from a previous session? Then this game costs nothing.
        const hit = await getEval(fen, SCAN_DEPTH);
        if (cancelled) return;
        if (hit) {
          setEvals((prev) => ({
            ...prev,
            [g.id]: { cp: hit.cp, mate: hit.mate, depth: hit.depth, ply: parsed.moves.length },
          }));
          continue;
        }

        const res = await engine.evaluate(fen, { depth: SCAN_DEPTH });
        if (cancelled) return;
        if (res) {
          const stored: StoredEval = {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            ply: parsed.moves.length,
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
  }, [tab, engine.ready, games]);

  // ── open-game per-move analysis ──────────────────────────────────────────
  // Split deliberately in two. Resetting the arrays belongs to the GAME
  // changing; running the engine belongs to the board being visible. Doing both
  // in one effect meant every Board/Games switch wiped the results and started
  // over, which is exactly the "why is it re-analyzing?" behaviour.
  useEffect(() => {
    let cancelled = false;
    setCacheLoadedFor(null);
    setMoveEvals(new Array(positions.length).fill(null));
    setMovePvs(new Array(positions.length).fill(null));
    (async () => {
      // Read the whole game's cached positions in one go. A game analyzed in an
      // earlier session fills its eval bar immediately instead of crawling
      // left-to-right while the engine redoes work it already did.
      const cached = await getEvals(positions, MOVE_DEPTH);
      if (cancelled) return;
      if (cached.size === 0) {
        setCacheLoadedFor(positions);
        return;
      }
      const evalsArr: (number | null)[] = new Array(positions.length).fill(null);
      const pvsArr: (string[] | null)[] = new Array(positions.length).fill(null);
      for (let i = 0; i < positions.length; i++) {
        const hit = cached.get(positionKey(positions[i]));
        if (hit) {
          evalsArr[i] = hit.cp ?? (hit.mate != null ? (hit.mate > 0 ? 1e5 : -1e5) : null);
          pvsArr[i] = hit.lines[0]?.pv ?? null;
        }
      }
      setMoveEvals(evalsArr);
      setMovePvs(pvsArr);
      setCacheLoadedFor(positions);
    })();
    return () => {
      cancelled = true;
    };
  }, [positions]);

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
      const pvsArr = [...movePvsRef.current];
      const toCp = (cp: number | null, mate: number | null) =>
        cp ?? (mate != null ? (mate > 0 ? 100000 : -100000) : null);

      const pending: { fen: string; eval: PositionEval }[] = [];
      for (let i = 0; i < positions.length; i++) {
        if (cancelled) break;
        if (evalsArr[i] != null) continue; // already known (cache or earlier pass)

        const res = await engine.evaluate(positions[i], { depth: MOVE_DEPTH });
        if (cancelled) break;
        const cp = res ? toCp(res.whiteCp, res.mate) : null;

        evalsArr[i] = cp;
        pvsArr[i] = res?.pv ?? null;
        setMoveEvals([...evalsArr]);
        // Keep the engine's best line for this position too (drives the engine
        // lines panel). Same analysis pass — no extra searches.
        setMovePvs([...pvsArr]);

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
  }, [positions, boardVisible, engine.ready, cacheLoadedFor]);

  // ── live search for the position on the board ────────────────────────────
  // Runs at EVERY line count, including 1. The per-move sweep does cover every
  // position eventually, but it works front-to-back from move 1 — so sitting on
  // move 20 of an unanalysed game meant no arrow until the sweep crawled there,
  // while 2-3 lines looked instant purely because this search targets the
  // position you are actually looking at.
  //
  // MultiPV is still NOT applied to the sweep or the games scan: three lines
  // per position would make whole-game analysis substantially slower.
  useEffect(() => {
    if (!boardVisible || !engine.ready) {
      setBoardLines([]);
      return;
    }
    const fen = positions[boardIndex];
    if (!fen) {
      setBoardLines([]);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    (async () => {
      // Already stored at full width? Show it — this is what makes revisiting
      // a position instant. Requiring the FULL line count (not just the
      // currently displayed one) is what lets the setting change without a
      // re-search; a single-line entry left by the sweep gets upgraded once,
      // the first time you actually look at that position.
      const hit = await getEval(fen, MOVE_DEPTH);
      if (cancelled) return;
      if (hit && hit.lines.length >= MAX_BEST_LINES) {
        setBoardLines(hit.lines.map((l) => ({ pv: l.pv, whiteCp: l.cp, mate: l.mate })));
        return;
      }

      // Nothing usable cached. Drop the previous position's lines so the board
      // falls back to the sweep's single arrow — showing stale arrows for
      // another position is worse than showing one correct one.
      setBoardLines([]);

      timer = setTimeout(() => {
        engine
          .evaluate(fen, { depth: MOVE_DEPTH, multipv: MAX_BEST_LINES })
          .then((res) => {
            if (cancelled || !res) return;
            const lines = res.lines.filter((l) => l.pv.length > 0);
            // Keep each line's score, not just its moves — the panel shows one
            // eval per line, colour-matched to that line's arrow.
            setBoardLines(lines.map((l) => ({ pv: l.pv, whiteCp: l.whiteCp, mate: l.mate })));
            // Bank the whole multi-line result, so stepping back here later
            // costs nothing. The sweep's single-line entry is upgraded rather
            // than duplicated: same position key, same depth, more lines.
            if (lines.length > 0) {
              void putEval(fen, {
                cp: res.whiteCp,
                mate: res.mate,
                depth: res.depth,
                lines: lines.map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
              });
            }
          })
          .catch(() => {
            /* a failed search just leaves the single-line fallback up */
          });
      }, LIVE_SEARCH_DEBOUNCE_MS);
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, boardIndex, boardVisible, engine.ready]);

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
            movePvs={movePvs}
            analyzing={analyzingMoves}
            boardLines={boardLines}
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
              <View style={[s.settingRow, s.settingRowLast, !showArrows && s.settingRowOff]}>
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
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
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
  // flex:1 pushes the Switch to the far edge and lets long labels wrap.
  settingLabel: { flex: 1, fontFamily: F.semiBold, fontSize: 15, color: C.text },
});
