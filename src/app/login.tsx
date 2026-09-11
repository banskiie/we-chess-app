import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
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
    <SafeAreaView style={styles.safe}>
      {/* iOS needs KeyboardAvoidingView to lift the content; on Android the
          window is resized for us (softwareKeyboardLayoutMode defaults to
          "resize"), which shrinks the ScrollView's viewport instead. */}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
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
          <View style={styles.brand}>
            <Image style={styles.logo} source={require('@/assets/images/logo-mark.png')} />
            <Text style={styles.title}>We Chess</Text>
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
                <ActivityIndicator color={C.bg} />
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
      </KeyboardAvoidingView>

      <LanguageSheet visible={languageOpen} onClose={() => setLanguageOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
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
  // The mark carries its own light plate. It is black line art, so on this
  // screen's navy it would otherwise be invisible; a rounded light badge reads
  // as intentional where a bare white rectangle reads as a missing cut-out.
  brand: { alignItems: 'center', marginBottom: 40 },
  logo: { width: 96, height: 96, marginBottom: 8 },
  title: { fontFamily: F.bold, fontSize: 40, textAlign: 'center', color: C.text },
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
  buttonText: { fontFamily: F.bold, color: C.bg, fontSize: 18 },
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
