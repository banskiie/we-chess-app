// Central runtime config. EXPO_PUBLIC_* vars are inlined by Expo at build time.
export const ENV = {
  API_URL: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000",
  // The public SPECTATOR site, used to build shareable "watch this game" links.
  //
  // live.we-chess.com, NOT we-chess.com — those are two different sites on the
  // same domain, and the bare host is not the one with /watch/[id] on it. A
  // share link pointing there sends whoever you sent it to the wrong place.
  WEB_URL: process.env.EXPO_PUBLIC_WEB_URL ?? "https://live.we-chess.com",
}

const site = (path: string) => `${ENV.WEB_URL.replace(/[/]+$/, "")}${path}`

/**
 * The legal pages, both of which the app stores require to be reachable.
 *
 * Apple wants the privacy policy linked from INSIDE the app, not only in the
 * store listing (guideline 5.1.1). Google wants an account-deletion page on the
 * open web, usable by someone who has already uninstalled.
 */
export const PRIVACY_URL = site("/privacy")
export const DELETE_ACCOUNT_URL = site("/delete-account")
/**
 * The terms people agree to by signing up.
 *
 * Linked from the sign-up form and from Settings. Neither store demands a
 * separate terms document for a free app with no purchases, but both expect the
 * rules to be findable when the app carries user-generated content — and a
 * username shown to opponents and spectators is exactly that. It is also where
 * the fair-play rules live, which is the part that matters for a chess app.
 */
export const TERMS_URL = site("/terms")

/** Public link a spectator can open to follow a live game. */
export function watchUrl(gameId: string): string {
  return `${ENV.WEB_URL.replace(/\/+$/, "")}/watch/${gameId}`
}
