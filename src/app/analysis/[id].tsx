import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { getGame } from '@/api/games';
import { getAnalysis } from '@/api/analysis';
import ReplayBoard from '@/components/chess/ReplayBoard';
import { C, F } from '@/theme';

const RESULT_LABEL: Record<string, string> = {
  '1-0': 'White wins',
  '0-1': 'Black wins',
  '1/2-1/2': 'Draw',
};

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
  const resultLabel = game.result ? (RESULT_LABEL[game.result] ?? game.result) : null;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Game header */}
      <View style={styles.header}>
        <View style={styles.playerRow}>
          <View style={[styles.dot, styles.dotWhite]} />
          <Text style={styles.playerName}>{white}</Text>
        </View>
        <Text style={styles.vs}>vs</Text>
        <View style={styles.playerRow}>
          <View style={[styles.dot, styles.dotBlack]} />
          <Text style={styles.playerName}>{black}</Text>
        </View>
        {resultLabel && (
          <View style={styles.resultBadge}>
            <Text style={styles.resultBadgeText}>{resultLabel}</Text>
          </View>
        )}
      </View>

      {/* Replay board */}
      <ReplayBoard
        moves={game.movesJson ?? []}
        analysisRows={analysisRows}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  content: { paddingBottom: 32 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },

  header: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 20,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dot: { width: 12, height: 12, borderRadius: 6 },
  dotWhite: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#8E8E93' },
  dotBlack: { backgroundColor: '#1C1C1E', borderWidth: 1, borderColor: '#8E8E93' },
  playerName: { fontFamily: F.bold, fontSize: 18, color: C.text },
  vs: { fontFamily: F.regular, fontSize: 13, color: C.subtext },

  resultBadge: {
    marginTop: 4,
    backgroundColor: C.card,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  resultBadgeText: { fontFamily: F.semiBold, fontSize: 13, color: C.text },
});
