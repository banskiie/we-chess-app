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
  hasPin,
  isValidPin,
  renameRememberedUser,
  setPin,
  PIN_LENGTH,
} from '@/auth/pin';
import { C, F, MAX_CONTENT_WIDTH } from '@/theme';
import { useT } from '@/i18n';

/**
 * Account details: who you are, your password, and the way out.
 *
 * A pushed SCREEN rather than sheets over the settings list. Three forms with
 * five text fields between them do not belong in a bottom sheet — that is the
 * arrangement that put the Save sheet's field under the keyboard — and a real
 * screen gets the keyboard handling, the scrolling and the back button for free.
 */
export default function Account() {
  const t = useT();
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
      Alert.alert(t('account.saved'), t('account.savedBody'));
    },
    onError: (err: Error) =>
      Alert.alert(t('account.couldNotSave'), err.message || t('common.retry')),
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
      Alert.alert(t('account.passwordChanged'), t('account.passwordChangedBody'));
    },
    onError: (err: Error) =>
      Alert.alert(t('account.couldNotChangePassword'), err.message || t('common.retry')),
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
      Alert.alert(t('account.couldNotSetPin'), t('account.couldNotSetPinBody'));
      return;
    }
    setPinValue('');
    setPinSet(true);
    Alert.alert(t('account.pinSet'), t('account.pinSetBody'));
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
      Alert.alert(t('account.couldNotDelete'), err.message || t('common.retry')),
  });

  function confirmDelete() {
    if (!deletePassword) return;
    Alert.alert(
      t('account.deleteTitle'),
      'This cannot be undone. Your games stay on record for the people you played them with, but everything tied to this account is removed.',
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('account.deleteConfirm'),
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
          <Text style={s.backText}>{t('settings.title')}</Text>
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
          <Text style={s.title}>{t('account.title')}</Text>

          {isPending ? (
            <ActivityIndicator color={C.accent} style={s.loading} />
          ) : (
            <>
              {/* ── details ── */}
              <Text style={s.sectionLabel}>{t('account.yourDetails')}</Text>
              <View style={s.section}>
                <Field
                  label={t('auth.username')}
                  value={username}
                  onChangeText={setUsername}
                  autoCapitalize="none"
                  placeholder={t('auth.username')}
                />
                <Field
                  label={t('auth.email')}
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="you@example.com"
                  last
                />
              </View>
              <Action
                label={t('account.saveDetails')}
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
              <Text style={s.sectionLabel}>{t('account.passwordSection')}</Text>
              <View style={s.section}>
                <PasswordField
                  label={t('account.currentPassword')}
                  value={current}
                  onChangeText={setCurrent}
                />
                <PasswordField
                  label={t('account.newPassword')}
                  value={next}
                  onChangeText={setNext}
                />
                <PasswordField
                  label={t('account.confirmPassword')}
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
                label={t('account.changePassword')}
                icon="key-outline"
                disabled={!passwordReady || busy}
                busy={passwordMutation.isPending}
                onPress={() => passwordMutation.mutate()}
              />

              {/* ── quick unlock ── */}
              <Text style={s.sectionLabel}>{t('account.quickUnlock')}</Text>
              {/* No "remove" any more: the PIN is what reopens the app after it
                  is closed or backgrounded, so an account without one would have
                  no gate at all. It can be CHANGED, not taken away. */}
              <View style={s.section}>
                <Field
                  label={pinSet ? `New PIN (${PIN_LENGTH} digits)` : `PIN (${PIN_LENGTH} digits)`}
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
                {pinSet
                  ? 'Your PIN opens We Chess each time you come back to it. Enter a new one to replace it.'
                  : 'Your PIN opens We Chess each time you come back to it. It unlocks the session already on this phone — it is not a second password, and it only works on this device.'}
              </Text>
              <Action
                label={pinSet ? t('account.changePin') : t('account.setPin')}
                icon="keypad-outline"
                disabled={!isValidPin(pin) || busy}
                onPress={savePin}
              />

              {/* ── delete ── */}
              <Text style={[s.sectionLabel, s.dangerLabel]}>{t('account.dangerZone')}</Text>
              <View style={[s.section, s.dangerSection]}>
                <PasswordField
                  label={t('account.currentPassword')}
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
                label={t('account.deleteAccount')}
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
