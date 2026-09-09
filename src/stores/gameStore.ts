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
  incrementMs: number
  whiteName: string
  blackName: string
  whiteOnline: boolean
  blackOnline: boolean
  lastMove: string | null
  result: string | null
  finishReason: string | null
  moves: string[]
  applyState: (s: StateUpdate) => void
  setPresence: (color: Color, online: boolean) => void
  reset: () => void
}

const initial = {
  fen: STARTING_FEN,
  turn: "w" as Color,
  status: "waiting" as GameStatus,
  playerColor: null,
  whiteTimeMs: 0,
  blackTimeMs: 0,
  incrementMs: 0,
  whiteName: "White",
  blackName: "Black",
  whiteOnline: false,
  blackOnline: false,
  lastMove: null,
  result: null,
  finishReason: null,
  moves: [] as string[],
}

export const useGame = create<GameState>((set) => ({
  ...initial,
  applyState: (s) =>
    set((prev) => ({
      fen: s.fen ?? prev.fen,
      // `turn`, `lastMove`, `result` and `finishReason` are fields the server
      // sends as a MEANINGFUL null at game end (turn → null once the game is
      // over, result/finishReason cleared to null on the initial snapshot of an
      // ongoing game). `??` would discard that null and keep the stale prior
      // value — e.g. `turn` frozen on the last mover's colour after checkmate.
      // Distinguish "absent" (key omitted → keep prev) from "explicitly null"
      // (present → apply) with an undefined check. The other optional fields
      // below (playerColor/names/online/increment) are OMITTED on move updates,
      // so for them `?? prev` (keep prev when undefined) is correct.
      turn: s.turn !== undefined ? s.turn : prev.turn,
      status: s.status ?? prev.status,
      playerColor: s.playerColor ?? prev.playerColor,
      whiteTimeMs: s.whiteTimeMs ?? prev.whiteTimeMs,
      blackTimeMs: s.blackTimeMs ?? prev.blackTimeMs,
      incrementMs: s.incrementMs ?? prev.incrementMs,
      whiteName: s.whiteName ?? prev.whiteName,
      blackName: s.blackName ?? prev.blackName,
      whiteOnline: s.whiteOnline ?? prev.whiteOnline,
      blackOnline: s.blackOnline ?? prev.blackOnline,
      lastMove: s.lastMove !== undefined ? s.lastMove : prev.lastMove,
      result: s.result !== undefined ? s.result : prev.result,
      finishReason: s.finishReason !== undefined ? s.finishReason : prev.finishReason,
      moves: s.moves ?? prev.moves,
    })),
  // From the /game socket's `player_status` event — opponent (or self)
  // connection presence, shown as a live dot next to each name.
  setPresence: (color, online) =>
    set(color === "w" ? { whiteOnline: online } : { blackOnline: online }),
  reset: () => set(initial),
}))
