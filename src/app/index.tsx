import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function Home() {
  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>♟ We Chess</Text>
      <Text style={styles.subtitle}>Prototype</Text>

      <View style={styles.actions}>
        <Pressable style={styles.button} onPress={() => router.push('/practice')}>
          <Text style={styles.buttonText}>Practice Board</Text>
        </Pressable>

        {/* Next steps (wired once auth + create-game screens exist):
            - Login / Register
            - Quick Play (bullet / blitz / rapid / custom)
            - Game Library */}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  title: { fontSize: 40, fontWeight: '700' },
  subtitle: { fontSize: 16, opacity: 0.5, marginBottom: 32 },
  actions: { width: '80%', gap: 12 },
  button: {
    backgroundColor: '#2e7d32',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonText: { color: 'white', fontSize: 18, fontWeight: '600' },
});
