import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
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
import { KeyboardAvoid } from '@/components/KeyboardAvoid';
import { ScreenBackground } from '@/components/ScreenBackground';
import PasswordInput from '@/components/PasswordInput';
import { C, F } from '@/theme';
import { languageOf, useLanguage, useT } from '@/i18n';
import { LanguageSheet } from '@/components/LanguageSheet';
import Ionicons from '@expo/vector-icons/Ionicons';

import { login } from '@/api/auth';

export default function Login() {
  const t = useT();
  const language = useLanguage((s) => s.language);
  const [languageOpen, setLanguageOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Lets the username field's "next" key jump straight to the password.
  const passwordRef = useRef<TextInput>(null);

  async function handleLogin() {
    // `loading` guards a second submit: the button is disabled while it spins,
    // but the password field's onSubmitEditing ("done" on the keyboard) is not,
    // so a stray return-key during the request would fire login() twice.
    if (loading || !username.trim() || !password) return;
    setError('');
    setLoading(true);
    try {
      await login(username.trim(), password);
      // Deliberately no navigation here. Setting the token wakes the root
      // layout's routing effect, which is the one authority on where a signed-in
      // user lands — /welcome. Navigating from here as well used to race it.
    } catch (e: any) {
      setError(e.message ?? t('auth.loginFailed'));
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
              so the button is always reachable on short screens.
              keyboardShouldPersistTaps="handled" means tapping Log In while the
              keyboard is open submits on the FIRST tap instead of just dismissing. */}
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            {/* The mark spells out WE CHESS LIVE, so it is the heading — a text
                title under it only said the same thing again. */}
            <View style={styles.brand}>
              <Image
                style={styles.logo}
                source={require('@/assets/images/logo-mark.png')}
                resizeMode="contain"
                accessibilityRole="header"
                accessibilityLabel="We Chess Live"
              />
            </View>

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
                // Keep the keyboard up while moving to the password field.
                submitBehavior="submit"
                onSubmitEditing={() => passwordRef.current?.focus()}
                value={username}
                onChangeText={setUsername}
              />
              <PasswordInput
                ref={passwordRef}
                style={styles.input}
                placeholder={t('auth.password')}
                autoComplete="current-password"
                textContentType="password"
                returnKeyType="done"
                onSubmitEditing={handleLogin}
                value={password}
                onChangeText={setPassword}
              />

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable style={styles.button} onPress={handleLogin} disabled={loading}>
                {loading ? (
                  <ActivityIndicator color="#1C1C1E" />
                ) : (
                  <Text style={styles.buttonText}>{t('auth.login')}</Text>
                )}
              </Pressable>

              <Pressable onPress={() => router.push('/register')}>
                <Text style={styles.link}>{t('auth.noAccount')}</Text>
              </Pressable>

              {/* Reachable before signing in, because that is exactly when it is
                  needed most: someone whose phone language we do not ship, or who
                  opened the app in a language they cannot read, has no other way
                  to Settings until they are already past the one screen they
                  cannot understand. Labelled in the CURRENT language's own name,
                  so it is recognisable whatever the rest of the screen says. */}
              <Pressable
                style={({ pressed }) => [styles.language, pressed && styles.languagePressed]}
                onPress={() => setLanguageOpen(true)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={t('settings.language')}
              >
                <Ionicons name="language-outline" size={16} color={C.subtext} />
                <Text style={styles.languageText}>{languageOf(language).label}</Text>
                <Ionicons name="chevron-down" size={14} color={C.subtext} />
              </Pressable>
            </View>
          </ScrollView>

          <CopyrightFooter />
        </KeyboardAvoid>

        <LanguageSheet visible={languageOpen} onClose={() => setLanguageOpen(false)} />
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
    paddingTop: 32,
    // Heavier bottom padding than top: with the block centred inside the padded
    // box, the extra space below lifts the whole form off dead-centre, which
    // sits better under the logo than true centring does.
    paddingBottom: 80,
  },
  // The mark has a transparent background: black line art, with only its own
  // face and chess piece filled white, sitting straight on the cream page.
  // Both dimensions, in the lockup's own proportions (964 x 808). Not width +
  // aspectRatio: an Image from require() also gets the file's pixel size as a
  // default width AND height, so the height stayed 808 and aspectRatio sized
  // the width off it — the logo drew at full size, wider than the screen.
  brand: { alignItems: 'center', marginBottom: 40 },
  logo: { width: 220, height: Math.round((220 * 808) / 964) },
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
  buttonText: { fontFamily: F.bold, color: '#1C1C1E', fontSize: 18 },
  link: { textAlign: 'center', color: C.accent, marginTop: 8, fontSize: 15 },
  language: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: 6,
    marginTop: 18,
    paddingVertical: 10,
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
  },
  languagePressed: { backgroundColor: C.card },
  languageText: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext },
});
