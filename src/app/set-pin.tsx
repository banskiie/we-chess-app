import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { forgetAccount } from '@/api/auth';
import { setPin, PIN_LENGTH } from '@/auth/pin';
import { markUnlocked } from '@/stores/authStore';
import { C, F } from '@/theme';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

/**
 * Choose the PIN that will get you in from now on.
 *
 * Shown once, immediately after signing in on a device that has no PIN yet.
 * It is not optional: from here on the PIN is how this account re-enters the
 * app, so an account without one would have no way back in short of typing a
 * password every time — which is the thing this replaces. The way out is to
 * sign out entirely, which is offered below.
 *
 * Two stages, entry then confirmation, because a PIN typed once and stored is
 * a PIN you can be locked out by. Getting the second one wrong restarts the
 * first.
 */
export default function SetPin() {
  const [pin, setPinValue] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (pin.length < PIN_LENGTH) return;

    // First stage complete — hold it and ask for it again.
    if (confirming == null) {
      setConfirming(pin);
      setPinValue('');
      setError('');
      return;
    }

    if (pin === confirming) {
      setSaving(true);
      void (async () => {
        await setPin(pin);
        markUnlocked();
        router.replace('/welcome');
      })();
      return;
    }

    setError('Those did not match. Start again.');
    setConfirming(null);
    setPinValue('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, confirming]);

  // No "not now": the PIN is the way back in, so skipping it would leave the
  // account with none. Someone who does not want one can sign out instead.
  async function signOut() {
    await forgetAccount().catch(() => {});
    router.replace('/login');
  }

  const press = (k: string) => {
    if (saving) return;
    if (k === 'del') return setPinValue((p) => p.slice(0, -1));
    if (!k) return;
    setError('');
    setPinValue((p) => (p.length >= PIN_LENGTH ? p : p + k));
  };

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <View style={s.top}>
        <View style={s.badge}>
          <Ionicons name="keypad-outline" size={24} color={C.accent} />
        </View>
        <Text style={s.title}>
          {confirming == null ? 'Choose a PIN' : 'Enter it once more'}
        </Text>
        <Text style={[s.sub, !!error && s.subError]}>
          {error ||
            (confirming == null
              ? `${PIN_LENGTH} digits. This is how you get back in.`
              : 'Just to be sure you will remember it')}
        </Text>

        <View style={s.dots}>
          {Array.from({ length: PIN_LENGTH }).map((_, i) => (
            <View
              key={i}
              style={[s.dot, i < pin.length && s.dotFilled, !!error && s.dotWrong]}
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

      <Pressable style={s.escape} onPress={signOut} disabled={saving}>
        <Text style={s.escapeText}>Sign out instead</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, justifyContent: 'space-between' },
  top: { alignItems: 'center', paddingTop: 48, paddingHorizontal: 28 },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.accentMuted,
  },
  title: { fontFamily: F.bold, fontSize: 20, color: C.text, marginTop: 16, textAlign: 'center' },
  sub: {
    fontFamily: F.regular,
    fontSize: 13.5,
    color: C.subtext,
    marginTop: 6,
    textAlign: 'center',
  },
  subError: { fontFamily: F.semiBold, color: C.danger },

  dots: { flexDirection: 'row', gap: 16, marginTop: 28 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: C.handle },
  dotFilled: { backgroundColor: C.accent, borderColor: C.accent },
  dotWrong: { borderColor: C.danger },

  pad: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'center', width: 300, marginTop: 12 },
  key: { width: 100, height: 74, alignItems: 'center', justifyContent: 'center' },
  keyBlank: { opacity: 0 },
  keyPressed: { backgroundColor: C.card, borderRadius: 40 },
  keyText: { fontFamily: F.semiBold, fontSize: 26, color: C.text },

  escape: { alignSelf: 'center', padding: 18 },
  escapeText: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext },
});
