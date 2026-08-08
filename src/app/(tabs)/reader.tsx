import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import StudyBoard from '@/components/chess/StudyBoard';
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
import { C, F } from '@/theme';

// Background scan: analyze each WHOLE game once — one eval per game (the final
// position, i.e. the game played out). Depth 12 balances accuracy against
// churning through a large database in succession.
const SCAN_DEPTH = 12;
// Per-move analysis of the OPEN game (drives the eval bar): every position is
// evaluated. Slightly shallower so a full game fills the bar reasonably fast.
const MOVE_DEPTH = 12;

// Stable empty array for the no-game case. StudyBoard remounts the board when
// its `moves` prop changes IDENTITY, so passing a fresh `[]` on every render
// would remount (and visibly flash) the board each time this screen re-renders —
// which it does repeatedly at startup as engine results arrive.
const NO_MOVES: string[] = [];

type StudyGame = { id: string; pgn: string; headers: PgnHeaders };
type StudyTab = 'board' | 'games';

// The Study tab: a self-contained PGN reader. Loads a single game OR a whole
// multi-game database. The OPEN game is analyzed per-move by the on-device
// Stockfish so the eval bar tracks every move; the Games list shows a quick
// one-eval-per-game overview. In-memory only; a fresh upload analyzes fresh.
export default function Reader() {
  const [games, setGames] = useState<StudyGame[]>([]);
  const [selected, setSelected] = useState(0);
  const [tab, setTab] = useState<StudyTab>('board');
  const [evals, setEvals] = useState<Record<string, StoredEval>>({});
  const [scanIndex, setScanIndex] = useState(-1); // game currently being analyzed
  const [moveEvals, setMoveEvals] = useState<(number | null)[]>([]); // open game, per position
  const [movePvs, setMovePvs] = useState<(string[] | null)[]>([]); // open game best line per position
  const [analyzingMoves, setAnalyzingMoves] = useState(false); // per-move loop in flight

  // One on-device engine, shared by the board (live eval) and the games scan.
  const engine = useStockfish();

  // Latest evals, readable inside the async scan loop without re-subscribing.
  // In-memory only — analysis is NOT persisted, so every uploaded file is
  // analyzed fresh (no restoring old results from storage on reload).
  const evalsRef = useRef(evals);
  useEffect(() => {
    evalsRef.current = evals;
  }, [evals]);

  // The currently-open game, fully parsed for the board.
  const current = useMemo<PgnLoadResult | null>(() => {
    const g = games[selected];
    if (!g) return null;
    try {
      return parsePgnText(g.pgn);
    } catch {
      return null;
    }
  }, [games, selected]);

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

  const showTabs = games.length > 1;
  const boardVisible = tab === 'board' || !showTabs;

  // ── loading ────────────────────────────────────────────────────────────────

  const handlePgnLoad = useCallback((result: PgnLoadResult) => {
    const g: StudyGame = {
      id: hashPgn(result.pgn),
      pgn: result.pgn,
      headers: parsePgnHeaders(result.pgn),
    };
    setEvals({}); // fresh upload → clear any prior analysis
    setGames([g]);
    setSelected(0);
    setTab('board');
  }, []);

  const handleGamesLoad = useCallback(
    (loaded: { pgn: string; headers: PgnHeaders }[]) => {
      const gs: StudyGame[] = loaded.map((g) => ({
        id: hashPgn(g.pgn),
        pgn: g.pgn,
        headers: g.headers,
      }));
      setEvals({}); // fresh upload → analyze from scratch (nothing restored)
      setGames(gs);
      setSelected(0);
      setTab(gs.length > 1 ? 'games' : 'board');
    },
    [],
  );

  const handleSelect = useCallback((i: number) => {
    setSelected(i);
    setTab('board');
  }, []);

  // ── games-list overview scan ─────────────────────────────────────────────
  // One quick eval per game (final position) for the Games list. Runs only while
  // the Games tab is open, so it never competes with the open game's per-move
  // analysis (below) for the single shared engine. One search at a time.
  useEffect(() => {
    if (tab !== 'games' || !engine.ready || games.length <= 1) {
      setScanIndex(-1);
      return;
    }
    let cancelled = false;
    (async () => {
      for (let i = 0; i < games.length; i++) {
        if (cancelled) return;
        const g = games[i];
        if (evalsRef.current[g.id]) continue; // already analyzed this session
        setScanIndex(i);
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
        }
      }
      if (!cancelled) setScanIndex(-1);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, engine.ready, games]);

  // ── open-game per-move analysis ──────────────────────────────────────────
  // Evaluate EVERY position of the game currently on the board, one at a time,
  // filling the eval bar per move (like ReplayBoard's per-move analysis, but with
  // the local engine). Runs only while the board is visible, so it never fights
  // the games-list scan. Cancels/restarts when the open game changes.
  useEffect(() => {
    if (!boardVisible || !engine.ready || positions.length === 0) {
      setAnalyzingMoves(false);
      return;
    }
    let cancelled = false;
    setMoveEvals(new Array(positions.length).fill(null));
    setMovePvs(new Array(positions.length).fill(null));
    setAnalyzingMoves(true);
    (async () => {
      for (let i = 0; i < positions.length; i++) {
        if (cancelled) return;
        const res = await engine.evaluate(positions[i], { depth: MOVE_DEPTH });
        if (cancelled) return;
        const cp = res
          ? res.whiteCp ?? (res.mate != null ? (res.mate > 0 ? 100000 : -100000) : null)
          : null;
        setMoveEvals((prev) => {
          const next = prev.length === positions.length ? [...prev] : new Array(positions.length).fill(null);
          next[i] = cp;
          return next;
        });
        // Keep the engine's best line for this position too (drives the engine
        // lines panel). Same analysis pass — no extra searches.
        setMovePvs((prev) => {
          const next = prev.length === positions.length ? [...prev] : new Array(positions.length).fill(null);
          next[i] = res?.pv ?? null;
          return next;
        });
      }
      if (!cancelled) setAnalyzingMoves(false);
    })();
    return () => {
      cancelled = true;
      // Leaving the board (or switching games) abandons the loop — don't leave
      // the spinner running for work that's no longer happening.
      setAnalyzingMoves(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, boardVisible, engine.ready]);

  const gameRows = useMemo<GameRow[]>(
    () => games.map((g) => ({ id: g.id, headers: g.headers, eval: evals[g.id] ?? null })),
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

        {showTabs && (
          <View style={s.tabbar}>
            <TabBtn label="Board" active={tab === 'board'} onPress={() => setTab('board')} />
            <TabBtn
              label={`Games (${games.length})`}
              active={tab === 'games'}
              onPress={() => setTab('games')}
            />
          </View>
        )}

        {/* Board pane — kept mounted (state preserved) and toggled via display. */}
        <View style={[s.pane, { display: boardVisible ? 'flex' : 'none' }]}>
          <StudyBoard
            moves={current?.moves ?? NO_MOVES}
            initialFen={current?.initialFen}
            whiteLabel={current?.whiteLabel}
            blackLabel={current?.blackLabel}
            onPgnLoad={handlePgnLoad}
            onGamesLoad={handleGamesLoad}
            moveEvals={moveEvals}
            movePvs={movePvs}
            analyzing={analyzingMoves}
          />
        </View>

        {showTabs && (
          <View style={[s.pane, { display: tab === 'games' ? 'flex' : 'none' }]}>
            <GamesList
              games={gameRows}
              selectedIndex={selected}
              scanIndex={scanIndex}
              scanning={scanIndex >= 0}
              scannedCount={scannedCount}
              engineStatus={engine.status}
              engineError={engine.errorMsg}
              onSelect={handleSelect}
            />
          </View>
        )}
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
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: C.card,
  },
  tabBtnActive: { backgroundColor: C.accent },
  tabBtnText: { fontFamily: F.bold, fontSize: 14, color: C.subtext },
  tabBtnTextActive: { color: '#1C1C1E' },
});
