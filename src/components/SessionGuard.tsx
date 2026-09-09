import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/stores/authStore';
import { forgetAccount, refreshSession } from '@/api/auth';
import { setUnauthorizedHandler } from '@/api/client';
import { getTokenExpiryMs } from '@/api/jwt';
import { C, F } from '@/theme';

// How long before expiry we start warning the user (and show a live countdown).
const WARN_MS = 2 * 60 * 1000;

function formatCountdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Keeps the session ALIVE first, and only gives up when it can't.
//
//   • Refreshes the token whenever the app opens or returns to the foreground,
//     so a phone in regular use never reaches its expiry at all.
//   • Refreshes again as soon as the token enters its final minutes — which is
//     what stops a session dying mid-game, when the player is right there and
//     doing nothing that would otherwise touch the session.
//   • Only when a refresh actually FAILS does it warn and then sign out.
//   • Signs out immediately if any API call 401s (token revoked server-side).
//
// Rendered once, above the navigator, only while signed in. Signing out clears
// the token, which makes the root layout route back to /login.
export function SessionGuard() {
  const token = useAuth((s) => s.token);
  const insets = useSafeAreaInsets();
  const [msLeft, setMsLeft] = useState<number | null>(null); // non-null ⇒ show banner
  const loggingOut = useRef(false);

  const forceLogout = useCallback((expired: boolean) => {
    if (loggingOut.current) return; // don't fire twice (timer + 401 race)
    loggingOut.current = true;
    setMsLeft(null);
    // A full forget, not a lock: the token this device is holding is the thing
    // that expired, so there is nothing left for a PIN to release.
    forgetAccount().catch(() => {});
    if (expired) {
      Alert.alert('Session expired', 'You have been signed out. Please log in again.');
    }
  }, []);

  // A 401 from any authenticated request means the token is already dead.
  useEffect(() => {
    setUnauthorizedHandler(() => forceLogout(true));
    return () => setUnauthorizedHandler(null);
  }, [forceLogout]);

  // One refresh in flight at a time. Without this the ticker below would fire a
  // fresh request every second for the whole warning window.
  const refreshing = useRef(false);
  const tryRefresh = useCallback(async (): Promise<boolean> => {
    if (refreshing.current) return true; // one is already on its way
    refreshing.current = true;
    try {
      return await refreshSession();
    } finally {
      refreshing.current = false;
    }
  }, []);

  // Opening the app is the cue to restart the clock, so a session only ever
  // dies if the app went untouched for the token's whole lifetime.
  useEffect(() => {
    if (!token) return;
    void tryRefresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void tryRefresh();
    });
    return () => sub.remove();
    // Deliberately keyed on WHETHER there is a token, not on its value: keying
    // on the value would re-run this on every successful refresh, which is a
    // loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!token, tryRefresh]);

  // Track time-to-expiry off the token itself.
  useEffect(() => {
    loggingOut.current = false; // a fresh token re-arms logout
    if (!token) {
      setMsLeft(null);
      return;
    }
    const expiry = getTokenExpiryMs(token);
    if (expiry == null) {
      setMsLeft(null);
      return;
    }

    const evaluate = () => {
      const remaining = expiry - Date.now();
      if (remaining <= 0) {
        // Last chance before signing out: the token may be expired while the
        // SESSION is still perfectly good (the app sat in the background). Only
        // a refusal from the server means it is really over.
        void tryRefresh().then((ok) => {
          if (!ok) forceLogout(true);
        });
        return;
      }
      // Inside the warning window, try to renew rather than just count down at
      // them. Succeeding replaces the token, this effect re-runs on the new one
      // and the banner never appears.
      if (remaining <= WARN_MS) void tryRefresh();
      setMsLeft(remaining <= WARN_MS ? remaining : null);
    };

    evaluate();
    const ticker = setInterval(evaluate, 1000);
    // Re-evaluate immediately on foreground: background timers are unreliable,
    // so an expiry that passed while backgrounded is caught the instant we return.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') evaluate();
    });

    return () => {
      clearInterval(ticker);
      sub.remove();
    };
  }, [token, forceLogout, tryRefresh]);

  if (!token || msLeft == null) return null;

  return (
    <View style={[s.wrap, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
      <View style={s.banner}>
        <Ionicons name="time-outline" size={20} color={C.accent} />
        <View style={s.textWrap}>
          <Text style={s.title}>Session expiring soon</Text>
          <Text style={s.subtitle}>
            You&apos;ll be signed out in {formatCountdown(msLeft)}.
          </Text>
        </View>
        <Pressable style={s.btn} onPress={() => forceLogout(false)} hitSlop={8}>
          <Text style={s.btnText}>Log out</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    alignItems: 'center',
    zIndex: 1000,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    maxWidth: 520,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.accent,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    // Subtle lift so it reads as an overlay above the screen content.
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  textWrap: { flex: 1 },
  title: {
    fontFamily: F.bold,
    fontSize: 14,
    color: C.text,
  },
  subtitle: {
    fontFamily: F.regular,
    fontSize: 12.5,
    color: C.subtext,
  },
  btn: {
    backgroundColor: C.accent,
    borderRadius: 8,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  btnText: {
    fontFamily: F.bold,
    fontSize: 13,
    color: '#1C1C1E',
  },
});
