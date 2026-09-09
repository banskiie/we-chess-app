import * as SecureStore from "expo-secure-store"
import { api, TOKEN_KEY } from "./client"
import { useAuth } from "@/stores/authStore"
import { clearPin, clearRememberedUser, setRememberedUser } from "@/auth/pin"

export async function login(username: string, password: string) {
  const { data } = await api.post("/auth/login", { username, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  await setRememberedUser(username)
  useAuth.getState().setToken(data.access_token)
  return data
}

export async function register(username: string, email: string, password: string) {
  const { data } = await api.post("/auth/register", { username, email, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  await setRememberedUser(username)
  useAuth.getState().setToken(data.access_token)
  return data
}

/**
 * Trade the stored token for a fresh one.
 *
 * Called when the app opens and whenever it comes back to the foreground, so a
 * phone in regular use never reaches its expiry — the clock restarts long
 * before it runs out. A session only actually dies if the app is left unopened
 * for the whole token lifetime.
 *
 * Returns false when there was nothing to refresh or the server refused (an
 * already-expired or revoked token), which is the caller's cue to sign out.
 * Deliberately does NOT sign out by itself: a refresh that fails because the
 * phone is offline must not throw the session away.
 */
export async function refreshSession(): Promise<boolean> {
  const current = await SecureStore.getItemAsync(TOKEN_KEY)
  if (!current) return false
  try {
    const { data } = await api.post("/auth/refresh")
    if (!data?.access_token) return false
    await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
    // Backfills the remembered username on installs that predate that key.
    // Without it such a device has a token but no account name, so the PIN —
    // which is stored per account — has nothing to attach to.
    if (data.username) await setRememberedUser(data.username)
    useAuth.getState().setToken(data.access_token)
    return true
  } catch {
    return false
  }
}

/**
 * Leave the account, but let this device remember it.
 *
 * The token, the PIN and the remembered name all stay, so the next launch
 * greets them by name and asks for four digits instead of a password. Only the
 * UNLOCKED flag is dropped — which is the thing that actually stands between
 * the app and the session it is holding.
 *
 * The server's /auth/logout only clears a cookie; it does not invalidate the
 * bearer token, so the retained one keeps working until it expires. That is
 * what makes PIN-only re-entry possible at all, and it is also why "forget"
 * below exists: this is a lock, not a sign-out, and the two must not be the
 * same button.
 */
export function lockSession() {
  useAuth.getState().lock()
}

/**
 * Sign out and forget the account entirely.
 *
 * Token, PIN and remembered name go together — leaving any one behind strands
 * the others: a PIN with no token unlocks nothing, and a token with no PIN is
 * a session with its guard removed.
 */
export async function forgetAccount() {
  await api.post("/auth/logout").catch(() => {})
  await SecureStore.deleteItemAsync(TOKEN_KEY)
  await clearPin().catch(() => {})
  await clearRememberedUser()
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
