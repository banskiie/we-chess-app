import { api } from "./client"
import type { AnalysisRow } from "@/types/api"

// Import a PGN → backend creates a game + queues Stockfish analysis. Returns
// { gameId }; poll getAnalysis(gameId) until rows appear.
export const importPgn = (pgn: string) =>
  api.post<{ gameId: string }>("/analysis/pgn", { pgn }).then((r) => r.data)

export const getAnalysis = (gameId: string) =>
  api.get<AnalysisRow[]>(`/games/${gameId}/analysis`).then((r) => r.data)
