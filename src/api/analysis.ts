import { api } from "./client"
import type { AnalysisRow } from "@/types/api"

// Import a PGN → backend creates a game + queues Stockfish analysis. Returns
// { gameId, depth }; poll getAnalysis(gameId) until rows appear.
//
// PREMIUM: the server refuses this with code "premium_required" on the free
// tier (see isPremiumRequired). `depth` is the depth the worker was queued at
// — the client caches results per position per depth, so it has to be told
// rather than assume, or the first change to the server constant would make
// every cloud result a cache miss.
export const importPgn = (pgn: string) =>
  api
    .post<{ gameId: string; depth: number }>("/analysis/pgn", { pgn })
    .then((r) => r.data)

export const getAnalysis = (gameId: string) =>
  api.get<AnalysisRow[]>(`/games/${gameId}/analysis`).then((r) => r.data)
