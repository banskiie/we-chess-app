import { useCallback, useEffect, useRef } from "react"
import type { Socket } from "socket.io-client"
import { router } from "expo-router"
import { connect } from "./socketClient"
import { joinQueue, leaveQueue } from "@/api/matchmaking"
import type { TimeControl } from "@/chess/timeControls"

// Drives the matchmaking flow from the client side:
//   1. open the /lobby socket (joins our personal user room on connect)
//   2. once connected, enter the queue via REST
//   3. when the pairing worker emits `game_found`, jump into the live game
//
// We connect the socket BEFORE joining the queue so we're guaranteed to be in
// our user room before the worker (which scans every ~2s) can pair us —
// otherwise the `game_found` push could be missed.
export function useMatchmaking() {
  const socketRef = useRef<Socket | null>(null)
  const tcRef = useRef<TimeControl | null>(null)

  const teardown = useCallback(() => {
    socketRef.current?.removeAllListeners()
    socketRef.current?.disconnect()
    socketRef.current = null
  }, [])

  // Start searching. `onError` surfaces connection/queue failures to the UI so
  // it can drop the "Finding Match…" state instead of spinning forever.
  const find = useCallback(
    (tc: TimeControl, onError?: (message: string) => void) => {
      tcRef.current = tc

      connect("lobby").then((socket) => {
        socketRef.current = socket

        socket.on("game_found", ({ gameId }: { gameId: string }) => {
          teardown()
          router.replace(`/game/${gameId}`)
        })

        socket.on("connect_error", (err) => {
          teardown()
          onError?.(err.message)
        })

        // Join the queue only after the socket is connected (and thus already
        // in our user room on the server).
        socket.once("connect", () => {
          joinQueue(tc).catch((err: unknown) => {
            teardown()
            onError?.(err instanceof Error ? err.message : "Could not join matchmaking.")
          })
        })
      })
    },
    [teardown],
  )

  // Stop searching: best-effort leave the queue, then drop the socket.
  const cancel = useCallback(async () => {
    const tc = tcRef.current
    teardown()
    try {
      await leaveQueue(tc ?? undefined)
    } catch {
      // Best-effort — the server-side queue entry also expires on its own TTL.
    }
  }, [teardown])

  // Safety net: if the screen unmounts mid-search, drop the socket.
  useEffect(() => () => teardown(), [teardown])

  return { find, cancel }
}
