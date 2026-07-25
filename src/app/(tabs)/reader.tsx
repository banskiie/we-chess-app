import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import ReplayBoard, { type PgnLoadResult } from '@/components/chess/ReplayBoard';
import { importPgn, getAnalysis } from '@/api/analysis';
import { C, F } from '@/theme';

// Stop polling for analysis after this long — if the worker skipped the game
// (engine unavailable) or is badly backed up, we give up quietly and the board
// just shows without an eval bar rather than polling forever. Generous enough
// for a long master game (~80+ moves at depth 18 is well under a minute, but
// the worker may be busy with other jobs first).
const ANALYSIS_TIMEOUT_MS = 6 * 60 * 1000;
const POLL_INTERVAL_MS = 3000;

// The paste/upload UI lives inside ReplayBoard's own PGN editor (opened via the
// magnifying-glass button in its controls row) — this screen holds whatever PGN
// is currently loaded and, for each new one, kicks off backend Stockfish
// analysis so the eval bar works on arbitrary uploaded games (same
// import-then-poll flow the saved-game Analysis screen uses). whiteLabel/
// blackLabel are left unset unless the PGN named the players — ReplayBoard falls
// back to plain "White"/"Black" itself.
export default function Reader() {
  const [loaded, setLoaded] = useState<PgnLoadResult | null>(null);
  // The imported game's id, used to poll its analysis rows. Null while no PGN
  // is loaded or while the import request is still in flight.
  const [gameId, setGameId] = useState<string | null>(null);
  const pollStartedAt = useRef(0);

  const handlePgnLoad = useCallback(async (result: PgnLoadResult) => {
    setLoaded(result);
    setGameId(null);
    try {
      // Send the normalized single-game PGN so the backend parses exactly the
      // moves shown here (aligned per-move eval indices).
      const { gameId } = await importPgn(result.pgn);
      pollStartedAt.current = Date.now();
      setGameId(gameId);
    } catch {
      // Analysis is a nice-to-have — if the import fails (offline, server
      // down), the board still works, just without an eval bar.
    }
  }, []);

  // Poll the imported game's analysis until the worker writes its rows (the
  // backend saves them all at once when the pass finishes), then stop. Gives up
  // after ANALYSIS_TIMEOUT_MS so a skipped/stuck job doesn't poll forever.
  const { data: analysisRows } = useQuery({
    queryKey: ['reader-analysis', gameId],
    queryFn: () => getAnalysis(gameId!),
    enabled: !!gameId,
    refetchInterval: (query) => {
      const rows = query.state.data;
      if (rows && rows.length > 0) return false; // analysis is in
      if (Date.now() - pollStartedAt.current > ANALYSIS_TIMEOUT_MS) return false;
      return POLL_INTERVAL_MS;
    },
  });

  const analyzing = !!gameId && !(analysisRows && analysisRows.length > 0);

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.content}>
        <View style={s.titleRow}>
          <Text style={s.title}>Reader</Text>
          {analyzing ? (
            <View style={s.analyzing}>
              <ActivityIndicator size="small" color={C.accent} />
              <Text style={s.analyzingText}>Analyzing…</Text>
            </View>
          ) : null}
        </View>

        <View style={s.boardWrap}>
          <ReplayBoard
            moves={loaded?.moves ?? []}
            initialFen={loaded?.initialFen}
            analysisRows={analysisRows}
            whiteLabel={loaded?.whiteLabel}
            blackLabel={loaded?.blackLabel}
            onPgnLoad={handlePgnLoad}
          />
        </View>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  // Same top padding as the Games tab's scroll container so the header sits
  // at the same height as every other tab — no bottom padding, and no
  // horizontal padding, since the board needs to fill down to (and across)
  // the edges of the screen (the tab bar already reserves the bottom safe
  // area, and the title gets its own horizontal inset instead).
  content: { flex: 1, paddingTop: 20 },

  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 24,
  },
  title: { fontFamily: F.bold, fontSize: 28, color: C.text },
  analyzing: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  analyzingText: { fontFamily: F.semiBold, fontSize: 13, color: C.subtext },

  boardWrap: { flex: 1 },
});
