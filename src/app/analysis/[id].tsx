import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { getGame } from '@/api/games';
import { getAnalysis } from '@/api/analysis';
import ReplayBoard, { type ReplayStatus } from '@/components/chess/ReplayBoard';
import { C, F } from '@/theme';

const RESULT_LABEL: Record<string, string> = {
  '1-0': 'White wins',
  '0-1': 'Black wins',
  '1/2-1/2': 'Draw',
};

// "how the game ended" suffix appended to the winner line.
const REASON_SUFFIX: Record<string, string> = {
  checkmate: 'by checkmate',
  resign: 'by resignation',
  abandonment: 'by abandonment',
  abandoned: 'by abandonment',
  timeout: 'on time',
};

// e.g. "White wins by resignation", "Black wins by checkmate", "Draw".
function outcomeText(result: string | null, finishReason: string | null): string | null {
  if (!result) return null;
  const base = RESULT_LABEL[result] ?? result;
  if (result === '1/2-1/2') {
    return finishReason === 'stalemate' ? 'Draw by stalemate' : base;
  }
  const suffix = finishReason ? REASON_SUFFIX[finishReason] : null;
  return suffix ? `${base} ${suffix}` : base;
}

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

  // Navigation status for the move currently being viewed (from ReplayBoard).
  const [status, setStatus] = useState<ReplayStatus>({ atStart: true, atEnd: false, commentary: null });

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
  const resultLabel = outcomeText(game.result, game.finishReason);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Game header */}
      <View style={styles.header}>
        <View style={styles.playersRow}>
          <View style={styles.playerRow}>
            <View style={[styles.dot, styles.dotWhite]} />
            <Text style={styles.playerName} numberOfLines={1}>{white}</Text>
          </View>
          <Text style={styles.vs}>vs</Text>
          <View style={styles.playerRow}>
            <View style={[styles.dot, styles.dotBlack]} />
            <Text style={styles.playerName} numberOfLines={1}>{black}</Text>
          </View>
        </View>
        {status.atStart ? (
          <Text style={[styles.headline, styles.headlineMuted]} numberOfLines={1}>Game start.</Text>
        ) : status.atEnd && (status.commentary || resultLabel) ? (
          // Final position: combine the last move's commentary with the outcome.
          <Text style={styles.headline} numberOfLines={2}>
            {status.commentary && (
              <Text>
                {status.commentary.side} {status.commentary.lead}{' '}
                <Text style={[styles.headlineKey, { color: status.commentary.color }]}>
                  {status.commentary.key}
                </Text>
                , {status.commentary.san}.{resultLabel ? ' ' : ''}
              </Text>
            )}
            {resultLabel ? `${resultLabel}.` : ''}
          </Text>
        ) : status.commentary ? (
          <Text style={styles.headline} numberOfLines={1}>
            {status.commentary.side} {status.commentary.lead}{' '}
            <Text style={[styles.headlineKey, { color: status.commentary.color }]}>
              {status.commentary.key}
            </Text>
            , {status.commentary.san}.
          </Text>
        ) : null}
      </View>

      {/* Replay board — fills the remaining viewport; navbar pins to the bottom */}
      <ReplayBoard
        moves={game.movesJson ?? []}
        analysisRows={analysisRows}
        onStatusChange={setStatus}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },

  header: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  playersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotWhite: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#8E8E93' },
  dotBlack: { backgroundColor: '#1C1C1E', borderWidth: 1, borderColor: '#8E8E93' },
  playerName: { fontFamily: F.bold, fontSize: 15, color: C.text, flexShrink: 1 },
  vs: { fontFamily: F.regular, fontSize: 12, color: C.subtext },

  headline: { fontFamily: F.semiBold, fontSize: 14, color: C.text },
  headlineKey: { fontFamily: F.bold },
  headlineMuted: { color: C.subtext },
});
