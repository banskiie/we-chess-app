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

/** Public link a spectator can open to follow a live game. */
export function watchUrl(gameId: string): string {
  return `${ENV.WEB_URL.replace(/\/+$/, "")}/watch/${gameId}`
}
