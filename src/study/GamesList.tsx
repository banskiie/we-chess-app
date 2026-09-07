import { memo, useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { PgnHeaders } from '@/chess/pgn';
import type { StoredEval } from '@/study/analysisCache';
import { PLAYED_FILE_ID, STUDY_FILE_ID } from '@/study/db';
import { gameTitle } from '@/study/gameTitle';
import { C, F } from '@/theme';

export type GameRow = {
  fileId: string;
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

const FileRow = memo(function FileRow({
  file,
  analyzed,
  expanded,
  onToggle,
  onRemove,
}: {
  file: LibraryFileRow;
  analyzed: number;
  expanded: boolean;
  onToggle: (fileId: string) => void;
  onRemove: (fileId: string) => void;
}) {
  const confirmRemove = () =>
    Alert.alert('Remove file?', `"${file.name}" and its games will be removed.`, [
      { text: 'Cancel', style: 'cancel' },
      // Saved analysis is keyed by position, not by game, so it survives and
      // stays useful to every other game — worth saying so here.
      { text: 'Remove', style: 'destructive', onPress: () => onRemove(file.id) },
    ]);

  // Two groups aren't imported files: copies made by branching, and games the
  // viewer actually played. Both get their own mark so the list says where a
  // game came from at a glance.
  const isStudy = file.id === STUDY_FILE_ID;
  const isPlayed = file.id === PLAYED_FILE_ID;
  const isReserved = isStudy || isPlayed;
  return (
    <Pressable
      style={[s.fileRow, isStudy && s.fileRowStudy, isPlayed && s.fileRowPlayed]}
      onPress={() => onToggle(file.id)}
    >
      <Ionicons
        name={expanded ? 'chevron-down' : 'chevron-forward'}
        size={16}
        color={C.subtext}
      />
      <Ionicons
        name={isStudy ? 'flask-outline' : isPlayed ? 'trophy-outline' : 'document-text-outline'}
        size={15}
        color={isStudy ? C.study : isPlayed ? C.accent : C.subtext}
      />
      <View style={s.fileNameWrap}>
        <Text style={s.fileName} numberOfLines={1}>
          {file.name}
        </Text>
        <Text style={s.fileMeta} numberOfLines={1}>
          {file.gameCount} {file.gameCount === 1 ? 'game' : 'games'} · {analyzed} analyzed
        </Text>
      </View>
      <Pressable hitSlop={10} onPress={confirmRemove}>
        <Ionicons name="trash-outline" size={18} color={C.subtext} />
      </Pressable>
    </Pressable>
  );
});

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
  onSelect: (id: string) => void;
}) {
  const h = game.headers;
  const players =
    h.white || h.black
      ? `${h.white ?? 'White'}${h.whiteElo ? ` (${h.whiteElo})` : ''}  vs  ` +
        `${h.black ?? 'Black'}${h.blackElo ? ` (${h.blackElo})` : ''}`
      : null;
  // A study is titled by its NAME — the whole reason it is given one. "White vs
  // Black" said nothing about which study it was, and told you even less when
  // several came off the same game. The players are still worth showing, so
  // they move to the second line rather than disappearing.
  const named = !!h.event && (game.fileId === STUDY_FILE_ID || !players);
  const title = gameTitle(h, game.fileId);
  const sub = named
    ? [players, h.date].filter(Boolean).join(' · ')
    : [h.event, h.date].filter(Boolean).join(' · ');
  return (
    <Pressable
      style={[s.row, selected && s.rowSelected]}
      onPress={() => onSelect(game.id)}
    >
      <Text style={s.num}>{index + 1}</Text>
      <View style={s.namesWrap}>
        <Text style={s.names} numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text style={s.sub} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {game.fileId === STUDY_FILE_ID || game.fileId === PLAYED_FILE_ID ? (
        <View style={s.copyTag}>
          <Ionicons
            name={game.fileId === STUDY_FILE_ID ? 'flask-outline' : 'trophy-outline'}
            size={11}
            color={game.fileId === STUDY_FILE_ID ? C.study : C.accent}
          />
        </View>
      ) : null}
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

export type LibraryFileRow = { id: string; name: string; gameCount: number };

// The list is a flat FlatList of two row kinds rather than nested lists: a
// section header per file and, when that file is expanded, its games. Nesting a
// FlatList per file would give up virtualisation, which matters at 1000+ games.
type ListItem =
  | { kind: 'file'; file: LibraryFileRow; analyzed: number; expanded: boolean }
  | { kind: 'game'; game: GameRow; index: number };

export function GamesList({
  files,
  games,
  selectedId,
  scanId,
  scanning,
  scannedCount,
  engineStatus,
  engineError,
  onSelect,
  onRemoveFile,
  onNewBlankBoard,
  storageError,
}: {
  files: LibraryFileRow[];
  games: GameRow[];
  selectedId: string | null;
  scanId: string | null; // game currently being analyzed (null when idle)
  scanning: boolean;
  scannedCount: number;
  engineStatus: 'loading' | 'ready' | 'unavailable' | 'error';
  engineError?: string | null;
  onSelect: (id: string) => void;
  onRemoveFile: (fileId: string) => void;
  /** Start a game from an empty board. Omitted in read-only contexts. */
  onNewBlankBoard?: () => void;
  /** Why the library could not be read, if it could not. An empty library and
   *  an unreadable one are identical in the data, so this is what separates
   *  "you have not added anything yet" from "nothing you add will be kept". */
  storageError?: string | null;
}) {
  // Expanded by default when there's only one file — collapsing a library of
  // one just hides everything behind an extra tap.
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const isExpanded = useCallback(
    (fileId: string) => (files.length === 1 ? !collapsed[fileId] : collapsed[fileId] === false),
    [files.length, collapsed],
  );

  const toggle = useCallback((fileId: string) => {
    setCollapsed((prev) => ({ ...prev, [fileId]: prev[fileId] === false }));
  }, []);

  const items = useMemo<ListItem[]>(() => {
    const byFile = new Map<string, GameRow[]>();
    for (const g of games) {
      const arr = byFile.get(g.fileId);
      if (arr) arr.push(g);
      else byFile.set(g.fileId, [g]);
    }
    const out: ListItem[] = [];
    for (const f of files) {
      const rows = byFile.get(f.id) ?? [];
      const analyzed = rows.reduce((n, g) => (g.eval ? n + 1 : n), 0);
      const expanded = isExpanded(f.id);
      out.push({ kind: 'file', file: f, analyzed, expanded });
      if (expanded) rows.forEach((g, i) => out.push({ kind: 'game', game: g, index: i }));
    }
    return out;
  }, [files, games, isExpanded]);

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) =>
      item.kind === 'file' ? (
        <FileRow
          file={item.file}
          analyzed={item.analyzed}
          expanded={item.expanded}
          onToggle={toggle}
          onRemove={onRemoveFile}
        />
      ) : (
        <Row
          game={item.game}
          index={item.index}
          selected={item.game.id === selectedId}
          scanning={scanning && item.game.id === scanId}
          onSelect={onSelect}
        />
      ),
    [selectedId, scanId, scanning, onSelect, toggle, onRemoveFile],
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
      {/* Above the library rather than inside it: it is how you ADD a game, so
          it must be reachable when the list below is still empty. Blue, matching
          the "For Study" group the new board lands in. */}
      {onNewBlankBoard ? (
        <Pressable
          style={({ pressed }) => [s.blankBtn, pressed && s.blankBtnPressed]}
          onPress={onNewBlankBoard}
        >
          <Ionicons name="add-circle-outline" size={17} color={C.study} />
          <Text style={s.blankBtnText}>New Blank Board</Text>
        </Pressable>
      ) : null}
      <FlatList
        data={items}
        renderItem={renderItem}
        keyExtractor={(it) => (it.kind === 'file' ? `f:${it.file.id}` : `g:${it.game.id}`)}
        // The tab is reachable before anything is loaded, so say what to do
        // rather than showing an empty pane.
        ListEmptyComponent={
          storageError ? (
            <View style={s.empty}>
              <Ionicons name="warning-outline" size={28} color={C.danger} />
              <Text style={[s.emptyText, { color: C.danger }]}>
                Your library could not be opened
              </Text>
              <Text style={s.emptyHint}>
                Games and analysis cannot be saved on this device, so this list
                stays empty however much you add. Reinstalling the app usually
                clears it.
              </Text>
              {/* The raw reason. Ugly, and worth it: without it a bug report is
                  "the list is empty", which is the one thing already known. */}
              <Text style={s.emptyDetail} selectable>
                {storageError}
              </Text>
            </View>
          ) : (
            <View style={s.empty}>
              <Ionicons name="folder-open-outline" size={28} color={C.placeholder} />
              <Text style={s.emptyText}>Your library is empty</Text>
              <Text style={s.emptyHint}>
                Use the + button to add a PGN, or start from an empty board above.
                Imported games stay here, so you only add a file once.
              </Text>
            </View>
          )
        }
        // No getItemLayout: rows are now two different heights, and a wrong
        // layout estimate scrolls to the wrong place. Virtualisation still
        // applies — this only costs measured (rather than assumed) offsets.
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
  blankBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginHorizontal: 12,
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.study,
    backgroundColor: C.studyMuted,
  },
  blankBtnPressed: { opacity: 0.7 },
  blankBtnText: { fontFamily: F.bold, fontSize: 14, color: C.study },
  empty: { alignItems: 'center', paddingTop: 56, paddingHorizontal: 32, gap: 8 },
  emptyText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
  emptyHint: {
    fontFamily: F.regular,
    fontSize: 13,
    color: C.placeholder,
    textAlign: 'center',
  },
  emptyDetail: {
    fontFamily: F.regular,
    fontSize: 11,
    color: C.subtext,
    textAlign: 'center',
    marginTop: 10,
    paddingHorizontal: 8,
  },
  scanStatus: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  scanText: { fontFamily: F.semiBold, fontSize: 12, color: C.subtext },

  fileRowStudy: { backgroundColor: C.studyMuted },
  fileRowPlayed: { backgroundColor: C.accentMuted },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: C.sheet,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  fileNameWrap: { flex: 1 },
  fileName: { fontFamily: F.bold, fontSize: 14, color: C.text },
  fileMeta: { fontFamily: F.regular, fontSize: 11.5, color: C.subtext, marginTop: 2 },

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
  // Marks a row as a branchable copy rather than the game as imported.
  copyTag: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: C.accentMuted,
  },
  num: { fontFamily: F.semiBold, fontSize: 12, color: C.placeholder, width: 34 },
  namesWrap: { flex: 1 },
  names: { fontFamily: F.semiBold, fontSize: 14, color: C.text },
  sub: { fontFamily: F.regular, fontSize: 11.5, color: C.subtext, marginTop: 2 },
  result: { fontFamily: F.bold, fontSize: 13, minWidth: 42, textAlign: 'right' },
  eval: { fontFamily: F.bold, fontSize: 13, minWidth: 44, textAlign: 'right' },
  evalPending: { fontFamily: F.regular, fontSize: 13, color: C.placeholder, minWidth: 44, textAlign: 'right' },
  evalSpin: { minWidth: 44 },
});
