import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Chess } from 'chess.js';
import { ChessboardRef } from 'react-native-chessboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import ChessBoard from './ChessBoard';
import { C, F } from '@/theme';
import type { AnalysisRow } from '@/types/api';

const FAST_INTERVAL_MS = 500;
const EVAL_BAR_WIDTH = 14;
const EVAL_BAR_GAP = 4;
const EVAL_ANIM_MS = 350;

// ── classification config ──────────────────────────────────────────────────

// `lead` is the uncoloured run-up; `key` is the classification phrase that gets
// the colour + heavier weight. Sentence reads "{Side} {lead} {key}, {san}".
const CLASSIFICATION: Record<string, { label: string; color: string; lead: string; key: string }> = {
  best:       { label: 'Best',       color: '#4CAF50', lead: 'played the', key: 'best move' },
  good:       { label: 'Good',       color: '#8BC34A', lead: 'played a',   key: 'good move' },
  inaccuracy: { label: 'Inaccuracy', color: '#FFC107', lead: 'made an',    key: 'inaccuracy' },
  mistake:    { label: 'Mistake',    color: '#FF9800', lead: 'made a',     key: 'mistake' },
  blunder:    { label: 'Blunder',    color: '#F44336', lead: 'made a',     key: 'blunder' },
};

// ── helpers ────────────────────────────────────────────────────────────────

function uciToMove(uci: string) {
  return {
    from: uci.slice(0, 2) as any,
    to: uci.slice(2, 4) as any,
    promotion: (uci.slice(4) || undefined) as any,
  };
}

function formatEval(cp: number | null): string {
  if (cp === null) return '';
  if (cp >= 10000) return 'M+';
  if (cp <= -10000) return 'M-';
  const pawns = cp / 100;
  return pawns >= 0 ? `+${pawns.toFixed(2)}` : pawns.toFixed(2);
}

function evalColor(cp: number | null): string {
  if (cp === null) return C.subtext;
  if (cp > 0) return '#4CAF50';
  if (cp < 0) return '#F44336';
  return C.subtext;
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

// ── component ──────────────────────────────────────────────────────────────

// Per-move commentary parts for the move currently being viewed. The host
// screen renders these (e.g. below the player names) with only `key` coloured.
export type MoveCommentary = {
  side: string;  // "White" | "Black"
  lead: string;  // "made a"
  key: string;   // "blunder"
  san: string;   // "b5"
  color: string; // classification colour
};

// Navigation status reported to the host so it can show "Game start" at the
// opening, the per-move commentary in between, and the result at the end.
export type ReplayStatus = {
  atStart: boolean;
  atEnd: boolean;
  commentary: MoveCommentary | null;
};

export type ReplayBoardProps = {
  moves: string[];
  initialFen?: string;
  analysisRows?: AnalysisRow[];
  // Fires whenever the viewed position changes.
  onStatusChange?: (status: ReplayStatus) => void;
};

export default function ReplayBoard({ moves, initialFen, analysisRows, onStatusChange }: ReplayBoardProps) {
  const boardRef = useRef<ChessboardRef>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  // The board is sized to fit the space actually available to it (measured via
  // onLayout) — NOT raw screen width — so the column never grows taller than the
  // viewport and clips the navbar. Initial values are a screen-based estimate
  // that onLayout corrects on mount (while still at the start position).
  const [boardArea, setBoardArea] = useState({ width: screenWidth, height: screenHeight });
  const boardSize = Math.floor(
    Math.max(0, Math.min(boardArea.width - EVAL_BAR_WIDTH - EVAL_BAR_GAP, boardArea.height)),
  );

  const onBoardAreaLayout = useCallback((e: { nativeEvent: { layout: { width: number; height: number } } }) => {
    const { width, height } = e.nativeEvent.layout;
    setBoardArea((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  // boardKey and boardFen are stable during move navigation — they only change
  // on flip (remount at current position) or when the game changes (remount at
  // initial position). This prevents react-native-chessboard from re-initialising
  // on every step.
  const [boardKey, setBoardKey] = useState(0);
  const [boardFen, setBoardFen] = useState<string | undefined>(initialFen);

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  // Mirror of index for reads inside interval callbacks (avoids stale closure).
  const indexRef = useRef(0);

  const fastTimer = useRef<ReturnType<typeof setInterval> | null>(null);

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

  const moveLabels = useMemo(() => {
    const chess = new Chess(initialFen);
    const labels: string[] = [];
    for (let i = 0; i < parsedMoves.length; i++) {
      try {
        const r = chess.move(parsedMoves[i]);
        const n = Math.floor(i / 2) + 1;
        labels.push(i % 2 === 0 ? `${n}. ${r.san}` : `${n}... ${r.san}`);
      } catch { break; }
    }
    return labels;
  }, [parsedMoves, initialFen]);

  // Pre-compute best move SAN for each analysis row so we can look it up by
  // moveIndex without calling chess.js on every render.
  const bestMoveSans = useMemo(() => {
    if (!analysisRows) return {} as Record<number, string | null>;
    const result: Record<number, string | null> = {};
    for (const row of analysisRows) {
      if (!row.bestMove) continue;
      const fen = positions[row.moveIndex];
      if (!fen) continue;
      try {
        const chess = new Chess(fen);
        const m = chess.move(uciToMove(row.bestMove));
        result[row.moveIndex] = m?.san ?? null;
      } catch {
        result[row.moveIndex] = null;
      }
    }
    return result;
  }, [analysisRows, positions]);

  // ── sync ─────────────────────────────────────────────────────────────────

  useEffect(() => { indexRef.current = index; }, [index]);

  const stopFast = useCallback(() => {
    if (fastTimer.current) { clearInterval(fastTimer.current); fastTimer.current = null; }
  }, []);

  useEffect(() => () => stopFast(), [stopFast]);

  // When the game changes, remount the board at the initial position.
  useEffect(() => {
    stopFast();
    setBoardFen(initialFen);
    setBoardKey((k) => k + 1);
    indexRef.current = 0;
    setIndex(0);
    setFlipped(false);
  }, [moves, initialFen, stopFast]);

  // ── navigation ────────────────────────────────────────────────────────────

  const doStepForward = useCallback(() => {
    const cur = indexRef.current;
    if (cur >= parsedMoves.length) { stopFast(); return; }
    // Animate the piece forward via the imperative move API.
    boardRef.current?.move(parsedMoves[cur]);
    const next = cur + 1;
    indexRef.current = next;
    setIndex(next);
    if (next >= parsedMoves.length) stopFast();
  }, [parsedMoves, stopFast]);

  const doStepBack = useCallback(() => {
    const cur = indexRef.current;
    if (cur <= 0) { stopFast(); return; }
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
    const next = cur - 1;
    indexRef.current = next;
    setIndex(next);
    if (next <= 0) stopFast();
  }, [parsedMoves, positions, stopFast]);

  const startFastForward = useCallback(() => {
    stopFast();
    doStepForward();
    fastTimer.current = setInterval(doStepForward, FAST_INTERVAL_MS);
  }, [doStepForward, stopFast]);

  const startFastReverse = useCallback(() => {
    stopFast();
    doStepBack();
    fastTimer.current = setInterval(doStepBack, FAST_INTERVAL_MS);
  }, [doStepBack, stopFast]);

  // ── reset ───────────────────────────────────────────────────────────────────

  const handleReset = useCallback(() => {
    stopFast();
    // Snap straight back to the starting position and clear the last-move highlight.
    boardRef.current?.resetBoard(positions[0], { lastMove: null });
    indexRef.current = 0;
    setIndex(0);
  }, [positions, stopFast]);

  // ── flip ──────────────────────────────────────────────────────────────────

  const handleFlip = useCallback(() => {
    stopFast();
    // Remount at the current position with the new orientation.
    // The library doesn't support live flipped-prop changes so a remount is needed.
    setBoardFen(positions[indexRef.current]);
    setBoardKey((k) => k + 1);
    setFlipped((f) => !f);
  }, [positions, stopFast]);

  // ── render ────────────────────────────────────────────────────────────────

  const atStart = index === 0;
  const atEnd = index === parsedMoves.length;
  const moveLabel = index > 0 ? moveLabels[index - 1] : 'Start';
  const currentAnalysis = analysisRows?.find((r) => r.moveIndex === index - 1);

  const classification = currentAnalysis?.classification
    ? (CLASSIFICATION[currentAnalysis.classification] ?? null)
    : null;
  const bestMoveSan = index > 0 ? (bestMoveSans[index - 1] ?? null) : null;
  const showBestMove = bestMoveSan !== null;

  // Per-move commentary for the move just played, e.g. "Black made a blunder, b5".
  // The SAN is the trailing token of the move label ("5... b5" → "b5"). Reported
  // to the host, which renders it below the player names.
  const movedSide = index > 0 ? ((index - 1) % 2 === 0 ? 'White' : 'Black') : null;
  const movedSan = index > 0 ? (moveLabels[index - 1]?.split(' ').pop() ?? '') : '';
  const commentary: MoveCommentary | null =
    classification && movedSide && movedSan
      ? {
          side: movedSide,
          lead: classification.lead,
          key: classification.key,
          san: movedSan,
          color: classification.color,
        }
      : null;

  const commentaryKey = commentary
    ? `${commentary.side}|${commentary.key}|${commentary.san}`
    : null;
  useEffect(() => {
    onStatusChange?.({ atStart, atEnd, commentary });
    // commentaryKey captures every field that affects the rendered commentary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atStart, atEnd, commentaryKey, onStatusChange]);

  return (
    <View style={styles.container}>
      {/* Board area: flexes to fill remaining space; the square board + eval bar
          are centred inside and sized to fit (min of available width/height). */}
      <View style={styles.boardArea} onLayout={onBoardAreaLayout}>
        <View style={[styles.boardRow, { height: boardSize }]}>
          <EvalBar
            cp={currentAnalysis?.evaluationCp ?? null}
            flipped={flipped}
            boardHeight={boardSize}
          />
          <ChessBoard
            ref={boardRef}
            boardKey={boardKey}
            boardSize={boardSize}
            fen={boardFen}
            flipped={flipped}
            gestureEnabled={false}
          />
        </View>
      </View>

      {/* Playback controls */}
      <View style={styles.controls}>
        <CtrlBtn
          icon="play-back"
          disabled={atStart}
          onPressIn={startFastReverse}
          onPressOut={stopFast}
        />
        <CtrlBtn icon="chevron-back" disabled={atStart} onPress={doStepBack} />
        <CtrlBtn icon="chevron-forward" disabled={atEnd} onPress={doStepForward} />
        <CtrlBtn
          icon="play-forward"
          disabled={atEnd}
          onPressIn={startFastForward}
          onPressOut={stopFast}
        />
      </View>

      {/* Move info bar */}
      <View style={styles.infoBar}>
        <View style={styles.infoTopRow}>
          <Text style={styles.moveLabel} numberOfLines={1}>{moveLabel}</Text>
          <Text style={styles.moveCounter}>{index} / {parsedMoves.length}</Text>
          {currentAnalysis != null && (
            <Text style={[styles.evalText, { color: evalColor(currentAnalysis.evaluationCp) }]}>
              {formatEval(currentAnalysis.evaluationCp)}
            </Text>
          )}
        </View>

        {currentAnalysis != null && (
          <>
            {classification && (
              <Text style={styles.classificationLabel}>
                Classification:{' '}
                <Text style={{ color: classification.color }}>{classification.label}</Text>
              </Text>
            )}
            {showBestMove && (
              <Text style={styles.bestMoveText}>
                Best move: <Text style={styles.bestMoveValue}>{bestMoveSan}</Text>
              </Text>
            )}
          </>
        )}
      </View>

      {/* Bottom navbar — pinned to the bottom of the safe area */}
      <View style={styles.navbar}>
        <NavBtn icon="refresh" label="Reset" disabled={atStart} onPress={handleReset} />
        <NavBtn icon="swap-vertical-outline" label="Flip" onPress={handleFlip} />
      </View>
    </View>
  );
}

// ── NavBtn ─────────────────────────────────────────────────────────────────

function NavBtn({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  disabled?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.navBtn,
        pressed && !disabled && styles.navBtnPressed,
        disabled && styles.navBtnDisabled,
      ]}
      disabled={disabled}
      onPress={onPress}
    >
      <Ionicons name={icon} size={22} color={disabled ? C.border : C.text} />
      <Text style={[styles.navBtnLabel, disabled && { color: C.border }]}>{label}</Text>
    </Pressable>
  );
}

// ── CtrlBtn ────────────────────────────────────────────────────────────────

function CtrlBtn({
  icon,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  disabled?: boolean;
  onPress?: () => void;
  onPressIn?: () => void;
  onPressOut?: () => void;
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
      onPressIn={onPressIn}
      onPressOut={onPressOut}
    >
      <Ionicons name={icon} size={30} color={disabled ? C.border : C.text} />
    </Pressable>
  );
}

// ── styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  boardArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boardRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  evalBar: {
    width: EVAL_BAR_WIDTH,
    marginRight: EVAL_BAR_GAP,
    borderRadius: 6,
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

  infoBar: {
    // Fixed height reserves room for the analysis rows so the info bar never
    // changes size between moves — which would otherwise resize the board and
    // clip the navbar.
    height: 92,
    justifyContent: 'center',
    paddingHorizontal: 16,
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: C.border,
    gap: 6,
  },
  infoTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },

  moveLabel: { fontFamily: F.semiBold, fontSize: 15, color: C.text, flex: 1 },
  moveCounter: { fontFamily: F.regular, fontSize: 13, color: C.subtext },
  evalText: { fontFamily: F.bold, fontSize: 14, minWidth: 48, textAlign: 'right' },

  classificationLabel: {
    fontFamily: F.bold,
    fontSize: 13,
    color: C.text,
  },

  bestMoveText: {
    fontFamily: F.regular,
    fontSize: 13,
    color: C.subtext,
  },
  bestMoveValue: {
    fontFamily: F.bold,
    fontSize: 13,
    color: '#4CAF50',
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

  navbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingVertical: 8,
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  navBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
    borderRadius: 10,
    marginHorizontal: 8,
  },
  navBtnPressed: { backgroundColor: C.border },
  navBtnDisabled: { opacity: 0.3 },
  navBtnLabel: { fontFamily: F.semiBold, fontSize: 11, color: C.text },
});
