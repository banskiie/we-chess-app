// Minimal, dependency-free JWT payload reader — we only need the `exp` claim to
// know when the access token dies (the server signs it with a 2h lifetime).
// We never trust this for security (the server always re-verifies); it's purely
// so the client can warn the user and log out cleanly before requests fail.

function decodeBase64Url(input: string): string {
  // JWT uses base64url (`-`/`_`, no padding) — normalise to plain base64 first.
  let b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  // Hermes (RN 0.85) provides global atob/btoa.
  return globalThis.atob(b64);
}

// Returns the token's expiry as epoch milliseconds, or null if it can't be read
// (malformed token, no `exp`). Callers treat null as "unknown — don't schedule".
export function getTokenExpiryMs(token: string | null | undefined): number | null {
  if (!token) return null;
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const { exp } = JSON.parse(decodeBase64Url(payload));
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}
