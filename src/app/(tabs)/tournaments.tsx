import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { C, F } from '@/theme';

export default function Tournaments() {
  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Text style={styles.title}>🏆 Tournaments</Text>
      <Text style={styles.subtitle}>Coming soon</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', gap: 8 },
  title: { fontFamily: F.bold, fontSize: 36, color: C.text },
  subtitle: { fontFamily: F.regular, fontSize: 16, color: C.subtext },
});
