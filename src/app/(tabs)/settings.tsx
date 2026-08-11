import { router } from 'expo-router';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import CopyrightFooter from '@/components/CopyrightFooter';
import { C, F } from '@/theme';

import { getProfile, logout, updateProfile, type Profile } from '@/api/auth';

export default function Settings() {
  const queryClient = useQueryClient();
  const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: getProfile });

  const hideMutation = useMutation({
    mutationFn: (hide: boolean) => updateProfile({ hideBroadcastName: hide }),
    // Optimistically flip the switch, roll back if the request fails.
    onMutate: async (hide) => {
      await queryClient.cancelQueries({ queryKey: ['profile'] });
      const prev = queryClient.getQueryData<Profile>(['profile']);
      if (prev) queryClient.setQueryData<Profile>(['profile'], { ...prev, hideBroadcastName: hide });
      return { prev };
    },
    onError: (_err, _hide, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(['profile'], ctx.prev);
      Alert.alert('Update failed', 'Could not change your privacy setting. Please try again.');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['profile'] }),
  });

  async function handleLogout() {
    await logout();
    router.replace('/login');
  }

  function confirmLogout() {
    Alert.alert('Log Out', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: handleLogout },
    ]);
  }

  const hideName = profile?.hideBroadcastName ?? false;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Text style={styles.title}>Settings</Text>

      {/* Privacy */}
      <Text style={styles.sectionLabel}>Privacy</Text>
      <View style={styles.section}>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>Hide my games from broadcasts</Text>
            <Text style={styles.rowSubtitle}>
              Keep your local co-op games off the live spectator website. (Online matches
              aren’t broadcast.)
            </Text>
          </View>
          {profile ? (
            <Switch
              value={hideName}
              onValueChange={(v) => hideMutation.mutate(v)}
              disabled={hideMutation.isPending}
              trackColor={{ false: C.border, true: C.accent }}
              thumbColor="#FFFFFF"
              ios_backgroundColor={C.border}
            />
          ) : (
            <ActivityIndicator color={C.subtext} />
          )}
        </View>
      </View>

      {/* Account */}
      <Text style={styles.sectionLabel}>Account</Text>
      <View style={styles.section}>
        <Pressable style={styles.row} onPress={confirmLogout}>
          <Text style={styles.rowTextDanger}>Log Out</Text>
        </Pressable>
      </View>

      {/* `marginTop: auto` parks this at the bottom of the screen without a
          spacer view, however few sections are above it. */}
      <CopyrightFooter style={styles.footer} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, paddingHorizontal: 24, paddingTop: 32 },
  title: { fontFamily: F.bold, fontSize: 28, color: C.text, marginBottom: 28 },
  sectionLabel: {
    fontFamily: F.semiBold,
    fontSize: 12,
    color: C.subtext,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  section: {
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 24,
  },
  row: {
    paddingVertical: 16,
    paddingHorizontal: 16,
    backgroundColor: C.card,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: C.card,
  },
  switchText: { flex: 1, gap: 3 },
  rowTitle: { fontFamily: F.semiBold, fontSize: 16, color: C.text },
  rowSubtitle: { fontFamily: F.regular, fontSize: 12.5, color: C.subtext, lineHeight: 17 },
  rowTextDanger: { fontFamily: F.semiBold, fontSize: 16, color: C.danger },
  footer: { marginTop: 'auto' },
});
