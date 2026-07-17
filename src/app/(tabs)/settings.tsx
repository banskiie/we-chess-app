import { router } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { C, F } from '@/theme';

import { logout } from '@/api/auth';

export default function Settings() {
  async function handleLogout() {
    await logout();
    router.replace('/login');
  }

  function confirmLogout() {
    Alert.alert('Log Out', 'Are you sure you want to log out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log Out', style: 'destructive', onPress: handleLogout },
    ]);
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Text style={styles.title}>Settings</Text>

      <View style={styles.section}>
        <Pressable style={styles.row} onPress={confirmLogout}>
          <Text style={styles.rowTextDanger}>Log Out</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, paddingHorizontal: 24, paddingTop: 32 },
  title: { fontFamily: F.bold, fontSize: 28, color: C.text, marginBottom: 32 },
  section: {
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    overflow: 'hidden',
  },
  row: {
    paddingVertical: 16,
    paddingHorizontal: 16,
    backgroundColor: C.card,
  },
  rowTextDanger: { fontFamily: F.semiBold, fontSize: 16, color: C.danger },
});
