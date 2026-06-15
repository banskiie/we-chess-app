import { create } from "zustand"
import type { Color, GameStatus, StateUpdate } from "@/types/api"

const STARTING_FEN =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

// CLIENT state for the active live board, fed by the /game socket's
// `state_update`. The server is authoritative — we only mirror what it sends.
type GameState = {
  fen: string
  turn: Color | null
  status: GameStatus
  playerColor: Color | null
  whiteTimeMs: number
  blackTimeMs: number
  lastMove: string | null
  result: string | null
  applyState: (s: StateUpdate) => void
  reset: () => void
}

const initial = {
  fen: STARTING_FEN,
  turn: "w" as Color,
  status: "waiting" as GameStatus,
  playerColor: null,
  whiteTimeMs: 0,
  blackTimeMs: 0,
  lastMove: null,
  result: null,
}

export const useGame = create<GameState>((set) => ({
  ...initial,
  applyState: (s) =>
    set((prev) => ({
      fen: s.fen ?? prev.fen,
      turn: s.turn ?? prev.turn,
      status: s.status ?? prev.status,
      playerColor: s.playerColor ?? prev.playerColor,
      whiteTimeMs: s.whiteTimeMs ?? prev.whiteTimeMs,
      blackTimeMs: s.blackTimeMs ?? prev.blackTimeMs,
      lastMove: s.lastMove ?? prev.lastMove,
      result: s.result ?? prev.result,
    })),
  reset: () => set(initial),
}))
