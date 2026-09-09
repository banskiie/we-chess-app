import { forwardRef, memo } from 'react';
import type { Square } from 'chess.js';
import Chessboard, { ChessboardRef, MoveResult } from 'react-native-chessboard';
import { SourceSansPro_600SemiBold } from '@expo-google-fonts/source-sans-pro';
import { DEFAULT_THEME, useBoardTheme } from '@/stores/boardThemeStore';

// The default (free) board: Lichess "brown". Merged over the library defaults
// (partial colors are supported), so only the squares + last-move tint need to
// be specified. Still exported because overlays drawn against the board — the
// eval bar's centre tick — key off these values rather than duplicating the hex.
export const LICHESS_BROWN = DEFAULT_THEME.colors;

// Explicit font for the Skia rank/file labels. Without it the library falls back
// to a system font via matchFont, which silently fails to paint on some devices
// (so the coordinates never appear).
const LABEL_FONT = SourceSansPro_600SemiBold;

export type ChessBoardProps = {
  fen?: string;
  boardKey?: number;
  boardSize?: number;
  flipped?: boolean;
  gestureEnabled?: boolean;
  onMove?: (result: MoveResult) => void;
  // Fires when a gesture attempts an illegal move (the piece snaps back and
  // onMove does NOT fire) — used to play the "wrong move" sound.
  onIllegalMove?: (from: Square, to: Square) => void;
  // Rank/file coordinates along the board edges (a–h, 1–8).
  withLetters?: boolean;
  withNumbers?: boolean;
};

// memo prevents the library's Chessboard from re-rendering (and resetting its
// internal position) whenever a parent re-renders with unchanged board props.
const ChessBoard = memo(
  forwardRef<ChessboardRef, ChessBoardProps>(
    (
      {
        fen,
        boardKey,
        boardSize,
        flipped = false,
        gestureEnabled = true,
        onMove,
        onIllegalMove,
        withLetters = true,
        withNumbers = true,
      },
      ref,
    ) => {
      const theme = useBoardTheme((s) => s.theme);
      return (
        <Chessboard
          // Theme AND orientation are part of the KEY, not just props. This
          // board cannot be recoloured or flipped in place — changing either
          // after mount races the library's own FEN/reset effects (see
          // patches/react-native-chessboard+0.2.0.patch) and leaves pieces on
          // wrong-coloured squares. Keying on both means it always mounts
          // already-oriented, which is the one arrangement that works.
          //
          // `flipped` belongs here rather than at each call site: an online game
          // learns which colour you are only once the socket answers, so the
          // prop necessarily flips after the first render. A caller that bumps
          // boardKey itself (the Study board's flip button) still works — the
          // key changes either way.
          key={`${boardKey ?? 0}:${theme.id}:${flipped ? 'b' : 'w'}`}
          ref={ref}
          fen={fen}
          boardSize={boardSize}
          flipped={flipped}
          onMove={onMove}
          onIllegalMove={onIllegalMove}
          gestureEnabled={gestureEnabled}
          colors={theme.colors}
          withLetters={withLetters}
          withNumbers={withNumbers}
          fontSource={LABEL_FONT}
        />
      );
    },
  ),
);

ChessBoard.displayName = 'ChessBoard';
export default ChessBoard;
