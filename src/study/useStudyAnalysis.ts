import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardLine } from '@/components/chess/StudyBoard';
import type { useStockfish } from '@/engine/useStockfish';
import {
  getBestAnalyzedDepth,
  getEvals,
  markGameAnalyzed,
  positionKey,
  putEvals,
  type PositionEval,
} from '@/study/db';
import { MAX_BEST_LINES } from './useStudySettings';

type Engine = ReturnType<typeof useStockfish>;

export type StudyAnalysis = {
  // White-POV centipawns per POSITION (0 = initial, i = after move i).
  moveEvals: (number | null)[];
  // Candidate lines per position, same indexing. Drives arrows and the panel.
  moveLines: (BoardLine[] | null)[];
  // True while a sweep is running.
  analyzing: boolean;
  // Positions finished / total, for the progress readout. Null when idle.
  progress: { done: number; total: number } | null;
  // The depth this game is FULLY analysed at, or null if it never was. This is
  // what's on screen — not a target, not a partial result.
  analyzedDepth: number | null;
  // Start a sweep at `depth`. Ignored while one is already running.
  analyze: (depth: number) => void;
  // Abandon the running sweep. Positions already done stay cached, but the game
  // is NOT marked analysed, so it will need running again.
  cancel: () => void;
};

export type UseStudyAnalysisArgs = {
  // Identifies the game for completion tracking. Null (no game open) means
  // nothing can be loaded or marked.
  gameId: string | null;
  // Every position of the open game. Its ARRAY IDENTITY is the load gate, so
  // memoize it in the host.
  positions: string[];
  // False pauses everything: a hidden tab, or a screen that isn't focused.
  active: boolean;
  engine: Engine;
  // Depth to analyse at automatically when a game has NEVER been finished.
  // Null disables that, leaving every sweep manual. Note it applies only to the
  // never-analysed case: once a game has a completed depth, opening it shows
  // that and does nothing else, so changing the depth setting is always a
  // deliberate act rather than something that quietly re-runs the engine.
  autoDepth?: number | null;
  // Optional evals from elsewhere (the server's analysis rows), position-indexed.
  // They paint the bar before any on-device work but are never cached and never
  // count towards a game being analysed.
  seedEvals?: (number | null)[] | null;
};

const EMPTY_LINES: (BoardLine[] | null)[] = [];

/**
 * The engine side of a study board.
 *
 * Opening a game does one of two things:
 *   • it has a finished analysis → show the DEEPEST one, and run nothing;
 *   • it has none → analyse it now at `autoDepth`, the board settings default.
 *
 * So a game is analysed once, without being asked, and thereafter opening it is
 * free. Going DEEPER is always deliberate — changing the depth setting never
 * starts a sweep on its own; the depth button does.
 *
 * "Finished" is the whole point. A game is only loadable at a depth its sweep
 * actually reached the end of (see markGameAnalyzed) — a half-swept game has
 * some positions deep and some shallow, and presenting that as an analysis is
 * how the eval bar ends up quietly lying. Partial position rows are still kept
 * and reused, so re-running an interrupted sweep is quick; they just never
 * decide what's displayed.
 */
export function useStudyAnalysis({
  gameId,
  positions,
  active,
  engine,
  autoDepth,
  seedEvals,
}: UseStudyAnalysisArgs): StudyAnalysis {
  const [moveEvals, setMoveEvals] = useState<(number | null)[]>([]);
  const [moveLines, setMoveLines] = useState<(BoardLine[] | null)[]>(EMPTY_LINES);
  const [analyzedDepth, setAnalyzedDepth] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // Non-null asks the sweep effect to run at this depth.
  const [request, setRequest] = useState<number | null>(null);

  // Lets the sweep read the current arrays without re-subscribing, so a re-run
  // resumes rather than restarting.
  const moveEvalsRef = useRef(moveEvals);
  const moveLinesRef = useRef(moveLines);
  useEffect(() => {
    moveEvalsRef.current = moveEvals;
  }, [moveEvals]);
  useEffect(() => {
    moveLinesRef.current = moveLines;
  }, [moveLines]);
  // The depth each position's stored result was searched at, so a sweep can skip
  // what's already deep enough. Nothing renders from it, hence a ref.
  const depthsRef = useRef<number[]>([]);
  // Read at load time rather than depended on: changing the depth setting must
  // not re-trigger the load (and so kick off an unasked-for sweep).
  const autoDepthRef = useRef(autoDepth);
  useEffect(() => {
    autoDepthRef.current = autoDepth;
  }, [autoDepth]);
  // Set when a game was found un-analysed but `autoDepth` wasn't known yet —
  // board settings are read from SQLite, so for a moment after launch the depth
  // is still the built-in default. Starting then would analyse at the wrong
  // depth, so the start is deferred to the effect below.
  const autoPendingRef = useRef(false);

  // ── load ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const seeded = () => {
      const arr: (number | null)[] = new Array(positions.length).fill(null);
      if (seedEvals) {
        for (let i = 0; i < arr.length && i < seedEvals.length; i++) arr[i] = seedEvals[i];
      }
      return arr;
    };
    setRequest(null);
    setProgress(null);
    setAnalyzedDepth(null);
    autoPendingRef.current = false;
    setMoveEvals(seeded());
    setMoveLines(new Array(positions.length).fill(null));
    depthsRef.current = new Array(positions.length).fill(-1);

    if (!gameId) return;

    (async () => {
      // The completion marker decides whether there's anything to show. Without
      // one, whatever position rows exist are the residue of an abandoned sweep
      // and are deliberately not displayed.
      const best = await getBestAnalyzedDepth(gameId);
      if (cancelled) return;

      if (best == null) {
        // Never finished — analyse it now, at the default depth. This is the
        // ONLY automatic sweep: a game that already has a completed depth just
        // shows it, so re-analysing deeper is always something you ask for.
        const d = autoDepthRef.current;
        if (d != null) setRequest(d);
        else autoPendingRef.current = true;
        return;
      }

      const cached = await getEvals(positions);
      if (cancelled) return;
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
      setAnalyzedDepth(best);
    })();
    return () => {
      cancelled = true;
    };
  }, [gameId, positions, seedEvals]);

  // Start the deferred auto-analysis once the real depth is known.
  useEffect(() => {
    if (!autoPendingRef.current || autoDepth == null) return;
    autoPendingRef.current = false;
    setRequest((prev) => prev ?? autoDepth);
  }, [autoDepth]);

  // ── sweep, on request only ─────────────────────────────────────────────────
  useEffect(() => {
    const depth = request;
    if (depth == null || !gameId || !active || !engine.ready || positions.length === 0) return;

    let cancelled = false;
    let completed = false;
    setProgress({ done: 0, total: positions.length });

    (async () => {
      const evalsArr = [...moveEvalsRef.current];
      const linesArr = [...moveLinesRef.current];
      const depths = depthsRef.current;
      const toCp = (cp: number | null, mate: number | null) =>
        cp ?? (mate != null ? (mate > 0 ? 100000 : -100000) : null);

      const pending: { fen: string; eval: PositionEval }[] = [];
      for (let i = 0; i < positions.length; i++) {
        if (cancelled) break;
        setProgress({ done: i, total: positions.length });

        // Skip only what's already searched at least this deep AND has the full
        // line set. A single-line entry (from the games scan) still needs
        // upgrading, or stepping onto it would come up short of arrows. The line
        // test looks at LINES, not evals — a seeded eval must not suppress the
        // search that produces its arrows.
        if ((depths[i] ?? -1) >= depth && (linesArr[i]?.length ?? 0) >= MAX_BEST_LINES) {
          continue;
        }

        const res = await engine.evaluate(positions[i], {
          depth,
          multipv: MAX_BEST_LINES,
        });
        if (cancelled) break;

        evalsArr[i] = res ? toCp(res.whiteCp, res.mate) : null;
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
          // write every few hundred milliseconds for the whole sweep.
          if (pending.length >= 20) void putEvals(pending.splice(0, pending.length));
        }
      }
      if (pending.length) void putEvals(pending);

      if (!cancelled) {
        completed = true;
        // The one place a game becomes loadable. Reaching here means every
        // position was covered at this depth.
        await markGameAnalyzed(gameId, depth, positions.length);
        setAnalyzedDepth((prev) => (prev == null || depth > prev ? depth : prev));
        setProgress(null);
        setRequest(null);
      }
    })();

    return () => {
      cancelled = true;
      // An abandoned sweep leaves its position rows cached but marks nothing, so
      // the game still counts as un-analysed and the re-run skips what's done.
      if (!completed) {
        setProgress(null);
        setRequest(null);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, gameId, positions, active, engine.ready]);

  const analyze = useCallback((depth: number) => {
    setRequest((prev) => (prev == null ? depth : prev));
  }, []);

  const cancel = useCallback(() => setRequest(null), []);

  return {
    moveEvals,
    moveLines,
    analyzing: progress != null,
    progress,
    analyzedDepth,
    analyze,
    cancel,
  };
}
