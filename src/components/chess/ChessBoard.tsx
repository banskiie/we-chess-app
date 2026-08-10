import { forwardRef, memo } from 'react';
import type { Square } from 'chess.js';
import Chessboard, { ChessboardRef, MoveResult } from 'react-native-chessboard';
import { SourceSansPro_600SemiBold } from '@expo-google-fonts/source-sans-pro';

// Lichess "brown" board theme. Merged over the library defaults (partial colors
// are supported), so only the squares + last-move tint need to be specified.
// Exported so overlays drawn against the board (e.g. the eval bar's centre tick)
// can key off the same values instead of duplicating the hex.
export const LICHESS_BROWN = {
  white: '#f0d9b5', // light squares
  black: '#b58863', // dark squares
  lastMoveHighlight: 'rgba(155, 199, 0, 0.41)',
};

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
      return (
        <Chessboard
          key={boardKey}
          ref={ref}
          fen={fen}
          boardSize={boardSize}
          flipped={flipped}
          onMove={onMove}
          onIllegalMove={onIllegalMove}
          gestureEnabled={gestureEnabled}
          colors={LICHESS_BROWN}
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
