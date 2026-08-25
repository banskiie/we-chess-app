import { useCallback, useEffect, useRef, useState } from 'react';
import type { BoardLine } from '@/components/chess/StudyBoard';
import type { useStockfish } from '@/engine/useStockfish';
import {
  getAnalyzedDepths,
  getEvalsAtDepth,
  markGameAnalyzed,
  positionKey,
  putEvals,
  type PositionEval,
} from '@/study/db';
import { MAX_BEST_LINES } from './useStudySettings';

type Engine = ReturnType<typeof useStockfish>;

// How often a running sweep is allowed to push results into React state.
//
// It used to publish after EVERY position. Each publish replaces two arrays,
// which re-renders the board, every move chip in the list and all three arrows —
// several times a second, on the same JS thread that has to service the engine's
// UCI output and your taps. That is what makes stepping feel delayed while a
// game is being analysed. Batching costs nothing visible: the eval bar fills in
// slightly chunkier and the thread stays free enough to respond immediately.
const ANALYSIS_UI_FLUSH_MS = 400;

// How long the board must settle before the position you are on is searched.
// Stepping through a game would otherwise queue one search per ply against an
// engine that runs them strictly one at a time.
const FOCUS_SEARCH_DEBOUNCE_MS = 350;

export type StudyAnalysis = {
  // White-POV centipawns per POSITION (0 = initial, i = after move i).
  moveEvals: (number | null)[];
  // Candidate lines per position, same indexing. Drives arrows and the panel.
  moveLines: (BoardLine[] | null)[];
  // True while a sweep is running.
  analyzing: boolean;
  // Positions finished / total, for the progress readout. Null when idle.
  progress: { done: number; total: number } | null;
  // The depth currently ON SCREEN, or null when the game has no finished
  // analysis at all. Not a target and never a partial result.
  analyzedDepth: number | null;
  // Every depth this game has a finished analysis at, shallowest first. Any of
  // them can be shown instantly with showDepth.
  analyzedDepths: number[];
  // White-POV centipawns keyed by positionKey, for positions the move list shows
  // that aren't on the current line — i.e. variations. This is what lets a move
  // OFF the current line carry a quality glyph.
  nodeEvals: Record<string, number | null>;
  // positionKey -> true while that position is being searched. Drives the
  // per-move loading marker.
  pendingFens: Record<string, boolean>;
  // Switch the displayed move list to an already-analysed depth. A no-op for a
  // depth that was never finished — that one needs `analyze`.
  showDepth: (depth: number) => void;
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
  // Depth a newly OPENED game is brought up to automatically. If the game has
  // no finished analysis at this depth, selecting it starts one — whatever it
  // may already be analysed at. Null disables that, leaving every sweep manual.
  //
  // Scoped to opening a game: changing this while a game is already open starts
  // nothing by itself. Going deeper mid-game stays the depth button's job.
  autoDepth?: number | null;
  // False while the board is showing a variation rather than the game as played.
  // A sweep then covers a different set of positions, so it must not mark the
  // GAME analysed. Defaults true for hosts with no variations at all.
  isMainline?: boolean;
  // Positions the move list is showing that should be kept analysed — the
  // variation nodes. Analysed one at a time, and only while no sweep is running.
  ensureFens?: string[];
  // The position on the board right now. Searched after a short settle, so
  // landing anywhere the sweep never reached still gets an eval bar and arrows.
  focusFen?: string | null;
  // Fallback depth for those searches, used only before anything has been
  // analysed. Once the board is DISPLAYING a depth, that one wins — results are
  // stored per (position, depth) and the view reads at the displayed depth, so
  // searching at a different one writes rows this view will never look at: the
  // work happens and the arrow still never appears. Null disables them entirely.
  nodeDepth?: number | null;
  // Optional evals from elsewhere (the server's analysis rows), position-indexed.
  // They paint the bar before any on-device work but are never cached and never
  // count towards a game being analysed.
  seedEvals?: (number | null)[] | null;
};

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
 * Because evals are stored per (position, depth), a game analysed at several
 * depths keeps all of them, and `showDepth` swaps between them with a database
 * read rather than any engine work.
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
  isMainline = true,
  ensureFens,
  focusFen,
  nodeDepth,
  seedEvals,
}: UseStudyAnalysisArgs): StudyAnalysis {
  const [nodeEvals, setNodeEvals] = useState<Record<string, number | null>>({});
  const [pendingFens, setPendingFens] = useState<Record<string, boolean>>({});
  const [moveEvals, setMoveEvals] = useState<(number | null)[]>([]);
  const [moveLines, setMoveLines] = useState<(BoardLine[] | null)[]>([]);
  const [analyzedDepth, setAnalyzedDepth] = useState<number | null>(null);
  const [analyzedDepths, setAnalyzedDepths] = useState<number[]>([]);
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
  // Read inside searchFen so it can stay stable across engine re-renders.
  const engineRef = useRef(engine);
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);

  // Inputs the imperative callbacks below need, mirrored so those callbacks can
  // stay stable rather than being rebuilt (and re-triggering effects) per render.
  const positionsRef = useRef(positions);
  const seedRef = useRef(seedEvals);
  const depthsListRef = useRef(analyzedDepths);
  useEffect(() => {
    positionsRef.current = positions;
  }, [positions]);
  useEffect(() => {
    seedRef.current = seedEvals;
  }, [seedEvals]);
  useEffect(() => {
    depthsListRef.current = analyzedDepths;
  }, [analyzedDepths]);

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

  const seeded = useCallback((length: number) => {
    const arr: (number | null)[] = new Array(length).fill(null);
    const seed = seedRef.current;
    if (seed) for (let i = 0; i < length && i < seed.length; i++) arr[i] = seed[i];
    return arr;
  }, []);

  /** Paint the move list from the stored analysis at `depth`. No engine work. */
  const loadAtDepth = useCallback(
    async (depth: number, isCancelled?: () => boolean, pos = positionsRef.current) => {
      const cached = await getEvalsAtDepth(pos, depth);
      if (isCancelled?.()) return;
      const evalsArr = seeded(pos.length);
      const linesArr: (BoardLine[] | null)[] = new Array(pos.length).fill(null);
      const depths: number[] = new Array(pos.length).fill(-1);
      for (let i = 0; i < pos.length; i++) {
        const hit = cached.get(positionKey(pos[i]));
        if (hit) {
          evalsArr[i] = hit.cp ?? (hit.mate != null ? (hit.mate > 0 ? 1e5 : -1e5) : null);
          linesArr[i] = hit.lines.map((l) => ({ pv: l.pv, whiteCp: l.cp, mate: l.mate }));
          depths[i] = hit.depth;
        }
      }
      depthsRef.current = depths;
      setMoveEvals(evalsArr);
      setMoveLines(linesArr);
      setAnalyzedDepth(depth);
    },
    [seeded],
  );

  // ── load ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setRequest(null);
    setProgress(null);
    setAnalyzedDepth(null);
    setAnalyzedDepths([]);
    setMoveEvals(seeded(positions.length));
    setMoveLines(new Array(positions.length).fill(null));
    depthsRef.current = new Array(positions.length).fill(-1);
    autoPendingRef.current = false;

    if (!gameId) return;

    (async () => {
      const done = await getAnalyzedDepths(gameId);
      if (cancelled) return;
      setAnalyzedDepths(done);

      // Show something first where there is anything to show: opening lands on
      // the deepest finished analysis, and the stepper can drop to a shallower
      // one from there.
      if (done.length > 0) {
        await loadAtDepth(done[done.length - 1], () => cancelled, positions);
        if (cancelled) return;
      }

      // Then bring the game up to the depth you actually asked for. Selecting a
      // game is the moment we're willing to spend the engine — a game analysed
      // only at 12 while the setting says 16 gets swept now, rather than sitting
      // there showing shallower numbers until you notice and press Analyse.
      //
      // Note this keys on the TARGET depth, not on "never analysed": changing
      // the setting with a game already open still starts nothing on its own.
      // That remains the depth button's job.
      const d = autoDepthRef.current;
      if (d == null) {
        if (done.length === 0) autoPendingRef.current = true;
        return;
      }
      if (!done.includes(d)) setRequest(d);
    })();
    return () => {
      cancelled = true;
    };
  }, [gameId, positions, seeded, loadAtDepth]);

  // Start the deferred auto-analysis once the real depth is known. Only reached
  // when the game had NO analysis at all and the saved depth hadn't loaded yet;
  // a game with some analysis is handled inline above.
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

      // See ANALYSIS_UI_FLUSH_MS: publish on a timer, not per position, so the
      // UI stays responsive while the engine works.
      let lastFlush = 0;
      const publish = (done: number, force = false) => {
        const now = Date.now();
        if (!force && now - lastFlush < ANALYSIS_UI_FLUSH_MS) return;
        lastFlush = now;
        setMoveEvals([...evalsArr]);
        setMoveLines([...linesArr]);
        setProgress({ done, total: positions.length });
      };

      const pending: { fen: string; eval: PositionEval }[] = [];
      for (let i = 0; i < positions.length; i++) {
        if (cancelled) break;

        // Skip only what's already searched at least this deep AND has the full
        // line set. A single-line entry (from the games scan) still needs
        // upgrading, or stepping onto it would come up short of arrows. The line
        // test looks at LINES, not evals — a seeded eval must not suppress the
        // search that produces its arrows.
        if ((depths[i] ?? -1) >= depth && (linesArr[i]?.length ?? 0) >= MAX_BEST_LINES) {
          continue;
        }

        const res = await engine.evaluate(positions[i], { depth, multipv: MAX_BEST_LINES });
        if (cancelled) break;

        evalsArr[i] = res ? toCp(res.whiteCp, res.mate) : null;
        linesArr[i] = res
          ? res.lines
              .filter((l) => l.pv.length > 0)
              .map((l) => ({ pv: l.pv, whiteCp: l.whiteCp, mate: l.mate }))
          : null;
        if (res) depths[i] = res.depth;
        publish(i + 1);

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
        // Final publish: whatever the last batch produced must land even if the
        // sweep finished inside the flush window.
        publish(positions.length, true);
        completed = true;
        // The one place a game becomes loadable — but ONLY when the swept line
        // was the game itself. A sweep run while standing in a variation covers
        // a different set of positions, and marking on the strength of that
        // would flag the game analysed at this depth on the evidence of a line
        // that isn't the game.
        if (isMainline) {
          await markGameAnalyzed(gameId, depth, positions.length);
          setAnalyzedDepths((prev) =>
            prev.includes(depth) ? prev : [...prev, depth].sort((a, b) => a - b),
          );
          setAnalyzedDepth(depth);
        }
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
  }, [request, gameId, positions, active, engine.ready, isMainline]);

  // ── on-demand node analysis ────────────────────────────────────────────────
  // Positions the move list is SHOWING but the sweep never covered: everything
  // in a variation. Results land in the same position cache as everything else,
  // and are patched straight into the line arrays when the position happens to
  // be on the current line — which is what gives a variation its eval bar and
  // arrows without anyone asking for a sweep.

  /** Search one position and record it everywhere it belongs. */
  const searchFen = useCallback(
    async (fen: string, depth: number, isCancelled: () => boolean) => {
      const key = positionKey(fen);
      setPendingFens((p) => ({ ...p, [key]: true }));
      const res = await engineRef.current.evaluate(fen, {
        depth,
        multipv: MAX_BEST_LINES,
      });
      setPendingFens((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
      if (isCancelled() || !res) return;

      const cp = res.whiteCp ?? (res.mate != null ? (res.mate > 0 ? 1e5 : -1e5) : null);
      setNodeEvals((prev) => ({ ...prev, [key]: cp }));
      const lines = res.lines.filter((l) => l.pv.length > 0);
      void putEvals([
        {
          fen,
          eval: {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            lines: lines.map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
          },
        },
      ]);

      // On the current line too? Then the board's own panels want it.
      const i = positionsRef.current.findIndex((p) => positionKey(p) === key);
      if (i >= 0) {
        setMoveEvals((prev) => {
          const next = [...prev];
          next[i] = cp;
          return next;
        });
        setMoveLines((prev) => {
          const next = [...prev];
          next[i] = lines.map((l) => ({ pv: l.pv, whiteCp: l.whiteCp, mate: l.mate }));
          return next;
        });
        depthsRef.current[i] = res.depth;
      }
    },
    [],
  );

  // Background pass over the variation nodes, one at a time, only while no sweep
  // is running. Deliberately NOT keyed on the ply you're viewing: doing that
  // restarted this loop on every step, cancelling in-flight work and queueing a
  // fresh search per tap — which saturated the single engine and made stepping
  // feel frozen. Where you're standing is handled by the focused search below.
  useEffect(() => {
    if (!active || !engine.ready || request != null || !ensureFens?.length) return;
    const depth = analyzedDepth ?? nodeDepth;
    if (depth == null) return;

    let cancelled = false;
    const isCancelled = () => cancelled;
    (async () => {
      // Cheap first: whatever is already stored deep enough needs no engine.
      const cached = await getEvalsAtDepth(ensureFens, depth);
      if (cancelled) return;
      if (cached.size > 0) {
        setNodeEvals((prev) => {
          const next = { ...prev };
          for (const [key, hit] of cached) {
            next[key] = hit.cp ?? (hit.mate != null ? (hit.mate > 0 ? 1e5 : -1e5) : null);
          }
          return next;
        });
      }

      for (const fen of ensureFens) {
        if (cancelled) return;
        if (cached.has(positionKey(fen))) continue;
        await searchFen(fen, depth, isCancelled);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureFens, nodeDepth, analyzedDepth, active, engine.ready, request]);

  // The position you're actually looking at, searched once you settle on it.
  //
  // Debounced, because stepping through a game would otherwise queue a search
  // per ply against an engine that runs them one at a time. This is the arrival
  // search: land somewhere the sweep never reached — anywhere in a variation —
  // and its eval bar and arrows fill in shortly after you stop.
  useEffect(() => {
    if (!active || !engine.ready || request != null || !focusFen) return;
    const depth = analyzedDepth ?? nodeDepth;
    if (depth == null) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      const cached = await getEvalsAtDepth([focusFen], depth);
      if (cancelled || cached.size > 0) return;
      await searchFen(focusFen, depth, () => cancelled);
    }, FOCUS_SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusFen, nodeDepth, analyzedDepth, active, engine.ready, request]);

  const analyze = useCallback((depth: number) => {
    setRequest((prev) => (prev == null ? depth : prev));
  }, []);

  const cancel = useCallback(() => setRequest(null), []);

  const showDepth = useCallback(
    (depth: number) => {
      // Only a depth that was actually finished can be shown. Anything else has
      // holes, which is the situation the completion markers exist to prevent.
      if (!depthsListRef.current.includes(depth)) return;
      void loadAtDepth(depth);
    },
    [loadAtDepth],
  );

  return {
    moveEvals,
    moveLines,
    analyzing: progress != null,
    progress,
    analyzedDepth,
    analyzedDepths,
    nodeEvals,
    pendingFens,
    showDepth,
    analyze,
    cancel,
  };
}
