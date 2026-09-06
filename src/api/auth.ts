import * as SecureStore from "expo-secure-store"
import { api, TOKEN_KEY } from "./client"
import { useAuth } from "@/stores/authStore"

export async function login(username: string, password: string) {
  const { data } = await api.post("/auth/login", { username, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  useAuth.getState().setToken(data.access_token)
  return data
}

export async function register(username: string, email: string, password: string) {
  const { data } = await api.post("/auth/register", { username, email, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  useAuth.getState().setToken(data.access_token)
  return data
}

export async function logout() {
  await api.post("/auth/logout").catch(() => {})
  await SecureStore.deleteItemAsync(TOKEN_KEY)
  useAuth.getState().setToken(null)
}

export type Profile = {
  id: string
  username: string
  email: string
  rating: number
  // Consent, covering two things that travel together: games this user plays
  // may be watched live on the website, and their FINISHED online games may be
  // downloaded as PGN by other players. A game is covered if EITHER player has
  // this on, so it can be turned on without the opponent — which is what
  // hideBroadcastName below is for.
  allowLiveSpectate: boolean
  // Privacy: withhold this user's name from live views. Under the either-player
  // rule they may still be watched, but they appear as "Anonymous".
  hideBroadcastName: boolean
  // Paid tier. Read fresh from the server on every profile fetch rather than
  // carried in the JWT, so granting or revoking it takes effect without a
  // re-login — see requirePremium on the server.
  isPremium: boolean
}

export const getProfile = () =>
  api.get<Profile>("/auth/profile").then((r) => r.data)

/**
 * Change the password. The CURRENT one is required even though we are already
 * authenticated — see the server: a borrowed token must not be able to lock the
 * real owner out. The session survives, so this does not log you out.
 */
export const changePassword = (currentPassword: string, newPassword: string) =>
  api
    .patch<{ detail: string }>("/auth/password", { currentPassword, newPassword })
    .then((r) => r.data)

/**
 * Delete the account for good. Password-confirmed for the same reason, and more
 * so: it cannot be undone. Games the account played in survive with the other
 * player intact.
 *
 * Axios sends a DELETE body under `data`, not as the second argument.
 */
export const deleteAccount = (password: string) =>
  api.delete("/auth/profile", { data: { password } }).then(() => undefined)

export const updateProfile = (
  data: Partial<
    Pick<Profile, "username" | "email" | "hideBroadcastName" | "allowLiveSpectate">
  >,
) => api.patch<Profile>("/auth/profile", data).then((r) => r.data)
