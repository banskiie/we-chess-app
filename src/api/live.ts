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
 * Every game that can be watched: local broadcasts, and online matches between
 * two players.
 *
 * PREMIUM: refused with code "premium_required" on the free tier. A separate
 * endpoint from the public /games/live rather than a wider version of it,
 * because the spectator website reads that one — widening it would hand the
 * feature to anyone with a browser and leave nothing to sell. (Nothing in the
 * app calls the public one: the Live tab is premium-only, so there is no free
 * listing to fall back to.)
 */
export const getLiveGamesWithOnline = () =>
  api.get<LiveGame[]>("/games/live/online").then((r) => r.data)

/** Snapshot of one live game, for first paint before the socket attaches. */
export const getLiveGame = (gameId: string) =>
  api.get<LiveGame>(`/games/live/${gameId}`).then((r) => r.data)
