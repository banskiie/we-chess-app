import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/stores/authStore';
import { hasPin } from '@/auth/pin';

/**
 * Re-locks the app whenever it leaves the foreground.
 *
 * The PIN used to guard only a cold launch, so an app left running in the
 * background reopened straight into the account — on a phone that had been put
 * down, handed over or lost in between. Now leaving the app puts the gate back
 * up, and coming back asks for the four digits, which is what a lock is
 * normally understood to mean.
 *
 * Renders nothing. Kept separate from SessionKeeper deliberately: that one
 * keeps the session ALIVE and this one keeps it SHUT, and merging them would
 * put two opposite jobs behind one AppState listener.
 */
export function AppLock() {
  const token = useAuth((s) => s.token);
  const signedIn = !!token;

  useEffect(() => {
    if (!signedIn) return;

    const sub = AppState.addEventListener('change', (next) => {
      // 'background' only. Android reports 'inactive' for transient
      // interruptions that are not really leaving (a permission dialog, the
      // notification shade), and iOS passes through 'inactive' on the way to
      // 'background' — locking on those would throw the keypad up while the
      // user was still looking at the app.
      if (next !== 'background') return;
      // Only a PIN can reopen the gate, so locking an account that has none
      // would strand it on a keypad it can never satisfy — the only way out
      // would be the escape hatch, which signs you out. Accounts created since
      // registration started requiring a PIN always have one; this guard is for
      // the ones that predate it.
      void hasPin().then((pinned) => {
        if (pinned) useAuth.getState().lock();
      });
    });

    return () => sub.remove();
  }, [signedIn]);

  return null;
}
