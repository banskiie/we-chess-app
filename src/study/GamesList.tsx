import { memo, useCallback } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { PgnHeaders } from '@/chess/pgn';
import type { StoredEval } from '@/study/analysisCache';
import { C, F } from '@/theme';

export type GameRow = {
  id: string;
  headers: PgnHeaders;
  eval?: StoredEval | null;
};

const ROW_H = 66;

// White-POV eval → short label ("+0.34", "-1.2", "M3").
function fmtEval(e: StoredEval): string {
  if (e.mate != null) return e.mate === 0 ? '#' : e.mate > 0 ? `M${e.mate}` : `-M${Math.abs(e.mate)}`;
  if (e.cp == null) return '';
  const v = e.cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

function evalColor(e: StoredEval): string {
  const v = e.mate != null ? (e.mate > 0 ? 999 : -999) : (e.cp ?? 0) / 100;
  if (v > 0.6) return '#8bc34a'; // white clearly better
  if (v < -0.6) return C.danger; // black clearly better
  return C.subtext;
}

const RESULT_TINT: Record<string, string> = {
  '1-0': '#F2F2F7',
  '0-1': '#8E8E93',
  '1/2-1/2': C.subtext,
};

const Row = memo(function Row({
  game,
  index,
  selected,
  scanning,
  onSelect,
}: {
  game: GameRow;
  index: number;
  selected: boolean;
  scanning: boolean; // this row is the one currently being analyzed
  onSelect: (i: number) => void;
}) {
  const h = game.headers;
  const sub = [h.event, h.date].filter(Boolean).join(' · ');
  return (
    <Pressable
      style={[s.row, selected && s.rowSelected]}
      onPress={() => onSelect(index)}
    >
      <Text style={s.num}>{index + 1}</Text>
      <View style={s.namesWrap}>
        <Text style={s.names} numberOfLines={1}>
          {h.white || 'White'}
          {h.whiteElo ? ` (${h.whiteElo})` : ''}
          {'  vs  '}
          {h.black || 'Black'}
          {h.blackElo ? ` (${h.blackElo})` : ''}
        </Text>
        {sub ? (
          <Text style={s.sub} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {h.result && h.result !== '*' ? (
        <Text style={[s.result, { color: RESULT_TINT[h.result] ?? C.subtext }]}>{h.result}</Text>
      ) : null}
      {game.eval ? (
        <Text style={[s.eval, { color: evalColor(game.eval) }]}>{fmtEval(game.eval)}</Text>
      ) : scanning ? (
        <ActivityIndicator size="small" color={C.subtext} style={s.evalSpin} />
      ) : (
        <Text style={s.evalPending}>–</Text>
      )}
    </Pressable>
  );
});

export function GamesList({
  games,
  selectedIndex,
  scanIndex,
  scanning,
  scannedCount,
  engineStatus,
  engineError,
  onSelect,
}: {
  games: GameRow[];
  selectedIndex: number;
  scanIndex: number; // index currently being analyzed (-1 when idle)
  scanning: boolean;
  scannedCount: number;
  engineStatus: 'loading' | 'ready' | 'unavailable' | 'error';
  engineError?: string | null;
  onSelect: (index: number) => void;
}) {
  const renderItem = useCallback(
    ({ item, index }: { item: GameRow; index: number }) => (
      <Row
        game={item}
        index={index}
        selected={index === selectedIndex}
        scanning={scanning && index === scanIndex}
        onSelect={onSelect}
      />
    ),
    [selectedIndex, scanIndex, scanning, onSelect],
  );

  return (
    <View style={s.container}>
      <View style={s.header}>
        <Text style={s.headerCount}>
          {games.length} {games.length === 1 ? 'game' : 'games'}
        </Text>
        <View style={s.scanStatus}>
          {engineStatus !== 'ready' ? (
            <>
              {engineStatus === 'loading' ? (
                <ActivityIndicator size="small" color={C.subtext} />
              ) : (
                <Ionicons name="warning-outline" size={16} color={C.danger} />
              )}
              <Text style={[s.scanText, engineStatus === 'error' && { color: C.danger }]} numberOfLines={1}>
                {engineStatus === 'loading'
                  ? 'Engine loading…'
                  : engineStatus === 'unavailable'
                    ? 'Engine unavailable'
                    : `Engine error: ${engineError ?? 'unknown'}`}
              </Text>
            </>
          ) : (
            <>
              {scanning ? (
                <ActivityIndicator size="small" color={C.accent} />
              ) : (
                <Ionicons name="checkmark-done" size={16} color={C.subtext} />
              )}
              <Text style={s.scanText}>
                {scanning
                  ? `Analyzing ${scannedCount}/${games.length}`
                  : `Analyzed ${scannedCount}/${games.length}`}
              </Text>
            </>
          )}
        </View>
      </View>
      <FlatList
        data={games}
        renderItem={renderItem}
        keyExtractor={(g, i) => `${g.id}:${i}`}
        // The tab is reachable before anything is loaded, so say what to do
        // rather than showing an empty pane.
        ListEmptyComponent={
          <View style={s.empty}>
            <Ionicons name="document-outline" size={28} color={C.placeholder} />
            <Text style={s.emptyText}>No games loaded</Text>
            <Text style={s.emptyHint}>
              Open a PGN from the Board tab to list its games here.
            </Text>
          </View>
        }
        getItemLayout={(_, index) => ({ length: ROW_H, offset: ROW_H * index, index })}
        initialNumToRender={16}
        windowSize={11}
        removeClippedSubviews
      />
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    backgroundColor: C.card,
  },
  headerCount: { fontFamily: F.bold, fontSize: 14, color: C.text },
  empty: { alignItems: 'center', paddingTop: 56, paddingHorizontal: 32, gap: 8 },
  emptyText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
  emptyHint: {
    fontFamily: F.regular,
    fontSize: 13,
    color: C.placeholder,
    textAlign: 'center',
  },
  scanStatus: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  scanText: { fontFamily: F.semiBold, fontSize: 12, color: C.subtext },

  row: {
    height: ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  rowSelected: { backgroundColor: C.accentMuted },
  num: { fontFamily: F.semiBold, fontSize: 12, color: C.placeholder, width: 34 },
  namesWrap: { flex: 1 },
  names: { fontFamily: F.semiBold, fontSize: 14, color: C.text },
  sub: { fontFamily: F.regular, fontSize: 11.5, color: C.subtext, marginTop: 2 },
  result: { fontFamily: F.bold, fontSize: 13, minWidth: 42, textAlign: 'right' },
  eval: { fontFamily: F.bold, fontSize: 13, minWidth: 44, textAlign: 'right' },
  evalPending: { fontFamily: F.regular, fontSize: 13, color: C.placeholder, minWidth: 44, textAlign: 'right' },
  evalSpin: { minWidth: 44 },
});
