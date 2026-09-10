import * as SecureStore from "expo-secure-store"
import { api, TOKEN_KEY } from "./client"
import { useAuth } from "@/stores/authStore"
import { clearPin, clearRememberedUser, hasPin, setRememberedUser } from "@/auth/pin"
import { queryClient } from "./queryClient"
import { useGame } from "@/stores/gameStore"

export async function login(username: string, password: string) {
  const { data } = await api.post("/auth/login", { username, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  await setRememberedUser(username)
  // Asked BEFORE the store is touched, so the router sees a fully resolved
  // state and never has to await anything of its own. setRememberedUser above
  // is what makes this answer about THIS account rather than the last one.
  useAuth.getState().signIn(data.access_token, !(await hasPin()))
  return data
}

export async function register(username: string, email: string, password: string) {
  const { data } = await api.post("/auth/register", { username, email, password })
  await SecureStore.setItemAsync(TOKEN_KEY, data.access_token)
  await setRememberedUser(username)
  // Registration always sets a PIN from the sign-up form, so there is never
  // one to ask for here.
  useAuth.getState().signIn(data.access_token, false)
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
    useAuth.getState().replaceToken(data.access_token)
    return true
  } catch {
    return false
  }
}

/**
 * Sign out completely.
 *
 * There is only one way out and this is it. There used to be two — a "lock"
 * that kept the token and PIN so the next launch asked for four digits, and a
 * "forget" that cleared everything — and a confirmation dialog asking which one
 * you meant. That was the complexity: signing out landed on a PIN keypad, which
 * is not what signing out means to anyone.
 *
 * So everything goes: the token, the PIN, the remembered name, the query cache
 * and the board store. Logging out leaves nothing on the device to say who was
 * here, and the way back in is a password.
 *
 * The PIN going with it is deliberate, not collateral. It unlocks a stored
 * session; once that session is gone the PIN guards nothing, and leaving it
 * behind would only offer a keypad that cannot let anyone in. A new one is set
 * from Account after signing back in.
 *
 * The server's /auth/logout only clears a cookie — it does not invalidate the
 * bearer token — so deleting our copy is what actually ends the session here.
 */
export async function logout() {
  await api.post("/auth/logout").catch(() => {})
  await SecureStore.deleteItemAsync(TOKEN_KEY)
  await clearPin().catch(() => {})
  await clearRememberedUser()
  useAuth.getState().signOut()
  // Everything the PREVIOUS account put in memory goes with it. Without this,
  // signing in as someone else reused the cached ['profile'], ['library'] and
  // live-game answers from the account that just left — the new user saw the
  // old user's name and rating on the profile tab, and a game they were never
  // in could still be sitting in the board store. Cleared last, so a failure
  // above cannot leave the session half-dropped with the cache already gone.
  queryClient.clear()
  useGame.getState().reset()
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
