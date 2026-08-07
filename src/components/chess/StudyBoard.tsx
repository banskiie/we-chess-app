import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, ToastAndroid, useWindowDimensions, View } from 'react-native';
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
import { Canvas, Group, Path, Skia } from '@shopify/react-native-skia';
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
// Panels stacked below the board. Kept compact so the board still dominates.
const MOVE_LIST_HEIGHT = 92;

// Best-move arrow (engine's top move for the current position), drawn as a
// semi-transparent green overlay — green reads as "play this", distinct from the
// orange/red mistake glyphs. Opacity is applied at the group level so the shaft
// and head don't double-darken where they overlap.
const ARROW_COLOR = '#15803D';
const ARROW_OPACITY = 0.72;

// Move quality glyphs, Lichess-style. Derived from how much the mover's winning
// chances dropped across the move — the same win-% model Lichess uses. Using
// evalToWhitePct (0–100, white POV): a 0.1/0.2/0.3 drop on Lichess's -1..1
// "winning chances" scale is 5/10/15 percentage points here.
type MoveGlyph = 'inaccuracy' | 'mistake' | 'blunder';
const GLYPH_TEXT: Record<MoveGlyph, string> = {
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};
const GLYPH_COLOR: Record<MoveGlyph, string> = {
  inaccuracy: '#E1C34B', // yellow
  mistake: '#E08E3C', // orange
  blunder: '#CA3431', // red
};

// A flat token stream for the wrapping move list: move-number labels interleaved
// with the tappable moves themselves.
type MoveToken =
  | { kind: 'num'; text: string }
  | { kind: 'move'; moveIndex: number; san: string; glyph: MoveGlyph | null };

// Format a white-POV centipawn eval for display (e.g. "+1.2", "-0.5", "#").
// moveEvals encodes forced mate as a saturated ±100000, so |cp| ≥ 10000 → mate.
function formatEval(cp: number | null): string {
  if (cp == null) return '—';
  if (cp >= 10000) return '#';
  if (cp <= -10000) return '-#';
  const v = cp / 100;
  if (v > 0) return '+' + v.toFixed(1);
  if (v < 0) return v.toFixed(1);
  return '0.0';
}

// Turn the engine's best line (UCI moves from `fen`) into a numbered SAN string
// like "23. Rxd8 Bxc2 24. Rxc2 …" for the engine-lines panel. Stops at the first
// move that doesn't apply (defensive — the PV should always be legal).
function pvToSanLine(fen: string, uciPv: string[]): string {
  const chess = new Chess(fen);
  const fields = fen.split(' ');
  let fullmove = parseInt(fields[5] || '1', 10);
  let whiteToMove = fields[1] !== 'b';
  let out = '';
  for (let i = 0; i < uciPv.length; i++) {
    const uci = uciPv[i];
    let san: string;
    try {
      san = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.slice(4) || undefined,
      }).san;
    } catch {
      break;
    }
    if (whiteToMove) out += `${fullmove}. `;
    else if (i === 0) out += `${fullmove}… `;
    out += san + ' ';
    if (!whiteToMove) fullmove++;
    whiteToMove = !whiteToMove;
  }
  return out.trim();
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

// ── BestMoveArrow ────────────────────────────────────────────────────────────

// Center (in board pixels) of a square like "e4", accounting for orientation.
function squareCenter(sq: string, boardSize: number, flipped: boolean) {
  const file = sq.charCodeAt(0) - 97; // a=0 … h=7
  const rank = parseInt(sq[1], 10); // 1 … 8
  const s = boardSize / 8;
  const col = flipped ? 7 - file : file;
  const rowFromTop = flipped ? rank - 1 : 8 - rank;
  return { x: (col + 0.5) * s, y: (rowFromTop + 0.5) * s };
}

// An arrow over the board from the best move's source square to its target,
// laid out as an absolute SVG overlay (never intercepts touch). `uci` is the
// engine's best move, e.g. "g1f3".
function BestMoveArrow({
  uci,
  boardSize,
  flipped,
}: {
  uci: string;
  boardSize: number;
  flipped: boolean;
}) {
  if (!uci || uci.length < 4 || boardSize <= 0) return null;
  const from = squareCenter(uci.slice(0, 2), boardSize, flipped);
  const to = squareCenter(uci.slice(2, 4), boardSize, flipped);
  const s = boardSize / 8;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy; // unit perpendicular
  const py = ux;
  const headLen = s * 0.42;
  const headW = s * 0.32;
  const shaftW = s * 0.16;
  const endX = to.x - ux * headLen; // shaft stops where the head begins
  const endY = to.y - uy * headLen;

  const shaft = Skia.Path.Make();
  shaft.moveTo(from.x, from.y);
  shaft.lineTo(endX, endY);

  const head = Skia.Path.Make();
  head.moveTo(to.x, to.y);
  head.lineTo(endX + px * headW, endY + py * headW);
  head.lineTo(endX - px * headW, endY - py * headW);
  head.close();

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Canvas style={{ width: boardSize, height: boardSize }}>
        <Group opacity={ARROW_OPACITY}>
          <Path
            path={shaft}
            color={ARROW_COLOR}
            style="stroke"
            strokeWidth={shaftW}
            strokeCap="round"
          />
          <Path path={head} color={ARROW_COLOR} />
        </Group>
      </Canvas>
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
  // The engine's best line (principal variation, UCI moves) for each POSITION,
  // same indexing as moveEvals. Drives the engine-lines panel. Undefined when no
  // engine is wired; null entries = not analyzed yet.
  movePvs?: (string[] | null)[];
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
  movePvs,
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
  const [showArrow, setShowArrow] = useState(true); // best-move arrow toggle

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

  // SAN for every move — what the move list actually displays (chess.js derives
  // check/capture/disambiguation notation as it walks the line).
  const sanList = useMemo(() => {
    const chess = new Chess(initialFen);
    const out: string[] = [];
    for (const m of parsedMoves) {
      try {
        out.push(chess.move(m).san);
      } catch {
        break;
      }
    }
    return out;
  }, [parsedMoves, initialFen]);

  // Per-move quality glyph, from the eval swing across each move. Needs BOTH the
  // before and after positions analyzed (null while the engine is still working).
  const glyphs = useMemo<(MoveGlyph | null)[]>(() => {
    return sanList.map((_, i) => {
      const before = moveEvals?.[i];
      const after = moveEvals?.[i + 1];
      if (before == null || after == null) return null;
      const wBefore = evalToWhitePct(before);
      const wAfter = evalToWhitePct(after);
      // Whoever was to move at position i made move i; measure THEIR win-% loss.
      const mover = positions[i]?.split(' ')[1] === 'b' ? 'b' : 'w';
      const loss = mover === 'w' ? wBefore - wAfter : wAfter - wBefore;
      if (loss >= 15) return 'blunder';
      if (loss >= 10) return 'mistake';
      if (loss >= 5) return 'inaccuracy';
      return null;
    });
  }, [sanList, positions, moveEvals]);

  // Interleave move-number labels with the moves for the wrapping list.
  const moveTokens = useMemo<MoveToken[]>(() => {
    const toks: MoveToken[] = [];
    for (let i = 0; i < sanList.length; i++) {
      const fen = positions[i];
      const fields = fen ? fen.split(' ') : null;
      const whiteToMove = fields ? fields[1] !== 'b' : i % 2 === 0;
      const num = fields ? fields[5] : String(Math.floor(i / 2) + 1);
      if (whiteToMove) {
        toks.push({ kind: 'num', text: `${num}.` });
      } else if (i === 0) {
        // Line starts on Black's move (custom FEN) — show "N…" so it reads right.
        toks.push({ kind: 'num', text: `${num}…` });
      }
      toks.push({ kind: 'move', moveIndex: i, san: sanList[i], glyph: glyphs[i] });
    }
    return toks;
  }, [sanList, positions, glyphs]);

  // Auto-scroll the move list so the current move stays in view as you step.
  const moveScrollRef = useRef<ScrollView>(null);
  const chipYs = useRef<number[]>([]);

  // The engine's best line for the position on the board, as a numbered SAN
  // string (empty while unanalyzed or at a terminal position).
  const pvLine = useMemo(() => {
    const pv = movePvs?.[index];
    if (!pv || pv.length === 0) return '';
    const fen = positions[index];
    if (!fen) return '';
    return pvToSanLine(fen, pv);
  }, [movePvs, index, positions]);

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

  // Keep the active move visible as you navigate. index N highlights move N-1
  // (the move just played); index 0 (start) scrolls to the top.
  useEffect(() => {
    const activeMove = index - 1;
    if (activeMove < 0) {
      moveScrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const y = chipYs.current[activeMove];
    if (y != null) {
      moveScrollRef.current?.scrollTo({ y: Math.max(0, y - 32), animated: true });
    }
  }, [index]);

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

  // Jump straight to any position (tapping a move in the list). Unlike step
  // fwd/back there's no slide to animate across a gap, so remount at that FEN.
  const goToIndex = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(parsedMoves.length, target));
      if (clamped === indexRef.current) return;
      setBoardFen(positions[clamped]);
      setBoardKey((k) => k + 1);
      indexRef.current = clamped;
      setIndex(clamped);
    },
    [parsedMoves.length, positions],
  );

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

  // Engine's best move for the current position (drives the board arrow).
  const bestMove = movePvs?.[index]?.[0];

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
          <View style={{ width: boardSize, height: boardSize }}>
            <ChessBoard
              ref={boardRef}
              boardKey={boardKey}
              boardSize={boardSize}
              fen={boardFen}
              flipped={flipped}
              gestureEnabled={false}
            />
            {showArrow && bestMove ? (
              <BestMoveArrow uci={bestMove} boardSize={boardSize} flipped={flipped} />
            ) : null}
          </View>
        </View>

        <PlayerRow label={bottomLabel} color={bottomColor} />
      </View>

      {/* Engine's best line for the current position (best move + PV). */}
      {movePvs !== undefined && parsedMoves.length > 0 && (
        <View style={styles.engineLine}>
          <Text style={styles.engineEval}>{formatEval(evalCp)}</Text>
          <Text style={styles.enginePv} numberOfLines={1}>
            {pvLine || (evalCp == null && !atEnd ? 'Analyzing…' : '')}
          </Text>
        </View>
      )}

      {/* Numbered, tappable move list with per-move eval glyphs — Lichess-style. */}
      {parsedMoves.length > 0 && (
        <MoveList
          tokens={moveTokens}
          activeMove={index - 1}
          scrollRef={moveScrollRef}
          chipYs={chipYs}
          onSelectMove={(moveIndex) => goToIndex(moveIndex + 1)}
        />
      )}

      {/* Playback + Flip + PGN editor entry — a toolbar at the BOTTOM. */}
      <View style={styles.controls}>
        <CtrlBtn icon="chevron-back" disabled={atStart} onPress={doStepBack} />
        <CtrlBtn icon="chevron-forward" disabled={atEnd} onPress={doStepForward} />
        <CtrlBtn icon="swap-vertical-outline" onPress={handleFlip} />
        <CtrlBtn icon="bulb-outline" active={showArrow} onPress={() => setShowArrow((v) => !v)} />
        <CtrlBtn icon="search" onPress={openEditor} />
      </View>
    </View>
  );
}

// ── MoveList ───────────────────────────────────────────────────────────────
// A wrapping, scrollable run of numbered SAN moves. The current move is
// highlighted; tapping any move jumps the board there; mistakes carry a colored
// glyph. A small eval readout for the current position sits in the header.

function MoveList({
  tokens,
  activeMove,
  scrollRef,
  chipYs,
  onSelectMove,
}: {
  tokens: MoveToken[];
  activeMove: number; // moveIndex currently on the board (-1 at start)
  scrollRef: { current: ScrollView | null };
  chipYs: { current: number[] };
  onSelectMove: (moveIndex: number) => void;
}) {
  return (
    <View style={styles.moveList}>
      <View style={styles.moveListHeader}>
        <Text style={styles.moveListTitle}>Moves</Text>
      </View>
      <ScrollView
        ref={scrollRef}
        style={styles.moveScroll}
        contentContainerStyle={styles.moveScrollContent}
        showsVerticalScrollIndicator
      >
        {tokens.map((t, i) =>
          t.kind === 'num' ? (
            <Text key={`n${i}`} style={styles.moveNum}>
              {t.text}
            </Text>
          ) : (
            <Pressable
              key={`m${t.moveIndex}`}
              onLayout={(e) => {
                chipYs.current[t.moveIndex] = e.nativeEvent.layout.y;
              }}
              onPress={() => onSelectMove(t.moveIndex)}
              style={[styles.moveChip, t.moveIndex === activeMove && styles.moveChipActive]}
            >
              <Text
                style={[styles.moveSan, t.moveIndex === activeMove && styles.moveSanActive]}
              >
                {t.san}
                {t.glyph ? (
                  <Text style={{ color: GLYPH_COLOR[t.glyph] }}>{GLYPH_TEXT[t.glyph]}</Text>
                ) : null}
              </Text>
            </Pressable>
          ),
        )}
      </ScrollView>
    </View>
  );
}

// ── CtrlBtn ────────────────────────────────────────────────────────────────

function CtrlBtn({
  icon,
  disabled,
  active,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  disabled?: boolean;
  // Toggle buttons (e.g. the best-move arrow) tint accent when on.
  active?: boolean;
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
      <Ionicons name={icon} size={30} color={disabled ? C.border : active ? C.accent : C.text} />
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

  // ── move list ──────────────────────────────────────────────────────────────
  moveList: {
    height: MOVE_LIST_HEIGHT,
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  moveListHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 4,
  },
  moveListTitle: {
    fontFamily: F.semiBold,
    fontSize: 12,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  moveEval: { fontFamily: F.bold, fontSize: 14, color: C.text },
  moveScroll: { flex: 1 },
  moveScrollContent: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingBottom: 8,
  },
  moveNum: {
    fontFamily: F.semiBold,
    fontSize: 14,
    color: C.subtext,
    marginLeft: 6,
    marginRight: 2,
  },
  moveChip: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 5,
  },
  // Neutral gray selection pill — deliberately NOT the orange accent, so the
  // "selected move" never reads as a move-quality annotation (those own the
  // orange/yellow/red glyph colors). Text stays its normal light color.
  moveChipActive: { backgroundColor: '#48484A' },
  moveSan: { fontFamily: F.semiBold, fontSize: 15, color: C.text },
  moveSanActive: { color: C.text },

  // ── engine lines panel ──────────────────────────────────────────────────────
  engineLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: C.bg,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  engineEval: {
    fontFamily: F.bold,
    fontSize: 13,
    color: C.text,
    backgroundColor: C.card,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    overflow: 'hidden',
  },
  enginePv: { flex: 1, fontFamily: F.semiBold, fontSize: 13, color: C.subtext },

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
