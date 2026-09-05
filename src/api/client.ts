import axios from "axios"
import * as SecureStore from "expo-secure-store"
import { ENV } from "@/config/env"

// Key under which the JWT is stored in the device's secure keychain.
export const TOKEN_KEY = "access_token"

export const api = axios.create({ baseURL: `${ENV.API_URL}/api` })

// The app registers a handler here (see SessionGuard) so a 401 from an expired
// or revoked token forces a clean logout instead of failing silently. Kept as a
// registered callback rather than importing the auth store to avoid a circular
// import (authStore already imports TOKEN_KEY from this file).
let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn
}

// Attach the JWT to every request. On mobile we use the Authorization header
// (Bearer), NOT cookies — React Native has no browser cookie jar.
api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

/**
 * What a rejected request throws.
 *
 * `code` is the server's machine-readable reason (e.g. "premium_required").
 * The interceptor below used to flatten every failure to `new Error(detail)`,
 * which threw that code away — leaving callers to match on the message text,
 * which breaks the first time the copy is reworded. Both are carried now.
 */
export type ApiError = Error & { code?: string; status?: number }

/** The server refused this because the account is not on the paid tier. */
export function isPremiumRequired(err: unknown): boolean {
  return (err as ApiError)?.code === "premium_required"
}

// Normalize the backend's { detail } error shape into a plain Error message.
// A 401 on any authenticated call means our token is expired/revoked — trigger
// the registered logout handler (but NOT for the login/register calls, where a
// 401 is just "bad credentials" and there's no session to tear down).
api.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err.response?.status
    const url: string = err.config?.url ?? ""
    const isAuthAttempt = url.includes("/auth/login") || url.includes("/auth/register")
    if (status === 401 && !isAuthAttempt) onUnauthorized?.()
    const data = err.response?.data
    const error: ApiError = new Error(data?.detail ?? err.message)
    if (data?.code) error.code = data.code
    error.status = status
    return Promise.reject(error)
  },
)
