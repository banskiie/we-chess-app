import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';

import { markPinPromptSeen, setPin, PIN_MIN_LENGTH, PIN_MAX_LENGTH } from '@/auth/pin';
import { markUnlocked } from '@/stores/authStore';
import { C, F } from '@/theme';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

/**
 * Offer a PIN to an account that has none.
 *
 * Shown once — after signing in, or on the first launch of a session that
 * predates the feature — and never again once answered either way. An account
 * created before quick unlock existed would otherwise never hear about it,
 * since the only other way in is a settings screen nobody has a reason to open.
 *
 * Two stages, entry then confirmation, because a PIN typed once and stored is a
 * PIN you can be locked out by. Getting the second one wrong restarts the first.
 */
export default function SetPin() {
  const [pin, setPinValue] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const target = confirming == null ? PIN_MIN_LENGTH : confirming.length;

  // Advance as soon as the entry is long enough to be one, rather than adding a
  // confirm button that would be pressed every single time.
  useEffect(() => {
    if (confirming == null) return;
    if (pin.length < confirming.length) return;
    if (pin === confirming) {
      setSaving(true);
      void (async () => {
        await setPin(pin);
        await markPinPromptSeen();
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

  async function skip() {
    await markPinPromptSeen();
    markUnlocked();
    router.replace('/welcome');
  }

  function next() {
    if (pin.length < PIN_MIN_LENGTH) return;
    setConfirming(pin);
    setPinValue('');
    setError('');
  }

  const press = (k: string) => {
    if (saving) return;
    if (k === 'del') return setPinValue((p) => p.slice(0, -1));
    if (!k) return;
    setError('');
    setPinValue((p) => (p.length >= PIN_MAX_LENGTH ? p : p + k));
  };

  return (
    <SafeAreaView style={s.container} edges={['top', 'bottom']}>
      <View style={s.top}>
        <View style={s.badge}>
          <Ionicons name="keypad-outline" size={24} color={C.accent} />
        </View>
        <Text style={s.title}>
          {confirming == null ? 'Set a quick-unlock PIN' : 'Enter it once more'}
        </Text>
        <Text style={s.sub}>
          {error ||
            (confirming == null
              ? `${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} digits, instead of your password`
              : 'Just to be sure you will remember it')}
        </Text>

        <View style={s.dots}>
          {Array.from({ length: PIN_MAX_LENGTH }).map((_, i) => (
            <View
              key={i}
              style={[
                s.dot,
                i < pin.length && s.dotFilled,
                !!error && s.dotWrong,
                // Past the minimum the remaining slots are optional, so they
                // stay faint rather than implying six digits are required.
                i >= target && i >= pin.length && s.dotOptional,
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

      <View style={s.actions}>
        {/* Only in the first stage: the second one submits itself the moment
            the confirmation is long enough to compare. */}
        {confirming == null ? (
          <Pressable
            style={[s.primary, pin.length < PIN_MIN_LENGTH && s.primaryOff]}
            disabled={pin.length < PIN_MIN_LENGTH}
            onPress={next}
          >
            <Text style={s.primaryText}>Continue</Text>
          </Pressable>
        ) : null}
        <Pressable style={s.escape} onPress={skip} disabled={saving}>
          <Text style={s.escapeText}>Not now</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, justifyContent: 'space-between' },
  top: { alignItems: 'center', paddingTop: 40, paddingHorizontal: 28 },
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

  dots: { flexDirection: 'row', gap: 14, marginTop: 26 },
  dot: { width: 13, height: 13, borderRadius: 7, borderWidth: 1.5, borderColor: C.handle },
  dotFilled: { backgroundColor: C.accent, borderColor: C.accent },
  dotOptional: { opacity: 0.35 },
  dotWrong: { borderColor: C.danger },

  pad: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'center', width: 300, marginTop: 8 },
  key: { width: 100, height: 68, alignItems: 'center', justifyContent: 'center' },
  keyBlank: { opacity: 0 },
  keyPressed: { backgroundColor: C.card, borderRadius: 40 },
  keyText: { fontFamily: F.semiBold, fontSize: 26, color: C.text },

  actions: { paddingHorizontal: 28, paddingBottom: 8 },
  primary: {
    backgroundColor: C.accent,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryOff: { opacity: 0.35 },
  primaryText: { fontFamily: F.bold, fontSize: 16, color: C.bg },
  escape: { alignSelf: 'center', padding: 16 },
  escapeText: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext },
});
