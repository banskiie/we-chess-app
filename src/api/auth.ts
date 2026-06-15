import * as SecureStore from "expo-secure-store"
import { api, TOKEN_KEY } from "./client"

export async function login(username: string, password: string) {
  const { data } = await api.post("/auth/login", { username, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  return data
}

export async function register(username: string, email: string, password: string) {
  const { data } = await api.post("/auth/register", { username, email, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  return data
}

export async function logout() {
  await SecureStore.deleteItemAsync(TOKEN_KEY)
}

export const getProfile = () => api.get("/auth/profile").then((r) => r.data)
