import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useShareIntent } from 'expo-share-intent';

import { openPgnFile } from '@/study/openPgnFile';
import { useAuth } from '@/stores/authStore';
import { usePendingPgn } from '@/study/pendingPgn';

/** Whether this URL is a file the phone is asking us to open, not a deep link. */
function isFileUrl(url: string): boolean {
  return url.startsWith('content://') || url.startsWith('file://');
}

/**
 * Android cannot filter a SHARE by file extension, only by MIME type, because
 * ACTION_SEND matches on `intent.getType()` while the file itself travels in
 * EXTRA_STREAM — so `pathPattern` never participates. We therefore accept the
 * generic `application/octet-stream` (which is what most mail and chat apps
 * report a .pgn as, and what this app's own share sheet sends) and sort out
 * what it actually is here.
 */
function looksLikePgn(fileName: string | null | undefined): boolean {
  return !!fileName && /\.pgn$/i.test(fileName.trim());
}

/**
 * Open a .pgn the phone handed to this app.
 *
 * Two different Android intents end up here, and they are genuinely different
 * things despite feeling the same to whoever taps them:
 *
 *   • ACTION_VIEW — "open with". The file's URI arrives as a deep link, which
 *     expo-linking surfaces. Declared by the intent filters in app.json.
 *   • ACTION_SEND — the share sheet, i.e. a friend sending a PGN from their
 *     mail or chat app. The URI is NOT the intent's data, so expo-linking never
 *     sees it; expo-share-intent's native module is what reads EXTRA_STREAM.
 *
 * Both funnel into the same queue below so the session gating and the
 * already-handled check are written once. The queue matters: the Study tab
 * lives behind the tab navigator, and routing there while the root layout is
 * still deciding whether to show the login screen would land on a screen that
 * is about to be replaced.
 */
export function useIncomingPgn() {
  const token = useAuth((s) => s.token);
  const unlocked = useAuth((s) => s.unlocked);

  // `error` is deliberately ignored. The native module's activity listener
  // captures ANY launch intent carrying a MIME type — including this app's own
  // ACTION_VIEW "open with" intents — and then rejects them for not being
  // ACTION_SEND, so a perfectly successful file-open also sets this. Surfacing
  // it would put an alert on a path that just worked.
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent({
    // The share is consumed the moment it arrives; leaving the automatic
    // background reset on would only race the explicit one below.
    resetOnBackground: false,
  });

  // Files the phone can hand us more than once — getInitialURL keeps returning
  // the launch URL, and a re-import would be silent but pointless work.
  const handledRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef<string | null>(null);
  // Set so the drain below can be called from the share effect without either
  // one having to know about the other's trigger.
  const drainRef = useRef<() => void>(() => {});

  useEffect(() => {
    let active = true;

    const take = (url: string | null) => {
      if (!active || !url || !isFileUrl(url)) return;
      if (handledRef.current.has(url)) return;
      pendingRef.current = url;
      usePendingPgn.getState().mark();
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
        // Straight onto the board with the first game open. The Study screen
        // analyses an open mainline game unasked (see useStudyAnalysis's
        // autoAnalyze), so a file opened from the phone is examined exactly the
        // way one loaded from inside the app is — no second step to ask for it.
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
      } finally {
        // Released whether it opened or failed. Leaving it set would keep the
        // root layout standing down for the rest of the session, so a failed
        // import would strand the user wherever they happened to be.
        if (active) usePendingPgn.getState().clear();
      }
    };

    drainRef.current = () => void drain();

    void Linking.getInitialURL().then(take);
    const sub = Linking.addEventListener('url', (e) => take(e.url));
    // A file that arrived before the session did.
    void drain();

    return () => {
      active = false;
      sub.remove();
    };
  }, [token, unlocked]);

  // A file arriving from the share sheet. Queued exactly like an "open with",
  // so it waits for the session and cannot be imported twice.
  useEffect(() => {
    // `hasShareIntent` is true for an EMPTY files array too, so the length is
    // what actually says a file arrived.
    const file = hasShareIntent ? shareIntent.files?.[0] : null;
    if (!file?.path) return;

    // Consume it either way: leaving it set would re-fire this effect, and a
    // share we are refusing is still a share we have seen.
    resetShareIntent();

    if (!looksLikePgn(file.fileName)) {
      Alert.alert(
        'Not a PGN',
        `We Chess can only open .pgn files, and "${file.fileName ?? 'that file'}" is not one.`,
      );
      return;
    }

    if (handledRef.current.has(file.path)) return;
    pendingRef.current = file.path;
    usePendingPgn.getState().mark();
    drainRef.current();
  }, [hasShareIntent, shareIntent, resetShareIntent]);
}
