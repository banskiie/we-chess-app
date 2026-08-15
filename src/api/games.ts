import { api } from "./client"
import type { TimeControl } from "@/chess/timeControls"
import type { Game } from "@/types/api"

export const createGame = (tc: TimeControl, mode: "normal" | "tournament" = "normal") =>
  api.post<Game>("/games/create", { ...tc, mode }).then((r) => r.data)

// `startFen` sets the position the game begins from — the server validates it
// and falls back to the standard start when omitted.
export const createCustomGame = (
  tc: TimeControl,
  mode: "normal" | "tournament" = "normal",
  startFen?: string,
) =>
  api
    .post<Game>("/games/custom/create", { ...tc, mode, ...(startFen ? { startFen } : null) })
    .then((r) => r.data)

export const joinCustomGame = (roomCode: string) =>
  api.post<Game>("/games/custom/join", { roomCode }).then((r) => r.data)

export const cancelGame = (id: string) =>
  api.post<{ detail: string }>(`/games/${id}/cancel`).then((r) => r.data)

export const getLibrary = (params?: {
  mode?: string
  source?: string
  status?: string
  limit?: number
  offset?: number
}) => api.get<Game[]>("/games/library", { params }).then((r) => r.data)

export const getCurrentGame = () =>
  api.get<Game | "">("/games/current").then((r) => r.data || null)

export const getGame = (id: string) =>
  api.get<Game>(`/games/${id}`).then((r) => r.data)

export const saveLocalGame = (body: {
  whiteName: string
  blackName: string
  initialTimeMs: number
  incrementMs: number
  moves?: string[]
  pgn?: string
  result?: "1-0" | "0-1" | "1/2-1/2"
  finishReason?: string
  playedAt?: string
  // Position the game started from, when it wasn't the standard one — without
  // it the saved game replays its moves from the wrong board.
  startFen?: string
}) => api.post<Game>("/games/local", body).then((r) => r.data)

export const setBroadcastConsent = (id: string, consent: boolean) =>
  api.post<Game>(`/games/${id}/broadcast`, { consent }).then((r) => r.data)

// Start a live-broadcast single-device game so it appears in the public live
// list while it's being played. Returns the created ongoing game (with its id);
// the device then drives it over the /game socket as the broadcast operator.
export const createLiveLocalGame = (body: {
  whiteName: string
  blackName: string
  initialTimeMs: number
  incrementMs: number
  startFen?: string
}) => api.post<Game>("/games/local/live", body).then((r) => r.data)

// Full URL for the PGN download endpoint (open with expo-sharing / FileSystem).
export const pgnUrl = (id: string) => `${api.defaults.baseURL}/games/${id}/pgn`

// Raw PGN text for a game — fetched via the authenticated client (not `pgnUrl`
// directly) since the download endpoint requires the Bearer token, which a
// plain URL open wouldn't send. The server guarantees a PGN even for older
// rows that never had one stored, so this is more reliable than reading
// `movesJson` client-side.
export const getPgnText = (id: string) =>
  api.get<string>(`/games/${id}/pgn`, { responseType: "text" }).then((r) => r.data)
