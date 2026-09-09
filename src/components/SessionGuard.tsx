import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/stores/authStore';
import { forgetAccount } from '@/api/auth';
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

// Watches the current access token's `exp` and:
//   • shows a warning banner (with a live countdown) in the final 2 minutes,
//   • auto-logs-out the moment it expires,
//   • re-checks on app foreground (JS timers are throttled in the background),
//   • logs out immediately if any API call 401s (token revoked server-side).
// Rendered once, above the navigator, only while signed in. Logging out clears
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
        forceLogout(true);
        return;
      }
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
  }, [token, forceLogout]);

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
