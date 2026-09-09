import { useEffect, useRef } from 'react';
import { Platform, Text } from 'react-native';
import { Stack, router, useRootNavigationState } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import * as NavigationBar from 'expo-navigation-bar';
import {
  SourceSansPro_400Regular,
  SourceSansPro_600SemiBold,
  SourceSansPro_700Bold,
} from '@expo-google-fonts/source-sans-pro';

import { markUnlocked, useAuth } from '@/stores/authStore';
import { hasPin } from '@/auth/pin';
import { useBoardTheme } from '@/stores/boardThemeStore';
import { getCurrentGame } from '@/api/games';
import { initSounds } from '@/audio/sounds';
import { SessionKeeper } from '@/components/SessionKeeper';
import { useIncomingPgn } from '@/study/useIncomingPgn';
import { C, F } from '@/theme';

SplashScreen.preventAutoHideAsync();

// Apply base font to all Text components globally.
(Text as any).defaultProps = (Text as any).defaultProps ?? {};
(Text as any).defaultProps.style = { fontFamily: F.regular };

const queryClient = new QueryClient();

export default function RootLayout() {
  const hydrate = useAuth((s) => s.hydrate);
  const ready = useAuth((s) => s.ready);
  const token = useAuth((s) => s.token);
  const unlocked = useAuth((s) => s.unlocked);
  const navState = useRootNavigationState();
  const resumedRef = useRef(false);

  // A .pgn the phone asked this app to open (see app.json's file handlers).
  useIncomingPgn();

  const [fontsLoaded] = useFonts({
    SourceSansPro_400Regular,
    SourceSansPro_600SemiBold,
    SourceSansPro_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync();
  }, [fontsLoaded]);

  // Preload the move sound effects once so playback is instant on first move.
  useEffect(() => {
    initSounds();
  }, []);

  // Read the saved board colours once, before any board mounts — a theme that
  // arrived late would remount every board on screen to apply itself.
  useEffect(() => {
    void useBoardTheme.getState().hydrate();
  }, []);

  useEffect(() => {
    // Edge-to-edge Android forces the system nav bar transparent — its
    // background color can no longer be set directly (older
    // setBackgroundColorAsync/setButtonStyleAsync APIs were removed). Only
    // the icon contrast ("style") is controllable; without setting it to
    // 'dark' explicitly it can render as an opaque light scrim, showing as a
    // stark white strip below our own dark tab bar. No-op on iOS/web.
    if (Platform.OS !== 'android') return;
    NavigationBar.setStyle('dark');
  }, []);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!navState?.key) return; // navigator not mounted yet
    if (!ready) return;
    if (!token) {
      router.replace('/login');
      return;
    }

    // A stored session guarded by a PIN: ask for it before anything else. The
    // check is async, so the resume below waits for it rather than racing it
    // into a screen the viewer has not unlocked yet.
    if (!unlocked) {
      hasPin().then((locked) => {
        // A PIN is how a remembered account gets back in, so a session without
        // one is sent to choose a PIN rather than let through — otherwise the
        // next launch would have no way in but a password.
        router.replace(locked ? '/unlock' : '/set-pin');
      });
      return;
    }

    // Once per app session (not on every navigation).
    if (resumedRef.current) return;
    resumedRef.current = true;

    // The PIN check happens HERE, not on the login screen, because this effect
    // is what would otherwise overrule it. Signing in sets token AND unlocked
    // in one go, which wakes this effect; it then raced the login screen's own
    // navigation and won, because getCurrentGame() resolving late replaced
    // whatever had been shown in the meantime. A brand-new account was shown
    // the set-PIN keypad for an instant and then pushed past it, and never got
    // a PIN at all.
    hasPin()
      .then((pinned) => {
        if (!pinned) {
          // Not resumed after all — set-pin routes onward once it is done.
          resumedRef.current = false;
          router.replace('/set-pin');
          return;
        }
        // Back into a game the user left mid-play — matchmade, custom-room
        // waiting, or ongoing. The server already ignores stale waiting/ongoing
        // rows (see getCurrentGame), so this is safe to always run.
        return getCurrentGame().then((game) => {
          router.replace(game ? `/game/${game.id}` : '/welcome');
        });
      })
      .catch(() => {
        router.replace('/welcome');
      });
  }, [navState?.key, ready, token, unlocked]);

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: C.card },
            headerTintColor: C.text,
            headerTitleStyle: { fontFamily: F.bold },
            contentStyle: { backgroundColor: C.bg },
          }}
        >
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          {/* Both are full-screen keypads with their own titles and their own
              way out; a nav bar over them would add a second, worse one. */}
          <Stack.Screen name="unlock" options={{ headerShown: false }} />
          <Stack.Screen name="set-pin" options={{ headerShown: false }} />
          {/* No header: the page has its own "Already have an account? Log in"
              link back to sign-in, so a nav bar would only add a title we already
              removed from the page itself. */}
          <Stack.Screen name="register" options={{ headerShown: false }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="local-game"
            options={{
              title: 'Local Game',
              headerStyle: { backgroundColor: C.bg },
              headerTitleAlign: 'center',
            }}
          />
          <Stack.Screen name="game/[id]" options={{ title: 'Game' }} />
          {/* Both draw their own header, with a back link that names where it
              goes. Unregistered they also got the navigator's default one,
              which stacks a second back arrow above the page's own and titles
              it from the route — a lowercase "account", and literally "[id]"
              for the watch screen. */}
          <Stack.Screen name="account" options={{ headerShown: false }} />
          <Stack.Screen name="watch/[id]" options={{ headerShown: false }} />
        </Stack>
        {/* Renews the session while the app is in use, so it cannot expire
            mid-game. Renders nothing. */}
        <SessionKeeper />
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
