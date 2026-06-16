import { forwardRef, memo } from 'react';
import Chessboard, { ChessboardRef, MoveResult } from 'react-native-chessboard';

export type ChessBoardProps = {
  fen?: string;
  boardKey?: number;
  flipped?: boolean;
  gestureEnabled?: boolean;
  onMove?: (result: MoveResult) => void;
};

// memo prevents the library's Chessboard from re-rendering (and resetting its
// internal position) whenever a parent re-renders with unchanged board props.
const ChessBoard = memo(
  forwardRef<ChessboardRef, ChessBoardProps>(
    ({ fen, boardKey, flipped = false, gestureEnabled = true, onMove }, ref) => {
      return (
        <Chessboard
          key={boardKey}
          ref={ref}
          fen={fen}
          flipped={flipped}
          onMove={onMove}
          gestureEnabled={gestureEnabled}
        />
      );
    },
  ),
);

ChessBoard.displayName = 'ChessBoard';
export default ChessBoard;
