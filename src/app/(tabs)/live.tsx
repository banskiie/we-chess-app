import { useCallback } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useIsFocused } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';

import { getLiveGamesWithOnline, type LiveGame } from '@/api/live';
import { usePremium } from '@/hooks/usePremium';
import { PremiumGate, PremiumPreviewBar } from '@/components/PremiumGate';
import { C, F, MAX_CONTENT_WIDTH } from '@/theme';

// How often the list re-reads while it is on screen. Short enough that a game
// starting mid-session shows up without a pull, long enough that idling on this
// tab isn't a request every second.
const POLL_MS = 10_000;

/**
 * Watch games other people are playing.
 *
 * The tab is present for every account and shows the upsell behind it when the
 * tier is missing, rather than disappearing: a tab bar that changes shape on
 * sign-in is disorienting, and a feature nobody can see is a feature nobody
 * buys.
 */
export default function Live() {
  const { isPremium, previewing, ready } = usePremium();
  const focused = useIsFocused();

  const { data, isPending, isError, refetch, isRefetching } = useQuery({
    queryKey: ['live-games'],
    // The premium listing: online matches as well as local broadcasts. The tab
    // is only reachable with the tier, so there is no free variant to fall back
    // to — the gate below is what free accounts see instead.
    queryFn: getLiveGamesWithOnline,
    // Only while the tier is granted AND the tab is actually being looked at —
    // a poll running behind four other screens is pure background traffic.
    enabled: isPremium && focused,
    refetchInterval: focused ? POLL_MS : false,
  });

  const open = useCallback((game: LiveGame) => {
    router.push(`/watch/${game.id}`);
  }, []);

  if (!ready) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        <View style={s.centre}>
          <ActivityIndicator color={C.accent} />
        </View>
      </SafeAreaView>
    );
  }

  if (!isPremium) {
    return (
      <SafeAreaView style={s.container} edges={['top']}>
        <PremiumGate
          icon="radio-outline"
          title="Watch games as they happen"
          blurb="Follow games being played right now, move by move, with the clocks running."
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      {previewing ? (
        <PremiumPreviewBar text="Watching live games will be a Premium feature" />
      ) : null}
      <View style={s.header}>
        <Text style={s.title}>Live</Text>
        <Text style={s.count}>
          {isPending ? '' : `${data?.length ?? 0} ${data?.length === 1 ? 'game' : 'games'}`}
        </Text>
      </View>

      <FlatList
        data={data ?? []}
        keyExtractor={(g) => g.id}
        renderItem={({ item }) => <LiveRow game={item} onPress={open} />}
        contentContainerStyle={[s.listContent, (data?.length ?? 0) === 0 && s.emptyWrap]}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={refetch}
            tintColor={C.subtext}
          />
        }
        ListEmptyComponent={
          isPending ? (
            <ActivityIndicator color={C.accent} />
          ) : (
            <View style={s.empty}>
              <Ionicons
                name={isError ? 'cloud-offline-outline' : 'tv-outline'}
                size={30}
                color={C.placeholder}
              />
              <Text style={s.emptyTitle}>
                {isError ? "Couldn't load live games" : 'Nothing live right now'}
              </Text>
              <Text style={s.emptyHint}>
                {isError
                  ? 'Pull down to try again.'
                  : 'Games appear here while they are being played, if a player has switched on "Let others watch and save my games".'}
              </Text>
            </View>
          )
        }
      />
    </SafeAreaView>
  );
}

function LiveRow({ game, onPress }: { game: LiveGame; onPress: (g: LiveGame) => void }) {
  return (
    <Pressable
      style={({ pressed }) => [s.row, pressed && s.rowPressed]}
      onPress={() => onPress(game)}
    >
      <View style={s.dotWrap}>
        <View style={s.dot} />
      </View>
      <View style={s.names}>
        <Text style={s.nameText} numberOfLines={1}>
          {game.whiteName}
        </Text>
        <Text style={s.vs}>vs</Text>
        <Text style={s.nameText} numberOfLines={1}>
          {game.blackName}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={C.placeholder} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  // The list is a column of rows, so it gets the same cap as the other columns
  // rather than spreading two names across a tablet's whole width.
  listContent: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center' },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
  },
  title: { fontFamily: F.bold, fontSize: 22, color: C.text },
  count: { fontFamily: F.semiBold, fontSize: 13, color: C.subtext },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  rowPressed: { backgroundColor: C.card },
  dotWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.accentMuted,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.accent },
  names: { flex: 1 },
  nameText: { fontFamily: F.semiBold, fontSize: 14.5, color: C.text },
  vs: { fontFamily: F.regular, fontSize: 11, color: C.placeholder, marginVertical: 1 },

  emptyWrap: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: 8, paddingHorizontal: 36 },
  emptyTitle: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
  emptyHint: {
    fontFamily: F.regular,
    fontSize: 13,
    color: C.placeholder,
    textAlign: 'center',
    lineHeight: 19,
  },
});
