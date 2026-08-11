import { useEffect, useRef, useState } from 'react';
import type { BoardLine } from '@/components/chess/StudyBoard';
import type { useStockfish } from '@/engine/useStockfish';
import { getEvals, positionKey, putEval, putEvals, type PositionEval } from '@/study/db';
import { MAX_BEST_LINES } from './useStudySettings';

// Stepping through moves shouldn't queue a live search per ply — wait until the
// board settles before spending the engine on the position you landed on.
const LIVE_SEARCH_DEBOUNCE_MS = 350;

type Engine = ReturnType<typeof useStockfish>;

export type StudyAnalysis = {
  // White-POV centipawns per POSITION (0 = initial, i = after move i).
  moveEvals: (number | null)[];
  // Candidate lines per position, same indexing. Drives arrows and the panel.
  moveLines: (BoardLine[] | null)[];
  // True while the sweep is still working through this game.
  analyzing: boolean;
};

export type UseStudyAnalysisArgs = {
  // Every position of the open game. Its ARRAY IDENTITY is the gate for the
  // whole hook — memoize it in the host, or the cache read restarts each render.
  positions: string[];
  // False pauses the engine: a hidden tab, or a screen that isn't focused. Only
  // the sweep stops; results already in hand stay put and it resumes where it
  // left off.
  active: boolean;
  engine: Engine;
  moveDepth: number;
  // The displayed ply, for the jump-ahead search.
  index: number;
  // Optional evals from elsewhere (the server's analysis rows), position-indexed,
  // used to paint the eval bar before the on-device engine has run. They carry
  // no lines and no known depth, so they are never written to the cache and
  // never stop the sweep from searching that position properly.
  seedEvals?: (number | null)[] | null;
};

/**
 * The engine side of a study board: reads what's cached, sweeps the rest, and
 * fills in ahead of itself when you jump somewhere the sweep hasn't reached.
 *
 * Extracted from the Study tab so the post-game analysis screen gets exactly the
 * same behaviour — including the position cache, so a game analysed in one place
 * costs nothing to open in the other.
 */
export function useStudyAnalysis({
  positions,
  active,
  engine,
  moveDepth,
  index,
  seedEvals,
}: UseStudyAnalysisArgs): StudyAnalysis {
  const [moveEvals, setMoveEvals] = useState<(number | null)[]>([]);
  // All candidate lines per position, filled by the pre-analysis sweep. This is
  // what makes stepping instant: by the time you reach a position its arrows and
  // panel lines are already here.
  const [moveLines, setMoveLines] = useState<(BoardLine[] | null)[]>([]);
  const [analyzing, setAnalyzing] = useState(false);
  // Which positions array the cache read has finished for — gates the fill loop.
  const [cacheLoadedFor, setCacheLoadedFor] = useState<string[] | null>(null);

  // Latest arrays, readable inside the async loops without re-subscribing, so
  // returning to the board resumes rather than restarting.
  const moveEvalsRef = useRef(moveEvals);
  const moveLinesRef = useRef(moveLines);
  useEffect(() => {
    moveEvalsRef.current = moveEvals;
  }, [moveEvals]);
  useEffect(() => {
    moveLinesRef.current = moveLines;
  }, [moveLines]);

  // The depth each position's displayed result was searched at, so the sweep can
  // tell "already done deep enough" from "cached, but shallower than you now
  // want". Nothing renders from it, so it's a ref rather than state.
  const depthsRef = useRef<number[]>([]);

  // ── cache read ─────────────────────────────────────────────────────────────
  // Split deliberately from the sweep below. Resetting the arrays belongs to the
  // GAME changing; running the engine belongs to the board being visible. Doing
  // both in one effect meant every tab switch wiped the results and started
  // over, which is exactly the "why is it re-analyzing?" behaviour.
  useEffect(() => {
    let cancelled = false;
    // Start from the seed (if any) rather than empty, so the eval bar is already
    // populated on the first frame and only deepens from there.
    const seeded = () => {
      const arr: (number | null)[] = new Array(positions.length).fill(null);
      if (seedEvals) {
        for (let i = 0; i < arr.length && i < seedEvals.length; i++) arr[i] = seedEvals[i];
      }
      return arr;
    };
    setCacheLoadedFor(null);
    setMoveEvals(seeded());
    setMoveLines(new Array(positions.length).fill(null));
    depthsRef.current = new Array(positions.length).fill(-1);
    (async () => {
      // Read the whole game's cached positions in one go, at WHATEVER depth they
      // were searched. A game analysed in an earlier session fills its eval bar
      // immediately instead of crawling left-to-right while the engine redoes
      // work it already did — and a game analysed shallower than the current
      // setting still shows its numbers while the sweep deepens them.
      const cached = await getEvals(positions);
      if (cancelled) return;
      if (cached.size === 0) {
        setCacheLoadedFor(positions);
        return;
      }
      const evalsArr = seeded();
      const linesArr: (BoardLine[] | null)[] = new Array(positions.length).fill(null);
      const depths: number[] = new Array(positions.length).fill(-1);
      for (let i = 0; i < positions.length; i++) {
        const hit = cached.get(positionKey(positions[i]));
        if (hit) {
          evalsArr[i] = hit.cp ?? (hit.mate != null ? (hit.mate > 0 ? 1e5 : -1e5) : null);
          linesArr[i] = hit.lines.map((l) => ({ pv: l.pv, whiteCp: l.cp, mate: l.mate }));
          depths[i] = hit.depth;
        }
      }
      depthsRef.current = depths;
      setMoveEvals(evalsArr);
      setMoveLines(linesArr);
      setCacheLoadedFor(positions);
    })();
    return () => {
      cancelled = true;
    };
    // NOT keyed on moveDepth: the read no longer filters by depth, so changing
    // the setting must not blank the board and re-read. It only needs to restart
    // the sweep below, which has moveDepth in its own deps.
  }, [positions, seedEvals]);

  // ── fill sweep ─────────────────────────────────────────────────────────────
  // Fill whatever the cache didn't cover. Reads the CURRENT arrays through a ref
  // rather than resetting them, so leaving and returning resumes where it left
  // off instead of restarting.
  useEffect(() => {
    // Wait for the cache read above to land. Both effects fire in the same
    // commit when the game changes, so starting here immediately would read the
    // PREVIOUS game's arrays out of the refs — and re-search positions the
    // cache was about to supply.
    if (!active || !engine.ready || positions.length === 0 || cacheLoadedFor !== positions) {
      setAnalyzing(false);
      return;
    }
    let cancelled = false;
    setAnalyzing(true);
    (async () => {
      const evalsArr = [...moveEvalsRef.current];
      const linesArr = [...moveLinesRef.current];
      const depths = depthsRef.current;
      const toCp = (cp: number | null, mate: number | null) =>
        cp ?? (mate != null ? (mate > 0 ? 100000 : -100000) : null);

      const pending: { fen: string; eval: PositionEval }[] = [];
      for (let i = 0; i < positions.length; i++) {
        if (cancelled) break;
        // Two conditions have to hold to skip a position: it must already be
        // searched at least as deep as the current setting, AND it must have the
        // full line set. A single-line entry (from an older sweep or the games
        // scan) still needs upgrading, or stepping onto it would come up short
        // of arrows. Note the line test looks at LINES, not evals — a seeded
        // eval must not suppress the search that produces its arrows.
        const known = depths[i] ?? -1;
        if (known >= moveDepth && (linesArr[i]?.length ?? 0) >= MAX_BEST_LINES) continue;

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
        if (res) depths[i] = res.depth;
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
      if (!cancelled) setAnalyzing(false);
    })();
    return () => {
      cancelled = true;
      // Leaving the board (or switching games) abandons the loop — don't leave
      // the spinner running for work that's no longer happening.
      setAnalyzing(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions, active, engine.ready, cacheLoadedFor, moveDepth]);

  // ── jump-ahead search ──────────────────────────────────────────────────────
  // The sweep pre-analyses every position, so normally the board already has its
  // lines and stepping is instant. This only covers the gap when you get AHEAD
  // of the sweep — tapping a move deep in the list, or skipping to the end — by
  // filling that one position out of order rather than leaving you to wait for
  // the sweep to crawl there. It writes into the same moveLines array, so the
  // board reads from one source either way.
  useEffect(() => {
    if (!active || !engine.ready) return;
    const fen = positions[index];
    if (!fen) return;
    // Already covered (by the sweep or the cache) at the depth you're asking
    // for — nothing to do.
    if (
      (depthsRef.current[index] ?? -1) >= moveDepth &&
      (moveLinesRef.current[index]?.length ?? 0) >= MAX_BEST_LINES
    )
      return;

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
            next[index] = lines.map((l) => ({ pv: l.pv, whiteCp: l.whiteCp, mate: l.mate }));
            return next;
          });
          setMoveEvals((prev) => {
            const next = [...prev];
            next[index] =
              res.whiteCp ?? (res.mate != null ? (res.mate > 0 ? 100000 : -100000) : null);
            return next;
          });
          depthsRef.current[index] = res.depth;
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
  }, [positions, index, active, engine.ready, moveLines, moveDepth]);

  return { moveEvals, moveLines, analyzing };
}
