import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, TextInput, ToastAndroid, useWindowDimensions, View } from 'react-native';
import { Chess } from 'chess.js';
import { ChessboardRef } from 'react-native-chessboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
// The legacy module has the only API that can save a file directly to a
// user-chosen device folder (Storage Access Framework) rather than through the
// share sheet.
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';
import ChessBoard from './ChessBoard';
import { playMoveSound } from '@/audio/sounds';
import { C, F } from '@/theme';
import type { Color } from '@/types/api';
import { uciToMove } from '@/chess/uci';
import {
  evalToWhitePct,
  movesToPgn,
  normalizePgn,
  parsePgnHeaders,
  parsePgnText,
  readPickedFile,
  splitPgnGames,
  wasCapture,
  type PgnHeaders,
  type PgnLoadResult,
} from '@/chess/pgn';

// ─────────────────────────────────────────────────────────────────────────────
// StudyBoard — the standalone replay board for the Study tab. Step / flip / load
// PGN, with an eval bar fed by the on-device engine analyzing the current
// position (when the host wires one in). Whole-game analysis for the Games list
// is done separately by the host (reader.tsx).
// ─────────────────────────────────────────────────────────────────────────────

// Re-exported so callers can `import StudyBoard, { PgnLoadResult }` in one line.
export type { PgnLoadResult };

// Android SAF directory grants are persistable — once the user picks a folder
// (e.g. Downloads), remember it so future downloads save there silently.
const DOWNLOAD_DIR_KEY = 'pgn_download_dir_uri';
const EVAL_BAR_WIDTH = 14;
const EVAL_BAR_GAP = 0; // eval bar sits flush against the board
const EVAL_ANIM_MS = 350;
// Lichess-style eval gauge tick lines — evenly spaced every 12.5% (center at
// 50% is the "equal" line, drawn a bit stronger).
const EVAL_TICKS = [12.5, 25, 37.5, 50, 62.5, 75, 87.5];
// PlayerRow rendered height (36px avatar + 10px vertical padding each side) —
// subtracted from the measured section height so the board fits between the rows.
const PLAYER_ROW_HEIGHT = 56;

// ── EvalBar ────────────────────────────────────────────────────────────────

function EvalBar({ cp, flipped, boardHeight }: { cp: number | null; flipped: boolean; boardHeight: number }) {
  const animPct = useRef(new Animated.Value(evalToWhitePct(cp))).current;

  useEffect(() => {
    Animated.timing(animPct, {
      toValue: evalToWhitePct(cp),
      duration: EVAL_ANIM_MS,
      useNativeDriver: false,
    }).start();
  }, [cp]);

  const whiteH = animPct.interpolate({ inputRange: [0, 100], outputRange: [0, boardHeight] });
  const blackH = animPct.interpolate({ inputRange: [0, 100], outputRange: [boardHeight, 0] });

  return (
    <View style={[styles.evalBar, { height: boardHeight }]}>
      {flipped ? (
        <>
          <Animated.View style={[styles.evalBarWhite, { height: whiteH }]} />
          <Animated.View style={[styles.evalBarBlack, { height: blackH }]} />
        </>
      ) : (
        <>
          <Animated.View style={[styles.evalBarBlack, { height: blackH }]} />
          <Animated.View style={[styles.evalBarWhite, { height: whiteH }]} />
        </>
      )}
      {/* Lichess-style tick dividers overlaid across the fill. */}
      {EVAL_TICKS.map((pct) => (
        <View
          key={pct}
          style={[
            styles.evalTick,
            pct === 50 && styles.evalTickMid,
            { top: Math.round((pct / 100) * boardHeight) },
          ]}
        />
      ))}
    </View>
  );
}

// ── PlayerRow ──────────────────────────────────────────────────────────────

function PlayerRow({ label, color }: { label: string; color: Color }) {
  const isWhite = color === 'w';
  return (
    <View style={styles.playerRow}>
      <View style={[styles.playerAvatar, isWhite ? styles.avatarWhite : styles.avatarBlack]}>
        <Ionicons name="person" size={20} color={isWhite ? '#1C1C1E' : '#F2F2F7'} />
      </View>
      <Text style={styles.playerName} numberOfLines={1}>{label}</Text>
    </View>
  );
}

// ── component ──────────────────────────────────────────────────────────────

export type StudyBoardProps = {
  moves: string[];
  initialFen?: string;
  // Player names shown as avatar rows above/below the board — swap sides
  // automatically with Flip. Always shown; falls back to "White"/"Black".
  whiteLabel?: string;
  blackLabel?: string;
  // Called when the viewer loads a different PGN via the controls row's editor.
  // The host owns the actual moves/initialFen/label state (see reader.tsx).
  onPgnLoad?: (result: PgnLoadResult) => void;
  // Called when a MULTI-game PGN database is loaded — the host lists the games
  // under the "Games" tab and picks which one to show (see reader.tsx).
  onGamesLoad?: (games: { pgn: string; headers: PgnHeaders }[]) => void;
  // Whether the PGN editor lets the viewer change the PGN (editable textarea +
  // "Choose File"/"Set") vs. just view/download it. Defaults to true.
  pgnEditable?: boolean;
  // Per-move evals for the open game (white-POV centipawns), indexed by POSITION
  // (0 = initial, i = after move i). Precomputed by the host's engine, so the
  // eval bar just reads moveEvals[index] as you step — the board makes no engine
  // calls itself. null entries = that position isn't analyzed yet.
  moveEvals?: (number | null)[];
};

export default function StudyBoard({
  moves,
  initialFen,
  whiteLabel = 'White',
  blackLabel = 'Black',
  pgnEditable = true,
  onPgnLoad,
  onGamesLoad,
  moveEvals,
}: StudyBoardProps) {
  const boardRef = useRef<ChessboardRef>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  // Board sized to the MEASURED board section (the flex:1 area above the bottom
  // controls) — exactly like ReplayBoard, which fits the board to the view width
  // correctly. board = min(sectionWidth − evalBar, sectionHeight − playerRows).
  // Initial values are a screen estimate that onLayout corrects on mount.
  const evalBarSpace = EVAL_BAR_WIDTH + EVAL_BAR_GAP;
  const [sectionSize, setSectionSize] = useState({ width: screenWidth, height: screenHeight });
  const rowsHeight = PLAYER_ROW_HEIGHT * 2;
  const boardSize = Math.floor(
    Math.max(0, Math.min(sectionSize.width - evalBarSpace, sectionSize.height - rowsHeight)),
  );
  const boardSizeRef = useRef(boardSize);
  useEffect(() => {
    boardSizeRef.current = boardSize;
  }, [boardSize]);

  // boardKey/boardFen are stable during move navigation — they only change on
  // flip (remount at current position) or when the game changes (remount at
  // initial position), so react-native-chessboard doesn't re-init on every step.
  const [boardKey, setBoardKey] = useState(0);
  const [boardFen, setBoardFen] = useState<string | undefined>(initialFen);

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  // Mirror of index for reads inside async/imperative callbacks (avoids stale closure).
  const indexRef = useRef(0);

  // ── PGN editor ───────────────────────────────────────────────────────────
  const [editorVisible, setEditorVisible] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);

  // ── derived data ─────────────────────────────────────────────────────────

  const parsedMoves = useMemo(() => moves.map(uciToMove), [moves]);

  // Pre-computed FEN for every position — used by backward-snap and flip.
  const positions = useMemo(() => {
    const chess = new Chess(initialFen);
    const fens: string[] = [chess.fen()];
    for (const m of parsedMoves) {
      try {
        chess.move(m);
        fens.push(chess.fen());
      } catch {
        break;
      }
    }
    return fens;
  }, [parsedMoves, initialFen]);

  // Whenever a layout pass would actually change boardSize, force a fresh mount
  // at the current position so the library's shared piece positions don't drift.
  const onBoardSectionLayout = useCallback(
    (e: { nativeEvent: { layout: { width: number; height: number } } }) => {
      const { width, height } = e.nativeEvent.layout;
      const newSize = Math.floor(
        Math.max(0, Math.min(width - evalBarSpace, height - rowsHeight)),
      );
      if (newSize > 0 && newSize !== boardSizeRef.current) {
        setBoardFen(positions[indexRef.current]);
        setBoardKey((k) => k + 1);
      }
      setSectionSize({ width, height });
    },
    [positions, rowsHeight, evalBarSpace],
  );

  // ── sync ─────────────────────────────────────────────────────────────────

  useEffect(() => { indexRef.current = index; }, [index]);

  // When the game changes, remount the board at the initial position.
  useEffect(() => {
    setBoardFen(initialFen);
    setBoardKey((k) => k + 1);
    indexRef.current = 0;
    setIndex(0);
    setFlipped(false);
  }, [moves, initialFen]);

  // ── navigation ────────────────────────────────────────────────────────────

  const doStepForward = useCallback(() => {
    const cur = indexRef.current;
    if (cur >= parsedMoves.length) return;
    boardRef.current?.move(parsedMoves[cur]);
    playMoveSound(wasCapture(positions[cur], positions[cur + 1]));
    const next = cur + 1;
    indexRef.current = next;
    setIndex(next);
  }, [parsedMoves, positions]);

  const doStepBack = useCallback(() => {
    const cur = indexRef.current;
    if (cur <= 0) return;
    // Snap to the previous FEN but animate the undone piece sliding back.
    const undone = parsedMoves[cur - 1];
    const prevMove = cur - 2 >= 0 ? parsedMoves[cur - 2] : null;
    boardRef.current?.resetBoard(positions[cur - 1], {
      slide: { from: undone.to, to: undone.from },
      lastMove: prevMove ? { from: prevMove.from, to: prevMove.to } : null,
    });
    playMoveSound(wasCapture(positions[cur - 1], positions[cur]));
    const next = cur - 1;
    indexRef.current = next;
    setIndex(next);
  }, [parsedMoves, positions]);

  // ── flip ──────────────────────────────────────────────────────────────────

  const handleFlip = useCallback(() => {
    // The library doesn't support live flipped-prop changes — remount instead.
    setBoardFen(positions[indexRef.current]);
    setBoardKey((k) => k + 1);
    setFlipped((f) => !f);
  }, [positions]);

  // ── PGN editor actions ───────────────────────────────────────────────────

  // Load one OR many games from arbitrary PGN text. A single game goes straight
  // to the board (onPgnLoad); a multi-game database is handed to the host to list
  // under the "Games" tab (onGamesLoad).
  function loadFromText(text: string) {
    if (!text.trim()) return;
    const parts = splitPgnGames(text);
    if (parts.length === 0) {
      setDraftError('No games found in that PGN. Check the formatting and try again.');
      return;
    }
    if (parts.length === 1) {
      try {
        const result = parsePgnText(parts[0]);
        if (result.moves.length === 0) {
          setDraftError('No moves found in that PGN. Check the formatting and try again.');
          return;
        }
        setDraftError(null);
        setEditorVisible(false);
        onPgnLoad?.(result);
      } catch {
        setDraftError('That doesn’t look like valid PGN. Check the formatting and try again.');
      }
      return;
    }
    // Multi-game database — light header parse only (no moves), fast for 1000s.
    const games = parts.map((p) => ({ pgn: p, headers: parsePgnHeaders(p) }));
    setDraftError(null);
    setEditorVisible(false);
    onGamesLoad?.(games);
  }

  function handleSetPgn() {
    loadFromText(draftText);
  }

  // Prefill the editor with whatever game is on the board (view-only contexts)
  // or a blank textarea (Reader/Study, so opening it doesn't imply "here's
  // what's set").
  function openEditor() {
    setDraftText(pgnEditable ? '' : movesToPgn(parsedMoves, initialFen, whiteLabel, blackLabel));
    setDraftError(null);
    setEditorVisible(true);
  }

  async function handlePickFile() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*', // .pgn has no registered MIME type, so accept anything
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;

      const text = await readPickedFile(result.assets[0].uri);
      const parts = splitPgnGames(text);
      if (parts.length > 1) {
        // A multi-game database — don't dump megabytes into the TextInput (it
        // freezes). Parse the list directly and hand it to the host's Games tab.
        const games = parts.map((p) => ({ pgn: p, headers: parsePgnHeaders(p) }));
        setDraftError(null);
        setEditorVisible(false);
        onGamesLoad?.(games);
        return;
      }
      // Single game — show it in the editor for review before loading.
      setDraftText(parts[0] ?? normalizePgn(text));
      setDraftError(null);
    } catch (err) {
      console.error('handlePickFile failed:', err);
      setDraftError('Could not read that file.');
    }
  }

  // Saves the currently displayed PGN (view-only contexts) as a device file.
  async function handleDownloadPgn() {
    const filename = `${whiteLabel}_vs_${blackLabel}`.replace(/[^a-zA-Z0-9_.-]/g, '_');

    if (Platform.OS === 'android') {
      try {
        let dirUri = await SecureStore.getItemAsync(DOWNLOAD_DIR_KEY);

        const writeInto = (uri: string) =>
          LegacyFileSystem.StorageAccessFramework.createFileAsync(
            uri,
            `${filename}.pgn`,
            // MUST be octet-stream so SAF doesn't append a '.txt' to the .pgn name.
            'application/octet-stream',
          ).then((fileUri) => LegacyFileSystem.StorageAccessFramework.writeAsStringAsync(fileUri, draftText));

        if (dirUri) {
          try {
            await writeInto(dirUri);
            ToastAndroid.show(`Saved ${filename}.pgn`, ToastAndroid.SHORT);
            return;
          } catch {
            dirUri = null;
          }
        }

        const perm = await LegacyFileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (!perm.granted) return;
        await SecureStore.setItemAsync(DOWNLOAD_DIR_KEY, perm.directoryUri);
        await writeInto(perm.directoryUri);
        ToastAndroid.show(`Saved ${filename}.pgn`, ToastAndroid.SHORT);
      } catch {
        setDraftError('Could not download that file.');
      }
      return;
    }

    try {
      const file = new File(Paths.cache, `${filename}.pgn`);
      if (file.exists) file.delete();
      file.create();
      file.write(draftText);

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/x-chess-pgn',
          dialogTitle: 'Save PGN',
        });
      }
    } catch {
      setDraftError('Could not download that file.');
    }
  }

  // ── render ────────────────────────────────────────────────────────────────

  const atStart = index === 0;
  const atEnd = index === parsedMoves.length;

  // Whoever's at the bottom sees their own back rank — matches Flip.
  const topLabel = flipped ? whiteLabel : blackLabel;
  const topColor: Color = flipped ? 'w' : 'b';
  const bottomLabel = flipped ? blackLabel : whiteLabel;
  const bottomColor: Color = flipped ? 'b' : 'w';

  // Eval bar fill: the current position's eval (white-POV centipawns), read from
  // the precomputed per-move array. null → neutral 50/50 (not analyzed yet).
  const evalCp = moveEvals?.[index] ?? null;

  // PGN editor — replaces the board entirely (full page) so typing/pasting gets
  // real screen space.
  if (editorVisible) {
    return (
      <View style={styles.container}>
        <View style={styles.editorHeader}>
          <Pressable style={styles.editorBackBtn} onPress={() => setEditorVisible(false)}>
            <Ionicons name="chevron-back" size={20} color={C.text} />
            <Text style={styles.editorBackBtnText}>Back</Text>
          </Pressable>
          <Text style={styles.editorTitle}>{pgnEditable ? 'Set PGN' : 'PGN'}</Text>
          <View style={styles.editorBackBtn} />
        </View>

        <TextInput
          style={styles.editorInput}
          value={draftText}
          onChangeText={(t) => {
            setDraftText(t);
            if (draftError) setDraftError(null);
          }}
          placeholder={'[White "Player 1"]\n[Black "Player 2"]\n\n1. e4 e5 2. Nf3 Nc6 ...'}
          placeholderTextColor={C.placeholder}
          multiline
          editable={pgnEditable}
          autoCapitalize="none"
          autoCorrect={false}
          textAlignVertical="top"
        />

        {draftError ? <Text style={styles.editorErrorText}>{draftError}</Text> : null}

        {pgnEditable ? (
          <View style={styles.editorActions}>
            <Pressable style={styles.editorFileBtn} onPress={handlePickFile}>
              <Ionicons name="document-outline" size={16} color={C.subtext} />
              <Text style={styles.editorFileBtnText}>Choose File</Text>
            </Pressable>
            <Pressable
              style={[styles.editorSetBtn, !draftText.trim() && styles.editorSetBtnDisabled]}
              onPress={handleSetPgn}
              disabled={!draftText.trim()}
            >
              <Text style={styles.editorSetBtnText}>Set</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.editorActions}>
            <Pressable style={styles.editorSetBtn} onPress={handleDownloadPgn}>
              <Ionicons name="download-outline" size={16} color="#1C1C1E" />
              <Text style={styles.editorSetBtnText}>Download PGN</Text>
            </Pressable>
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Player rows + board (with eval bar), centered in the space above the
          bottom controls toolbar. */}
      <View style={styles.boardSection} onLayout={onBoardSectionLayout}>
        <PlayerRow label={topLabel} color={topColor} />

        <View style={[styles.boardRow, { height: boardSize }]}>
          <EvalBar cp={evalCp} flipped={flipped} boardHeight={boardSize} />
          <ChessBoard
            ref={boardRef}
            boardKey={boardKey}
            boardSize={boardSize}
            fen={boardFen}
            flipped={flipped}
            gestureEnabled={false}
          />
        </View>

        <PlayerRow label={bottomLabel} color={bottomColor} />
      </View>

      {/* Playback + Flip + PGN editor entry — a toolbar at the BOTTOM. */}
      <View style={styles.controls}>
        <CtrlBtn icon="chevron-back" disabled={atStart} onPress={doStepBack} />
        <CtrlBtn icon="chevron-forward" disabled={atEnd} onPress={doStepForward} />
        <CtrlBtn icon="swap-vertical-outline" onPress={handleFlip} />
        <CtrlBtn icon="search" onPress={openEditor} />
      </View>
    </View>
  );
}

// ── CtrlBtn ────────────────────────────────────────────────────────────────

function CtrlBtn({
  icon,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  disabled?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.ctrlBtn,
        pressed && !disabled && styles.ctrlBtnPressed,
        disabled && styles.ctrlBtnDisabled,
      ]}
      disabled={disabled}
      onPress={onPress}
    >
      <Ionicons name={icon} size={30} color={disabled ? C.border : C.text} />
    </Pressable>
  );
}

// ── styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  playerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarWhite: { backgroundColor: '#F2F2F7', borderColor: '#8E8E93' },
  avatarBlack: { backgroundColor: '#1C1C1E', borderColor: '#8E8E93' },
  playerName: { fontFamily: F.bold, fontSize: 16, color: C.text, flexShrink: 1 },

  boardSection: {
    flex: 1,
    justifyContent: 'center',
  },
  boardRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    alignSelf: 'center',
  },
  evalBar: {
    width: EVAL_BAR_WIDTH,
    marginRight: EVAL_BAR_GAP,
    overflow: 'hidden',
    backgroundColor: C.border,
  },
  evalBarBlack: { backgroundColor: '#1E1E1E' },
  evalBarWhite: { backgroundColor: '#EFEFEF' },
  // Horizontal tick line — a mid-gray that reads on both the white and black
  // halves of the bar (like Lichess's eval-gauge ticks). Thick + prominent.
  evalTick: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: '#808080',
  },
  evalTickMid: {
    height: 3,
    backgroundColor: '#B0B0B0',
  },

  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 12,
    paddingHorizontal: 8,
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  ctrlBtn: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 28,
  },
  ctrlBtnPressed: { backgroundColor: C.border },
  ctrlBtnDisabled: { opacity: 0.3 },

  // ── PGN editor ───────────────────────────────────────────────────────────
  editorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingTop: 8,
  },
  editorBackBtn: {
    width: 72,
    flexDirection: 'row',
    alignItems: 'center',
  },
  editorBackBtnText: { fontFamily: F.semiBold, fontSize: 15, color: C.text },
  editorTitle: { fontFamily: F.bold, fontSize: 18, color: C.text },
  editorInput: {
    flex: 1,
    margin: 16,
    backgroundColor: C.inputBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    color: C.text,
    fontFamily: F.regular,
    fontSize: 14,
  },
  editorErrorText: {
    fontFamily: F.semiBold,
    fontSize: 13,
    color: C.danger,
    marginHorizontal: 16,
    marginTop: -8,
    marginBottom: 8,
  },
  editorActions: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  editorFileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  editorFileBtnText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 15 },
  editorSetBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    backgroundColor: C.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorSetBtnDisabled: { opacity: 0.4 },
  editorSetBtnText: { fontFamily: F.bold, color: '#1C1C1E', fontSize: 15 },
});
