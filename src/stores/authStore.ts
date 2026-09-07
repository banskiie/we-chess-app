import { create } from "zustand"
import * as SecureStore from "expo-secure-store"
import { TOKEN_KEY } from "@/api/client"

// CLIENT state: whether we hold a token. Server data (profile, games) lives in
// TanStack Query, not here.
type AuthState = {
  token: string | null
  ready: boolean // finished reading secure storage on launch
  // Whether the PIN gate has been satisfied THIS launch. Deliberately not
  // persisted: a lock that survives a restart is not a lock.
  unlocked: boolean
  hydrate: () => Promise<void>
  setToken: (token: string | null) => void
}

export const useAuth = create<AuthState>((set) => ({
  token: null,
  ready: false,
  unlocked: false,
  hydrate: async () => {
    const token = await SecureStore.getItemAsync(TOKEN_KEY)
    set({ token, ready: true })
  },
  // Signing in counts as unlocking: someone who just typed their password
  // should not then be asked for a PIN.
  setToken: (token) => set({ token, unlocked: token != null }),
}))

/** The PIN gate was satisfied — let the rest of this launch through. */
export function markUnlocked() {
  useAuth.setState({ unlocked: true })
}
