import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useAuth } from '@/stores/authStore';

// One QueryClient for the whole app (server-state cache).
const queryClient = new QueryClient();

export default function RootLayout() {
  const hydrate = useAuth((s) => s.hydrate);

  // Load any stored JWT on launch so requests are authenticated immediately.
  useEffect(() => {
    hydrate();
  }, [hydrate]);

  return (
    // GestureHandlerRootView must wrap everything — the chessboard needs it.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <Stack>
          <Stack.Screen name="index" options={{ title: 'We Chess' }} />
          <Stack.Screen name="practice" options={{ title: 'Practice Board' }} />
          <Stack.Screen name="game/[id]" options={{ title: 'Game' }} />
        </Stack>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
