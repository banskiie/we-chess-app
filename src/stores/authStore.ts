import { create } from "zustand"
import * as SecureStore from "expo-secure-store"
import { TOKEN_KEY } from "@/api/client"
import { hasPin } from "@/auth/pin"

// CLIENT state: whether we hold a session, and whether it has been let through.
// Server data (profile, games) lives in TanStack Query, not here.
//
// There are exactly two things to know and the router branches on them in that
// order: is there a token, and is it unlocked. Nothing else. The previous
// version made the router ask hasPin() asynchronously on every pass, which is
// what turned sign-in into a race between three screens.
type AuthState = {
  token: string | null
  ready: boolean // finished reading secure storage on launch
  // Whether the session may be used. FALSE means one specific thing: this
  // launch found a stored session guarded by a PIN and nobody has entered it
  // yet. A session with no PIN is unlocked from the start — the PIN is an
  // optional shortcut, never a toll gate the app puts up by itself.
  //
  // Deliberately not persisted: a lock that survives a restart is not a lock.
  //
  // And deliberately only ever set false by hydrate(), which runs when the app
  // starts. Switching to another app and back keeps it unlocked; it takes the
  // app being closed, or cleared from memory by the system, to ask again. An
  // earlier version also locked on every trip to the background, and that
  // replaced whatever screen was open — a study board mid-analysis included —
  // with the keypad each time someone stepped out to pick a file.
  unlocked: boolean
  /**
   * Signed in, but this account has no PIN on this device.
   *
   * The PIN guards every fresh start of the app, which only works if every
   * account has one — so an account without one is sent to choose a PIN before
   * it reaches the app. Registration has required a PIN since it moved onto the
   * sign-up form, so in practice this is only ever true for accounts created
   * before that, signing in with a password.
   *
   * Resolved at the same moments as `unlocked` — during hydrate, and by login()
   * BEFORE it touches the store — so the router never has to ask an async
   * question of its own. That async question is what used to make sign-in a
   * race between three screens.
   */
  needsPin: boolean
  hydrate: () => Promise<void>
  /** Password accepted. A session begins, already unlocked. */
  signIn: (token: string, needsPin: boolean) => void
  /** A PIN now exists — stop routing to the keypad that creates one. */
  pinCreated: () => void
  /** The PIN was accepted — let this launch through. */
  unlock: () => void
  /**
   * Swap in a freshly minted token, leaving the gate exactly as it is.
   *
   * This existing separately from signIn is not tidiness, it is a fix. Both
   * used to be one setToken() that granted `unlocked` along with the token, and
   * SessionKeeper renews the token the moment it sees one — including while the
   * PIN screen is still on top. The renewal therefore unlocked the app behind
   * the keypad, and the router moved on. Anyone with a PIN set had it silently
   * skipped on every launch with a working network.
   */
  replaceToken: (token: string) => void
  /** Signed out. Nothing of the session is left in memory. */
  signOut: () => void
}

export const useAuth = create<AuthState>((set) => ({
  token: null,
  ready: false,
  unlocked: false,
  needsPin: false,
  hydrate: async () => {
    // `ready` MUST end up true whatever happens in here: the splash screen and
    // the router both wait on it, so a secure-store read that rejects (a locked
    // keychain, a hardware error) would otherwise hang the app on the splash
    // forever with no way forward. A failed read is treated as "no session" —
    // the login screen, not a dead launch.
    try {
      const token = await SecureStore.getItemAsync(TOKEN_KEY)
      // Resolved HERE, once, rather than by the router on every pass: a PIN only
      // matters when there is a session for it to guard, and by the time `ready`
      // flips, the answer is already known. That is what lets the routing effect
      // be a plain synchronous branch.
      const locked = token ? await hasPin() : false
      // A session with no PIN is not gated — there is nothing to gate it with —
      // but it IS sent to choose one, so the next launch is gated.
      set({ token, unlocked: !locked, needsPin: !!token && !locked })
    } catch {
      set({ token: null, unlocked: false, needsPin: false })
    } finally {
      set({ ready: true })
    }
  },
  signIn: (token, needsPin) => set({ token, unlocked: true, needsPin }),
  unlock: () => set({ unlocked: true }),
  pinCreated: () => set({ needsPin: false }),
  replaceToken: (token) => set({ token }),
  signOut: () => set({ token: null, unlocked: false, needsPin: false }),
}))
