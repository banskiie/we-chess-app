import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import PasswordInput from '@/components/PasswordInput';
import {
  changePassword,
  deleteAccount,
  getProfile,
  logout,
  updateProfile,
  type Profile,
} from '@/api/auth';
import {
  clearPin,
  hasPin,
  isValidPin,
  renameRememberedUser,
  setPin,
  PIN_LENGTH,
} from '@/auth/pin';
import { C, F, MAX_CONTENT_WIDTH } from '@/theme';

/**
 * Account details: who you are, your password, and the way out.
 *
 * A pushed SCREEN rather than sheets over the settings list. Three forms with
 * five text fields between them do not belong in a bottom sheet — that is the
 * arrangement that put the Save sheet's field under the keyboard — and a real
 * screen gets the keyboard handling, the scrolling and the back button for free.
 */
export default function Account() {
  const queryClient = useQueryClient();
  const { data: profile, isPending } = useQuery({ queryKey: ['profile'], queryFn: getProfile });

  // ── details ──────────────────────────────────────────────────────────────
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');

  // Fill in once the profile lands. Keyed on the profile's identity rather than
  // running on every render, so it cannot overwrite what is being typed.
  useEffect(() => {
    if (!profile) return;
    setUsername(profile.username);
    setEmail(profile.email);
  }, [profile?.username, profile?.email]); // eslint-disable-line react-hooks/exhaustive-deps

  const detailsChanged =
    !!profile && (username.trim() !== profile.username || email.trim() !== profile.email);

  const detailsMutation = useMutation({
    mutationFn: (patch: Partial<Profile>) => updateProfile(patch),
    onSuccess: async (updated) => {
      queryClient.setQueryData(['profile'], updated);
      // The PIN is keyed by username, so a rename has to carry it across or the
      // next launch finds no PIN under the new name and opens with none. Uses
      // the value the SERVER returned (it trims/normalises), not the raw field.
      await renameRememberedUser(updated.username).catch(() => {});
      Alert.alert('Saved', 'Your details have been updated.');
    },
    onError: (err: Error) =>
      Alert.alert('Could not save', err.message || 'Please try again.'),
  });

  // ── password ─────────────────────────────────────────────────────────────
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');

  const passwordReady = !!current && next.length >= 6 && next === confirm;

  const passwordMutation = useMutation({
    mutationFn: () => changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setConfirm('');
      Alert.alert('Password changed', 'Use your new password next time you sign in.');
    },
    onError: (err: Error) =>
      Alert.alert('Could not change password', err.message || 'Please try again.'),
  });

  // ── quick unlock ─────────────────────────────────────────────────────────
  const [pinSet, setPinSet] = useState(false);
  const [pin, setPinValue] = useState('');

  useEffect(() => {
    void hasPin().then(setPinSet);
  }, []);

  async function savePin() {
    if (!isValidPin(pin)) return;
    if (!(await setPin(pin))) {
      Alert.alert('Could not set a PIN', 'Please sign in again and try once more.');
      return;
    }
    setPinValue('');
    setPinSet(true);
    Alert.alert('PIN set', 'Next time you open We Chess, your PIN gets you straight in.');
  }

  async function removePin() {
    await clearPin();
    setPinSet(false);
    Alert.alert('PIN removed', 'You will sign in with your password from now on.');
  }

  // ── delete ───────────────────────────────────────────────────────────────
  const [deletePassword, setDeletePassword] = useState('');

  const deleteMutation = useMutation({
    mutationFn: () => deleteAccount(deletePassword),
    onSuccess: async () => {
      // Clear the local session too, or the app keeps a token for an account
      // that no longer exists and every request 401s its way to a logout.
      await logout().catch(() => {});
      queryClient.clear();
      router.replace('/login');
    },
    onError: (err: Error) =>
      Alert.alert('Could not delete your account', err.message || 'Please try again.'),
  });

  function confirmDelete() {
    if (!deletePassword) return;
    Alert.alert(
      'Delete your account?',
      'This cannot be undone. Your games stay on record for the people you played them with, but everything tied to this account is removed.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete for good',
          style: 'destructive',
          onPress: () => deleteMutation.mutate(),
        },
      ],
    );
  }

  const busy =
    detailsMutation.isPending || passwordMutation.isPending || deleteMutation.isPending;

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.header}>
        <Pressable style={s.back} onPress={() => router.back()} hitSlop={8} disabled={busy}>
          <Ionicons name="chevron-back" size={22} color={C.text} />
          <Text style={s.backText}>Settings</Text>
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={s.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={s.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={s.title}>Account</Text>

          {isPending ? (
            <ActivityIndicator color={C.accent} style={s.loading} />
          ) : (
            <>
              {/* ── details ── */}
              <Text style={s.sectionLabel}>Your details</Text>
              <View style={s.section}>
                <Field
                  label="Username"
                  value={username}
                  onChangeText={setUsername}
                  autoCapitalize="none"
                  placeholder="Username"
                />
                <Field
                  label="Email"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="you@example.com"
                  last
                />
              </View>
              <Action
                label="Save details"
                icon="checkmark"
                disabled={!detailsChanged || busy}
                busy={detailsMutation.isPending}
                onPress={() =>
                  detailsMutation.mutate({
                    username: username.trim(),
                    email: email.trim(),
                  })
                }
              />

              {/* ── password ── */}
              <Text style={s.sectionLabel}>Password</Text>
              <View style={s.section}>
                <PasswordField
                  label="Current password"
                  value={current}
                  onChangeText={setCurrent}
                />
                <PasswordField
                  label="New password"
                  value={next}
                  onChangeText={setNext}
                />
                <PasswordField
                  label="Confirm new password"
                  value={confirm}
                  onChangeText={setConfirm}
                  last
                />
              </View>
              {/* One line that says what is still missing, rather than three
                  separate errors appearing as you type. */}
              <Text style={s.hint}>
                {next && next.length < 6
                  ? 'New password must be at least 6 characters.'
                  : next && confirm && next !== confirm
                    ? 'The two new passwords do not match.'
                    : 'You need your current password to set a new one.'}
              </Text>
              <Action
                label="Change password"
                icon="key-outline"
                disabled={!passwordReady || busy}
                busy={passwordMutation.isPending}
                onPress={() => passwordMutation.mutate()}
              />

              {/* ── quick unlock ── */}
              <Text style={s.sectionLabel}>Quick unlock</Text>
              {pinSet ? (
                <>
                  <View style={s.section}>
                    <View style={[s.row, s.rowLast]}>
                      <Text style={s.rowLabel}>PIN</Text>
                      <Text style={s.pinSetText}>Set — you can unlock without your password</Text>
                    </View>
                  </View>
                  <Action
                    label="Remove PIN"
                    icon="lock-open-outline"
                    disabled={busy}
                    onPress={removePin}
                  />
                </>
              ) : (
                <>
                  <View style={s.section}>
                    <Field
                      label={`New PIN (${PIN_LENGTH} digits)`}
                      value={pin}
                      onChangeText={(t) => setPinValue(t.replace(/[^0-9]/g, ''))}
                      keyboardType="number-pad"
                      maxLength={PIN_LENGTH}
                      secureTextEntry
                      placeholder="••••"
                      last
                    />
                  </View>
                  <Text style={s.hint}>
                    A PIN unlocks the session already on this phone — it is not a
                    second password, and it only works on this device.
                  </Text>
                  <Action
                    label="Set PIN"
                    icon="keypad-outline"
                    disabled={!isValidPin(pin) || busy}
                    onPress={savePin}
                  />
                </>
              )}

              {/* ── delete ── */}
              <Text style={[s.sectionLabel, s.dangerLabel]}>Danger zone</Text>
              <View style={[s.section, s.dangerSection]}>
                <PasswordField
                  label="Confirm with your password"
                  value={deletePassword}
                  onChangeText={setDeletePassword}
                  last
                />
              </View>
              <Text style={s.hint}>
                Deleting your account cannot be undone. Games you played stay on
                record for your opponents.
              </Text>
              <Action
                label="Delete my account"
                icon="trash-outline"
                danger
                disabled={!deletePassword || busy}
                busy={deleteMutation.isPending}
                onPress={confirmDelete}
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Field({
  label,
  last,
  ...input
}: { label: string; last?: boolean } & React.ComponentProps<typeof TextInput>) {
  return (
    <View style={[s.row, last && s.rowLast]}>
      <Text style={s.rowLabel}>{label}</Text>
      <TextInput
        style={s.input}
        placeholderTextColor={C.placeholder}
        autoCorrect={false}
        {...input}
      />
    </View>
  );
}

function PasswordField({
  label,
  value,
  onChangeText,
  last,
}: {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  last?: boolean;
}) {
  return (
    <View style={[s.row, last && s.rowLast]}>
      <Text style={s.rowLabel}>{label}</Text>
      {/* The shared control, so the show/hide eye behaves the same here as it
          does on the login and register screens. */}
      <PasswordInput
        value={value}
        onChangeText={onChangeText}
        placeholder="••••••"
        style={s.input}
      />
    </View>
  );
}

function Action({
  label,
  icon,
  onPress,
  disabled,
  busy,
  danger,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        s.action,
        danger && s.actionDanger,
        (disabled || busy) && s.actionOff,
        pressed && s.actionPressed,
      ]}
      onPress={onPress}
      disabled={disabled || busy}
    >
      {busy ? (
        <ActivityIndicator size="small" color={danger ? '#FFFFFF' : '#1C1C1E'} />
      ) : (
        <>
          <Ionicons name={icon} size={17} color={danger ? '#FFFFFF' : '#1C1C1E'} />
          <Text style={[s.actionText, danger && s.actionTextDanger]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 6 },
  back: { flexDirection: 'row', alignItems: 'center' },
  backText: { fontFamily: F.semiBold, fontSize: 15, color: C.text },
  content: {
    paddingHorizontal: 24,
    paddingBottom: 48,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  title: { fontFamily: F.bold, fontSize: 28, color: C.text, marginTop: 14, marginBottom: 24 },
  loading: { marginTop: 40 },

  sectionLabel: {
    fontFamily: F.semiBold,
    fontSize: 12,
    color: C.subtext,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  dangerLabel: { color: C.danger, marginTop: 32 },
  section: {
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    overflow: 'hidden',
  },
  dangerSection: { borderColor: C.danger },
  row: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: C.card,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  rowLast: { borderBottomWidth: 0 },
  rowLabel: { fontFamily: F.semiBold, fontSize: 11.5, color: C.subtext, marginBottom: 4 },
  input: {
    color: C.text,
    fontFamily: F.regular,
    fontSize: 16,
    paddingVertical: 2,
  },

  pinSetText: { fontFamily: F.regular, fontSize: 15, color: C.text },
  hint: {
    fontFamily: F.regular,
    fontSize: 12,
    color: C.placeholder,
    marginTop: 8,
    lineHeight: 17,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginTop: 12,
    marginBottom: 8,
    paddingVertical: 13,
    borderRadius: 11,
    backgroundColor: C.accent,
  },
  actionDanger: { backgroundColor: C.danger },
  actionOff: { opacity: 0.4 },
  actionPressed: { opacity: 0.75 },
  actionText: { fontFamily: F.bold, fontSize: 15, color: '#1C1C1E' },
  actionTextDanger: { color: '#FFFFFF' },
});
