import { useEffect, useRef, useState } from "react"
import { Alert } from "react-native"
import type { Socket } from "socket.io-client"
import { connect } from "./socketClient"
import { useGame } from "@/stores/gameStore"
import type { Color, StateUpdate } from "@/types/api"

export type ConnectionStatus = "connecting" | "online" | "reconnecting" | "offline"

// Manages one /game connection's lifecycle and pipes server events into the
// game store. Returns emitters for the two client actions plus the current
// connection status so the screen can show a "Reconnecting…" banner.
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
  const [connection, setConnection] = useState<ConnectionStatus>("connecting")
  // True while I'm waiting on my own outgoing draw offer.
  const [drawOfferPending, setDrawOfferPending] = useState(false)

  useEffect(() => {
    if (!gameId) return

    let active = true
    reset()
    setConnection("connecting")

    connect("game", { gameId }).then((socket) => {
      if (!active) {
        socket.disconnect()
        return
      }
      socketRef.current = socket

      // "connect" fires on the first connect AND after every successful
      // reconnect — the server re-sends a full state_update each time
      // (see onConnect in game.socket.js), so we just need to clear the
      // banner and let applyState catch us back up.
      socket.on("connect", () => setConnection("online"))

      // socket.io-client auto-reconnects unless the server explicitly kicked
      // us ("io server disconnect" — unauthorized/missing gameId/not a
      // player/game not found, all terminal) or we called .disconnect()
      // ourselves ("io client disconnect", e.g. on unmount).
      socket.on("disconnect", (reason) => {
        if (reason === "io server disconnect" || reason === "io client disconnect") {
          setConnection("offline")
        } else {
          setConnection("reconnecting")
        }
      })
      socket.on("connect_error", () => setConnection("reconnecting"))

      socket.on("state_update", (s: StateUpdate) => {
        // A move or game end always lapses any pending offer of mine.
        setDrawOfferPending(false)
        applyState(s)
      })
      socket.on("player_status", (p: { color: Color; online: boolean }) =>
        setPresence(p.color, p.online),
      )
      socket.on("error", (e: { message: string }) => {
        console.warn("game socket error:", e.message)
      })

      // Draw offers — read playerColor imperatively (not the reactive
      // selector) so these long-lived listeners always compare against the
      // current value instead of whatever it was when the effect first ran.
      socket.on("draw_offered", (p: { by: Color }) => {
        if (p.by === useGame.getState().playerColor) return // echo of my own offer
        Alert.alert("Draw Offer", "Your opponent is offering a draw.", [
          {
            text: "Decline",
            style: "cancel",
            onPress: () => socket.emit("draw_response", { accept: false }),
          },
          {
            text: "Accept",
            onPress: () => socket.emit("draw_response", { accept: true }),
          },
        ])
      })
      socket.on("draw_declined", (p: { by: Color }) => {
        setDrawOfferPending(false)
        // `by` is whoever declined — only show this to the original offerer.
        if (p.by !== useGame.getState().playerColor) {
          Alert.alert("Draw Declined", "Your opponent declined the draw offer.")
        }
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
  const offerDraw = () => {
    socketRef.current?.emit("offer_draw")
    setDrawOfferPending(true)
  }

  return { move, resign, offerDraw, drawOfferPending, connection }
}
