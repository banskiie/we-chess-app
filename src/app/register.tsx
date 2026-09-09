import { useRef, useState } from 'react';
import {
  ActivityIndicator,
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

import { register } from '@/api/auth';

export default function Register() {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Chains the "next" key through the three fields.
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  async function handleRegister() {
    if (!username.trim() || !email.trim() || !password) return;
    setError('');
    setLoading(true);
    try {
      await register(username.trim(), email.trim(), password);
      // No navigation: the root layout routes from here, so a new account is
      // sent to choose a PIN like any other. It used to land on /welcome and
      // never be offered one until its second launch.
    } catch (e: any) {
      setError(e.message ?? 'Registration failed.');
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
              placeholder="Username"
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
              placeholder="Email"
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
              placeholder="Password (min. 6 characters)"
              autoComplete="new-password"
              textContentType="newPassword"
              returnKeyType="done"
              onSubmitEditing={handleRegister}
              value={password}
              onChangeText={setPassword}
            />

            {error ? <Text style={styles.error}>{error}</Text> : null}

            <Pressable style={styles.button} onPress={handleRegister} disabled={loading}>
              {loading ? (
                <ActivityIndicator color={C.bg} />
              ) : (
                <Text style={styles.buttonText}>Register</Text>
              )}
            </Pressable>

            <Pressable onPress={() => router.back()}>
              <Text style={styles.link}>Already have an account? Log in</Text>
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
  buttonText: { fontFamily: F.bold, color: C.bg, fontSize: 18 },
  link: { textAlign: 'center', color: C.accent, marginTop: 8, fontSize: 15 },
});
