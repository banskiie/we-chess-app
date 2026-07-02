import { useEffect, useRef } from "react"
import type { Socket } from "socket.io-client"
import { connect } from "./socketClient"
import { useGame } from "@/stores/gameStore"
import type { Color, StateUpdate } from "@/types/api"

// Manages one /game connection's lifecycle and pipes server events into the
// game store. Returns emitters for the two client actions.
//
// `gameId` may be undefined on the first render after a `router.replace` into
// /game/[id] — expo-router hydrates route params asynchronously. We must NOT
// connect with an empty id, or the server rejects the handshake with
// "Missing gameId." and disconnects; we wait until the id is present.
export function useGameSocket(gameId: string | undefined) {
  const socketRef = useRef<Socket | null>(null)
  const applyState = useGame((s) => s.applyState)
  const setPresence = useGame((s) => s.setPresence)
  const reset = useGame((s) => s.reset)

  useEffect(() => {
    if (!gameId) return

    let active = true
    reset()

    connect("game", { gameId }).then((socket) => {
      if (!active) {
        socket.disconnect()
        return
      }
      socketRef.current = socket
      socket.on("state_update", (s: StateUpdate) => applyState(s))
      socket.on("player_status", (p: { color: Color; online: boolean }) =>
        setPresence(p.color, p.online),
      )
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
