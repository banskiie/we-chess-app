import { useLocalSearchParams } from 'expo-router';
import LocalGame from '@/components/chess/LocalGame';

export default function LocalGameScreen() {
  const params = useLocalSearchParams<{
    minutes?: string;
    increment?: string;
    fen?: string;
  }>();
  // minutes === 0 means no time limit (infinite)
  const minutes = params.minutes !== undefined ? Number(params.minutes) : 10;
  const increment = Number(params.increment) || 0;
  // Absent for a normal game; present when the custom sheet supplied a position.
  const startFen = params.fen?.trim() || undefined;

  return <LocalGame minutes={minutes} increment={increment} startFen={startFen} />;
}
