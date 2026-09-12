import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import CopyrightFooter from '@/components/CopyrightFooter';
import { ScreenBackground } from '@/components/ScreenBackground';
import { KeyboardAvoid } from '@/components/KeyboardAvoid';
import PasswordInput from '@/components/PasswordInput';
import { C, F } from '@/theme';
import { useT } from '@/i18n';

import { register } from '@/api/auth';
import { PRIVACY_URL, TERMS_URL } from '@/config/env';
import { setPin, isValidPin, PIN_LENGTH } from '@/auth/pin';

export default function Register() {
  const t = useT();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPinValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Chains the "next" key through the four fields.
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  const pinRef = useRef<TextInput>(null);

  const ready = !!username.trim() && !!email.trim() && !!password && isValidPin(pin);

  async function handleRegister() {
    if (!ready || loading) return;
    setError('');
    setLoading(true);
    try {
      await register(username.trim(), email.trim(), password);
      // Saved right after the account exists, because the PIN is stored per
      // account and register() is what establishes which one. Asked for HERE
      // rather than on a screen of its own after signing in: a mandatory step
      // between the login form and the app was the awkward part, and a new
      // account is the one moment where requiring it costs nothing — the user
      // is already filling in a form.
      //
      // A failure here is not fatal. The account is real and signed in, so
      // rather than strand them on this page we let them through; Settings →
      // Account can set the PIN afterwards.
      await setPin(pin).catch(() => false);
      // No navigation: the root layout routes off the new token.
    } catch (e: any) {
      setError(e.message ?? t('auth.registrationFailed'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <ScreenBackground>
      <SafeAreaView style={styles.safe}>
        {/* Lifts the form above the keyboard on both platforms — Android no
            longer resizes an edge-to-edge window for it (see KeyboardAvoid). */}
        <KeyboardAvoid style={styles.flex}>
          {/* flexGrow + centered content keeps the form vertically centered when
              there's room, and lets it scroll once the keyboard eats the space —
              with three fields this page runs out of room first.
              keyboardShouldPersistTaps="handled" means tapping Register while the
              keyboard is open submits on the FIRST tap instead of just dismissing. */}
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.form}>
              <TextInput
                style={styles.input}
                placeholder={t('auth.username')}
                placeholderTextColor={C.placeholder}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                textContentType="username"
                returnKeyType="next"
                // Keep the keyboard up while moving between fields.
                submitBehavior="submit"
                onSubmitEditing={() => emailRef.current?.focus()}
                value={username}
                onChangeText={setUsername}
              />
              <TextInput
                ref={emailRef}
                style={styles.input}
                placeholder={t('auth.email')}
                placeholderTextColor={C.placeholder}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => passwordRef.current?.focus()}
                value={email}
                onChangeText={setEmail}
              />
              <PasswordInput
                ref={passwordRef}
                style={styles.input}
                placeholder={t('auth.passwordHint')}
                autoComplete="new-password"
                textContentType="newPassword"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => pinRef.current?.focus()}
                value={password}
                onChangeText={setPassword}
              />

              {/* Required, and asked for here so it is never a screen standing
                  between signing in and the app. Digits only, and the field
                  simply will not accept a fifth. */}
              <TextInput
                ref={pinRef}
                style={styles.input}
                placeholder={t('auth.pinField', { count: PIN_LENGTH })}
                placeholderTextColor={C.placeholder}
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={PIN_LENGTH}
                secureTextEntry
                autoComplete="off"
                returnKeyType="done"
                onSubmitEditing={handleRegister}
                value={pin}
                onChangeText={(t) => setPinValue(t.replace(/[^0-9]/g, ''))}
              />
              <Text style={styles.hint}>
                This is how you reopen We Chess Live without typing your password.
              </Text>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable
                style={[styles.button, !ready && styles.buttonOff]}
                onPress={handleRegister}
                disabled={loading || !ready}
              >
                {loading ? (
                  <ActivityIndicator color="#1C1C1E" />
                ) : (
                  <Text style={styles.buttonText}>{t('auth.register')}</Text>
                )}
              </Pressable>

              {/* Consent shown at the moment of agreeing, not buried in Settings.
                  Both stores expect the rules to be findable, and a sign-up form is
                  where someone is actually deciding. */}
              <Text style={styles.consent}>
                {t('auth.agreeToTerms')}
              </Text>
              <View style={styles.legalRow}>
                <Pressable onPress={() => Linking.openURL(TERMS_URL)} hitSlop={8}>
                  <Text style={styles.legalLink}>{t('settings.terms')}</Text>
                </Pressable>
                <Text style={styles.consent}>·</Text>
                <Pressable onPress={() => Linking.openURL(PRIVACY_URL)} hitSlop={8}>
                  <Text style={styles.legalLink}>{t('settings.privacyPolicy')}</Text>
                </Pressable>
              </View>

              <Pressable onPress={() => router.back()}>
                <Text style={styles.link}>{t('auth.haveAccount')}</Text>
              </Pressable>
            </View>
          </ScrollView>

          <CopyrightFooter />
        </KeyboardAvoid>
      </SafeAreaView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingVertical: 32,
  },
  form: { gap: 12 },
  input: {
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    fontFamily: F.regular,
    backgroundColor: C.inputBg,
    color: C.text,
  },
  error: { color: C.danger, textAlign: 'center', fontSize: 14 },
  button: {
    backgroundColor: C.accent,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonOff: { opacity: 0.45 },
  buttonText: { fontFamily: F.bold, color: '#1C1C1E', fontSize: 18 },
  hint: {
    fontFamily: F.regular,
    fontSize: 12.5,
    color: C.subtext,
    marginTop: -4,
    paddingHorizontal: 2,
  },
  consent: {
    fontFamily: F.regular,
    fontSize: 12,
    color: C.subtext,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 17,
  },
  legalRow: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 2 },
  legalLink: { fontFamily: F.semiBold, fontSize: 12, color: C.accent, paddingVertical: 4 },
  link: { textAlign: 'center', color: C.accent, marginTop: 8, fontSize: 15 },
});
