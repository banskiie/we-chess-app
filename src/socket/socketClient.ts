import { io, type Socket } from "socket.io-client"
import * as SecureStore from "expo-secure-store"
import { ENV } from "@/config/env"
import { TOKEN_KEY } from "@/api/client"

// Build an authenticated Socket.IO connection to a backend namespace.
// RN has no cookies → pass the JWT via `auth`. Force the websocket transport
// (RN doesn't do HTTP long-polling well).
export async function connect(
  namespace: "game" | "lobby",
  query: Record<string, string> = {},
): Promise<Socket> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  return io(`${ENV.API_URL}/${namespace}`, {
    transports: ["websocket"],
    auth: { token },
    query,
  })
}
