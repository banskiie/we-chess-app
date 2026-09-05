import { api } from "./client"

/**
 * A game that can be watched right now.
 *
 * Mirrors the server's serializeLiveGame (games.controller.js) and the web
 * spectator site's LiveGame (web/src/types/api.ts) — the three must stay in
 * step, since all three read the same endpoint. Deliberately narrow: it is the
 * only shape the server will hand out unauthenticated, and it carries nothing
 * about the accounts behind the names.
 */
export type LiveGame = {
  id: string
  status: "waiting" | "ongoing" | "finished" | "abandoned"
  whiteName: string
  blackName: string
  fen: string
  result: string | null
  whiteTimeMs: number | null
  blackTimeMs: number | null
  updatedAt: string
}

/**
 * Games being broadcast from a single device, whose owner opted in.
 *
 * PUBLIC — no auth, the same list live.we-chess.com shows. The premium gate on
 * the Live tab is about the tab, not this endpoint.
 */
export const getLiveGames = () =>
  api.get<LiveGame[]>("/games/live").then((r) => r.data)

/** Snapshot of one live game, for first paint before the socket attaches. */
export const getLiveGame = (gameId: string) =>
  api.get<LiveGame>(`/games/live/${gameId}`).then((r) => r.data)
