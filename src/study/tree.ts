import { Chess } from 'chess.js';

// ─────────────────────────────────────────────────────────────────────────────
// The variation tree — the moves a viewer has played off a studied game.
//
// A tree is a set of (path, move) EDGES, and that shape is the point: sets union
// cleanly, so a variation added on one device and another added on a second
// merge with no conflict. It's the same property that makes position_eval
// mergeable ("deeper wins"), and it's what the eventual Postgres sync needs.
// Whether this ends up as one JSON blob or normalised rows is then a storage
// decision with no bearing on the semantics.
//
// THE MAINLINE IS NOT STORED. It comes from the game's PGN, which stays
// authoritative — only user-added branches live here, so the blob stays small
// and re-importing a PGN can't contradict what's recorded.
//
// Everything here is pure, so it can be checked with `node` before any of it
// runs on a device.
// ─────────────────────────────────────────────────────────────────────────────

/** UCI moves from the game's start position, space-joined. Root = "". */
export type PathKey = string;

/** pathKey -> the moves the USER added at that node, in insertion order. */
export type StudyTree = Record<PathKey, string[]>;

export const ROOT: PathKey = '';

/**
 * How many alternatives one position may hold.
 *
 * Branching factor is what makes a tree expensive — in stored size, in engine
 * work, and in how much of the move list you have to read past to find the line
 * you meant. Three is enough to keep "what about this, or this?" while keeping
 * a studied game legible. The game's own move doesn't count against it.
 */
export const MAX_VARIATIONS_PER_NODE = 3;

/** Whether another alternative can still be recorded at `path`. */
export function canAddVariation(tree: StudyTree, path: readonly string[]): boolean {
  return (tree[pathKey(path)] ?? []).length < MAX_VARIATIONS_PER_NODE;
}

export function pathKey(path: readonly string[]): PathKey {
  return path.join(' ');
}

/** Parse a stored tree, tolerating anything that isn't the shape we expect. */
export function parseTree(raw: string | null | undefined): StudyTree {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: StudyTree = {};
    for (const [k, moves] of Object.entries(v)) {
      if (!Array.isArray(moves)) continue;
      const clean = moves.filter(
        (m): m is string => typeof m === 'string' && m.length >= 4,
      );
      if (clean.length > 0) out[k] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * The mainline's continuation at `path`, or undefined once the path has left it.
 *
 * A path is on the mainline only while it matches move for move from the start;
 * the first divergence takes it off for good, which is why this compares the
 * whole prefix rather than just its length.
 */
export function mainlineNext(
  mainline: readonly string[],
  path: readonly string[],
): string | undefined {
  if (path.length >= mainline.length) return undefined;
  for (let i = 0; i < path.length; i++) {
    if (mainline[i] !== path[i]) return undefined;
  }
  return mainline[path.length];
}

/**
 * Every move available at `path`, main continuation first.
 *
 * The head is the game's own move while the path is still on the mainline, and
 * otherwise the first variation recorded there; the rest are alternatives.
 * Deduped, so a variation that happens to repeat the mainline move can never
 * appear twice.
 */
export function childrenOf(
  tree: StudyTree,
  mainline: readonly string[],
  path: readonly string[],
): string[] {
  const main = mainlineNext(mainline, path);
  const extra = tree[pathKey(path)] ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of main ? [main, ...extra] : extra) {
    if (seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}

/**
 * Record `uci` as played at `path`. Returns the SAME tree object when that move
 * is already available there (the mainline's own move included), so replaying an
 * existing line never marks the tree dirty or writes to disk.
 */
export function addMove(
  tree: StudyTree,
  mainline: readonly string[],
  path: readonly string[],
  uci: string,
): StudyTree {
  if (childrenOf(tree, mainline, path).includes(uci)) return tree;
  // At the cap this also returns the same object, so the caller can tell
  // "nothing to do" from "refused" only by asking canAddVariation first.
  if (!canAddVariation(tree, path)) return tree;
  const key = pathKey(path);
  return { ...tree, [key]: [...(tree[key] ?? []), uci] };
}

/**
 * Remove the variation reached by playing `uci` at `path`, and every branch
 * recorded beneath it — otherwise those keys survive as orphans that nothing
 * can reach but that still cost space and sync traffic.
 *
 * Refuses to remove a mainline move: the mainline belongs to the PGN.
 */
export function deleteVariation(
  tree: StudyTree,
  mainline: readonly string[],
  path: readonly string[],
  uci: string,
): StudyTree {
  if (mainlineNext(mainline, path) === uci) return tree;
  const key = pathKey(path);
  const at = tree[key];
  if (!at || !at.includes(uci)) return tree;

  const next: StudyTree = {};
  const deadPrefix = pathKey([...path, uci]);
  for (const [k, v] of Object.entries(tree)) {
    // Drop the removed move's own subtree: its key and everything below it.
    if (k === deadPrefix || k.startsWith(deadPrefix + ' ')) continue;
    next[k] = v;
  }
  const remaining = at.filter((m) => m !== uci);
  if (remaining.length > 0) next[key] = remaining;
  else delete next[key];
  return next;
}

/**
 * Move `uci` to the front of the alternatives at `path`, making it the line the
 * move list follows past that point.
 *
 * It cannot displace the mainline's own move — that one is the PGN's and always
 * leads. Promotion only reorders the viewer's own branches among themselves.
 */
export function promoteVariation(
  tree: StudyTree,
  path: readonly string[],
  uci: string,
): StudyTree {
  const key = pathKey(path);
  const at = tree[key];
  if (!at || at[0] === uci || !at.includes(uci)) return tree;
  return { ...tree, [key]: [uci, ...at.filter((m) => m !== uci)] };
}

// ── walk ─────────────────────────────────────────────────────────────────────

export type TreeMove = {
  path: string[]; // full path INCLUDING this move
  key: PathKey;
  uci: string;
  san: string;
  /** Position BEFORE this move — what a glyph compares from. */
  fromFen: string;
  /** Position AFTER this move. */
  fen: string;
  ply: number; // 0-based distance from the game's start
  moveNumber: number; // full-move number, for "12." / "12…" labels
  whiteToMove: boolean;
  /** False for the game's own moves; true for anything the viewer added. */
  isVariation: boolean;
};

/** One wrapping run in the move list. depth 0 is the mainline. */
export type TreeLine = {
  key: PathKey; // path of the line's FIRST move — unique per line
  depth: number;
  moves: TreeMove[];
};

/**
 * Flatten the tree into the lines a PGN would print: the mainline, and beneath
 * each branch point one nested line per alternative, recursively.
 *
 * Emitted in reading order — a line's alternatives follow the move they branch
 * from — which is what lets the move list render them inline in one pass.
 *
 * `maxLines` is a guard rather than a feature: a pathological tree shouldn't be
 * able to tie up the JS thread building rows nobody will scroll to.
 */
export function walk(
  tree: StudyTree,
  mainline: readonly string[],
  initialFen: string | undefined,
  maxLines = 400,
): TreeLine[] {
  const out: TreeLine[] = [];

  // `first` overrides the head child, which is how an alternative line starts
  // from the same parent as the move it replaces.
  const emit = (startPath: string[], first: string | undefined, depth: number) => {
    if (out.length >= maxLines) return;

    const chess = new Chess(initialFen);
    for (const uci of startPath) {
      try {
        chess.move(uciToObj(uci));
      } catch {
        return; // path no longer legal (e.g. a re-imported PGN moved under it)
      }
    }

    const moves: TreeMove[] = [];
    const branches: { at: string[]; alt: string }[] = [];
    let path = [...startPath];
    let next = first;
    // Once a line leaves the mainline it can never rejoin it, so this only ever
    // flips one way.
    let offMainline = depth > 0;
    // A board started from scratch has no recorded game to be an aside to, so
    // its first line IS the principal one. Without this every move played on a
    // blank board would render as a variation of nothing.
    const principal = depth === 0 && mainline.length === 0;

    for (;;) {
      const main = mainlineNext(mainline, path);
      const kids = next ? [next] : childrenOf(tree, mainline, path);
      const head = kids[0];
      if (!head) break;

      // Alternatives hang off the PARENT and are emitted after this whole line,
      // so the line itself reads uninterrupted.
      if (!next) {
        for (const alt of kids.slice(1)) branches.push({ at: [...path], alt });
      }
      next = undefined;
      if (head !== main && !principal) offMainline = true;

      const fromFen = chess.fen();
      const fields = fromFen.split(' ');
      let san: string;
      try {
        san = chess.move(uciToObj(head)).san;
      } catch {
        break; // illegal here — end the line rather than emit nonsense
      }
      const nextPath = [...path, head];
      moves.push({
        path: nextPath,
        key: pathKey(nextPath),
        uci: head,
        san,
        fromFen,
        fen: chess.fen(),
        ply: nextPath.length - 1,
        moveNumber: parseInt(fields[5] || '1', 10),
        whiteToMove: fields[1] !== 'b',
        isVariation: offMainline,
      });
      path = nextPath;
    }

    if (moves.length > 0) out.push({ key: moves[0].key, depth, moves });
    for (const b of branches) emit(b.at, b.alt, depth + 1);
  };

  emit([], undefined, 0);
  return out;
}

function uciToObj(uci: string) {
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.slice(4) || undefined,
  };
}
