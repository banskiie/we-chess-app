import { useState } from 'react';
import { router } from 'expo-router';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import CopyrightFooter from '@/components/CopyrightFooter';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F, MAX_CONTENT_WIDTH } from '@/theme';
import { LanguageSheet } from '@/components/LanguageSheet';
import { languageOf, useLanguage, useT } from '@/i18n';

import { logout, getProfile, updateProfile, type Profile } from '@/api/auth';
import { PRIVACY_URL, TERMS_URL } from '@/config/env';

export default function Settings() {
  const t = useT();
  const language = useLanguage((s) => s.language);
  const [languageOpen, setLanguageOpen] = useState(false);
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

  // One way out, one question. This used to offer "Log out" and "Forget this
  // device" side by side, which asked the user to understand a distinction the
  // app made for its own reasons — and the "Log out" half dropped them on a PIN
  // keypad, which is not what logging out means.
  function confirmLogout() {
    Alert.alert(
      t('settings.logoutTitle'),
      profile?.username
        ? t('settings.logoutBody', { name: profile.username })
        : t('settings.logoutBodyNoName'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.logout'),
          style: 'destructive',
          onPress: async () => {
            await logout();
            // The root layout routes to /login off the cleared token; this is
            // belt and braces for the moment before that effect runs.
            router.replace('/login');
          },
        },
      ],
    );
  }

  // Both default TRUE, matching the server's column defaults: a new account is
  // watchable but anonymous. Falling back to false here would show the switches
  // off for a moment before the profile lands, then flip them on by themselves.
  const hideName = profile?.hideBroadcastName ?? true;
  const allowLive = profile?.allowLiveSpectate ?? true;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Scrolls. It used to be a plain column, and on a phone the privacy
          explanations alone push About, Terms and the footer under the tab bar
          — out of reach, since nothing would move. flexGrow on the content
          keeps the footer parked at the bottom whenever it all DOES fit. */}
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Text style={styles.title}>{t('settings.title')}</Text>

      {/* Privacy */}
      <Text style={styles.sectionLabel}>{t('settings.privacy')}</Text>
      <View style={styles.section}>
        <View style={styles.switchRow}>
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>{t('settings.allowLiveTitle')}</Text>
            <Text style={styles.rowSubtitle}>{t('settings.allowLiveBody')}</Text>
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
            <Text style={styles.rowTitle}>{t('settings.hideNameTitle')}</Text>
            <Text style={styles.rowSubtitle}>{t('settings.hideNameBody')}</Text>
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
      {/* Language. Above Account because it changes what every row below it
          says — someone who opened Settings because the app is in a language
          they cannot read needs to find this without reading anything. */}
      <Text style={styles.sectionLabel}>{t('settings.language')}</Text>
      <View style={styles.section}>
        <Pressable
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
          onPress={() => setLanguageOpen(true)}
        >
          <Ionicons name="language-outline" size={20} color={C.text} />
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>{languageOf(language).label}</Text>
            <Text style={styles.rowSubtitle}>{t('settings.languageBody')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={C.placeholder} />
        </Pressable>
      </View>

      <Text style={styles.sectionLabel}>{t('settings.account')}</Text>
      <View style={styles.section}>
        <Pressable
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
          onPress={() => router.push('/account')}
        >
          <Ionicons name="person-circle-outline" size={20} color={C.text} />
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>{profile?.username ?? t('settings.accountDetails')}</Text>
            <Text style={styles.rowSubtitle}>{t('settings.accountDetails')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={C.placeholder} />
        </Pressable>
        <Pressable style={[styles.row, styles.rowDivided]} onPress={confirmLogout}>
          <Text style={styles.rowTextDanger}>{t('settings.logout')}</Text>
        </Pressable>
      </View>

      {/* About. The privacy policy has to be reachable from inside the app,
          not just from the store listing — see PRIVACY_URL. */}
      <Text style={styles.sectionLabel}>{t('settings.about')}</Text>
      <View style={styles.section}>
        <Pressable
          style={({ pressed }) => [styles.linkRow, pressed && styles.linkRowPressed]}
          onPress={() => Linking.openURL(PRIVACY_URL)}
        >
          <Ionicons name="shield-checkmark-outline" size={20} color={C.text} />
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>{t('settings.privacyPolicy')}</Text>
            <Text style={styles.rowSubtitle}>
              What we collect, who sees it, and how to remove it.
            </Text>
          </View>
          <Ionicons name="open-outline" size={16} color={C.placeholder} />
        </Pressable>
        <Pressable
          style={({ pressed }) => [
            styles.linkRow,
            styles.rowDivided,
            pressed && styles.linkRowPressed,
          ]}
          onPress={() => Linking.openURL(TERMS_URL)}
        >
          <Ionicons name="document-text-outline" size={20} color={C.text} />
          <View style={styles.switchText}>
            <Text style={styles.rowTitle}>{t('settings.terms')}</Text>
            <Text style={styles.rowSubtitle}>{t('settings.termsBody')}</Text>
          </View>
          <Ionicons name="open-outline" size={16} color={C.placeholder} />
        </Pressable>
      </View>

      {/* `marginTop: auto` parks this at the bottom of the screen without a
          spacer view when everything fits, and after the last section when it
          does not. */}
      <CopyrightFooter style={styles.footer} />
      </ScrollView>

      <LanguageSheet visible={languageOpen} onClose={() => setLanguageOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  content: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 32,
    paddingBottom: 16,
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
