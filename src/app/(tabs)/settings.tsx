import { router } from 'expo-router';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import CopyrightFooter from '@/components/CopyrightFooter';
import { PREMIUM, PREMIUM_FEATURES } from '@/components/PremiumGate';
import { usePremium } from '@/hooks/usePremium';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F, MAX_CONTENT_WIDTH } from '@/theme';

import { getProfile, logout, updateProfile, type Profile } from '@/api/auth';
import { PRIVACY_URL } from '@/config/env';

export default function Settings() {
  const { isPremium, previewing } = usePremium();
  const queryClient = useQueryClient();
  const { data: profile } = useQuery({ queryKey: ['profile'], queryFn: getProfile });

  // One mutation for every privacy switch — they all patch the same profile, so
  // a per-field mutation would be the same code twice.
  const privacyMutation = useMutation({
    mutationFn: (patch: Partial<Profile>) => updateProfile(patch),
    // Optimistically flip the switch, roll back if the request fails.
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: ['profile'] });
      const prev = queryClient.getQueryData<Profile>(['profile']);
      if (prev) queryClient.setQueryData<Profile>(['profile'], { ...prev, ...patch });
      return { prev };
    },
    onError: (_err, _patch, ctx) => {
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
  const allowLive = profile?.allowLiveSpectate ?? false;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Text style={styles.title}>Settings</Text>

      {/* Plan. Stated plainly rather than left to be inferred from which
          controls happen to be locked — someone paying should be able to see
          that they are. */}
      <Text style={styles.sectionLabel}>Plan</Text>
      <View style={styles.section}>
        <View style={styles.planRow}>
          <Ionicons name="star" size={20} color={PREMIUM} />
          <View style={styles.switchText}>
            <Text style={[styles.rowTitle, { color: PREMIUM }]}>
              {previewing ? 'Everything unlocked' : 'We Chess Premium'}
            </Text>
            <Text style={styles.rowSubtitle}>
              {previewing
                ? `All ${PREMIUM_FEATURES.length} Premium features are switched on while the app is being built. Anything marked "Soon" is what will need a subscription later.`
                : 'Live games, downloads, deeper analysis and every board theme.'}
            </Text>
          </View>
        </View>
      </View>

      {/* Privacy */}
      <Text style={styles.sectionLabel}>Privacy</Text>
      <View style={styles.section}>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>Let others watch and save my games</Text>
            <Text style={styles.rowSubtitle}>
              Your pass-and-play games appear on the spectator website while you play, and
              you can share a link to them. Your finished online matches can also be
              downloaded as PGN by other players. Turn this off and neither happens.
            </Text>
          </View>
          {profile ? (
            <Switch
              value={allowLive}
              onValueChange={(v) => privacyMutation.mutate({ allowLiveSpectate: v })}
              disabled={privacyMutation.isPending}
              trackColor={{ false: C.border, true: C.accent }}
              thumbColor="#FFFFFF"
              ios_backgroundColor={C.border}
            />
          ) : (
            <ActivityIndicator color={C.subtext} />
          )}
        </View>

        <View style={[styles.switchRow, styles.switchRowDivided]}>
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>Hide my name from spectators</Text>
            <Text style={styles.rowSubtitle}>
              You show as “Anonymous” to anyone watching, rather than by username.
            </Text>
          </View>
          {profile ? (
            <Switch
              value={hideName}
              onValueChange={(v) => privacyMutation.mutate({ hideBroadcastName: v })}
              disabled={privacyMutation.isPending}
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
        <Pressable
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
          onPress={() => router.push('/account')}
        >
          <Ionicons name="person-circle-outline" size={20} color={C.text} />
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>{profile?.username ?? 'Your account'}</Text>
            <Text style={styles.rowSubtitle}>
              Change your username, email or password — or delete your account.
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={C.placeholder} />
        </Pressable>
        <Pressable style={[styles.row, styles.rowDivided]} onPress={confirmLogout}>
          <Text style={styles.rowTextDanger}>Log Out</Text>
        </Pressable>
      </View>

      {/* About. The privacy policy has to be reachable from inside the app,
          not just from the store listing — see PRIVACY_URL. */}
      <Text style={styles.sectionLabel}>About</Text>
      <View style={styles.section}>
        <Pressable
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
          onPress={() => Linking.openURL(PRIVACY_URL)}
        >
          <Ionicons name="shield-checkmark-outline" size={20} color={C.text} />
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>Privacy policy</Text>
            <Text style={styles.rowSubtitle}>
              What we collect, who sees it, and how to remove it.
            </Text>
          </View>
          <Ionicons name="open-outline" size={16} color={C.placeholder} />
        </Pressable>
      </View>

      {/* `marginTop: auto` parks this at the bottom of the screen without a
          spacer view, however few sections are above it. */}
      <CopyrightFooter style={styles.footer} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: C.bg,
    paddingHorizontal: 24,
    paddingTop: 32,
    // Centred and capped, so a tablet reads as a column rather than stretching
    // every row from edge to edge.
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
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
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: C.card,
  },
  linkRowPressed: { backgroundColor: C.border },
  rowDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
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
  switchRowDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  switchText: { flex: 1, gap: 3 },
  rowTitle: { fontFamily: F.semiBold, fontSize: 16, color: C.text },
  rowSubtitle: { fontFamily: F.regular, fontSize: 12.5, color: C.subtext, lineHeight: 17 },
  rowTextDanger: { fontFamily: F.semiBold, fontSize: 16, color: C.danger },
  footer: { marginTop: 'auto' },
});
