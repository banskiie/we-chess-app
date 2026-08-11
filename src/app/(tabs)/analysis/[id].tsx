import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Chess } from 'chess.js';
import { getGame } from '@/api/games';
import { getAnalysis } from '@/api/analysis';
import StudyBoard, { type StudyBoardHandle } from '@/components/chess/StudyBoard';
import { useEngine } from '@/engine/StockfishProvider';
import { StudySettingsSheet } from '@/study/StudySettingsSheet';
import { useStudyAnalysis } from '@/study/useStudyAnalysis';
import { useStudySettings } from '@/study/useStudySettings';
import { C, F } from '@/theme';

// Stable empty array — StudyBoard remounts the board when `moves` changes
// IDENTITY, so a fresh `[]` per render would remount it every time this screen
// re-renders (e.g. when the analysis query resolves after the game query).
const NO_MOVES: string[] = [];

// Post-game review. Uses the same board, engine plumbing and settings as the
// Study tab — the only difference is where the game comes from (a saved server
// game rather than an imported PGN) and that the PGN editor is view-only.
export default function AnalysisScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const focused = useIsFocused();

  const { data: game, isLoading: gameLoading } = useQuery({
    queryKey: ['game', id],
    queryFn: () => getGame(id),
    enabled: !!id,
  });

  // Server-side analysis, if the worker has run for this game. It only carries a
  // centipawn score per move — no lines — so it seeds the eval bar for an
  // immediate first paint and the on-device engine does the rest.
  const { data: analysisRows, isLoading: analysisLoading } = useQuery({
    queryKey: ['analysis', id],
    queryFn: () => getAnalysis(id),
    enabled: !!id,
  });

  const engine = useEngine();
  const settings = useStudySettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [boardIndex, setBoardIndex] = useState(0);
  const boardRef = useRef<StudyBoardHandle>(null);

  const moves = game?.movesJson ?? NO_MOVES;

  // Every position of the game (0 = initial, i = after move i) — what the engine
  // hook walks through. Memoized because its array identity is the hook's gate.
  const positions = useMemo(() => {
    const c = new Chess();
    const fens = [c.fen()];
    for (const uci of moves) {
      try {
        c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
        fens.push(c.fen());
      } catch {
        break;
      }
    }
    return fens;
  }, [moves]);

  // Position i is the one AFTER move i-1, which is the row that scored it — the
  // same mapping the old ReplayBoard used. Position 0 has no row.
  const seedEvals = useMemo(() => {
    if (!analysisRows?.length) return null;
    const byMove = new Map(analysisRows.map((r) => [r.moveIndex, r.evaluationCp]));
    return positions.map((_, i) => (i === 0 ? null : (byMove.get(i - 1) ?? null)));
  }, [analysisRows, positions]);

  const {
    moveEvals,
    moveLines,
    analyzing,
    progress: analysisProgress,
    analyzedDepth,
    analyzedDepths,
    showDepth,
    analyze,
  } = useStudyAnalysis({
    // Saved games aren't in the study library, so the completion marker is keyed
    // on the server game id. It shares the same table and the same position
    // cache as the Study tab.
    gameId: id ?? null,
    positions,
    active: focused,
    engine,
    autoDepth: settings.ready ? settings.moveDepth : null,
    seedEvals,
  });

  const handleAnalyze = useCallback(
    () => analyze(settings.moveDepth),
    [analyze, settings.moveDepth],
  );

  // Stepping the depth records the preference and, where that depth is already
  // analysed, swaps the move list to it from storage rather than re-running.
  const handleChangeDepth = useCallback(
    (n: number) => {
      settings.changeMoveDepth(n);
      showDepth(n);
    },
    [settings, showDepth],
  );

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
      <View style={styles.header}>
        <Pressable style={styles.backBtn} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={C.text} />
        </Pressable>
        <Text style={styles.title}>Analysis</Text>
        {/* View/download this game's PGN. StudyBoard owns the editor but not a
            way in — the Study tab puts its own button in its header, so this
            screen needs one too or the viewer is unreachable. */}
        <Pressable
          style={({ pressed }) => [styles.gearBtn, pressed && styles.gearBtnPressed]}
          onPress={() => boardRef.current?.openEditor()}
          accessibilityLabel="View PGN"
        >
          <Ionicons name="document-text-outline" size={18} color={C.subtext} />
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.gearBtn, pressed && styles.gearBtnPressed]}
          onPress={() => setSettingsOpen(true)}
          accessibilityLabel="Board settings"
        >
          <Ionicons name="settings-outline" size={18} color={C.subtext} />
        </Pressable>
      </View>

      {/* Player avatar rows sit directly above/below the board (StudyBoard
          renders them, swapping sides with Flip) — no separate header. */}
      <View style={styles.boardWrap}>
        <StudyBoard
          ref={boardRef}
          moves={moves}
          whiteLabel={white}
          blackLabel={black}
          // A real saved game: the PGN editor is a viewer with a download, and
          // there's nothing here to import into.
          pgnEditable={false}
          moveEvals={moveEvals}
          moveLines={moveLines}
          analyzing={analyzing}
          showArrows={settings.showArrows}
          visibleLines={settings.bestLines}
          analysisDepth={settings.moveDepth}
          analyzedDepth={analyzedDepth}
          analyzedDepths={analyzedDepths}
          analysisProgress={analysisProgress}
          onChangeAnalysisDepth={handleChangeDepth}
          onAnalyze={handleAnalyze}
        />
      </View>

      <StudySettingsSheet
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onFlip={() => boardRef.current?.flip()}
        settings={settings}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 12,
    paddingHorizontal: 16,
    // Tight: the board below is width-driven and the panels under it need the
    // remaining height, so this can't afford the old 24px.
    marginBottom: 8,
  },
  backBtn: { marginLeft: -6, padding: 6 },
  title: { flex: 1, fontFamily: F.bold, fontSize: 24, color: C.text },
  gearBtn: {
    width: 34,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: C.card,
  },
  gearBtnPressed: { backgroundColor: C.border },

  boardWrap: { flex: 1 },

  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  errorText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
});
