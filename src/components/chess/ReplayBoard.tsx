import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chess } from 'chess.js';
import { ChessboardRef } from 'react-native-chessboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import ChessBoard from './ChessBoard';
import { C, F } from '@/theme';
import type { AnalysisRow } from '@/types/api';

const FAST_INTERVAL_MS = 500;

export type ReplayBoardProps = {
  moves: string[];
  initialFen?: string;
  analysisRows?: AnalysisRow[];
};

// ── helpers ────────────────────────────────────────────────────────────────

function uciToMove(uci: string) {
  return {
    from: uci.slice(0, 2) as any,
    to: uci.slice(2, 4) as any,
    promotion: uci.slice(4) || undefined,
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

// ── component ──────────────────────────────────────────────────────────────

export default function ReplayBoard({ moves, initialFen, analysisRows }: ReplayBoardProps) {
  const boardRef = useRef<ChessboardRef>(null);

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
    // Snap to the pre-computed FEN for the previous position.
    // resetBoard() is synchronous so rapid successive calls never conflict,
    // unlike undo() whose async animation caused the "double-step" bug.
    boardRef.current?.resetBoard(positions[cur - 1]);
    const next = cur - 1;
    indexRef.current = next;
    setIndex(next);
    if (next <= 0) stopFast();
  }, [positions, stopFast]);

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

  return (
    <View style={styles.container}>
      {/* boardKey and boardFen are stable during navigation — only flip/load changes them */}
      <ChessBoard
        ref={boardRef}
        boardKey={boardKey}
        fen={boardFen}
        flipped={flipped}
        gestureEnabled={false}
      />

      {/* Move info bar */}
      <View style={styles.infoBar}>
        <Text style={styles.moveLabel} numberOfLines={1}>{moveLabel}</Text>
        <View style={styles.infoRight}>
          <Text style={styles.moveCounter}>{index} / {parsedMoves.length}</Text>
          {currentAnalysis != null && (
            <Text style={[styles.evalText, { color: evalColor(currentAnalysis.evaluationCp) }]}>
              {formatEval(currentAnalysis.evaluationCp)}
            </Text>
          )}
        </View>
      </View>

      {/* Controls */}
      <View style={styles.controls}>
        <CtrlBtn
          icon="play-skip-back"
          disabled={atStart}
          onPressIn={startFastReverse}
          onPressOut={stopFast}
        />
        <CtrlBtn icon="play-back" disabled={atStart} onPress={doStepBack} />
        <CtrlBtn icon="swap-vertical-outline" onPress={handleFlip} />
        <CtrlBtn icon="play-forward" disabled={atEnd} onPress={doStepForward} />
        <CtrlBtn
          icon="play-skip-forward"
          disabled={atEnd}
          onPressIn={startFastForward}
          onPressOut={stopFast}
        />
      </View>
    </View>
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
  container: { backgroundColor: C.bg },

  infoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: C.border,
  },
  moveLabel: { fontFamily: F.semiBold, fontSize: 15, color: C.text, flex: 1 },
  infoRight: { flexDirection: 'row', alignItems: 'center', gap: 12, marginLeft: 12 },
  moveCounter: { fontFamily: F.regular, fontSize: 13, color: C.subtext },
  evalText: { fontFamily: F.bold, fontSize: 14, minWidth: 48, textAlign: 'right' },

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
});
