import { create } from "zustand"

/**
 * The .pgn the phone has handed us and we have not opened yet.
 *
 * Two things read this. The root layout and the unlock screen stand down while a
 * file is waiting, so they do not race its navigation onto the study board. And
 * useIncomingPgn imports it, once there is a signed-in, unlocked session to
 * import it into.
 *
 * It holds the URL itself — not just a flag — because the thing that RECEIVES a
 * file (+native-intent, outside React) is not the thing that OPENS it (a hook,
 * inside it, which has to wait for the session). Something has to carry the file
 * between the two.
 */
type PendingPgn = {
  /** The file waiting to be opened, as the OS gave it to us. */
  url: string | null
  /** Whether a file is waiting. Derived, kept so readers need not know the URL. */
  pending: boolean
  /** A file arrived. Replaces any earlier one still waiting — the newest wins. */
  receive: (url: string) => void
  /** Opened, or given up on. Either way nothing is waiting any more. */
  clear: () => void
}

export const usePendingPgn = create<PendingPgn>((set) => ({
  url: null,
  pending: false,
  receive: (url) => set({ url, pending: true }),
  clear: () => set({ url: null, pending: false }),
}))

/** Whether this is a file the phone is asking us to open, rather than a link. */
export function isFileUrl(url: string | null | undefined): boolean {
  return !!url && /^(content|file):\/\//i.test(url)
}
