// Shared response shapes from the we-chess-node backend (all camelCase).

export type Color = "w" | "b"
export type GameStatus = "waiting" | "ongoing" | "finished" | "abandoned"
export type AnalysisStatus = "pending" | "running" | "done" | "skipped"
export type GameMode = "normal" | "tournament"
export type GameSource = "online" | "local" | "imported"

export type Player = { id: string; username: string; rating: number }

export type Game = {
  id: string
  status: GameStatus
  mode: GameMode
  source: GameSource
  result: string | null // "1-0" | "0-1" | "1/2-1/2" | null
  fen: string
  whitePlayer: Player | null
  blackPlayer: Player | null
  whitePlayerName: string | null
  blackPlayerName: string | null
  whiteTimeMs: number
  blackTimeMs: number
  incrementMs: number
  isBroadcast: boolean
  roomCode: string | null
  createdAt: string
  analysisStatus: AnalysisStatus
  // How the game ended: "checkmate" | "resign" | "abandonment" | "draw" | ...
  finishReason: string | null
  movesJson?: string[]
}

// Payload emitted by the /game socket on `state_update`.
export type StateUpdate = {
  fen: string
  moves: string[]
  lastMove: string | null
  turn: Color | null
  status: GameStatus
  result: string | null
  whiteTimeMs: number
  blackTimeMs: number
  incrementMs?: number
  playerColor?: Color
  whiteName?: string
  blackName?: string
  whiteOnline?: boolean
  blackOnline?: boolean
  finishReason?: string | null
  // Sent on the connect snapshot only: whether anyone may watch this game.
  watchable?: boolean
}

export type AnalysisRow = {
  moveIndex: number
  evaluationCp: number | null
  bestMove: string
  classification: string
}
