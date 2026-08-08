import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { getGame } from '@/api/games';
import { getAnalysis } from '@/api/analysis';
import ReplayBoard from '@/components/chess/ReplayBoard';
import { C, F } from '@/theme';

// Stable empty array — ReplayBoard remounts the board when `moves` changes
// IDENTITY, so a fresh `[]` per render would remount it every time this screen
// re-renders (e.g. when the analysis query resolves after the game query).
const NO_MOVES: string[] = [];

export default function AnalysisScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  const { data: game, isLoading: gameLoading } = useQuery({
    queryKey: ['game', id],
    queryFn: () => getGame(id),
    enabled: !!id,
  });

  const { data: analysisRows, isLoading: analysisLoading } = useQuery({
    queryKey: ['analysis', id],
    queryFn: () => getAnalysis(id),
    enabled: !!id,
  });

  if (gameLoading || analysisLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={C.accent} />
      </View>
    );
  }

  if (!game) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>Game not found.</Text>
      </View>
    );
  }

  const white = game.whitePlayer?.username || game.whitePlayerName || 'White';
  const black = game.blackPlayer?.username || game.blackPlayerName || 'Black';

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      {/* Same title styling as the Games tab header, plus a back button
          since this is pushed from the User tab's game list. */}
      <View style={styles.header}>
        <Pressable style={styles.backBtn} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={C.text} />
        </Pressable>
        <Text style={styles.title}>Analysis</Text>
      </View>

      {/* Player avatar rows sit directly above/below the board (ReplayBoard
          renders them, swapping sides with Flip) — no separate header. */}
      <View style={styles.boardWrap}>
        <ReplayBoard
          moves={game.movesJson ?? NO_MOVES}
          analysisRows={analysisRows}
          whiteLabel={white}
          blackLabel={black}
          pgnEditable={false}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 20,
    paddingHorizontal: 20,
    marginBottom: 24,
  },
  backBtn: { marginLeft: -6, padding: 6 },
  title: { fontFamily: F.bold, fontSize: 28, color: C.text },

  boardWrap: { flex: 1 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
});
