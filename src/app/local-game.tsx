import { useLocalSearchParams } from 'expo-router';
import LocalGame from '@/components/chess/LocalGame';

export default function LocalGameScreen() {
  const params = useLocalSearchParams<{ minutes?: string; increment?: string }>();
  // minutes === 0 means no time limit (infinite)
  const minutes = params.minutes !== undefined ? Number(params.minutes) : 10;
  const increment = Number(params.increment) || 0;

  return <LocalGame minutes={minutes} increment={increment} />;
}
