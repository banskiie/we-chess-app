import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { getProfile } from '@/api/auth';
import { getLibrary, getPgnText } from '@/api/games';
import { parsePgnHeaders, parsePgnText } from '@/chess/pgn';
import { addPlayedGame } from '@/study/db';
import { C, F } from '@/theme';
import { useT } from '@/i18n';
import type { Game } from '@/types/api';

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

const SOURCE_LABELS: Record<Game['source'], string> = {
  online: 'Online',
  local: 'Local',
  imported: 'Imported',
};

const ANALYSIS_BADGE: Record<Game['analysisStatus'], { label: string; color: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = {
  pending:  { label: 'Analysis queued', color: C.subtext,  icon: 'time-outline' },
  running:  { label: 'Analyzing…',      color: C.accent,   icon: 'sync-outline' },
  done:     { label: 'Analyzed',         color: C.live,     icon: 'checkmark-circle-outline' },
  skipped:  { label: 'Analysis skipped', color: C.subtext,  icon: 'alert-circle-outline' },
};

function resolveResult(game: Game, userId?: string) {
  if (!game.result) {
    if (game.status === 'ongoing') return { text: 'Ongoing', color: C.accent };
    return { text: '—', color: C.subtext };
  }
  if (game.result === '1/2-1/2') return { text: 'Draw', color: C.subtext };

  // For online games we know which side the logged-in user played.
  if (game.source === 'online' && userId) {
    const userIsWhite = game.whitePlayer?.id === userId;
    const userIsBlack = game.blackPlayer?.id === userId;
    if (userIsWhite || userIsBlack) {
      const userWon =
        (userIsWhite && game.result === '1-0') ||
        (userIsBlack && game.result === '0-1');
      return userWon
        ? { text: 'Won', color: C.live }
        : { text: 'Lost', color: C.danger };
    }
  }

  // Local / imported — show which side won.
  if (game.result === '1-0') return { text: 'White wins', color: C.text };
  return { text: 'Black wins', color: C.text };
}

function GameCard({ game, userId }: { game: Game; userId?: string }) {
  const white = game.whitePlayer?.username || game.whitePlayerName || 'White';
  const black = game.blackPlayer?.username || game.blackPlayerName || 'Black';
  const { text: resultText, color: resultColor } = resolveResult(game, userId);
  const analysis = ANALYSIS_BADGE[game.analysisStatus];
  const [opening, setOpening] = useState(false);

  // Opening one of your games takes it INTO the study library rather than to a
  // replay screen of its own. The old screen reimplemented a thinner version of
  // the Study board and was always one feature behind it; putting the game in
  // the library means it gets variations, notes, per-depth analysis and the
  // rest for free, and keeps them next time.
  async function openInStudy() {
    if (opening) return;
    setOpening(true);
    try {
      const pgn = await getPgnText(game.id);
      const parsed = parsePgnText(pgn);
      await addPlayedGame({
        // Keyed on the SERVER id, so re-opening finds the copy that already
        // carries its analysis and notes instead of making another.
        id: game.id,
        headers: parsePgnHeaders(pgn),
        pgn,
        finalFen: parsed.finalFen,
      });
      router.push(`/reader?gameId=${game.id}`);
    } catch {
      Alert.alert(
        'Could not open that game',
        'Its moves could not be fetched. Check your connection and try again.',
      );
    } finally {
      setOpening(false);
    }
  }

  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
      onPress={openInStudy}
      disabled={opening}
    >
      {opening ? (
        <View style={styles.cardBusy}>
          <ActivityIndicator size="small" color={C.accent} />
        </View>
      ) : null}
      <View style={styles.cardPlayers}>
        <View style={styles.playerRow}>
          <View style={[styles.dot, styles.dotWhite]} />
          <Text style={styles.playerName} numberOfLines={1}>{white}</Text>
        </View>
        <View style={styles.playerRow}>
          <View style={[styles.dot, styles.dotBlack]} />
          <Text style={styles.playerName} numberOfLines={1}>{black}</Text>
        </View>
        <View style={styles.analysisBadge}>
          <Ionicons name={analysis.icon} size={11} color={analysis.color} />
          <Text style={[styles.analysisBadgeText, { color: analysis.color }]}>{analysis.label}</Text>
        </View>
      </View>

      <View style={styles.cardRight}>
        <Text style={[styles.result, { color: resultColor }]}>{resultText}</Text>
        <View style={styles.cardMeta}>
          <View style={styles.sourceBadge}>
            <Text style={styles.sourceBadgeText}>{SOURCE_LABELS[game.source]}</Text>
          </View>
          <Text style={styles.timeAgo}>{timeAgo(game.createdAt)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const PAGE_SIZE = 20;
// How stale the list may be before returning to the tab re-reads it.
const REFRESH_AFTER_MS = 30_000;

export default function Profile() {
  const t = useT();
  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: getProfile,
  });

  // Infinite scroll (social-feed style): fetch the first 20 games, then request
  // the next 20 only when the user scrolls near the end — paging through the
  // whole history rather than loading it all up front. A page shorter than
  // PAGE_SIZE means we've hit the end.
  const {
    data,
    isLoading,
    refetch,
    isRefetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['library'],
    queryFn: ({ pageParam }) => getLibrary({ limit: PAGE_SIZE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length === PAGE_SIZE ? allPages.length * PAGE_SIZE : undefined,
  });

  const games = data?.pages.flat() ?? [];

  // Refetching an infinite query re-requests EVERY page loaded so far, by
  // design — it has to, or the pages could disagree with each other. That made
  // returning to this tab after scrolling a burst of requests and a visible
  // stall. Throttled so a quick round trip to a game and back costs nothing,
  // while leaving the tab for a while still brings back new results.
  const lastFetchedRef = useRef(0);
  useFocusEffect(
    useCallback(() => {
      if (Date.now() - lastFetchedRef.current < REFRESH_AFTER_MS) return;
      lastFetchedRef.current = Date.now();
      refetch();
    }, [refetch]),
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <View style={styles.avatar}>
          <Ionicons name="person" size={30} color={C.subtext} />
        </View>
        <View style={styles.headerInfo}>
          <Text style={styles.username}>{profile?.username ?? '—'}</Text>
          {profile?.email ? (
            <Text style={styles.email}>{profile.email}</Text>
          ) : null}
        </View>
      </View>

      <Text style={styles.sectionTitle}>{t('profile.recentGames')}</Text>

      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={C.accent} />
        </View>
      ) : (
        <FlatList
          data={games}
          keyExtractor={(g) => g.id}
          renderItem={({ item }) => <GameCard game={item} userId={profile?.id} />}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          onEndReachedThreshold={0.5}
          // Virtualisation hints: a long history is hundreds of cards, so
          // render a screenful and let the rest mount as they approach.
          initialNumToRender={8}
          windowSize={7}
          removeClippedSubviews
          onEndReached={() => {
            if (hasNextPage && !isFetchingNextPage) fetchNextPage();
          }}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={refetch}
              tintColor={C.accent}
            />
          }
          ListFooterComponent={
            isFetchingNextPage ? (
              <View style={styles.footer}>
                <ActivityIndicator color={C.accent} />
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons name="game-controller-outline" size={40} color={C.border} />
              <Text style={styles.emptyText}>{t('profile.noGames')}</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingHorizontal: 20,
    paddingVertical: 20,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerInfo: { flex: 1, gap: 3 },
  username: { fontFamily: F.bold, fontSize: 20, color: C.text },
  email: { fontFamily: F.regular, fontSize: 13, color: C.subtext },

  sectionTitle: {
    fontFamily: F.bold,
    fontSize: 16,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 10,
  },

  list: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  footer: { paddingVertical: 16, alignItems: 'center' },

  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 12,
  },
  // Covers the card while its PGN is fetched, so a slow network reads as busy
  // rather than as a dead tap.
  cardBusy: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.45)",
    borderRadius: 12,
  },
  cardPressed: {
    opacity: 0.7,
  },
  cardPlayers: { flex: 1, gap: 6 },
  playerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotWhite: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#8E8E93' },
  dotBlack: { backgroundColor: '#1C1C1E', borderWidth: 1, borderColor: '#8E8E93' },
  playerName: { fontFamily: F.semiBold, fontSize: 14, color: C.text, flex: 1 },

  analysisBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  analysisBadgeText: { fontFamily: F.regular, fontSize: 10 },

  cardRight: { alignItems: 'flex-end', gap: 6 },
  result: { fontFamily: F.bold, fontSize: 15 },
  cardMeta: { alignItems: 'flex-end', gap: 4 },
  sourceBadge: {
    backgroundColor: C.bg,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  sourceBadgeText: { fontFamily: F.semiBold, fontSize: 10, color: C.subtext },
  timeAgo: { fontFamily: F.regular, fontSize: 11, color: C.subtext },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 60, gap: 12 },
  emptyText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
});
