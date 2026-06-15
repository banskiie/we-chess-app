import { useEffect, useRef } from "react"
import type { Socket } from "socket.io-client"
import { connect } from "./socketClient"
import { useGame } from "@/stores/gameStore"
import type { StateUpdate } from "@/types/api"

// Manages one /game connection's lifecycle and pipes server events into the
// game store. Returns emitters for the two client actions.
export function useGameSocket(gameId: string) {
  const socketRef = useRef<Socket | null>(null)
  const applyState = useGame((s) => s.applyState)
  const reset = useGame((s) => s.reset)

  useEffect(() => {
    let active = true
    reset()

    connect("game", { gameId }).then((socket) => {
      if (!active) {
        socket.disconnect()
        return
      }
      socketRef.current = socket
      socket.on("state_update", (s: StateUpdate) => applyState(s))
      socket.on("player_status", (_p: { color: string; online: boolean }) => {
        // TODO: surface opponent presence in the UI
      })
      socket.on("error", (e: { message: string }) => {
        console.warn("game socket error:", e.message)
      })
    })

    return () => {
      active = false
      socketRef.current?.disconnect()
      socketRef.current = null
    }
  }, [gameId])

  const move = (uci: string) => socketRef.current?.emit("move", { move: uci })
  const resign = () => socketRef.current?.emit("resign")

  return { move, resign }
}
