// UCI move strings ("e2e4", "e7e8q") <-> chess.js move objects.

export function uciToMove(uci: string) {
  return {
    from: uci.slice(0, 2) as any,
    to: uci.slice(2, 4) as any,
    promotion: (uci.slice(4) || undefined) as any,
  }
}
