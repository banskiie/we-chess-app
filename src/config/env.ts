// Central runtime config. EXPO_PUBLIC_* vars are inlined by Expo at build time.
export const ENV = {
  API_URL: process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8000",
  // The public spectator site, used to build shareable "watch this game" links.
  // Separate from API_URL: the API and the website are different hosts in
  // production (api.we-chess.com vs we-chess.com).
  WEB_URL: process.env.EXPO_PUBLIC_WEB_URL ?? "https://we-chess.com",
}

/** Public link a spectator can open to follow a live game. */
export function watchUrl(gameId: string): string {
  return `${ENV.WEB_URL.replace(/\/+$/, "")}/watch/${gameId}`
}
