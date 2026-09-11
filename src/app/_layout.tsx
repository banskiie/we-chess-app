import { useEffect, useRef } from 'react';
import { Platform, Text } from 'react-native';
import { Stack, router, useRootNavigationState } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import * as NavigationBar from 'expo-navigation-bar';
import { StatusBar } from 'expo-status-bar';
import {
  SourceSansPro_400Regular,
  SourceSansPro_600SemiBold,
  SourceSansPro_700Bold,
} from '@expo-google-fonts/source-sans-pro';

import { useAuth } from '@/stores/authStore';
import { useBoardTheme } from '@/stores/boardThemeStore';
import { queryClient } from '@/api/queryClient';
import { initSounds } from '@/audio/sounds';
import { SessionKeeper } from '@/components/SessionKeeper';
import { useIncomingPgn } from '@/study/useIncomingPgn';
import { usePendingPgn } from '@/study/pendingPgn';
import { useLanguage, useLanguageBootstrap } from '@/i18n';
import { C, F } from '@/theme';

SplashScreen.preventAutoHideAsync();

// Apply base font to all Text components globally.
(Text as any).defaultProps = (Text as any).defaultProps ?? {};
(Text as any).defaultProps.style = { fontFamily: F.regular };

export default function RootLayout() {
  const hydrate = useAuth((s) => s.hydrate);
  const ready = useAuth((s) => s.ready);
  const token = useAuth((s) => s.token);
  const unlocked = useAuth((s) => s.unlocked);
  const needsPin = useAuth((s) => s.needsPin);
  const pgnPending = usePendingPgn((s) => s.pending);
  const langReady = useLanguage((s) => s.ready);
  const navState = useRootNavigationState();
  const resumedRef = useRef(false);

  // A .pgn the phone asked this app to open (see app.json's file handlers).
  useIncomingPgn();

  // The saved language, read once before anything draws.
  useLanguageBootstrap();

  const [fontsLoaded] = useFonts({
    SourceSansPro_400Regular,
    SourceSansPro_600SemiBold,
    SourceSansPro_700Bold,
  });

  // Hold the splash until BOTH the fonts and the session are resolved. Hiding on
  // fonts alone (they load faster than the async secure-store read) uncovered the
  // navigator while `ready` was still false and the routing effect had not run
  // yet — so the initial route showed for a frame regardless of auth, a
  // flash of the wrong screen (and of protected content to a signed-out user).
  useEffect(() => {
    // Also waits on the language: uncovering the app before it is read would
    // show one frame of English to someone who chose something else.
    if (fontsLoaded && ready && langReady) SplashScreen.hideAsync();
  }, [fontsLoaded, ready, langReady]);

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
    // the icon contrast ("style") is controllable. 'dark' means dark buttons,
    // which is what a light app needs; left unset it follows the phone's own
    // theme, and a phone in dark mode drew light buttons on our light tab bar.
    // No-op on iOS/web.
    if (Platform.OS !== 'android') return;
    NavigationBar.setStyle('dark');
  }, []);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Where to be, given who we are. Three states, checked in order, all
  // synchronous — no awaits, no refs deciding whether a branch may run.
  //
  // This used to ask hasPin() here, which made the effect async and put it in a
  // race with the login screen's own navigation and with a set-PIN screen that
  // routed onward by itself. That race is what made signing in unpredictable.
  // The PIN question is now answered once, during hydrate(), and arrives as
  // `unlocked`.
  useEffect(() => {
    if (!navState?.key) return; // navigator not mounted yet
    if (!ready) return;

    // Signed out: the password screen, and nothing else. Signing out re-arms
    // the resume below — this ref means "already resumed THIS session", and the
    // root layout never unmounts, so leaving it latched meant the next sign-in
    // fell straight through and navigated nowhere, stranding the user on the
    // login screen with correct credentials and a valid token.
    if (!token) {
      resumedRef.current = false;
      router.replace('/login');
      return;
    }

    // A stored session that a PIN guards, on a launch where nobody has entered
    // it yet. Only ever reached by reopening the app — logging out clears the
    // PIN with everything else, so signing out never lands on a keypad.
    if (!unlocked) {
      router.replace('/unlock');
      return;
    }

    // Signed in on an account that has no PIN yet. The PIN guards every fresh
    // start of the app, which only holds if every account has one — so this
    // is the one screen still placed between signing in and the app, and only
    // accounts predating the sign-up PIN field ever see it.
    if (needsPin) {
      router.replace('/set-pin');
      return;
    }

    // A .pgn is waiting to be opened. Stand down and let its handler choose the
    // destination — someone who tapped a file in their file manager asked to be
    // taken to that file, which beats the default landing screen. Without this
    // the two navigations raced and the file lost about half the time.
    //
    // It also counts AS this launch's landing. The one-time /welcome below only
    // has to happen if nothing else chose where the launch goes — and the file
    // did. Without marking it, the moment the import finished and cleared the
    // queue this effect woke up (pgnPending is a dependency), saw no landing had
    // happened yet this session, and replaced the study board with /welcome. So
    // on every cold start or reload the file imported into the library and then
    // the board it had just opened on was taken away.
    if (pgnPending) {
      resumedRef.current = true;
      return;
    }

    // Once per app session, not on every navigation.
    if (resumedRef.current) return;
    resumedRef.current = true;

    // Always the same landing place, whether the way in was a password or four
    // digits. This used to call getCurrentGame() and jump straight into an
    // ongoing game, which meant signing in could put you anywhere — and it was
    // the late-resolving call that raced the other screens. A game left in
    // progress is offered ON the welcome screen instead, so the way back to it
    // is visible rather than automatic.
    router.replace('/welcome');
  }, [navState?.key, ready, token, unlocked, needsPin, pgnPending]);

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Dark clock and icons: every screen is light now. Left to the system,
          a phone in dark mode drew them white on the cream page. */}
      <StatusBar style="dark" />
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
        {/* No lock on leaving the foreground. It used to put the PIN gate back
            up the moment the app was backgrounded, which replaced whatever was
            open with the keypad — so stepping out to pick a file to upload threw
            away the study board you were in the middle of. The PIN is asked for
            when the app starts fresh: hydrate() gates any stored session with a
            PIN, and that runs when the app starts — after it was closed, or
            after the system cleared it from memory. */}
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}
