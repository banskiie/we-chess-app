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

import { login } from '@/api/auth';
import { hasPin, hasSeenPinPrompt, markPinPromptSeen } from '@/auth/pin';

export default function Login() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Lets the username field's "next" key jump straight to the password.
  const passwordRef = useRef<TextInput>(null);

  async function handleLogin() {
    if (!username.trim() || !password) return;
    setError('');
    setLoading(true);
    try {
      await login(username.trim(), password);
      // An account that predates quick unlock has no PIN and no reason to know
      // the feature exists — the only other way in is a settings screen nobody
      // opens. Offered once, then never again whichever way it was answered.
      const [pinned, asked] = await Promise.all([hasPin(), hasSeenPinPrompt()]);
      if (!pinned && !asked) {
        router.replace('/set-pin');
        return;
      }
      // Signing in with the password is itself the unlock, so a PIN that is
      // already set must not be asked for again on the way to the home screen.
      if (pinned) await markPinPromptSeen();
      router.replace('/welcome');
    } catch (e: any) {
      setError(e.message ?? 'Login failed.');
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
            <Image style={styles.logo} source={require('@/assets/images/icon.png')} />
            <Text style={styles.title}>We Chess</Text>
          </View>

          <View style={styles.form}>
            <TextInput
              style={styles.input}
              placeholder="Username"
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
              placeholder="Password"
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
                <Text style={styles.buttonText}>Log In</Text>
              )}
            </Pressable>

            <Pressable onPress={() => router.push('/register')}>
              <Text style={styles.link}>Don&apos;t have an account? Register</Text>
            </Pressable>
          </View>
        </ScrollView>

        <CopyrightFooter />
      </KeyboardAvoidingView>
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
  // The app icon's own background is C.bg, so the rounded square blends into the
  // page and reads as just the knight — same as it looks on a home screen.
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
});
