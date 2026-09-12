import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import CopyrightFooter from '@/components/CopyrightFooter';
import { ScreenBackground } from '@/components/ScreenBackground';
import { getCurrentGame } from '@/api/games';
import { resignGame } from '@/socket/resignGame';
import { C, F } from '@/theme';
import { useT } from '@/i18n';

// Where you land after signing in — every time, whether the way in was a
// password or four digits. The two things people open this app to do are play
// and study, and they lead to different places, so ask once rather than always
// picking one and making the other a two-tap detour.
//
// This is a replace() target, not a push(): there's nothing sensible to go
// "back" to, and the tab bar is the way out of either choice.
export default function Welcome() {
  const t = useT();
  // A game left running — closed mid-match, or dropped by a bad connection.
  // The router used to jump straight into it before this screen ever showed,
  // which made signing in land somewhere different depending on state. It is
  // offered here instead: still one tap, but visible and chosen.
  //
  // Failure is silent on purpose. This is an extra door, so an offline phone
  // should show the normal two choices, not an error.
  const { data: current, refetch } = useQuery({
    queryKey: ['current-game'],
    queryFn: getCurrentGame,
    retry: false,
    staleTime: 0,
  });

  const [resigning, setResigning] = useState(false);

  function confirmResign() {
    if (!current) return;
    Alert.alert(
      t('welcome.resignTitle'),
      t('welcome.resignBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('welcome.resignAction'),
          style: 'destructive',
          onPress: async () => {
            setResigning(true);
            try {
              await resignGame(current.id);
              // Refetch rather than assume: the card must disappear because the
              // SERVER says the game is over, not because we asked it to be.
              await refetch();
            } catch (e) {
              Alert.alert(
                t('welcome.resignFailed'),
                e instanceof Error ? e.message : 'Please try again.',
              );
            } finally {
              setResigning(false);
            }
          },
        },
      ],
    );
  }

  return (
    <ScreenBackground>
      <SafeAreaView style={s.safe}>
        <View style={s.content}>
          <View style={s.brand}>
            {/* The mark spells out WE CHESS LIVE, so it is the heading — a text
                title under it only said the same thing again. */}
            <Image
              style={s.logo}
              source={require('@/assets/images/logo-mark.png')}
              resizeMode="contain"
              accessibilityRole="header"
              accessibilityLabel="We Chess Live"
            />
            <Text style={s.subtitle}>{t('welcome.question')}</Text>
          </View>

          <View style={s.choices}>
            {current ? (
              <>
                <Choice
                  icon="play-circle-outline"
                  title={t('welcome.resumeTitle')}
                  body={
                    current.status === 'waiting'
                      ? t('welcome.resumeWaiting')
                      : t('welcome.resumeOngoing')
                  }
                  highlight
                  disabled={resigning}
                  onPress={() => router.replace(`/game/${current.id}`)}
                />
                {/* The other half of the choice. Coming back to a game you have
                    decided not to finish should not mean opening the board just to
                    reach a Resign button — and walking away instead leaves an
                    opponent watching a clock tick down for nothing. */}
                {current.status !== 'waiting' ? (
                  <Pressable
                    style={({ pressed }) => [s.resign, pressed && s.resignPressed]}
                    disabled={resigning}
                    onPress={confirmResign}
                  >
                    {resigning ? (
                      <ActivityIndicator color={C.danger} size="small" />
                    ) : (
                      <Text style={s.resignText}>{t('welcome.resignInstead')}</Text>
                    )}
                  </Pressable>
                ) : null}
              </>
            ) : null}
            <Choice
              icon="game-controller-outline"
              title={t('welcome.playTitle')}
              body={t('welcome.playBody')}
              onPress={() => router.replace('/')}
            />
            <Choice
              icon="book-outline"
              title={t('welcome.studyTitle')}
              body={t('welcome.studyBody')}
              // openEditor tells the Study tab to open its PGN/FEN loader on
              // arrival — picking "Study" almost always means adding a game.
              onPress={() => router.replace('/reader?openEditor=1')}
            />
          </View>
        </View>

        <CopyrightFooter />
      </SafeAreaView>
    </ScreenBackground>
  );
}

function Choice({
  icon,
  title,
  body,
  onPress,
  highlight,
  disabled,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  body: string;
  onPress: () => void;
  highlight?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        s.card,
        highlight && s.cardLive,
        pressed && s.cardPressed,
        disabled && s.cardDisabled,
      ]}
      disabled={disabled}
      onPress={onPress}
    >
      <View style={s.cardIcon}>
        <Ionicons name={icon} size={24} color={C.accent} />
      </View>
      <View style={s.cardText}>
        <Text style={s.cardTitle}>{title}</Text>
        <Text style={s.cardBody}>{body}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={C.subtext} />
    </Pressable>
  );
}
const s = StyleSheet.create({
  safe: { flex: 1 },
  content: { flex: 1, justifyContent: 'center', paddingHorizontal: 24 },

  brand: { alignItems: 'center', marginBottom: 36 },
  // Both dimensions, in the lockup's own proportions (964 x 808) — width +
  // aspectRatio drew it at the file's full pixel size (see login.tsx).
  logo: { width: 170, height: Math.round((170 * 808) / 964), marginBottom: 8 },
  subtitle: { fontFamily: F.regular, fontSize: 15, color: C.subtext, marginTop: 6 },

  choices: { gap: 12 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  cardPressed: { backgroundColor: C.sheet },
  // The one card that is about something already happening, so it is the one
  // that gets the accent border. Uses the accent, not C.live — this is emphasis
  // on a menu, not a live-status indicator.
  cardLive: { borderColor: C.accent },
  cardDisabled: { opacity: 0.5 },
  resign: { alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 18, minHeight: 44, justifyContent: 'center' },
  resignPressed: { opacity: 0.6 },
  resignText: { fontFamily: F.semiBold, fontSize: 14, color: C.danger },
  cardIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.accentMuted,
  },
  cardText: { flex: 1, gap: 3 },
  cardTitle: { fontFamily: F.bold, fontSize: 17, color: C.text },
  cardBody: { fontFamily: F.regular, fontSize: 12.5, color: C.subtext, lineHeight: 17 },
});
