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
): Promise<Socket> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  return io(`${ENV.API_URL}/${namespace}`, {
    transports: ["websocket"],
    auth: { token, ...params },
    // socket.io-client reconnects automatically on transport drop, resending
    // this same `auth` payload each attempt — no extra wiring needed for
    // token/gameId to survive a reconnect. Just tune the backoff: quick
    // enough to feel responsive on a game screen, capped so a long outage
    // doesn't hammer the server.
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
  })
}
