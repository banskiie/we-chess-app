import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BoardLine } from '@/components/chess/StudyBoard';
import type { useStockfish } from '@/engine/useStockfish';
import {
  getEvalsAtDepth,
  isGameAnalyzed,
  markGameAnalyzed,
  positionKey,
  putEvals,
  type PositionEval,
} from '@/study/db';
import { ANALYSIS_DEPTH, MAX_BEST_LINES } from './useStudySettings';

type Engine = ReturnType<typeof useStockfish>;

// How often a running sweep is allowed to push results into React state.
//
// It used to publish after EVERY position. Each publish re-renders the board,
// every move chip in the list and all three arrows — several times a second, on
// the same JS thread that has to service the engine's UCI output and your taps.
// That is what makes stepping feel delayed while a game is being analysed.
// Batching costs nothing visible: the eval bar fills in slightly chunkier and
// the thread stays free enough to respond immediately.
const ANALYSIS_UI_FLUSH_MS = 400;

// How long the board must settle before the position you are on is searched.
// Stepping through a game would otherwise queue one search per ply against an
// engine that runs them strictly one at a time.
const FOCUS_SEARCH_DEBOUNCE_MS = 350;

/** Everything known about this game's positions, keyed by positionKey. */
type EvalMap = Record<string, PositionEval>;

function toCp(e: PositionEval): number | null {
  return e.cp ?? (e.mate != null ? (e.mate > 0 ? 1e5 : -1e5) : null);
}

export type StudyAnalysis = {
  // White-POV centipawns per POSITION of the current line (0 = initial, i =
  // after move i).
  moveEvals: (number | null)[];
  // Candidate lines per position, same indexing. Drives arrows and the panel.
  moveLines: (BoardLine[] | null)[];
  // True while a sweep is running.
  analyzing: boolean;
  // Positions finished / total, for the progress readout. Null when idle.
  progress: { done: number; total: number } | null;
  // Whether THE GAME has a finished sweep. Deliberately not about the line on
  // the board: standing in a variation does not un-analyse the game, and a
  // badge that said otherwise would be reporting where you are rather than what
  // has been done.
  analyzed: boolean;
  // White-POV centipawns keyed by positionKey, for every position known —
  // including ones off the current line. This is what lets a move in a
  // variation carry a quality glyph while you are standing somewhere else.
  nodeEvals: Record<string, number | null>;
  // positionKey -> true while that position is being searched. Drives the
  // per-move loading marker.
  pendingFens: Record<string, boolean>;
  // Start a sweep of the current line. Ignored while one is already running.
  analyze: () => void;
  // Abandon the running sweep. Positions already done stay cached, but the game
  // is NOT marked analysed, so it will need running again.
  cancel: () => void;
};

export type UseStudyAnalysisArgs = {
  // Identifies the game for completion tracking. Null (no game open) means
  // nothing can be loaded or marked.
  gameId: string | null;
  // Every position of the line on the board. Its ARRAY IDENTITY is the load
  // gate, so memoize it in the host.
  positions: string[];
  // False pauses everything: a hidden tab, or a screen that isn't focused.
  active: boolean;
  engine: Engine;
  // Whether landing on an un-analysed line sweeps it by itself. False leaves
  // every sweep manual — used while the board is showing a variation, which is
  // a different set of positions than the game.
  autoAnalyze?: boolean;
  // False while the board is showing a variation rather than the game itself. A
  // sweep then covers a different set of positions, so it must not mark the
  // GAME analysed. Defaults true for hosts with no variations at all.
  isMainline?: boolean;
  // How many positions the GAME's own line has, which is what a finished sweep
  // is measured against. Differs from positions.length whenever the board is
  // showing a variation. Defaults to the current line, for hosts that have none.
  gamePositionCount?: number;
  // Positions the move list is showing that should be kept analysed — the
  // variation nodes. Analysed one at a time, and only while no sweep is running.
  ensureFens?: string[];
  // The position on the board right now. Searched after a short settle, so
  // landing anywhere the sweep never reached still gets an eval bar and arrows.
  focusFen?: string | null;
};

/**
 * The engine side of a study board.
 *
 * Everything known about this game lives in ONE map keyed by position, and both
 * the current line's arrays and the loose per-node evals are derived from it.
 * That is what makes stepping between the mainline and a variation free: the
 * line changes, the knowledge does not, so arrows and glyphs already searched
 * are still there rather than being cleared and re-read on every switch.
 *
 * Every search — the sweep, the variation nodes, the position you are standing
 * on — is at ANALYSIS_DEPTH, so results are directly comparable and a position
 * is only ever searched once however many lines reach it.
 *
 * "Finished" is the whole point of the analysed flag. A game counts as analysed
 * only when a sweep reached the end AND covered as many positions as the line
 * now has (see isGameAnalyzed). Partial rows are still kept and reused, so
 * re-running an interrupted sweep is quick; they just never decide it is done.
 */
export function useStudyAnalysis({
  gameId,
  positions,
  active,
  engine,
  autoAnalyze = true,
  isMainline = true,
  gamePositionCount,
  ensureFens,
  focusFen,
}: UseStudyAnalysisArgs): StudyAnalysis {
  const [evalMap, setEvalMap] = useState<EvalMap>({});
  const [pendingFens, setPendingFens] = useState<Record<string, boolean>>({});
  const [analyzed, setAnalyzed] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  // True asks the sweep effect to run.
  const [requested, setRequested] = useState(false);

  // Merge new results in rather than replacing: two searches can land at once
  // (the focused one and the background node pass), and a plain set would drop
  // whichever finished first.
  const merge = useCallback((add: EvalMap) => {
    if (Object.keys(add).length === 0) return;
    setEvalMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [k, v] of Object.entries(add)) {
        // Never let a shallower result displace a deeper one.
        if (next[k] && next[k].depth > v.depth) continue;
        next[k] = v;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  // Read inside the callbacks below so they can stay stable across re-renders.
  const engineRef = useRef(engine);
  useEffect(() => {
    engineRef.current = engine;
  }, [engine]);
  const evalMapRef = useRef(evalMap);
  useEffect(() => {
    evalMapRef.current = evalMap;
  }, [evalMap]);
  const autoRef = useRef(autoAnalyze);
  useEffect(() => {
    autoRef.current = autoAnalyze;
  }, [autoAnalyze]);

  // ── the two views of the map ───────────────────────────────────────────────

  const moveEvals = useMemo(
    () => positions.map((p) => { const e = evalMap[positionKey(p)]; return e ? toCp(e) : null; }),
    [positions, evalMap],
  );

  const moveLines = useMemo(
    () =>
      positions.map((p) => {
        const e = evalMap[positionKey(p)];
        if (!e) return null;
        return e.lines.map((l) => ({ pv: l.pv, whiteCp: l.cp, mate: l.mate }));
      }),
    [positions, evalMap],
  );

  const nodeEvals = useMemo(() => {
    const out: Record<string, number | null> = {};
    for (const [k, e] of Object.entries(evalMap)) out[k] = toCp(e);
    return out;
  }, [evalMap]);

  // ── the game changed ───────────────────────────────────────────────────────
  // Only a different GAME clears what is known. Switching lines within one game
  // deliberately does not: those positions are the same positions.
  useEffect(() => {
    setEvalMap({});
    setRequested(false);
    setProgress(null);
    setAnalyzed(false);
  }, [gameId]);

  // ── read what storage already has for this line ────────────────────────────
  useEffect(() => {
    if (!gameId) return;
    let cancelled = false;
    (async () => {
      const gameLen = gamePositionCount ?? positions.length;
      const done = await isGameAnalyzed(gameId, ANALYSIS_DEPTH, gameLen);
      if (cancelled) return;
      setAnalyzed(done);

      const cached = await getEvalsAtDepth(positions, ANALYSIS_DEPTH);
      if (cancelled) return;
      const add: EvalMap = {};
      for (const [k, v] of cached) add[k] = v;
      merge(add);

      // Landing on a line nothing has swept is the moment we are willing to
      // spend the engine, rather than leaving an empty bar until someone
      // notices the Analyse button.
      if (!done && autoRef.current) setRequested(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [gameId, positions, gamePositionCount, merge]);

  // ── sweep, on request only ─────────────────────────────────────────────────
  useEffect(() => {
    if (!requested || !gameId || !active || !engine.ready || positions.length === 0) return;

    let cancelled = false;
    let completed = false;
    setProgress({ done: 0, total: positions.length });

    (async () => {
      // See ANALYSIS_UI_FLUSH_MS: publish on a timer, not per position, so the
      // UI stays responsive while the engine works.
      let batch: EvalMap = {};
      let lastFlush = 0;
      const publish = (done: number, force = false) => {
        const now = Date.now();
        if (!force && now - lastFlush < ANALYSIS_UI_FLUSH_MS) return;
        lastFlush = now;
        merge(batch);
        batch = {};
        setProgress({ done, total: positions.length });
      };

      const pending: { fen: string; eval: PositionEval }[] = [];
      for (let i = 0; i < positions.length; i++) {
        if (cancelled) break;

        // Skip only what is already searched this deep AND has the full line
        // set. A single-line entry (from the games-list scan) still needs
        // upgrading, or stepping onto it would come up short of arrows.
        const known = evalMapRef.current[positionKey(positions[i])] ?? batch[positionKey(positions[i])];
        if (known && known.depth >= ANALYSIS_DEPTH && known.lines.length >= MAX_BEST_LINES) {
          continue;
        }

        const res = await engine.evaluate(positions[i], {
          depth: ANALYSIS_DEPTH,
          multipv: MAX_BEST_LINES,
        });
        if (cancelled) break;

        if (res) {
          const stored: PositionEval = {
            cp: res.whiteCp,
            mate: res.mate,
            depth: res.depth,
            lines: res.lines
              .filter((l) => l.pv.length > 0)
              .map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
          };
          batch[positionKey(positions[i])] = stored;
          pending.push({ fen: positions[i], eval: stored });
          // Batch the writes: one transaction per position would mean a disk
          // write every few hundred milliseconds for the whole sweep.
          if (pending.length >= 20) void putEvals(pending.splice(0, pending.length));
        }
        publish(i + 1);
      }
      if (pending.length) void putEvals(pending);

      if (!cancelled) {
        // Final publish: whatever the last batch produced must land even if the
        // sweep finished inside the flush window.
        publish(positions.length, true);
        completed = true;
        // The one place a game becomes analysed — but ONLY when the swept line
        // was the game itself. A sweep run while standing in a variation covers
        // a different set of positions, and marking on the strength of that
        // would flag the game analysed on the evidence of a line that isn't it.
        if (isMainline) {
          await markGameAnalyzed(gameId, ANALYSIS_DEPTH, positions.length);
          setAnalyzed(true);
        }
        setProgress(null);
        setRequested(false);
      }
    })();

    return () => {
      cancelled = true;
      // An abandoned sweep leaves its position rows cached but marks nothing, so
      // the game still counts as un-analysed and the re-run skips what's done.
      if (!completed) {
        setProgress(null);
        setRequested(false);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, gameId, positions, active, engine.ready, isMainline, merge]);

  // ── on-demand node analysis ────────────────────────────────────────────────
  // Positions the move list is SHOWING but no sweep covered: everything in a
  // variation. Results land in the same map as everything else, which is what
  // gives a variation its glyphs, eval bar and arrows without a sweep — and
  // what keeps them there when you step back onto the mainline and return.

  /** Search one position and record it. */
  const searchFen = useCallback(
    async (fen: string, isCancelled: () => boolean) => {
      const key = positionKey(fen);
      setPendingFens((p) => ({ ...p, [key]: true }));
      const res = await engineRef.current.evaluate(fen, {
        depth: ANALYSIS_DEPTH,
        multipv: MAX_BEST_LINES,
      });
      setPendingFens((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
      if (isCancelled() || !res) return;

      const stored: PositionEval = {
        cp: res.whiteCp,
        mate: res.mate,
        depth: res.depth,
        lines: res.lines
          .filter((l) => l.pv.length > 0)
          .map((l) => ({ pv: l.pv, cp: l.whiteCp, mate: l.mate })),
      };
      merge({ [key]: stored });
      void putEvals([{ fen, eval: stored }]);
    },
    [merge],
  );

  // Background pass over the variation nodes, one at a time, only while no sweep
  // is running. Deliberately NOT keyed on the ply you're viewing: doing that
  // restarted this loop on every step, cancelling in-flight work and queueing a
  // fresh search per tap — which saturated the single engine and made stepping
  // feel frozen. Where you're standing is handled by the focused search below.
  useEffect(() => {
    if (!active || !engine.ready || requested || !ensureFens?.length) return;

    let cancelled = false;
    const isCancelled = () => cancelled;
    (async () => {
      // Cheap first: whatever is already stored deep enough needs no engine.
      const cached = await getEvalsAtDepth(ensureFens, ANALYSIS_DEPTH);
      if (cancelled) return;
      const add: EvalMap = {};
      for (const [k, v] of cached) add[k] = v;
      merge(add);

      for (const fen of ensureFens) {
        if (cancelled) return;
        const key = positionKey(fen);
        if (cached.has(key)) continue;
        // Already in hand from this session's own searching.
        const known = evalMapRef.current[key];
        if (known && known.depth >= ANALYSIS_DEPTH && known.lines.length >= MAX_BEST_LINES) continue;
        await searchFen(fen, isCancelled);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureFens, active, engine.ready, requested, merge]);

  // The position you're actually looking at, searched once you settle on it.
  //
  // Debounced, because stepping through a game would otherwise queue a search
  // per ply against an engine that runs them one at a time. This is the arrival
  // search: land somewhere nothing has reached — anywhere in a new variation —
  // and its eval bar and arrows fill in shortly after you stop.
  useEffect(() => {
    if (!active || !engine.ready || requested || !focusFen) return;
    const known = evalMapRef.current[positionKey(focusFen)];
    if (known && known.depth >= ANALYSIS_DEPTH && known.lines.length >= MAX_BEST_LINES) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      const cached = await getEvalsAtDepth([focusFen], ANALYSIS_DEPTH);
      if (cancelled) return;
      if (cached.size > 0) {
        const add: EvalMap = {};
        for (const [k, v] of cached) add[k] = v;
        merge(add);
        return;
      }
      await searchFen(focusFen, () => cancelled);
    }, FOCUS_SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusFen, active, engine.ready, requested, merge]);

  const analyze = useCallback(() => setRequested(true), []);
  const cancel = useCallback(() => setRequested(false), []);

  return {
    moveEvals,
    moveLines,
    analyzing: progress != null,
    progress,
    analyzed,
    nodeEvals,
    pendingFens,
    analyze,
    cancel,
  };
}
