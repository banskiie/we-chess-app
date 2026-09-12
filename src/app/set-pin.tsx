import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { logout } from '@/api/auth';
import { setPin, PIN_LENGTH } from '@/auth/pin';
import { useAuth } from '@/stores/authStore';
import { ScreenBackground } from '@/components/ScreenBackground';
import { C, F } from '@/theme';
import { useT } from '@/i18n';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

/**
 * Choose the PIN that will open the app from now on.
 *
 * Reached only by an account that has none — which, since registration started
 * asking for one on the sign-up form, means an account created before that,
 * signing in with a password. Everyone else goes straight from the password to
 * the app.
 *
 * It is not optional, because the PIN is what re-opens the app after it has
 * been closed or backgrounded. An account without one would have no gate at
 * all, so the way out here is to sign out rather than to skip.
 *
 * One entry, no confirmation step. Re-typing is the usual guard against storing
 * a typo you then get locked out by, but it does not apply: forgetting this PIN
 * costs a password sign-in, not the account, and the screen that asks for it
 * offers exactly that as its way out.
 */
export default function SetPin() {
  const t = useT();
  const [pin, setPinValue] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Saved the moment the last digit lands — no confirm button to press.
  useEffect(() => {
    if (pin.length < PIN_LENGTH || saving) return;
    setSaving(true);
    void (async () => {
      const saved = await setPin(pin);
      if (!saved) {
        // No account to attach it to. Rather than claim success and ask again
        // on the next launch, say so and send them back through sign-in, which
        // is what establishes the account a PIN belongs to.
        setSaving(false);
        setPinValue('');
        setError(t('setPin.failed'));
        return;
      }
      // Clears the router's `needsPin` branch. No navigation of our own: the
      // root layout is the single authority on where a signed-in user goes, and
      // navigating from here as well is what used to race it.
      useAuth.getState().pinCreated();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  async function signOut() {
    await logout().catch(() => {});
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
    <ScreenBackground>
      <SafeAreaView style={s.container} edges={['top', 'bottom']}>
        <View style={s.top}>
          <View style={s.badge}>
            <Ionicons name="keypad-outline" size={24} color={C.accent} />
          </View>
          <Text style={s.title}>{t('setPin.title')}</Text>
          <Text style={[s.sub, !!error && s.subError]}>
            {error || t('setPin.subtitle', { count: PIN_LENGTH })}
          </Text>

          <View style={s.dots}>
            {Array.from({ length: PIN_LENGTH }).map((_, i) => (
              <View key={i} style={[s.dot, i < pin.length && s.dotFilled, !!error && s.dotWrong]} />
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
          <Text style={s.escapeText}>{t('setPin.signOutInstead')}</Text>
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
