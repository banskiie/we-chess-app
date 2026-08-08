// Opening-name detection for the Study board.
//
// Lichess names a game's opening by matching its moves against a book of known
// lines and showing the DEEPEST one that matches. We do the same, against the
// curated book below: the common openings you actually meet, keyed by their SAN
// move sequence.
//
// This is a subset, not the full ECO index (~3,200 lines). It's deliberately
// small so nothing extra is bundled; to upgrade, drop in the CC0 dataset from
// github.com/lichess-org/chess-openings (a.tsv–e.tsv, columns: eco / name /
// pgn) and feed its rows into BOOK — `findOpening` needs no changes.

export type Opening = { eco: string; name: string };

// [eco, name, SAN moves] — moves are space-separated, as they'd be written.
const BOOK_ROWS: [string, string, string][] = [
  // ── 1. e4 ────────────────────────────────────────────────────────────────
  ['B00', "King's Pawn Game", 'e4'],
  ['C20', 'Open Game', 'e4 e5'],
  ['C40', "King's Knight Opening", 'e4 e5 Nf3'],
  ['C44', "King's Pawn Game", 'e4 e5 Nf3 Nc6'],
  ['C60', 'Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5'],
  ['C68', 'Ruy Lopez: Exchange Variation', 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6'],
  ['C84', 'Ruy Lopez: Closed', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7'],
  ['C50', 'Italian Game', 'e4 e5 Nf3 Nc6 Bc4'],
  ['C50', 'Italian Game: Giuoco Piano', 'e4 e5 Nf3 Nc6 Bc4 Bc5'],
  ['C55', 'Italian Game: Two Knights Defense', 'e4 e5 Nf3 Nc6 Bc4 Nf6'],
  ['C44', 'Scotch Game', 'e4 e5 Nf3 Nc6 d4'],
  ['C41', 'Philidor Defense', 'e4 e5 Nf3 d6'],
  ['C42', 'Petrov Defense', 'e4 e5 Nf3 Nf6'],
  ['C30', "King's Gambit", 'e4 e5 f4'],
  ['C25', 'Vienna Game', 'e4 e5 Nc3'],
  ['C23', "Bishop's Opening", 'e4 e5 Bc4'],

  ['B20', 'Sicilian Defense', 'e4 c5'],
  ['B27', 'Sicilian Defense', 'e4 c5 Nf3'],
  ['B50', 'Sicilian Defense', 'e4 c5 Nf3 d6'],
  ['B30', 'Sicilian Defense: Old Sicilian', 'e4 c5 Nf3 Nc6'],
  ['B40', 'Sicilian Defense: French Variation', 'e4 c5 Nf3 e6'],
  ['B90', 'Sicilian Defense: Najdorf Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'],
  ['B70', 'Sicilian Defense: Dragon Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'],
  ['B80', 'Sicilian Defense: Scheveningen', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6'],
  ['B22', 'Sicilian Defense: Alapin Variation', 'e4 c5 c3'],
  ['B23', 'Sicilian Defense: Closed', 'e4 c5 Nc3'],

  ['B10', 'Caro-Kann Defense', 'e4 c6'],
  ['B12', 'Caro-Kann Defense: Advance Variation', 'e4 c6 d4 d5 e5'],
  ['B18', 'Caro-Kann Defense: Classical', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5'],
  ['C00', 'French Defense', 'e4 e6'],
  ['C02', 'French Defense: Advance Variation', 'e4 e6 d4 d5 e5'],
  ['C03', 'French Defense: Tarrasch', 'e4 e6 d4 d5 Nd2'],
  ['C11', 'French Defense: Classical', 'e4 e6 d4 d5 Nc3 Nf6'],
  ['C15', 'French Defense: Winawer', 'e4 e6 d4 d5 Nc3 Bb4'],
  ['B01', 'Scandinavian Defense', 'e4 d5'],
  ['B07', 'Pirc Defense', 'e4 d6'],
  ['B02', 'Alekhine Defense', 'e4 Nf6'],
  ['B06', 'Modern Defense', 'e4 g6'],

  // ── 1. d4 ────────────────────────────────────────────────────────────────
  ['A40', "Queen's Pawn Game", 'd4'],
  ['D00', "Queen's Pawn Game", 'd4 d5'],
  ['D06', "Queen's Gambit", 'd4 d5 c4'],
  ['D20', "Queen's Gambit Accepted", 'd4 d5 c4 dxc4'],
  ['D30', "Queen's Gambit Declined", 'd4 d5 c4 e6'],
  ['D10', 'Slav Defense', 'd4 d5 c4 c6'],
  ['D43', 'Semi-Slav Defense', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6'],
  ['D02', 'London System', 'd4 d5 Nf3 Nf6 Bf4'],

  ['A45', 'Indian Defense', 'd4 Nf6'],
  ['A50', 'Indian Defense', 'd4 Nf6 c4'],
  ['E00', 'Indian Defense: East Indian', 'd4 Nf6 c4 e6'],
  ['E20', 'Nimzo-Indian Defense', 'd4 Nf6 c4 e6 Nc3 Bb4'],
  ['E12', "Queen's Indian Defense", 'd4 Nf6 c4 e6 Nf3 b6'],
  ['E60', "King's Indian Defense", 'd4 Nf6 c4 g6'],
  ['E90', "King's Indian Defense", 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6'],
  ['D80', 'Grünfeld Defense', 'd4 Nf6 c4 g6 Nc3 d5'],
  ['A56', 'Benoni Defense', 'd4 Nf6 c4 c5'],
  ['A57', 'Benko Gambit', 'd4 Nf6 c4 c5 d5 b5'],
  ['A80', 'Dutch Defense', 'd4 f5'],

  // ── flank openings ───────────────────────────────────────────────────────
  ['A10', 'English Opening', 'c4'],
  ['A04', 'Réti Opening', 'Nf3'],
  ['A01', "Nimzo-Larsen Attack", 'b3'],
  ['A02', "Bird's Opening", 'f4'],
  ['A00', 'Hungarian Opening', 'g3'],
];

const BOOK = new Map<string, Opening>(
  BOOK_ROWS.map(([eco, name, moves]) => [moves, { eco, name }]),
);

// Longest line in the book — no point testing prefixes beyond this.
const MAX_BOOK_PLY = BOOK_ROWS.reduce(
  (max, [, , moves]) => Math.max(max, moves.split(' ').length),
  0,
);

// The deepest book line matching the start of `sanMoves`, or null if the game
// left book immediately. Because shorter prefixes stay matched, the name
// naturally "sticks" once play leaves theory — the same as Lichess.
export function findOpening(sanMoves: string[]): Opening | null {
  const depth = Math.min(sanMoves.length, MAX_BOOK_PLY);
  for (let len = depth; len > 0; len--) {
    const hit = BOOK.get(sanMoves.slice(0, len).join(' '));
    if (hit) return hit;
  }
  return null;
}
