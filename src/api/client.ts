import axios from "axios"
import * as SecureStore from "expo-secure-store"
import { ENV } from "@/config/env"

// Key under which the JWT is stored in the device's secure keychain.
export const TOKEN_KEY = "access_token"

export const api = axios.create({ baseURL: `${ENV.API_URL}/api` })

// Attach the JWT to every request. On mobile we use the Authorization header
// (Bearer), NOT cookies — React Native has no browser cookie jar.
api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

// Normalize the backend's { detail } error shape into a plain Error message.
api.interceptors.response.use(
  (res) => res,
  (err) =>
    Promise.reject(new Error(err.response?.data?.detail ?? err.message)),
)
