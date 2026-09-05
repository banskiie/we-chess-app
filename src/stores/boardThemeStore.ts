import { create } from "zustand"
import { getSetting, setSetting } from "@/study/db"

/** One board colour scheme, in the shape react-native-chessboard takes. */
export type BoardTheme = {
  id: string
  name: string
  premium: boolean
  colors: { white: string; black: string; lastMoveHighlight: string }
}

// One highlight for every theme. The last-move tint is a signal, not decoration
// — keeping it constant means it reads the same wherever you set the board to.
const HIGHLIGHT = "rgba(155, 199, 0, 0.41)"

export const BOARD_THEMES: BoardTheme[] = [
  {
    id: "brown",
    name: "Brown",
    premium: false,
    colors: { white: "#f0d9b5", black: "#b58863", lastMoveHighlight: HIGHLIGHT },
  },
  {
    id: "green",
    name: "Green",
    premium: true,
    colors: { white: "#ebecd0", black: "#779556", lastMoveHighlight: HIGHLIGHT },
  },
  {
    id: "blue",
    name: "Blue",
    premium: true,
    colors: { white: "#dee3e6", black: "#8ca2ad", lastMoveHighlight: HIGHLIGHT },
  },
  {
    id: "purple",
    name: "Purple",
    premium: true,
    colors: { white: "#e9e2f3", black: "#8f7fb8", lastMoveHighlight: HIGHLIGHT },
  },
  {
    id: "slate",
    name: "Slate",
    premium: true,
    colors: { white: "#c9ccd1", black: "#6b7280", lastMoveHighlight: HIGHLIGHT },
  },
]

export const DEFAULT_THEME = BOARD_THEMES[0]

export function themeById(id: string): BoardTheme {
  return BOARD_THEMES.find((t) => t.id === id) ?? DEFAULT_THEME
}

const SETTING_KEY = "board.theme"

type BoardThemeState = {
  theme: BoardTheme
  hydrate: () => Promise<void>
  setTheme: (id: string) => void
}

/**
 * The board's colours, shared by every board in the app.
 *
 * A store rather than a prop or a hook-per-screen: the choice is made in the
 * Study tab's settings sheet but has to reach the game screen, the local board
 * and the analysis board too, and none of those has any reason to know the
 * setting exists.
 *
 * Falls back to the free theme when the stored id is unknown — a theme removed
 * in a later version must not leave someone with a blank board.
 */
export const useBoardTheme = create<BoardThemeState>((set) => ({
  theme: DEFAULT_THEME,
  hydrate: async () => {
    // Degrades silently on a client without expo-sqlite, as every other stored
    // study setting does: getSetting resolves null and the default stands.
    const id = await getSetting(SETTING_KEY).catch(() => null)
    if (id) set({ theme: themeById(id) })
  },
  setTheme: (id) => {
    set({ theme: themeById(id) })
    void setSetting(SETTING_KEY, id)
  },
}))
