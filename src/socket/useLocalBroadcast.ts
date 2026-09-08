import { useCallback, useEffect, useRef, useState } from "react"
import type { Socket } from "socket.io-client"
import { connect } from "./socketClient"
import { createLiveLocalGame } from "@/api/games"

type StartConfig = {
  whiteName: string
  blackName: string
  initialTimeMs: number
  incrementMs: number
  startFen?: string
}

type MovePayload = {
  fen: string
  move: string
  moves: string[]
  whiteTimeMs: number
  blackTimeMs: number
}

type EndPayload = {
  fen?: string
  moves: string[]
  result?: "1-0" | "0-1" | "1/2-1/2"
  finishReason?: string
  whiteTimeMs: number
  blackTimeMs: number
}

// Drives a live broadcast of a single-device (pass-and-play) game: registers
// the game on the server, connects to the /game namespace as its "operator",
// and streams each move so it shows up (and updates live) on the public web
// spectator site. Broadcasting is strictly best-effort — any failure is
// swallowed so it can never disrupt the actual local game on the device.
export function useLocalBroadcast() {
  const socketRef = useRef<Socket | null>(null)
  const gameIdRef = useRef<string | null>(null)
  // idle → not broadcasting; live → streaming; ended → finished/abandoned.
  const statusRef = useRef<"idle" | "live" | "ended">("idle")
  // The same fact as gameIdRef, in state so the UI actually re-renders when it
  // changes. start() resolves a network round-trip AFTER the render that began
  // the game, so a ref alone left the board claiming the game was private until
  // some unrelated change happened to re-render it.
  const [broadcasting, setBroadcasting] = useState(false)

  const dropSocket = useCallback(() => {
    socketRef.current?.disconnect()
    socketRef.current = null
  }, [])

  const start = useCallback(async (cfg: StartConfig): Promise<string | null> => {
    if (statusRef.current !== "idle") return gameIdRef.current
    try {
      const game = await createLiveLocalGame(cfg)
      // Connect BEFORE going "live" so the socket is ready when moves start
      // flowing. A move made in the brief interim is skipped, but since every
      // broadcast_move carries the FULL move list + FEN, the next one lets
      // spectators catch up fully.
      const socket = await connect("game", { gameId: game.id })
      socketRef.current = socket
      gameIdRef.current = game.id
      statusRef.current = "live"
      setBroadcasting(true)
      return game.id
    } catch {
      statusRef.current = "idle"
      gameIdRef.current = null
      return null
    }
  }, [])

  const sendMove = useCallback((p: MovePayload) => {
    if (statusRef.current !== "live") return
    socketRef.current?.emit("broadcast_move", p)
  }, [])

  const end = useCallback((p: EndPayload) => {
    if (statusRef.current !== "live") return
    statusRef.current = "ended"
    socketRef.current?.emit("broadcast_end", p)
    // Let the emit flush before we tear the socket down.
    setTimeout(dropSocket, 1500)
  }, [dropSocket])

  const abandon = useCallback(() => {
    if (statusRef.current !== "live") return
    statusRef.current = "ended"
    socketRef.current?.emit("broadcast_abandon")
    setTimeout(dropSocket, 1500)
  }, [dropSocket])

  // Clear state so a follow-up game ("New game") can start a fresh broadcast.
  const reset = useCallback(() => {
    dropSocket()
    gameIdRef.current = null
    statusRef.current = "idle"
    setBroadcasting(false)
  }, [dropSocket])

  // True once a broadcast game has been registered on the server — meaning the
  // game is persisted server-side (via broadcast_end) and doesn't also need the
  // REST save-local fallback.
  const hasBroadcast = useCallback(() => gameIdRef.current != null, [])
  /** The live game's id, for building a shareable spectator link. */
  const broadcastGameId = useCallback(() => gameIdRef.current, [])

  // On unmount, abandon an unfinished live broadcast so it doesn't linger in
  // the public live list. (A game that ended cleanly is already status "ended".)
  useEffect(() => {
    return () => {
      if (statusRef.current === "live") {
        socketRef.current?.emit("broadcast_abandon")
      }
      socketRef.current?.disconnect()
      socketRef.current = null
    }
  }, [])

  return {
    start,
    sendMove,
    end,
    abandon,
    reset,
    hasBroadcast,
    broadcastGameId,
    // Whether this game is ON AIR right now. Stays true once ended, matching
    // hasBroadcast: the game is still the server's, still saved there, and the
    // board's badge is describing the game rather than the socket.
    broadcasting,
  }
}
