import { connect } from "./socketClient"

/**
 * Resign a game without opening its screen.
 *
 * The welcome screen offers a game left in progress as "rejoin or resign", and
 * resigning there must not require walking through the board first — the whole
 * point is that the player has decided not to go back to it.
 *
 * Resignation is a socket event, not a REST route, because the server has to
 * tell the other player's room the game is over. Rather than duplicate that on
 * an HTTP endpoint (which would need its own access to `io`), this opens the
 * same `/game` connection the board uses, emits the same `resign`, waits for
 * the server to confirm by pushing the finished state, and hangs up.
 *
 * Resolves once the server has ACTUALLY ended the game — not when the event is
 * written to the socket — so the caller can refresh and know the game is gone.
 * Rejects on timeout rather than hanging, since the caller is showing a button
 * that has to stop spinning either way.
 */
export function resignGame(gameId: string, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false

    connect("game", { gameId })
      .then((socket) => {
        const finish = (err?: Error) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          socket.removeAllListeners()
          socket.disconnect()
          err ? reject(err) : resolve()
        }

        const timer = setTimeout(
          () => finish(new Error("The server did not respond. Please try again.")),
          timeoutMs,
        )

        // The server broadcasts the finished game to the room. Any terminal
        // status counts: a resignation that raced a flag-fall or the opponent's
        // own resignation still leaves the game over, which is what was asked
        // for — reporting failure there would be a lie.
        socket.on("state_update", (s: { status?: string }) => {
          if (s?.status && s.status !== "ongoing" && s.status !== "waiting") finish()
        })

        socket.on("connect_error", (e: Error) => finish(e))
        // Being disconnected before any terminal state arrived means the resign
        // may not have landed. Treat it as a failure so the caller can retry
        // rather than telling the player they resigned when they may not have.
        socket.on("disconnect", () =>
          finish(new Error("Lost connection before the game could be resigned.")),
        )

        socket.on("connect", () => socket.emit("resign"))
        // Already connected by the time the listener was attached — socket.io
        // fires `connect` before this code runs when the manager is warm.
        if (socket.connected) socket.emit("resign")
      })
      .catch((e) => {
        if (!settled) {
          settled = true
          reject(e instanceof Error ? e : new Error("Could not reach the server."))
        }
      })
  })
}
