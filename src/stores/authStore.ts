import { create } from "zustand"
import * as SecureStore from "expo-secure-store"
import { TOKEN_KEY } from "@/api/client"

// CLIENT state: whether we hold a token. Server data (profile, games) lives in
// TanStack Query, not here.
type AuthState = {
  token: string | null
  ready: boolean // finished reading secure storage on launch
  hydrate: () => Promise<void>
  setToken: (token: string | null) => void
}

export const useAuth = create<AuthState>((set) => ({
  token: null,
  ready: false,
  hydrate: async () => {
    const token = await SecureStore.getItemAsync(TOKEN_KEY)
    set({ token, ready: true })
  },
  setToken: (token) => set({ token }),
}))
