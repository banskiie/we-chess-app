import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';

import { openPgnFile } from '@/study/openPgnFile';
import { useAuth } from '@/stores/authStore';

/** Whether this URL is a file the phone is asking us to open, not a deep link. */
function isFileUrl(url: string): boolean {
  return url.startsWith('content://') || url.startsWith('file://');
}

/**
 * Open a .pgn the phone handed to this app.
 *
 * Registered as a handler for the type in app.json, so a PGN tapped in a file
 * manager, a mail attachment or a chat opens here. Both entry points are
 * covered: `getInitialURL` for a cold start (the app was launched BY the file)
 * and the `url` event for one arriving while it is already running.
 *
 * Waits for a session. The Study tab lives behind the tab navigator, and
 * pushing a route there while the root layout is still deciding whether to show
 * the login screen would land on a screen that is about to be replaced.
 */
export function useIncomingPgn() {
  const token = useAuth((s) => s.token);
  const unlocked = useAuth((s) => s.unlocked);
  // Files the phone can hand us more than once — getInitialURL keeps returning
  // the launch URL, and a re-import would be silent but pointless work.
  const handledRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;

    const take = (url: string | null) => {
      if (!active || !url || !isFileUrl(url)) return;
      if (handledRef.current.has(url)) return;
      pendingRef.current = url;
      void drain();
    };

    const drain = async () => {
      const url = pendingRef.current;
      // Held until there is somewhere to put it. Nothing is lost: the ref keeps
      // the URL and this runs again as soon as the session lands.
      if (!url || !token || !unlocked) return;
      pendingRef.current = null;
      handledRef.current.add(url);
      try {
        const opened = await openPgnFile(url);
        if (!active) return;
        router.replace(
          opened.gameIds.length > 0
            ? `/reader?gameId=${encodeURIComponent(opened.gameIds[0])}`
            : '/reader',
        );
      } catch (err) {
        if (!active) return;
        Alert.alert(
          'Could not open that file',
          err instanceof Error ? err.message : 'It could not be read as a PGN.',
        );
      }
    };

    void Linking.getInitialURL().then(take);
    const sub = Linking.addEventListener('url', (e) => take(e.url));
    // A file that arrived before the session did.
    void drain();

    return () => {
      active = false;
      sub.remove();
    };
  }, [token, unlocked]);
}
