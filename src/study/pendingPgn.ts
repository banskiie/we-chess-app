import { create } from "zustand"

/**
 * Whether a .pgn the phone handed us is still waiting to be opened.
 *
 * This exists to settle a race, not to hold data. Two things navigate on
 * launch: the root layout, which sends every signed-in user to /welcome, and
 * the incoming-file handler, which sends them to the study board with the file
 * open. Both fire off the same session becoming ready, and whichever resolved
 * last won — so tapping a .pgn in a file manager landed on /welcome about as
 * often as it landed on the board.
 *
 * Marking the file as pending BEFORE the session resolves lets the layout stand
 * down: a file the user explicitly asked this app to open is a stronger signal
 * about where they want to be than the default landing screen.
 */
type PendingPgn = {
  pending: boolean
  /** A file has arrived and has not been routed to yet. */
  mark: () => void
  /** Routed to, or given up on. Either way the layout stops standing down. */
  clear: () => void
}

export const usePendingPgn = create<PendingPgn>((set) => ({
  pending: false,
  mark: () => set({ pending: true }),
  clear: () => set({ pending: false }),
}))
