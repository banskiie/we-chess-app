import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/stores/authStore';
import { forgetAccount, refreshSession } from '@/api/auth';
import { setUnauthorizedHandler } from '@/api/client';

// How often the token is renewed while the app is actually in front of someone.
//
// The token itself lasts 90 days, so this is not close to necessary — it is the
// belt to that braces. It exists so the guarantee is structural rather than
// arithmetic: while the app is open, the session is being renewed, so it cannot
// run out DURING a game no matter how long the game runs.
const RENEW_EVERY_MS = 30 * 60 * 1000;

/**
 * Keeps the session alive. It does not police it.
 *
 * This replaced a guard that watched the token's `exp`, showed a countdown
 * banner in the final minutes and signed the user out the moment it passed.
 * That was the wrong shape: a session ending mid-game ends the GAME, and a
 * countdown does not make that better — it just tells you it is coming. The
 * expiry logic is gone entirely; nothing here reads `exp`.
 *
 * What replaces it is renewal at every moment the app is being used:
 *
 *   • when the app opens,
 *   • when it returns to the foreground,
 *   • on a slow timer while it stays in the foreground,
 *   • and after a PIN unlock (see unlock.tsx, which calls refreshSession too).
 *
 * A session therefore only dies if the app went untouched for the token's whole
 * 90-day lifetime. Being offline does not end it either: a refresh that fails
 * for any reason short of the server REFUSING is simply ignored and retried.
 *
 * The one thing that still signs you out is the server saying no — a token that
 * has been revoked, or an account that no longer exists. Even then it tries a
 * refresh first, so a single unlucky 401 cannot take a live session down.
 *
 * Renders nothing.
 */
export function SessionKeeper() {
  const token = useAuth((s) => s.token);
  // Whether we currently hold a session at all. Deliberately a boolean rather
  // than the token itself: every successful renewal changes the token, and
  // depending on the value would restart the effects below on each one.
  const signedIn = !!token;

  const refreshing = useRef(false);
  const renew = useCallback(async (): Promise<boolean> => {
    if (refreshing.current) return true; // one is already in flight
    refreshing.current = true;
    try {
      return await refreshSession();
    } finally {
      refreshing.current = false;
    }
  }, []);

  // Open, foreground, and a slow tick in between.
  useEffect(() => {
    if (!signedIn) return;

    void renew();
    const ticker = setInterval(() => void renew(), RENEW_EVERY_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void renew();
    });

    return () => {
      clearInterval(ticker);
      sub.remove();
    };
  }, [signedIn, renew]);

  // The server refusing is the only thing that ends a session now. Try to renew
  // once before believing it: a 401 can be a token that merely aged out, which
  // is recoverable, and tearing the session down for that is exactly the
  // mid-game death this component exists to prevent.
  useEffect(() => {
    setUnauthorizedHandler(async () => {
      if (await renew()) return; // recovered — the session lives
      await forgetAccount().catch(() => {});
    });
    return () => setUnauthorizedHandler(null);
  }, [renew]);

  return null;
}
