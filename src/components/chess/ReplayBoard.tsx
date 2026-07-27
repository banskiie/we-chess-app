import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, TextInput, ToastAndroid, useWindowDimensions, View } from 'react-native';
import { Chess } from 'chess.js';
import { ChessboardRef } from 'react-native-chessboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
// The new `File` API only reads real file:// paths reliably — Android's
// document picker can hand back a content:// URI it doesn't resolve, so
// reading picked files goes through the legacy resolver-aware API instead.
// The legacy module also has the only API that can save a file directly to
// a user-chosen device folder (Storage Access Framework) rather than
// through the share sheet.
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';
import ChessBoard from './ChessBoard';
import { playMoveSound } from '@/audio/sounds';
import { C, F } from '@/theme';
import type { AnalysisRow, Color } from '@/types/api';
import { uciToMove } from '@/chess/uci';

// Pieces in a FEN's placement field — a capture leaves fewer, so comparing two
// adjacent positions tells us whether a step traversed a capture (for the SFX).
const fenPieceCount = (fen: string) =>
  (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length;

// Did the move between two positions capture a piece?
const wasCapture = (before?: string, after?: string) =>
  !!before && !!after && fenPieceCount(after) < fenPieceCount(before);

const STARTING_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Android SAF directory grants are persistable — once the user picks a
// folder (e.g. Downloads), remember it so every future download saves there
// silently instead of prompting a folder picker every single time.
const DOWNLOAD_DIR_KEY = 'pgn_download_dir_uri';
const EVAL_BAR_WIDTH = 14;
const EVAL_BAR_GAP = 4;
const EVAL_ANIM_MS = 350;
// Matches playerRow's actual rendered height (36px avatar + 10px vertical
// padding on each side) — subtracted from the available height so the board
// is sized to leave the rows snug against it instead of centering the board
// alone within the leftover flex space (which pushed the rows apart).
const PLAYER_ROW_HEIGHT = 56;

export type PgnLoadResult = {
  moves: string[];
  initialFen: string;
  // The cleaned single-game PGN text that was actually parsed (BOM stripped,
  // first game only). The host sends THIS — not the raw upload — to the
  // analysis API so the backend parses exactly the same moves shown here,
  // keeping per-move eval indices aligned.
  pgn: string;
  // Present only when the PGN's [White "..."]/[Black "..."] headers were
  // actually set — absent (not a placeholder string) so callers can fall
  // back to their own default White/Black labels.
  whiteLabel?: string;
  blackLabel?: string;
};

// ── helpers ────────────────────────────────────────────────────────────────

// Real-world .pgn files break chess.js in two common ways that have nothing to
// do with the moves being invalid:
//   1. A leading UTF-8 BOM (common in Windows-exported files) — chess.js sees
//      the BOM as an unexpected token before the first tag.
//   2. Multiple games in one file (a "download all my games" export) — chess.js
//      1.4.0's loadPgn only parses a single game and throws on the second
//      game's tag block.
// Strip the BOM and keep only the first game so these files load instead of
// erroring. (The Reader shows one game at a time; the first is a sane default.)
function normalizePgn(pgnText: string): string {
  const noBom = pgnText.replace(/^﻿/, '');
  const lines = noBom.split(/\r?\n/);
  const kept: string[] = [];
  let seenMovetext = false;
  for (const line of lines) {
    const t = line.trim();
    const isTag = t.startsWith('[') && t.endsWith(']');
    // A tag line after this game's movetext begins the NEXT game → stop here.
    if (isTag && seenMovetext) break;
    if (t.length > 0 && !isTag) seenMovetext = true;
    kept.push(line);
  }
  return kept.join('\n').trim();
}

// Read a picked file's text robustly across environments. The proper
// expo-file-system reader is reliable in standalone/dev builds (where
// `fetch('file://…')` support is not guaranteed), but can throw in Expo Go —
// the picker's shared-cache path falls outside the app's scoped sandbox there.
// fetch, whose file:// support goes through RN's native networking, covers that
// case, so we try the file API first and fall back to fetch.
async function readPickedFile(uri: string): Promise<string> {
  try {
    return await LegacyFileSystem.readAsStringAsync(uri);
  } catch {
    const res = await fetch(uri);
    return await res.text();
  }
}

// Replay UCI moves through chess.js's PGN parser. Throws (caught by the
// caller) on malformed PGN — chess.js's own parse error message is passed
// through since it's already specific (e.g. "unexpected token at move 4").
function parsePgnText(pgnText: string): PgnLoadResult {
  const pgn = normalizePgn(pgnText);
  const chess = new Chess();
  chess.loadPgn(pgn);
  const headers = chess.header();
  const moves = chess
    .history({ verbose: true })
    .map((m) => m.from + m.to + (m.promotion || ''));
  // chess.js fills unset PGN headers with a literal "?" — treat that the
  // same as absent so it falls back to the default White/Black labels below.
  const whiteLabel = headers.White && headers.White !== '?' ? headers.White : undefined;
  const blackLabel = headers.Black && headers.Black !== '?' ? headers.Black : undefined;
  return { moves, pgn, initialFen: headers.FEN || STARTING_FEN, whiteLabel, blackLabel };
}

// Inverse of parsePgnText — renders the currently displayed game back out as
// PGN text, so opening the editor shows what's actually on the board instead
// of a blank textarea.
function movesToPgn(
  parsedMoves: { from: string; to: string; promotion?: string }[],
  initialFen: string | undefined,
  whiteLabel: string | undefined,
  blackLabel: string | undefined,
): string {
  const chess = new Chess(initialFen);
  chess.header('White', whiteLabel || 'White', 'Black', blackLabel || 'Black');
  for (const m of parsedMoves) {
    try { chess.move(m); } catch { break; }
  }
  return chess.pgn();
}

// White's win probability (0–100) from a white-POV centipawn eval.
// Lichess' logistic model: Win% = 50 + 50 * (2 / (1 + e^(-0.00368208 * cp)) - 1).
// Mate scores pin the bar fully.
function evalToWhitePct(cp: number | null): number {
  if (cp === null) return 50;
  if (cp >= 10000) return 100;
  if (cp <= -10000) return 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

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

  // Normal:  black player at top of screen → black fill at top, white at bottom.
  // Flipped: white player at top of screen → white fill at top, black at bottom.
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

      {/* Labels anchored to their player's edge so the meaning is always clear */}
      <Text style={[styles.evalLabel, { top: 4, color: flipped ? '#333' : '#ddd' }]}>
        {flipped ? 'W' : 'B'}
      </Text>
      <Text style={[styles.evalLabel, { bottom: 4, color: flipped ? '#ddd' : '#333' }]}>
        {flipped ? 'B' : 'W'}
      </Text>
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

export type ReplayBoardProps = {
  moves: string[];
  initialFen?: string;
  // Drives the eval bar's fill only — no move-by-move analysis text is shown.
  analysisRows?: AnalysisRow[];
  // Player names shown as avatar rows above/below the board (chess.com
  // style) — swap sides automatically with Flip. Always shown; falls back
  // to plain "White"/"Black" when unset (e.g. no name in the loaded PGN).
  whiteLabel?: string;
  blackLabel?: string;
  // Called when the viewer loads a different PGN via the controls row's
  // magnifying-glass editor. The host owns the actual moves/initialFen/label
  // state (see reader.tsx and analysis/[id].tsx) — this component never
  // mutates its own `moves`/`initialFen`/`whiteLabel`/`blackLabel` props
  // directly.
  onPgnLoad?: (result: PgnLoadResult) => void;
  // Whether the PGN editor lets the viewer actually change the PGN (textarea
  // editable, "Choose File"/"Set" shown) vs. just view it (e.g. a real saved
  // game's Analysis screen, where the textarea is read-only and there's
  // nothing to "set" from). Defaults to true (Reader tab behaviour).
  pgnEditable?: boolean;
};

export default function ReplayBoard({
  moves,
  initialFen,
  analysisRows,
  whiteLabel = 'White',
  blackLabel = 'Black',
  pgnEditable = true,
  onPgnLoad,
}: ReplayBoardProps) {
  const boardRef = useRef<ChessboardRef>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  // The eval bar is always shown. Before engine analysis arrives (the Reader
  // imports each PGN and analysis lands a bit later) it sits neutral at 50/50,
  // then animates to the real evals as they come in — a stable layout rather
  // than the bar popping in and resizing the board mid-view.
  const showEvalBar = true;
  const evalBarSpace = EVAL_BAR_WIDTH + EVAL_BAR_GAP;

  // The board is sized to fit the space actually available to the whole
  // section (measured via onLayout on boardSection, below) minus the player
  // rows' own height — NOT raw screen width/height — so the column never
  // grows taller than the viewport and clips the navbar, and so leftover
  // slack collapses around the whole (rows + board) group instead of
  // stretching a flexed board area and pushing the rows away from the board.
  // Initial values are a screen-based estimate that onLayout corrects on
  // mount (while still at the start position).
  const [sectionSize, setSectionSize] = useState({ width: screenWidth, height: screenHeight });
  const rowsHeight = PLAYER_ROW_HEIGHT * 2;
  const boardSize = Math.floor(
    Math.max(0, Math.min(sectionSize.width - evalBarSpace, sectionSize.height - rowsHeight)),
  );
  // Tracks the last COMMITTED boardSize so onBoardSectionLayout (below) can tell
  // whether a new layout pass actually changes pieceSize, not just raw
  // width/height (e.g. height growing while width stays the limiting factor).
  const boardSizeRef = useRef(boardSize);
  useEffect(() => {
    boardSizeRef.current = boardSize;
  }, [boardSize]);

  // boardKey and boardFen are stable during move navigation — they only change
  // on flip (remount at current position) or when the game changes (remount at
  // initial position). This prevents react-native-chessboard from re-initialising
  // on every step.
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

  // Pre-computed FEN for every position — used only by backward-snap and flip.
  const positions = useMemo(() => {
    const chess = new Chess(initialFen);
    const fens: string[] = [chess.fen()];
    for (const m of parsedMoves) {
      try { chess.move(m); fens.push(chess.fen()); }
      catch { break; }
    }
    return fens;
  }, [parsedMoves, initialFen]);

  // The chessboard library's piece positions are shared values only updated
  // by move/flip animations — they don't automatically resync if pieceSize
  // changes underneath them (e.g. onLayout settling to a different value a
  // frame after mount, which now also happens whenever the player-name rows
  // above/below the board mount/unmount). Left alone, that desync shows up
  // as pieces sitting a few pixels off their square, worse after every move.
  // Fix: whenever a layout pass would actually change boardSize, force a
  // fresh mount at the current position instead of letting it drift.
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
    // Animate the piece forward via the imperative move API.
    boardRef.current?.move(parsedMoves[cur]);
    playMoveSound(wasCapture(positions[cur], positions[cur + 1]));
    const next = cur + 1;
    indexRef.current = next;
    setIndex(next);
  }, [parsedMoves, positions]);

  const doStepBack = useCallback(() => {
    const cur = indexRef.current;
    if (cur <= 0) return;
    // Snap to the pre-computed FEN for the previous position, but animate the
    // undone piece sliding back (to → from). resetBoard() is synchronous so
    // rapid successive calls never conflict, unlike undo() whose async
    // animation caused the "double-step" bug; the `slide` option gives us the
    // animation without that async behaviour.
    const undone = parsedMoves[cur - 1];
    const prevMove = cur - 2 >= 0 ? parsedMoves[cur - 2] : null;
    boardRef.current?.resetBoard(positions[cur - 1], {
      slide: { from: undone.to, to: undone.from },
      // Re-highlight the move that produced the position we're landing on.
      lastMove: prevMove ? { from: prevMove.from, to: prevMove.to } : null,
    });
    // Sound for the ply being traversed (the undone move) — capture sound if
    // that move had taken a piece.
    playMoveSound(wasCapture(positions[cur - 1], positions[cur]));
    const next = cur - 1;
    indexRef.current = next;
    setIndex(next);
  }, [parsedMoves, positions]);

  // ── flip ──────────────────────────────────────────────────────────────────

  const handleFlip = useCallback(() => {
    // Remount at the current position with the new orientation.
    // The library doesn't support live flipped-prop changes so a remount is needed.
    setBoardFen(positions[indexRef.current]);
    setBoardKey((k) => k + 1);
    setFlipped((f) => !f);
  }, [positions]);

  // ── PGN editor actions ───────────────────────────────────────────────────

  function loadDraftText(text: string) {
    if (!text.trim()) return
    try {
      const result = parsePgnText(text)
      if (result.moves.length === 0) {
        setDraftError('No moves found in that PGN. Check the formatting and try again.')
        return
      }
      setDraftError(null)
      setEditorVisible(false)
      onPgnLoad?.(result)
    } catch {
      // chess.js's raw parser exception is a technical, chess.js-flavored
      // string — not something to show a user. One consistent message
      // covers every malformed-PGN case instead.
      setDraftError('That doesn’t look like valid PGN. Check the formatting and try again.')
    }
  }

  function handleSetPgn() {
    loadDraftText(draftText)
  }

  // Prefill the editor with whatever game is currently on the board (rather
  // than a blank textarea) so opening it doubles as a "view/copy this PGN"
  // action, and only a fresh paste/file pick replaces it.
  function openEditor() {
    // View-only contexts (a real saved game's Analysis screen) autofill with
    // the actual game PGN, since there's nothing to type — it's just a
    // viewer. The Reader tab (pgnEditable) always starts blank instead, even
    // if a PGN was already loaded, so opening the editor doesn't imply
    // "here's what's currently set."
    setDraftText(pgnEditable ? '' : movesToPgn(parsedMoves, initialFen, whiteLabel, blackLabel))
    setDraftError(null)
    setEditorVisible(true)
  }

  async function handlePickFile() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*', // .pgn has no registered MIME type, so accept anything
        copyToCacheDirectory: true,
      })
      if (result.canceled || !result.assets?.[0]) return

      const text = await readPickedFile(result.assets[0].uri)
      // Reduce to the first game BEFORE filling the textarea. Multi-game
      // databases can be huge (a real master-games .pgn is 2.6MB / 3400+ games
      // / 66k lines) — putting all of that in a multiline TextInput freezes the
      // app. normalizePgn keeps only the first game (what the reader shows),
      // so the textarea stays small and responsive. The user still reviews it
      // and commits with "Set".
      setDraftText(normalizePgn(text))
      setDraftError(null)
    } catch (err) {
      console.error('handlePickFile failed:', err)
      setDraftError('Could not read that file.')
    }
  }

  // Saves the currently displayed PGN (view-only contexts only — the
  // editor's textarea is prefilled with it) as an actual file on the device.
  async function handleDownloadPgn() {
    const filename = `${whiteLabel}_vs_${blackLabel}`.replace(/[^a-zA-Z0-9_.-]/g, '_')

    // Android has a real "save to a folder" flow via the Storage Access
    // Framework — the user picks a destination directory (e.g. Downloads)
    // once, and it's remembered for next time, so subsequent downloads save
    // silently with no picker at all — same as any other app. There's no
    // equivalent iOS API; the share sheet's own "Save to Files" is the
    // idiomatic way to do this there.
    if (Platform.OS === 'android') {
      try {
        let dirUri = await SecureStore.getItemAsync(DOWNLOAD_DIR_KEY);

        const writeInto = (uri: string) =>
          LegacyFileSystem.StorageAccessFramework.createFileAsync(
            uri,
            `${filename}.pgn`,
            // MUST be 'application/octet-stream', not 'text/plain'. SAF appends
            // an extension derived from the MIME type whenever it differs from
            // the name's own extension. '.pgn' is unregistered, so Android maps
            // it to octet-stream — passing octet-stream matches, so nothing is
            // appended and the file stays *.pgn. 'text/plain' mismatches and
            // gets a '.txt' tacked on (→ game.pgn.txt).
            'application/octet-stream',
          ).then((fileUri) => LegacyFileSystem.StorageAccessFramework.writeAsStringAsync(fileUri, draftText));

        if (dirUri) {
          // A previously granted folder can still fail (revoked permission,
          // removed SD card, etc.) — fall through to re-prompting instead
          // of leaving the user stuck with a silently broken saved grant.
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
        setDraftError('Could not download that file.')
      }
      return
    }

    try {
      const file = new File(Paths.cache, `${filename}.pgn`)
      if (file.exists) file.delete()
      file.create()
      file.write(draftText)

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/x-chess-pgn',
          dialogTitle: 'Save PGN',
        })
      }
    } catch {
      setDraftError('Could not download that file.')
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
  const currentAnalysis = analysisRows?.find((r) => r.moveIndex === index - 1);

  // PGN editor — replaces the board entirely (full page) rather than a
  // dialog, so typing/pasting gets real screen space. When pgnEditable is
  // false (a real saved game's Analysis screen), it's view-only: the
  // textarea can't be typed into and there's nothing to load from.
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
            setDraftText(t)
            if (draftError) setDraftError(null)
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
      {/* The whole group (rows + board) is centred as a block within the
          available space — leftover slack collapses above/below the group,
          keeping the rows snug against the board instead of the board
          stretching to fill the section and pushing them apart. */}
      <View style={styles.boardSection} onLayout={onBoardSectionLayout}>
        <PlayerRow label={topLabel} color={topColor} />

        <View style={[styles.boardRow, { height: boardSize }]}>
          {showEvalBar && (
            <EvalBar
              cp={currentAnalysis?.evaluationCp ?? null}
              flipped={flipped}
              boardHeight={boardSize}
            />
          )}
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

      {/* Playback + Flip + PGN editor entry (magnifying glass) */}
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
    // Subtle rounded corners (rounded rectangle), not a near-half-width radius
    // that rounds the ends into semicircles ("circle at its end").
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: C.border,
  },
  evalBarBlack: {
    backgroundColor: '#1E1E1E',
  },
  evalBarWhite: {
    backgroundColor: '#EFEFEF',
  },
  evalLabel: {
    position: 'absolute',
    width: EVAL_BAR_WIDTH,
    textAlign: 'center',
    fontSize: 8,
    fontFamily: F.bold,
  },

  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 12,
    paddingHorizontal: 8,
    backgroundColor: C.card,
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
