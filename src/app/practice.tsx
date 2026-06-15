import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Chessboard from 'react-native-chessboard';

// Offline practice board — no backend needed. Confirms the board renders,
// pieces move (legality handled by the library via chess.js), and the
// cosmetic flip works.
export default function Practice() {
  const [flipped, setFlipped] = useState(false);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.board}>
        <Chessboard flipped={flipped} />
      </View>

      <Pressable style={styles.button} onPress={() => setFlipped((f) => !f)}>
        <Text style={styles.buttonText}>
          Flip board ({flipped ? 'Black' : 'White'} view)
        </Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 24 },
  board: { },
  button: {
    backgroundColor: '#1565c0',
    paddingVertical: 14,
    paddingHorizontal: 24,
    borderRadius: 12,
  },
  buttonText: { color: 'white', fontSize: 16, fontWeight: '600' },
});
