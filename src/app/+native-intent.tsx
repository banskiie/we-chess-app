import { useAuth } from '@/stores/authStore';
import { isFileUrl, usePendingPgn } from '@/study/pendingPgn';

/**
 * Every URL the operating system hands the app passes through here first,
 * before Expo Router decides what screen it means.
 *
 * This exists because of what happened without it. Opening a .pgn from a file
 * manager delivers the file's address — `content://com.android.providers.
 * downloads.documents/document/…opera_game.pgn` — and Expo Router, which reads
 * every incoming URL as a page in the app, tried to open it as one. There is no
 * such page, so it showed its "Unmatched Route" screen. Worse, it renders that
 * screen OUTSIDE the root layout, so none of the app ran at all: no login
 * redirect, no PIN lock, and nothing that would ever import the file. The user
 * was simply stuck on an error page, and the file never reached the library.
 *
 * Measured, not assumed: this hook receives the raw `content://` address, on a
 * cold launch (`initial: true`) and on a file opened while the app is already
 * running (`initial: false`) alike. So it is the one dependable entry point, and
 * the file is handed from here to the study pipeline (see useIncomingPgn).
 *
 * Must never throw — Expo Router's docs are explicit that a crash here takes the
 * app down with it. Anything unexpected falls back to the home screen.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  try {
    if (isFileUrl(path)) {
      usePendingPgn.getState().receive(path);
      return destinationFor(initial);
    }

    // The development client's own launch link. Expo Router otherwise tries to
    // route "expo-development-client" as a page while the root layout redirects
    // to login, and the two fight until React gives up ("Maximum update depth
    // exceeded"). Development builds only; harmless everywhere else.
    if (path.includes('expo-development-client')) return '/';

    return path;
  } catch {
    return '/';
  }
}

/**
 * Where to send someone who has just opened a file.
 *
 * The study board is the destination — but only through the same gates as every
 * other way into the app. Sending a locked session straight to /reader would
 * show the study library behind the PIN for the moment before the root layout
 * noticed; so while the app is running, the gate is chosen here, directly.
 *
 * On a cold launch the session has not been read from storage yet, so there is
 * no answer to give. /reader is safe there: the splash screen stays up until the
 * session is known, and the root layout then applies the gates as normal.
 */
function destinationFor(initial: boolean): string {
  if (initial) return '/reader';
  const { token, unlocked, needsPin } = useAuth.getState();
  if (!token) return '/login';
  if (!unlocked) return '/unlock';
  if (needsPin) return '/set-pin';
  return '/reader';
}
