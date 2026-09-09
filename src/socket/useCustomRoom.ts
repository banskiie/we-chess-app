import { useCallback, useEffect, useRef } from "react"
import type { Socket } from "socket.io-client"
import { router } from "expo-router"
import { connect } from "./socketClient"
import { createCustomGame, joinCustomGame, cancelGame } from "@/api/games"
import type { TimeControl } from "@/chess/timeControls"

// Drives the "custom room" flow — a room-code lobby for two specific players,
// as opposed to the anonymous matchmaking queue. Mirrors useMatchmaking's
// /lobby socket lifecycle:
//   1. Host opens /lobby (joins their personal user room) and creates the
//      room via REST, getting back a room code to share.
//   2. The guest enters that code and joins via REST — the server responds
//      immediately with the game AND pushes `game_found` to both players'
//      user rooms, so the host (still listening) gets pulled in too.
export function useCustomRoom() {
  const socketRef = useRef<Socket | null>(null)
  const gameIdRef = useRef<string | null>(null)
  // See useMatchmaking: guards the async gap between connect() and its promise
  // resolving so a cancel/unmount in that window can't leak a live socket.
  const activeRef = useRef(false)

  const teardown = useCallback(() => {
    activeRef.current = false
    socketRef.current?.removeAllListeners()
    socketRef.current?.disconnect()
    socketRef.current = null
  }, [])

  // Host: create a room, resolve with its code. Navigation into the game
  // happens automatically off the `game_found` push once a guest joins.
  const create = useCallback(
    (
      tc: TimeControl,
      mode: "normal" | "tournament" = "normal",
      startFen?: string,
    ) => {
      activeRef.current = true
      return new Promise<string>((resolve, reject) => {
        connect("lobby").then((socket) => {
          // Cancelled/unmounted while connecting — drop the socket and abandon
          // this create() rather than wiring up a room nobody is waiting on.
          if (!activeRef.current) {
            socket.disconnect()
            reject(new Error("Room creation cancelled."))
            return
          }
          socketRef.current = socket

          socket.on("game_found", ({ gameId }: { gameId: string }) => {
            teardown()
            router.replace(`/game/${gameId}`)
          })

          socket.on("connect_error", (err: Error) => {
            teardown()
            reject(err)
          })

          socket.once("connect", () => {
            createCustomGame(tc, mode, startFen)
              .then((game) => {
                gameIdRef.current = game.id
                if (!game.roomCode) {
                  teardown()
                  reject(new Error("Server did not return a room code."))
                  return
                }
                resolve(game.roomCode)
              })
              .catch((err: unknown) => {
                teardown()
                reject(err instanceof Error ? err : new Error("Could not create room."))
              })
          })
        })
      })
    },
    [teardown],
  )

  // Host: give up on a room nobody joined yet. Best-effort — the lobby
  // socket also just gets dropped either way.
  const cancel = useCallback(async () => {
    const gameId = gameIdRef.current
    teardown()
    gameIdRef.current = null
    if (!gameId) return
    try {
      await cancelGame(gameId)
    } catch {
      // Room may already have been joined/cancelled server-side; ignore.
    }
  }, [teardown])

  // Guest: join by code. Resolves with the gameId to navigate to; the
  // caller drives navigation so it can show its own loading/error UI.
  const join = useCallback(async (roomCode: string) => {
    const game = await joinCustomGame(roomCode.trim().toUpperCase())
    return game.id
  }, [])

  // Safety net: if the screen unmounts mid-wait, drop the socket.
  useEffect(() => () => teardown(), [teardown])

  return { create, cancel, join }
}
