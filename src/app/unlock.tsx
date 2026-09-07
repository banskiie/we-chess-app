import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { logout } from '@/api/auth';
import { clearPin, verifyPin, PIN_MAX_LENGTH } from '@/auth/pin';
import { markUnlocked } from '@/stores/authStore';
import { C, F } from '@/theme';

// Enough to stop idle guessing at a keypad, few enough that a fat-fingered
// entry doesn't lock you out of your own phone. Past this, the password.
const MAX_ATTEMPTS = 5;

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

/**
 * The quick way back in.
 *
 * Shown on launch when a session is already stored and a PIN guards it, in
 * place of the login form. Getting it right releases the token that is already
 * on the device — no network, no password, no waiting.
 */
export default function Unlock() {
  const [pin, setPin] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [shake, setShake] = useState(false);

  // Check as soon as the last digit lands, rather than making someone press a
  // confirm button they would press every single time.
  useEffect(() => {
    if (pin.length < 4) return;
    let cancelled = false;
    verifyPin(pin).then((good) => {
      if (cancelled) return;
      if (good) {
        markUnlocked();
        router.replace('/');
        return;
      }
      const next = attempts + 1;
      setAttempts(next);
      setPin('');
      setShake(true);
      setTimeout(() => setShake(false), 400);
      if (next >= MAX_ATTEMPTS) void fallBackToPassword(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  // The PIN is a convenience over a session, so giving up on it drops the
  // session too — otherwise "use my password" would land on a home screen the
  // stored token had already let us into.
  async function fallBackToPassword(tooManyTries: boolean) {
    await clearPin().catch(() => {});
    await logout().catch(() => {});
    if (tooManyTries) {
      Alert.alert('Too many attempts', 'Sign in with your password to set a new PIN.');
    }
    router.replace('/login');
  }

  const press = (k: string) => {
    if (k === 'del') return setPin((p) => p.slice(0, -1));
    if (!k) return;
    setPin((p) => (p.length >= PIN_MAX_LENGTH ? p : p + k));
  };

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <View style={s.top}>
        <View style={s.badge}>
          <Ionicons name="lock-open-outline" size={24} color={C.accent} />
        </View>
        <Text style={s.title}>Enter your PIN</Text>
        <Text style={s.sub}>
          {attempts > 0
            ? `Not quite — ${MAX_ATTEMPTS - attempts} ${
                MAX_ATTEMPTS - attempts === 1 ? 'try' : 'tries'
              } left`
            : 'Unlock We Chess without your password'}
        </Text>

        <View style={[s.dots, shake && s.dotsWrong]}>
          {Array.from({ length: PIN_MAX_LENGTH }).map((_, i) => (
            <View
              key={i}
              style={[
                s.dot,
                i < pin.length && s.dotFilled,
                shake && s.dotWrong,
                // Past the minimum the remaining slots are optional, so they
                // stay faint rather than implying six digits are required.
                i >= 4 && i >= pin.length && s.dotOptional,
              ]}
            />
          ))}
        </View>
      </View>

      <View style={s.pad}>
        {KEYS.map((k, i) => (
          <Pressable
            key={i}
            style={({ pressed }) => [s.key, !k && s.keyBlank, pressed && !!k && s.keyPressed]}
            disabled={!k}
            onPress={() => press(k)}
          >
            {k === 'del' ? (
              <Ionicons name="backspace-outline" size={22} color={C.text} />
            ) : (
              <Text style={s.keyText}>{k}</Text>
            )}
          </Pressable>
        ))}
      </View>

      <Pressable style={s.escape} onPress={() => fallBackToPassword(false)}>
        <Text style={s.escapeText}>Use my password instead</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, justifyContent: 'space-between' },
  top: { alignItems: 'center', paddingTop: 48 },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.accentMuted,
  },
  title: { fontFamily: F.bold, fontSize: 20, color: C.text, marginTop: 16 },
  sub: { fontFamily: F.regular, fontSize: 13.5, color: C.subtext, marginTop: 6 },

  dots: { flexDirection: 'row', gap: 14, marginTop: 28 },
  dotsWrong: { opacity: 0.9 },
  dot: {
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: C.handle,
  },
  dotFilled: { backgroundColor: C.accent, borderColor: C.accent },
  dotOptional: { opacity: 0.35 },
  dotWrong: { borderColor: C.danger },

  pad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignSelf: 'center',
    width: 300,
    marginTop: 12,
  },
  key: {
    width: 100,
    height: 74,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyBlank: { opacity: 0 },
  keyPressed: { backgroundColor: C.card, borderRadius: 40 },
  keyText: { fontFamily: F.semiBold, fontSize: 26, color: C.text },

  escape: { alignSelf: 'center', padding: 18 },
  escapeText: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext },
});
