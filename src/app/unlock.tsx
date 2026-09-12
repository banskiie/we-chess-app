import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { logout, refreshSession } from '@/api/auth';
import { getRememberedUser, verifyPin, PIN_LENGTH } from '@/auth/pin';
import { useAuth } from '@/stores/authStore';
import { usePendingPgn } from '@/study/pendingPgn';
import { ScreenBackground } from '@/components/ScreenBackground';
import { C, F } from '@/theme';
import { useT } from '@/i18n';

// Enough to stop idle guessing at a keypad, few enough that a fat-fingered
// entry doesn't lock you out of your own phone. Past this, the password.
const MAX_ATTEMPTS = 5;

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

/**
 * The quick way back in.
 *
 * Shown on launch whenever this device is holding a session and a PIN guards
 * it — which, once a PIN is set, is every launch after the first. Getting it
 * right releases the token already on the device: no network, no password, no
 * waiting.
 */
export default function Unlock() {
  const t = useT();
  const [pin, setPin] = useState('');
  const [attempts, setAttempts] = useState(0);
  const [shake, setShake] = useState(false);
  const [who, setWho] = useState<string | null>(null);

  // Who this device remembers, so the screen greets them rather than asking a
  // stranger for a number.
  useEffect(() => {
    void getRememberedUser().then(setWho);
  }, []);

  // Check as soon as the last digit lands, rather than making someone press a
  // confirm button they would press every single time.
  useEffect(() => {
    if (pin.length < PIN_LENGTH) return;
    let cancelled = false;
    verifyPin(pin).then((good) => {
      if (cancelled) return;
      if (good) {
        useAuth.getState().unlock();
        // Coming back in is exactly the moment to restart the clock. Not
        // awaited: the session is already valid, so this only extends it, and
        // making someone watch a spinner for that would be absurd.
        void refreshSession();
        // A .pgn opened from outside is waiting: let ITS handler choose where
        // to go, which is the study board with that file open.
        //
        // Opening a file when We Chess was not running starts it fresh, and a
        // fresh start with a PIN arrives here. Replacing to /welcome as well
        // raced the file handler's own navigation: the board only won because
        // importing the file happened to take a moment longer, so at best
        // there was a flash of the welcome screen, and it was luck.
        if (usePendingPgn.getState().pending) return;
        // Otherwise go where the root layout sends every signed-in launch. This
        // used to replace('/'), which mounted the tabs navigator (and its
        // Stockfish provider) for one frame before the layout's routing effect
        // replaced it with /welcome anyway.
        router.replace('/welcome');
        return;
      }
      const next = attempts + 1;
      setAttempts(next);
      setPin('');
      setShake(true);
      setTimeout(() => setShake(false), 400);
      if (next >= MAX_ATTEMPTS) void usePasswordInstead(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  // The PIN releases a session this device is holding, so giving up on the PIN
  // has to give up the session too — otherwise "use my password" would land on
  // a home screen the stored token had already let us into.
  async function usePasswordInstead(tooManyTries: boolean) {
    await logout().catch(() => {});
    if (tooManyTries) {
      Alert.alert(t('unlock.tooManyTitle'), t('unlock.tooManyBody'));
    }
    router.replace('/login');
  }

  const press = (k: string) => {
    if (k === 'del') return setPin((p) => p.slice(0, -1));
    if (!k) return;
    setPin((p) => (p.length >= PIN_LENGTH ? p : p + k));
  };

  return (
    <ScreenBackground>
      <SafeAreaView style={s.container} edges={['top', 'bottom']}>
        <View style={s.top}>
          <View style={s.badge}>
            <Ionicons name="lock-open-outline" size={24} color={C.accent} />
          </View>
          <Text style={s.title}>{who ? t('unlock.welcomeBack', { name: who }) : t('unlock.enterPin')}</Text>
          <Text style={s.sub}>
            {attempts > 0
              ? MAX_ATTEMPTS - attempts === 1
                ? t('unlock.wrongOne')
                : t('unlock.wrong', { left: MAX_ATTEMPTS - attempts })
              : t('unlock.subtitle', { count: PIN_LENGTH })}
          </Text>

          <View style={[s.dots, shake && s.dotsWrong]}>
            {Array.from({ length: PIN_LENGTH }).map((_, i) => (
              <View
                key={i}
                style={[s.dot, i < pin.length && s.dotFilled, shake && s.dotWrong]}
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

        <Pressable style={s.escape} onPress={() => usePasswordInstead(false)}>
          <Text style={s.escapeText}>
            {who ? t('unlock.notYou', { name: who }) : t('unlock.usePassword')}
          </Text>
        </Pressable>
      </SafeAreaView>
    </ScreenBackground>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, justifyContent: 'space-between' },
  top: { alignItems: 'center', paddingTop: 48, paddingHorizontal: 28 },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.accentMuted,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 20,
    color: C.text,
    marginTop: 16,
    textAlign: 'center',
  },
  sub: { fontFamily: F.regular, fontSize: 13.5, color: C.subtext, marginTop: 6 },

  dots: { flexDirection: 'row', gap: 16, marginTop: 28 },
  dotsWrong: { opacity: 0.9 },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: C.handle,
  },
  dotFilled: { backgroundColor: C.accent, borderColor: C.accent },
  dotWrong: { borderColor: C.danger },

  pad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignSelf: 'center',
    width: 300,
    marginTop: 12,
  },
  // 92 + 4 + 4 keeps three keys to a 300-wide row now that each one carries a
  // visible card rather than being a transparent hit area.
  key: {
    width: 92,
    height: 66,
    marginHorizontal: 4,
    marginVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.border,
  },
  keyBlank: { opacity: 0 },
  keyPressed: { backgroundColor: C.accentMuted, borderColor: C.accent },
  keyText: { fontFamily: F.semiBold, fontSize: 26, color: C.text },

  escape: { alignSelf: 'center', padding: 18 },
  escapeText: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext },
});
