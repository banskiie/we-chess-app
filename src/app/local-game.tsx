import { useLocalSearchParams } from 'expo-router';
import LocalGame from '@/components/chess/LocalGame';

export default function LocalGameScreen() {
  const params = useLocalSearchParams<{
    minutes?: string;
    increment?: string;
    fen?: string;
  }>();
  // minutes === 0 means no time limit (infinite). Parse defensively: a malformed
  // param would otherwise yield NaN, which is neither caught by `=== 0` nor by a
  // `|| 10` fallback (NaN is falsy but so is a legitimate 0), and would surface
  // as a NaN:NaN clock. Fall back to 10 only when the value isn't a finite number.
  const parsedMinutes = Number(params.minutes);
  const minutes =
    params.minutes !== undefined && Number.isFinite(parsedMinutes) ? parsedMinutes : 10;
  const increment = Number(params.increment) || 0;
  // Absent for a normal game; present when the custom sheet supplied a position.
  const startFen = params.fen?.trim() || undefined;

  return <LocalGame minutes={minutes} increment={increment} startFen={startFen} />;
}
