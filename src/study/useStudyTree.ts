import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getGameTree, setGameTree } from '@/study/db';
import {
  addMove,
  canAddVariation,
  childrenOf,
  deleteVariation,
  MAX_VARIATIONS_PER_NODE,
  parseTree,
  promoteVariation,
  walk,
  type StudyTree,
  type TreeLine,
} from './tree';

// Writes are debounced rather than immediate: dragging pieces around a position
// can add several branches in a few seconds, and each one would otherwise be its
// own transaction.
const SAVE_DEBOUNCE_MS = 600;

export type StudyTreeApi = {
  /** The line currently on the board — what StudyBoard renders as `moves`. */
  line: string[];
  /** Every line in the tree, for the move list. */
  lines: TreeLine[];
  /** True once this game's stored tree has been read back. */
  ready: boolean;
  /** True when the viewer has branched at all — the move list only needs its
   *  nested rendering when this is set. */
  hasVariations: boolean;
  /**
   * Record a move played at `atPly` and switch to the line it produces.
   * Returns the ply the board should now be showing, and whether the move was
   * refused for hitting the per-position variation cap.
   */
  playMove: (uci: string, atPly: number) => { ply: number; atLimit: boolean };
  /** Every position visible in the move list, for on-demand analysis. */
  nodeFens: string[];
  /** Switch to the line through `path`, extended to its end. */
  selectPath: (path: string[]) => void;
  /** Remove the variation reached by the move ENDING at `path`, and its subtree. */
  removeAt: (path: string[]) => void;
  /** Make the move ending at `path` lead its siblings. */
  promoteAt: (path: string[]) => void;
};

/**
 * Owns the variation tree for the open game and projects ONE line out of it.
 *
 * The projection is what keeps StudyBoard linear: it keeps receiving a flat
 * `moves: string[]`, so its positions, SAN, glyphs, navigation and board pump
 * all work exactly as they did when a game could only be replayed.
 */
export function useStudyTree({
  gameId,
  mainline,
  initialFen,
}: {
  gameId: string | null;
  mainline: string[];
  initialFen?: string;
}): StudyTreeApi {
  const [tree, setTree] = useState<StudyTree>({});
  const [ready, setReady] = useState(false);
  // The full line on the board, from the game's start to the end of whatever
  // branch is selected — NOT the current position, which StudyBoard owns.
  const [line, setLine] = useState<string[]>(mainline);

  // Follow the head child from `path` to the end of its line, so switching into
  // a known variation leaves the forward button with somewhere to go.
  const extend = useCallback(
    (t: StudyTree, path: string[]) => {
      const out = [...path];
      // Bounded: a tree this deep is corrupt, and an unbounded walk would hang
      // the JS thread rather than fail.
      for (let i = 0; i < 600; i++) {
        const next = childrenOf(t, mainline, out)[0];
        if (!next) break;
        out.push(next);
      }
      return out;
    },
    [mainline],
  );

  // ── load ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setTree({});
    setLine(mainline);
    if (!gameId) {
      setReady(true);
      return;
    }
    getGameTree(gameId).then((raw) => {
      if (cancelled) return;
      const parsed = parseTree(raw);
      setTree(parsed);
      // Open on the mainline, extended through any branches promoted onto it.
      setLine(extend(parsed, []));
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [gameId, mainline, extend]);

  // ── save ───────────────────────────────────────────────────────────────────
  // Skips the write that would otherwise follow every load, and the one for a
  // game with no variations at all.
  const savedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !gameId) return;
    const serialized = Object.keys(tree).length > 0 ? JSON.stringify(tree) : null;
    if (savedRef.current === null && serialized === null) return;
    if (savedRef.current === serialized) return;
    const t = setTimeout(() => {
      savedRef.current = serialized;
      void setGameTree(gameId, serialized);
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [tree, ready, gameId]);

  // Reset the write guard when the game changes, or the next game's first save
  // would be compared against the previous game's tree.
  useEffect(() => {
    savedRef.current = null;
  }, [gameId]);

  const lines = useMemo(
    () => walk(tree, mainline, initialFen),
    [tree, mainline, initialFen],
  );

  const playMove = useCallback(
    (uci: string, atPly: number) => {
      const at = line.slice(0, atPly);
      // Already the move played here? Then this is just navigation along an
      // existing line — don't record anything, and keep the rest of the line
      // rather than truncating it.
      if (line[atPly] === uci) return { ply: atPly + 1, atLimit: false };

      // Switching to a sibling that's already recorded is navigation too.
      if (childrenOf(tree, mainline, at).includes(uci)) {
        setLine(extend(tree, [...at, uci]));
        return { ply: atPly + 1, atLimit: false };
      }

      if (!canAddVariation(tree, at)) {
        // Refused: the board has already moved the piece, so the caller has to
        // put it back rather than silently leaving it on a move we didn't keep.
        return { ply: atPly, atLimit: true };
      }

      setTree((prev) => {
        const next = addMove(prev, mainline, at, uci);
        setLine(extend(next, [...at, uci]));
        return next;
      });
      return { ply: atPly + 1, atLimit: false };
    },
    [line, tree, mainline, extend],
  );

  const selectPath = useCallback(
    (path: string[]) => setLine(extend(tree, path)),
    [tree, extend],
  );

  const removeAt = useCallback(
    (path: string[]) => {
      if (path.length === 0) return;
      const parent = path.slice(0, -1);
      const uci = path[path.length - 1];
      setTree((prev) => {
        const next = deleteVariation(prev, mainline, parent, uci);
        if (next === prev) return prev;
        // The board may be standing on the line that just went away; fall back
        // to the branch point, which is guaranteed to still exist.
        setLine(extend(next, parent));
        return next;
      });
    },
    [mainline, extend],
  );

  const promoteAt = useCallback(
    (path: string[]) => {
      if (path.length === 0) return;
      const parent = path.slice(0, -1);
      const uci = path[path.length - 1];
      setTree((prev) => {
        const next = promoteVariation(prev, parent, uci);
        if (next === prev) return prev;
        setLine(extend(next, path));
        return next;
      });
    },
    [extend],
  );

  // Positions belonging to VARIATIONS only, deduped — never the mainline's.
  //
  // The mainline is the sweep's job, and including it here would analyse an
  // un-analysed game one position at a time in the background, which is exactly
  // the automatic churn that analysis was made explicit to stop. Both ends of
  // each variation move are needed, since a glyph compares the positions either
  // side of it; the first move of a branch therefore pulls in its mainline
  // parent, which the sweep will have covered anyway.
  //
  // Bounded by the per-node cap, so even a heavily branched game stays small.
  const nodeFens = useMemo(() => {
    const seen = new Set<string>();
    for (const l of lines) {
      for (const m of l.moves) {
        if (!m.isVariation) continue;
        seen.add(m.fromFen);
        seen.add(m.fen);
      }
    }
    return [...seen];
  }, [lines]);

  return {
    line,
    lines,
    nodeFens,
    ready,
    hasVariations: Object.keys(tree).length > 0,
    playMove,
    selectPath,
    removeAt,
    promoteAt,
  };
}
