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
  // Privacy: keep this user's local co-op games off the live spectator website.
  // (Online-match spectating is disabled for now; when re-enabled this also
  // hides the user's name in online broadcasts.)
  hideBroadcastName: boolean
}

export const getProfile = () =>
  api.get<Profile>("/auth/profile").then((r) => r.data)

export const updateProfile = (
  data: Partial<Pick<Profile, "username" | "email" | "hideBroadcastName">>,
) => api.patch<Profile>("/auth/profile", data).then((r) => r.data)
