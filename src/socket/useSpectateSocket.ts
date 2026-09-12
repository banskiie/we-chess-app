import { useEffect, useRef, useState } from "react"
import type { Socket } from "socket.io-client"
import { connect } from "./socketClient"
import type { Color, StateUpdate } from "@/types/api"

export type SpectateStatus = "connecting" | "online" | "reconnecting" | "offline"

/** Everything a watcher needs. A subset of StateUpdate — no seat, no offers. */
export type SpectateState = {
  fen: string | null
  moves: string[]
  lastMove: string | null
  turn: Color | null
  status: StateUpdate["status"] | null
  result: string | null
  whiteTimeMs: number | null
  blackTimeMs: number | null
  // When those clocks arrived, stamped in the same update — see gameStore.
  clocksAt: number
  whiteName: string | null
  blackName: string | null
  whiteOnline: boolean
  blackOnline: boolean
  finishReason: string | null
}

const EMPTY: SpectateState = {
  fen: null,
  moves: [],
  lastMove: null,
  turn: null,
  status: null,
  result: null,
  whiteTimeMs: null,
  blackTimeMs: null,
  clocksAt: 0,
  whiteName: null,
  blackName: null,
  whiteOnline: false,
  blackOnline: false,
  finishReason: null,
}

/**
 * Read-only /game connection, for watching a game you are not playing in.
 *
 * The server decides player vs. spectator from whether the connecting account
 * holds a seat in THIS game (onConnect in game.socket.js), so there is nothing
 * to ask for here — connecting to someone else's game simply lands on the
 * spectator branch, which registers no move/resign handlers and never touches
 * presence or clocks. This hook mirrors that: it listens and emits nothing.
 *
 * State is LOCAL rather than the shared game store. A watcher may well have
 * their own game in progress, and writing a spectated position into the store
 * that screen reads from would put someone else's board in front of them.
 *
 * `refused` carries the server's rejection ("not being broadcast", or later a
 * full spectator room) as distinct from a transport failure — one is a closed
 * door and the other is a bad connection, and telling a viewer to check their
 * network when the game simply isn't public would be a lie.
 */
export function useSpectateSocket(gameId: string | undefined) {
  const socketRef = useRef<Socket | null>(null)
  const [state, setState] = useState<SpectateState>(EMPTY)
  const [connection, setConnection] = useState<SpectateStatus>("connecting")
  const [refused, setRefused] = useState<string | null>(null)

  useEffect(() => {
    // expo-router hydrates route params asynchronously, so the first render
    // after a push can have no id yet. Connecting with an empty one is refused
    // by the handshake ("Missing gameId.") and disconnects.
    if (!gameId) return

    let active = true
    setState(EMPTY)
    setRefused(null)
    setConnection("connecting")

    // gameId goes through `auth`, NOT `query`: query is a Manager-level option
    // and /lobby and /game share one Manager per host, so a per-namespace query
    // is silently dropped (see socketClient.ts).
    //
    // ANONYMOUS on purpose. Watching needs no identity — whether a game is
    // watchable is decided by its players' consent, not by who is looking. And
    // sending the token actively broke things: the Live list includes your own
    // games, so opening one seated you as a PLAYER on a second socket. Closing
    // it then told your opponent you had gone offline and armed their
    // abandonment timer against you.
    connect("game", { gameId }, { anonymous: true }).then((socket) => {
      if (!active) {
        socket.disconnect()
        return
      }
      socketRef.current = socket

      socket.on("connect", () => setConnection("online"))
      socket.on("disconnect", (reason) => {
        // The server kicks a spectator it won't serve; socket.io reports that
        // as "io server disconnect" and does NOT retry, so retrying banners
        // would be wrong here.
        if (reason === "io server disconnect" || reason === "io client disconnect") {
          setConnection("offline")
        } else {
          setConnection("reconnecting")
        }
      })
      socket.on("connect_error", () => setConnection("reconnecting"))

      // The server re-sends a full state_update on every (re)connect, so a
      // shallow merge is enough to stay caught up after a drop.
      socket.on("state_update", (s: StateUpdate) => {
        setState((prev) => ({
          ...prev,
          fen: s.fen ?? prev.fen,
          moves: s.moves ?? prev.moves,
          // `turn`, `lastMove`, `result` and `finishReason` are sent on EVERY
          // state_update and carry a MEANINGFUL null at game end (turn → null
          // once the game is over). `??` would discard that null and keep the
          // stale prior value — e.g. `turn` frozen on the last mover's colour
          // after checkmate, which any status-agnostic reader would then treat
          // as a live side to move. Distinguish "absent" (keep prev) from
          // "explicitly null" (apply) with an undefined check. Names/online are
          // OMITTED on move updates, so `?? prev` stays correct for those.
          // Mirrors gameStore.applyState.
          lastMove: s.lastMove !== undefined ? s.lastMove : prev.lastMove,
          turn: s.turn !== undefined ? s.turn : prev.turn,
          status: s.status ?? prev.status,
          result: s.result !== undefined ? s.result : prev.result,
          whiteTimeMs: s.whiteTimeMs ?? prev.whiteTimeMs,
          blackTimeMs: s.blackTimeMs ?? prev.blackTimeMs,
          // Only re-stamp when clocks actually arrived — an update that omits
          // them must not reset the countdown baseline.
          clocksAt:
            s.whiteTimeMs !== undefined || s.blackTimeMs !== undefined
              ? Date.now()
              : prev.clocksAt,
          whiteName: s.whiteName ?? prev.whiteName,
          blackName: s.blackName ?? prev.blackName,
          whiteOnline: s.whiteOnline ?? prev.whiteOnline,
          blackOnline: s.blackOnline ?? prev.blackOnline,
          finishReason: s.finishReason !== undefined ? s.finishReason : prev.finishReason,
        }))
      })

      socket.on("player_status", (p: { color: Color; online: boolean }) => {
        setState((prev) =>
          p.color === "w" ? { ...prev, whiteOnline: p.online } : { ...prev, blackOnline: p.online },
        )
      })

      socket.on("error", (e: { message: string }) => setRefused(e.message))
    })

    return () => {
      active = false
      socketRef.current?.disconnect()
      socketRef.current = null
    }
  }, [gameId])

  return { state, connection, refused }
}
