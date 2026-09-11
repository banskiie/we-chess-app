import { useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { useShareIntent } from 'expo-share-intent';

import { openPgnFile } from '@/study/openPgnFile';
import { useAuth } from '@/stores/authStore';
import { usePendingPgn } from '@/study/pendingPgn';
import { t } from '@/i18n';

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
 * Put a .pgn the phone handed us into the study library, open it on the board,
 * and let the board analyse it.
 *
 * Files arrive two ways, and both end up in the same queue (usePendingPgn):
 *
 *   • "Open with We Chess" — ACTION_VIEW, from a file manager or a download.
 *     Received by +native-intent, which is the only place that reliably sees
 *     it: Expo Router does not pass these through Linking's events, which is
 *     what this hook used to listen to, so it never saw a single one.
 *   • "Share to We Chess" — ACTION_SEND, from mail or chat. The file is not the
 *     intent's data at all, so expo-share-intent's native module reads it.
 *
 * One import step then drains the queue, and only into a complete session —
 * signed in, unlocked, AND with a PIN. Importing before the PIN existed let the
 * board's navigation win the race against the set-PIN screen, and the account
 * went on without one.
 *
 * The study board analyses an open mainline game unasked (useStudyAnalysis's
 * autoAnalyze), so opening the file is all it takes: it is examined exactly the
 * way a game loaded from inside the app is, with no second step.
 */
export function useIncomingPgn() {
  const url = usePendingPgn((s) => s.url);
  const token = useAuth((s) => s.token);
  const unlocked = useAuth((s) => s.unlocked);
  const needsPin = useAuth((s) => s.needsPin);

  // The file currently being imported. The session changes under us while it
  // runs — the token is renewed on open, and the PIN unlock flips `unlocked` —
  // and each change re-runs the effect below; without this it would start the
  // same import a second time.
  const inFlight = useRef<string | null>(null);

  useEffect(() => {
    if (!url || !token || !unlocked || needsPin) return;
    if (inFlight.current === url) return;
    inFlight.current = url;

    void (async () => {
      try {
        const opened = await openPgnFile(url);
        router.replace(
          opened.gameIds.length > 0
            ? `/reader?gameId=${encodeURIComponent(opened.gameIds[0])}`
            : '/reader',
        );
      } catch (err) {
        Alert.alert(
          t('study.couldNotOpenFile'),
          err instanceof Error ? err.message : t('study.couldNotReadPgn'),
        );
        // Somewhere to stand: the file never opened, so the board it was
        // heading for would be showing something else entirely.
        router.replace('/welcome');
      } finally {
        inFlight.current = null;
        // Released whether it opened or failed. A file left marked as waiting
        // would keep the root layout and the unlock screen standing down for
        // the rest of the session.
        usePendingPgn.getState().clear();
      }
    })();
  }, [url, token, unlocked, needsPin]);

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

  // A file arriving from the share sheet, queued exactly like an "open with".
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
        t('study.notAPgnTitle'),
        `We Chess Live can only open .pgn files, and "${file.fileName ?? 'that file'}" is not one.`,
      );
      return;
    }
    usePendingPgn.getState().receive(file.path);
  }, [hasShareIntent, shareIntent, resetShareIntent]);
}
