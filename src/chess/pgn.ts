import { Chess, validateFen } from 'chess.js';
import * as LegacyFileSystem from 'expo-file-system/legacy';

// Shared, pure PGN / evaluation helpers used by StudyBoard (the Study tab and
// the post-game analysis screen). Keeping the parsing/normalisation in ONE
// place is what makes loading arbitrary real-world .pgn uploads predictable —
// the fiddly, hard-won part of the job.

export const STARTING_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// Pieces in a FEN's placement field — a capture leaves fewer, so comparing two
// adjacent positions tells us whether a step traversed a capture (for the SFX).
export const fenPieceCount = (fen: string) =>
  (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length;

// Did the move between two positions capture a piece?
export const wasCapture = (before?: string, after?: string) =>
  !!before && !!after && fenPieceCount(after) < fenPieceCount(before);

// ── FEN import ───────────────────────────────────────────────────────────────

// Is this text a single FEN (a position) rather than a PGN (a game)? Returns the
// normalized FEN, or null if it isn't one. Board editors and diagram tools often
// emit only the first four fields, so the halfmove/fullmove counters are filled
// in — chess.js requires all six.
export function parseFenText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes('\n')) return null; // a FEN is one line
  const fields = trimmed.split(/\s+/);
  if (fields.length < 4 || fields.length > 6) return null;
  while (fields.length < 6) fields.push(fields.length === 4 ? '0' : '1');
  const fen = fields.join(' ');
  return validateFen(fen).ok ? fen : null;
}

// Wrap a position as a minimal, valid PGN. Everything downstream (the board,
// hashing, the games list, re-parsing) already understands a [FEN] header via
// parsePgnText, so importing a position needs no special path beyond this.
export function fenToPgn(fen: string): string {
  return `[SetUp "1"]\n[FEN "${fen}"]\n\n*`;
}

/**
 * A game with no moves: the starting position, and nothing recorded after it.
 *
 * This is what a board someone starts from scratch is made of — the tree of
 * moves they then play hangs off an empty mainline, so nothing they do can be
 * contradicted by a game that was never imported. Headers are set so the
 * library lists it as something recognisable; White/Black are deliberately left
 * unset, so the board falls back to its own labels rather than showing a name
 * nobody chose.
 */
/** The Event tag a scratch board is created with — a placeholder, not a name
 *  anyone chose, which is why the Save window never offers it back. */
export const BLANK_EVENT = 'Blank board';

export function blankGamePgn(now: Date = new Date()): string {
  const d = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('.');
  return `[Event "${BLANK_EVENT}"]
[Site "we-chess"]
[Date "${d}"]
[Result "*"]

*`;
}

export type PgnLoadResult = {
  moves: string[];
  initialFen: string;
  // The cleaned single-game PGN text that was actually parsed (BOM stripped,
  // first game only). The host sends THIS — not the raw upload — to the
  // analysis API so the backend parses exactly the same moves shown here,
  // keeping per-move eval indices aligned.
  pgn: string;
  // Present only when the PGN's [White "..."]/[Black "..."] headers were
  // actually set — absent (not a placeholder string) so callers can fall back
  // to their own default White/Black labels.
  whiteLabel?: string;
  blackLabel?: string;
  // FEN of the final position (used by the multi-game background scan).
  finalFen: string;
};

// Real-world .pgn files break chess.js in two common ways that have nothing to
// do with the moves being invalid:
//   1. A leading UTF-8 BOM (common in Windows-exported files) — chess.js sees
//      the BOM as an unexpected token before the first tag.
//   2. Multiple games in one file (a "download all my games" export) — chess.js
//      1.4.0's loadPgn only parses a single game and throws on the second
//      game's tag block.
// Strip the BOM and keep only the first game so these files load instead of
// erroring. (One game is shown at a time; the first is a sane default.)
export function normalizePgn(pgnText: string): string {
  const noBom = pgnText.replace(/^﻿/, '');
  const lines = noBom.split(/\r?\n/);
  const kept: string[] = [];
  let seenMovetext = false;
  for (const line of lines) {
    const t = line.trim();
    const isTag = t.startsWith('[') && t.endsWith(']');
    // A tag line after this game's movetext begins the NEXT game → stop here.
    if (isTag && seenMovetext) break;
    if (t.length > 0 && !isTag) seenMovetext = true;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

// Read a picked file's text robustly across environments. The proper
// expo-file-system reader is reliable in standalone/dev builds (where
// `fetch('file://…')` support is not guaranteed), but can throw in Expo Go —
// the picker's shared-cache path falls outside the app's scoped sandbox there.
// fetch, whose file:// support goes through RN's native networking, covers that
// case, so we try the file API first and fall back to fetch.
export async function readPickedFile(uri: string): Promise<string> {
  try {
    return await LegacyFileSystem.readAsStringAsync(uri);
  } catch {
    const res = await fetch(uri);
    return await res.text();
  }
}

// Parse PGN text into moves + metadata. Throws (caught by the caller) on
// malformed PGN — chess.js's own parse error message is passed through since
// it's already specific (e.g. "unexpected token at move 4").
export function parsePgnText(pgnText: string): PgnLoadResult {
  const pgn = normalizePgn(pgnText);
  const chess = new Chess();
  chess.loadPgn(pgn);
  const headers = chess.header();
  const moves = chess
    .history({ verbose: true })
    .map((m) => m.from + m.to + (m.promotion || ''));
  // chess.js fills unset PGN headers with a literal "?" — treat that the same
  // as absent so it falls back to the default White/Black labels.
  const whiteLabel = headers.White && headers.White !== '?' ? headers.White : undefined;
  const blackLabel = headers.Black && headers.Black !== '?' ? headers.Black : undefined;
  return {
    moves,
    pgn,
    initialFen: headers.FEN || STARTING_FEN,
    finalFen: chess.fen(),
    whiteLabel,
    blackLabel,
  };
}

// Inverse of parsePgnText — renders a game back out as PGN text, so opening an
// editor shows what's actually on the board instead of a blank textarea.
export function movesToPgn(
  parsedMoves: { from: string; to: string; promotion?: string }[],
  initialFen: string | undefined,
  whiteLabel: string | undefined,
  blackLabel: string | undefined,
): string {
  const chess = new Chess(initialFen);
  chess.header('White', whiteLabel || 'White', 'Black', blackLabel || 'Black');
  for (const m of parsedMoves) {
    try {
      chess.move(m);
    } catch {
      break;
    }
  }
  return chess.pgn();
}

// White's win probability (0–100) from a white-POV centipawn eval.
// Lichess' logistic model: Win% = 50 + 50 * (2 / (1 + e^(-0.00368208 * cp)) - 1).
// Mate scores pin the bar fully.
export function evalToWhitePct(cp: number | null): number {
  if (cp === null) return 50;
  if (cp >= 10000) return 100;
  if (cp <= -10000) return 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

// ── Multi-game databases ─────────────────────────────────────────────────────

// Split a multi-game PGN database into individual single-game PGN strings. A new
// game starts at the first tag line that appears AFTER the current game's
// movetext (same rule normalizePgn uses to isolate the first game). One pass —
// handles the 3000+ game exports without parsing any moves.
export function splitPgnGames(pgnText: string): string[] {
  const noBom = pgnText.replace(/^﻿/, '');
  const lines = noBom.split(/\r?\n/);
  const games: string[] = [];
  let current: string[] = [];
  let seenMovetext = false;
  const flush = () => {
    const g = current.join('\n').trim();
    if (g) games.push(g);
    current = [];
    seenMovetext = false;
  };
  for (const line of lines) {
    const t = line.trim();
    const isTag = t.startsWith('[') && t.endsWith(']');
    if (isTag && seenMovetext) flush(); // next game begins
    if (t.length > 0 && !isTag) seenMovetext = true;
    current.push(line);
  }
  flush();
  return games;
}

// Lightweight PGN Seven-Tag-Roster (+ a few extras) read straight from the tag
// block via regex — NO move parsing, so listing thousands of games is cheap.
export type PgnHeaders = {
  white?: string;
  black?: string;
  result?: string;
  event?: string;
  site?: string;
  date?: string;
  round?: string;
  whiteElo?: string;
  blackElo?: string;
  eco?: string;
};

export function parsePgnHeaders(pgn: string): PgnHeaders {
  const h: PgnHeaders = {};
  const re = /\[(\w+)\s+"([^"]*)"\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pgn))) {
    const val = m[2];
    // The seven-tag roster must be PRESENT even when it is not known, and the
    // standard spells "unknown" as "?" (or "????.??.??" for a date). Those are
    // placeholders, not values: reading them back as names is how a saved study
    // ends up listed as "? vs ?". parsePgnText already drops them for the
    // board's player labels; this does the same for everything reading the
    // library.
    if (!val || val === '?' || val === '????.??.??') continue;
    switch (m[1].toLowerCase()) {
      case 'white': h.white = val; break;
      case 'black': h.black = val; break;
      case 'result': h.result = val; break;
      case 'event': h.event = val; break;
      case 'site': h.site = val; break;
      case 'date': h.date = val; break;
      case 'round': h.round = val; break;
      case 'whiteelo': h.whiteElo = val; break;
      case 'blackelo': h.blackElo = val; break;
      case 'eco': h.eco = val; break;
    }
  }
  return h;
}

// Small stable id for a game's PGN text — used to key its cached analysis in
// local storage so a game is never re-analyzed once scanned. (djb2, base36.)
export function hashPgn(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// FEN after replaying up to `ply` half-moves from a starting FEN. The scan
// evaluates a representative middlegame position (rather than the finished
// position, whose eval just echoes the result).
export function fenAfterMoves(initialFen: string, uciMoves: string[], ply: number): string {
  const c = new Chess(initialFen);
  const n = Math.min(ply, uciMoves.length);
  for (let i = 0; i < n; i++) {
    const u = uciMoves[i];
    try {
      c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.slice(4) || undefined });
    } catch {
      break;
    }
  }
  return c.fen();
}
