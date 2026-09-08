import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getGameNotes, getGameTree, setGameNotes, setGameTree } from '@/study/db';
import {
  addMove,
  canAddVariation,
  childrenOf,
  deleteVariation,
  MAX_VARIATIONS_PER_NODE,
  parseTree,
  pathKey,
  promoteVariation,
  walk,
  type StudyTree,
  type TreeLine,
} from './tree';

// Writes are debounced rather than immediate: dragging pieces around a position
// can add several branches in a few seconds, and each one would otherwise be its
// own transaction.
const SAVE_DEBOUNCE_MS = 600;

/** Parse stored notes, tolerating anything that is not the shape we expect. */
function parseNotes(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, string> = {};
    for (const [k, text] of Object.entries(v)) {
      if (typeof text === "string" && text.trim()) out[k] = text;
    }
    return out;
  } catch {
    return {};
  }
}

export type StudyTreeApi = {
  /** The line currently on the board — what StudyBoard renders as `moves`. */
  line: string[];
  /** Every line in the tree, for the move list. */
  lines: TreeLine[];
  /** The tree itself — what Save serialises to PGN. */
  tree: StudyTree;
  /** True once this game's stored tree has been read back. */
  ready: boolean;
  /** WHICH game the loaded tree belongs to. `ready` alone is not enough: it is
   *  still true for the previous game during the render in which gameId changes,
   *  so a caller acting on "ready" can act against the game it just left. */
  loadedGameId: string | null;
  /** True when the viewer has branched at all — the move list only needs its
   *  nested rendering when this is set. */
  hasVariations: boolean;
  /**
   * Record a move played at `atPly` and switch to the line it produces.
   * Returns the ply the board should now be showing, and whether the move was
   * refused for hitting the per-position variation cap.
   */
  playMove: (uci: string, atPly: number) => { ply: number; atLimit: boolean };
  /** The moves available at `path` — used to tell authoring from navigation. */
  childrenAt: (path: string[]) => string[];
  /** Every position visible in the move list, for on-demand analysis. */
  nodeFens: string[];
  /**
   * The line the move list treats as the game: the mainline for an imported
   * PGN, and for a board started from scratch the chain of head children from
   * the root, since there is no PGN to be the game instead.
   */
  principalLine: string[];
  /** Switch to the line through `path`, extended to its end. */
  selectPath: (path: string[]) => void;
  /** Remove the variation reached by the move ENDING at `path`, and its subtree. */
  removeAt: (path: string[]) => void;
  /** Make the move ending at `path` lead its siblings. */
  promoteAt: (path: string[]) => void;
  /** pathKey -> the viewer's note on that move. */
  notes: Record<string, string>;
  /** Write (or, with empty text, clear) the note on the move ending at `path`. */
  setNote: (path: string[], text: string) => void;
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
  maxVariations = MAX_VARIATIONS_PER_NODE,
}: {
  gameId: string | null;
  mainline: string[];
  initialFen?: string;
  /** Alternatives one position may hold. */
  maxVariations?: number;
}): StudyTreeApi {
  const [tree, setTree] = useState<StudyTree>({});
  // pathKey -> note. Keyed the same way as the tree, but stored separately: a
  // note can hang off a MAINLINE move, which the tree deliberately never holds.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const [loadedGameId, setLoadedGameId] = useState<string | null>(null);
  // The full line on the board, from the game's start to the end of whatever
  // branch is selected — NOT the current position, which StudyBoard owns.
  const [line, setLine] = useState<string[]>(mainline);

  // Read inside the load below so that reloading the tree is keyed on the GAME
  // alone. `mainline` is re-derived (and so a new array) every time the host
  // re-parses its library, and depending on it meant any library refresh threw
  // away which line you were standing on and snapped you back to the mainline.
  const mainlineRef = useRef(mainline);
  useEffect(() => {
    mainlineRef.current = mainline;
  }, [mainline]);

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
  // Keyed on the GAME only — see mainlineRef.
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setLoadedGameId(null);
    setTree({});
    setNotes({});
    setLine(mainlineRef.current);
    if (!gameId) {
      setReady(true);
      return;
    }
    Promise.all([getGameTree(gameId), getGameNotes(gameId)]).then(([raw, rawNotes]) => {
      if (cancelled) return;
      const parsed = parseTree(raw);
      setTree(parsed);
      setNotes(parseNotes(rawNotes));
      // Open on the mainline, extended through any branches promoted onto it.
      setLine(extendRef.current(parsed, []));
      setLoadedGameId(gameId);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  // Same reason as mainlineRef: extend closes over the mainline, so depending on
  // it would reintroduce the reload this effect exists to avoid.
  const extendRef = useRef(extend);
  useEffect(() => {
    extendRef.current = extend;
  }, [extend]);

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

  const savedNotesRef = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !gameId) return;
    const serialized = Object.keys(notes).length > 0 ? JSON.stringify(notes) : null;
    if (savedNotesRef.current === null && serialized === null) return;
    if (savedNotesRef.current === serialized) return;
    const t = setTimeout(() => {
      savedNotesRef.current = serialized;
      void setGameNotes(gameId, serialized);
    }, SAVE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [notes, ready, gameId]);

  // Reset the write guards when the game changes, or the next game's first save
  // would be compared against the previous game's data.
  useEffect(() => {
    savedRef.current = null;
    savedNotesRef.current = null;
  }, [gameId]);

  const lines = useMemo(
    () => walk(tree, mainline, initialFen),
    [tree, mainline, initialFen],
  );

  const principalLine = useMemo(() => extend(tree, []), [tree, extend]);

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

      if (!canAddVariation(tree, at, maxVariations)) {
        // Refused: the board has already moved the piece, so the caller has to
        // put it back rather than silently leaving it on a move we didn't keep.
        return { ply: atPly, atLimit: true };
      }

      setTree((prev) => {
        const next = addMove(prev, mainline, at, uci, maxVariations);
        setLine(extend(next, [...at, uci]));
        return next;
      });
      return { ply: atPly + 1, atLimit: false };
    },
    [line, tree, mainline, extend, maxVariations],
  );

  const childrenAt = useCallback(
    (path: string[]) => childrenOf(tree, mainline, path),
    [tree, mainline],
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

      // Notes on the removed moves go with them. Leaving them behind would keep
      // text alive against moves nothing can reach — invisible, unreachable, and
      // still saved and synced. Only the deleted subtree is touched: a note on
      // the branch POINT belongs to a move that still exists.
      const deadPrefix = pathKey(path);
      setNotes((prev) => {
        const next: Record<string, string> = {};
        let changed = false;
        for (const [k, v] of Object.entries(prev)) {
          if (k === deadPrefix || k.startsWith(deadPrefix + ' ')) {
            changed = true;
            continue;
          }
          next[k] = v;
        }
        return changed ? next : prev;
      });
    },
    [mainline, extend],
  );

  const setNote = useCallback((path: string[], text: string) => {
    if (path.length === 0) return;
    const key = pathKey(path);
    const trimmed = text.trim();
    setNotes((prev) => {
      if (!trimmed) {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      if (prev[key] === trimmed) return prev;
      return { ...prev, [key]: trimmed };
    });
  }, []);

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
  //
  // A board started from scratch is the exception: it has no mainline, so there
  // is no sweep to defer to and every position in it is analysed on demand.
  const noMainline = mainline.length === 0;
  const nodeFens = useMemo(() => {
    const seen = new Set<string>();
    for (const l of lines) {
      for (const m of l.moves) {
        if (!noMainline && !m.isVariation) continue;
        seen.add(m.fromFen);
        seen.add(m.fen);
      }
    }
    return [...seen];
  }, [lines, noMainline]);

  return {
    line,
    lines,
    tree,
    nodeFens,
    principalLine,
    childrenAt,
    ready,
    loadedGameId,
    hasVariations: Object.keys(tree).length > 0,
    playMove,
    selectPath,
    removeAt,
    promoteAt,
    notes,
    setNote,
  };
}
