// UCI move strings ("e2e4", "e7e8q") <-> chess.js move objects.
//
// chess.js reads castling straight from the king's two-square from/to (e1g1 ->
// O-O), so no special-casing is needed here — only the from/to squares and an
// optional promotion suffix. The suffix is normalised: chess.js 1.4.0 rejects an
// uppercase promotion piece ("e7e8Q" throws), and a stray trailing character
// (e.g. a newline on a token split from a file) must not leak in as a bogus
// promotion. So we trim, lower-case, and keep the suffix only when it is a real
// promotable piece letter; anything else becomes undefined (chess.js then
// validates the resulting move and rejects it if it's actually illegal).
export function uciToMove(uci: string) {
  const s = uci.trim()
  const promo = s.slice(4, 5).toLowerCase()
  return {
    from: s.slice(0, 2) as any,
    to: s.slice(2, 4) as any,
    promotion: (/[qrbn]/.test(promo) ? promo : undefined) as any,
  }
}
