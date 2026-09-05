import { Chess } from 'chess.js';

// Inlined rather than imported from '@/chess/pgn': that module is the PGN
// READER and importing it here would make the tree model depend on it, when the
// dependency that exists runs the other way.
const STARTING_POSITION =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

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
 * a studied game legible; eight is as far as the inline move list stays
 * readable at all. The game's own move doesn't count against either.
 *
 * The limit is passed in rather than read here: this module is pure, and which
 * ceiling applies is an account question the caller answers.
 */
export const FREE_VARIATIONS_PER_NODE = 3;
export const PREMIUM_VARIATIONS_PER_NODE = 8;

/** Whether another alternative can still be recorded at `path`. */
export function canAddVariation(
  tree: StudyTree,
  path: readonly string[],
  max: number = FREE_VARIATIONS_PER_NODE,
): boolean {
  return (tree[pathKey(path)] ?? []).length < max;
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
  max: number = FREE_VARIATIONS_PER_NODE,
): StudyTree {
  if (childrenOf(tree, mainline, path).includes(uci)) return tree;
  // At the cap this also returns the same object, so the caller can tell
  // "nothing to do" from "refused" only by asking canAddVariation first.
  if (!canAddVariation(tree, path, max)) return tree;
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

/**
 * Drop the edges that the mainline now covers.
 *
 * Saving promotes the line you built to the game's mainline, and those moves
 * are then recorded in the PGN. Leaving them in the tree as well is invisible
 * (childrenOf dedupes) but not harmless: they still count against the
 * per-position variation cap, so a position could refuse a third alternative
 * while showing only two.
 */
export function pruneMainline(tree: StudyTree, mainline: readonly string[]): StudyTree {
  const out: StudyTree = {};
  let changed = false;
  for (const [k, moves] of Object.entries(tree)) {
    const main = mainlineNext(mainline, k ? k.split(' ') : []);
    const kept = main ? moves.filter((m) => m !== main) : moves;
    if (kept.length !== moves.length) changed = true;
    if (kept.length > 0) out[k] = kept;
  }
  return changed ? out : tree;
}

// ── PGN out ──────────────────────────────────────────────────────────────────

/** The seven-tag roster, in the order the PGN standard prints it. */
const TAG_ORDER = ['Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result'] as const;
const TAG_DEFAULT: Record<string, string> = {
  Event: '?',
  Site: '?',
  Date: '????.??.??',
  Round: '?',
  White: '?',
  Black: '?',
  Result: '*',
};

const PGN_WRAP = 80;

/**
 * Render the tree as PGN text, variations included.
 *
 * This is what leaves the app — shared with a coach, pasted into a chat, opened
 * in any other chess program — so it emits real PGN rather than the flat move
 * list the board renders: alternatives sit in parentheses after the move they
 * replace, exactly where a reader expects them.
 *
 * chess.js can neither parse nor write variations, which is why this is written
 * by hand against the same childrenOf() the move list walks. Recursion is capped
 * for the same reason walk() caps its lines: a corrupt tree must not hang the JS
 * thread.
 */
export function toPgn(
  tree: StudyTree,
  mainline: readonly string[],
  initialFen: string | undefined,
  headers: Record<string, string | undefined>,
): string {
  const tags: string[] = [];
  for (const k of TAG_ORDER) {
    const v = headers[k]?.trim();
    // Quotes and backslashes are the only characters a tag value cannot hold.
    tags.push(`[${k} "${(v || TAG_DEFAULT[k]).replace(/["\\]/g, '')}"]`);
  }
  // Only for a game that does NOT start from the initial array — a SetUp/FEN
  // pair on a normal game makes some readers refuse it.
  if (initialFen && initialFen !== STARTING_POSITION) {
    tags.push('[SetUp "1"]', `[FEN "${initialFen}"]`);
  }

  const tokens: string[] = [];
  const emit = (fen: string, path: string[], first: string | undefined, depth: number) => {
    if (depth > 12) return;
    const chess = new Chess(fen);
    let cur = [...path];
    let next = first;
    // A black move needs its "12…" prefix at the head of a line and again after
    // a parenthesised variation, where the reader has lost the thread.
    let numberBlack = true;

    for (let i = 0; i < 1000; i++) {
      const kids = next ? [next] : childrenOf(tree, mainline, cur);
      const head = kids[0];
      if (!head) break;
      const alts = next ? [] : kids.slice(1);
      next = undefined;

      const before = chess.fen();
      const fields = before.split(' ');
      const white = fields[1] !== 'b';
      const num = parseInt(fields[5] || '1', 10);
      let san: string;
      try {
        san = chess.move(uciToObj(head)).san;
      } catch {
        break; // illegal here — stop this line rather than write nonsense
      }
      if (white) tokens.push(`${num}.`);
      else if (numberBlack) tokens.push(`${num}...`);
      tokens.push(san);
      numberBlack = false;
      const parent = cur;
      cur = [...cur, head];

      for (const alt of alts) {
        tokens.push('(');
        emit(before, parent, alt, depth + 1);
        tokens.push(')');
        numberBlack = true;
      }
    }
  };
  emit(initialFen || STARTING_POSITION, [], undefined, 0);
  tokens.push(headers.Result?.trim() || '*');

  // Parens bind to the move beside them; everything else is space-separated.
  const movetext = tokens.join(' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  const lines: string[] = [];
  let line = '';
  for (const word of movetext.split(' ')) {
    if (line && line.length + 1 + word.length > PGN_WRAP) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);

  return `${tags.join('\n')}\n\n${lines.join('\n')}`;
}

function uciToObj(uci: string) {
  return {
    from: uci.slice(0, 2),
    to: uci.slice(2, 4),
    promotion: uci.slice(4) || undefined,
  };
}
