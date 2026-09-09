import { io, type Socket } from "socket.io-client"
import * as SecureStore from "expo-secure-store"
import { ENV } from "@/config/env"
import { TOKEN_KEY } from "@/api/client"

// Build an authenticated Socket.IO connection to a backend namespace.
// RN has no cookies → pass the JWT via `auth`. Force the websocket transport
// (RN doesn't do HTTP long-polling well).
//
// Extra handshake params (e.g. { gameId }) MUST go through `auth`, not `query`:
// `query` is a Manager-level option, and the /lobby and /game namespaces share
// one Manager (same host), so a per-namespace `query` is silently dropped.
// `auth` is per-socket and always delivered as `socket.handshake.auth`.
export async function connect(
  namespace: "game" | "lobby",
  params: Record<string, string> = {},
  // Connect WITHOUT the session token. Watching is anonymous by nature, and
  // sending the token makes the server seat you: opening your OWN game from the
  // Live tab took the player branch, so backing out fired a disconnect that
  // marked you offline to your opponent and armed their abandonment timer.
  { anonymous = false }: { anonymous?: boolean } = {},
): Promise<Socket> {
  return io(`${ENV.API_URL}/${namespace}`, {
    transports: ["websocket"],
    // The CALLBACK form, not a plain object — socket.io invokes this before
    // every connection attempt, reconnects included, so each one reads the
    // token that is current right then.
    //
    // A fixed object was captured once at connect time and resent verbatim on
    // every retry. That is what made an expiry mid-game unrecoverable: the
    // token died, the socket dropped, and every reconnect attempt for the rest
    // of the session presented the same dead token and was refused — even after
    // the app had already obtained a fresh one. Reading it per attempt means a
    // refreshed token is picked up by the very next retry.
    auth: (cb) => {
      if (anonymous) return cb({ ...params })
      SecureStore.getItemAsync(TOKEN_KEY)
        .then((token) => cb({ token, ...params }))
        // Offline or unreadable storage: still attempt, and let the server
        // refuse. Failing to call cb at all would stall the handshake forever.
        .catch(() => cb({ ...params }))
    },
    // socket.io-client reconnects automatically on transport drop. Backoff is
    // tuned quick enough to feel responsive on a game screen, capped so a long
    // outage doesn't hammer the server.
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
  })
}
