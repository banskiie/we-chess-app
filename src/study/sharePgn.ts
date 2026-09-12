import { Platform, Share, ToastAndroid } from 'react-native';
import { File, Paths } from 'expo-file-system';
// The legacy module has the only API that can write to a user-chosen device
// folder (Storage Access Framework) rather than through the share sheet.
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';

// The folder the viewer picked once, so every later save goes there without
// asking again. Same key StudyBoard's own download used, so the two share it.
const DOWNLOAD_DIR_KEY = 'pgn_download_dir_uri';

/** Turn anything into a filename a phone will accept. */
function safeName(s: string): string {
  const cleaned = s.trim().replace(/[^a-zA-Z0-9 _.-]/g, '').replace(/\s+/g, '_');
  return cleaned.slice(0, 60) || 'game';
}

/**
 * Keep a copy on the device, in a folder the viewer chose.
 *
 * Android has no writable "Downloads" an app can reach directly — SAF is the
 * only route, and it means asking for a folder the first time. That choice is
 * remembered, so it is one prompt ever rather than one per save.
 *
 * Best-effort by design: this runs alongside sharing, and a refused permission
 * or a folder that has since been revoked must not take the share down with it.
 */
export async function savePgnToDevice(pgn: string, name: string): Promise<boolean> {
  const filename = `${safeName(name)}.pgn`;

  if (Platform.OS !== 'android') {
    // iOS has no equivalent: the share sheet's own "Save to Files" is the way,
    // and it is already offered by the share below.
    return false;
  }

  const SAF = LegacyFileSystem.StorageAccessFramework;

  /**
   * Remove an existing file of the same name, so saving REPLACES it.
   *
   * createFileAsync does not overwrite — it auto-renames on collision. Saving
   * the same game twice therefore left "game.pgn", "game.pgn (1)", "game.pgn
   * (2)" and so on piling up. Worse, the renamed copies no longer END in .pgn,
   * so Android stops offering We Chess to open them: the extension is the whole
   * mechanism the file handlers match on (see app.json's intent filters).
   *
   * Best-effort. If the directory cannot be listed we simply let the write
   * proceed and accept a duplicate rather than failing the save outright.
   */
  const removeExisting = async (dirUri: string) => {
    try {
      const entries = await SAF.readDirectoryAsync(dirUri);
      // SAF returns URIs, not names, and the name is percent-encoded in the
      // last path segment — so compare on the decoded segment, not the raw URI.
      const match = entries.find((uri) => {
        const last = uri.split('/').pop() ?? '';
        try {
          return decodeURIComponent(last).endsWith(`/${filename}`) ||
            decodeURIComponent(last) === filename;
        } catch {
          return false;
        }
      });
      if (match) await LegacyFileSystem.deleteAsync(match, { idempotent: true });
    } catch {
      // Unlistable directory — fall through and let the write happen.
    }
  };

  const writeInto = async (dirUri: string) => {
    await removeExisting(dirUri);
    const fileUri = await SAF.createFileAsync(
      dirUri,
      filename,
      // MUST be octet-stream, or SAF appends ".txt" to the .pgn name.
      'application/octet-stream',
    );
    await SAF.writeAsStringAsync(fileUri, pgn);
  };

  try {
    const saved = await SecureStore.getItemAsync(DOWNLOAD_DIR_KEY);
    if (saved) {
      try {
        await writeInto(saved);
        ToastAndroid.show(`Saved ${filename}`, ToastAndroid.SHORT);
        return true;
      } catch {
        // The folder was revoked or removed. Forget it BEFORE asking again:
        // leaving it stored meant a viewer who dismissed the picker kept the
        // dead folder, so every later save retried it and failed the same way,
        // with no way back short of reinstalling.
        await SecureStore.deleteItemAsync(DOWNLOAD_DIR_KEY).catch(() => {});
      }
    }
    const perm = await LegacyFileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!perm.granted) return false;
    await SecureStore.setItemAsync(DOWNLOAD_DIR_KEY, perm.directoryUri);
    await writeInto(perm.directoryUri);
    ToastAndroid.show(`Saved ${filename}`, ToastAndroid.SHORT);
    return true;
  } catch {
    return false;
  }
}

/**
 * Hand a PGN to whatever the phone can send it with.
 *
 * A FILE rather than a wall of text: a coach who receives a .pgn can open it in
 * their own board, which is the whole point of sending it. The message fallback
 * exists because the share sheet isn't guaranteed to be available, and a PGN
 * pasted into a chat is still better than nothing.
 *
 * Sharing does NOT save a copy to the device. It used to call savePgnToDevice
 * first, which on Android means the Storage Access Framework folder picker —
 * so the first share of every install opened a file manager and demanded a
 * folder before the share sheet appeared, to keep a copy nobody had asked for.
 * Keeping a copy is what the separate Download action is for; sending one is
 * this. The cache file below is a courier, not storage.
 *
 * Returns false when the viewer dismissed the sheet without sending, so the
 * caller can tell "cancelled" from "failed" — only the latter is worth a dialog.
 */
export async function sharePgn(pgn: string, name: string): Promise<boolean> {
  const filename = `${safeName(name)}.pgn`;

  if (await Sharing.isAvailableAsync()) {
    const file = new File(Paths.cache, filename);
    // Recreated every time: the cache copy is a courier, not storage, and a
    // stale one from an earlier share would be sent instead of this board.
    if (file.exists) file.delete();
    file.create();
    file.write(pgn);
    await Sharing.shareAsync(file.uri, {
      // octet-stream, NOT application/x-chess-pgn. The specific type is more
      // truthful, but a messenger that doesn't recognise it may decline to
      // attach the file at all, or render it inline as text — and the point of
      // sending a PGN is that the person receiving it gets a FILE they can save
      // and open. octet-stream is the type every mail and chat app treats as a
      // plain download. The .pgn extension is what carries the meaning, and it
      // is what the receiving app matches on to offer We Chess (see the
      // pathPattern intent filters in app.json).
      mimeType: 'application/octet-stream',
      dialogTitle: 'Share PGN',
      UTI: 'public.chess-pgn',
    });
    return true;
  }

  const res = await Share.share({ message: pgn });
  return res.action !== Share.dismissedAction;
}
