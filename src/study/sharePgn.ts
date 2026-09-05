import { Share } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** Turn anything into a filename a phone will accept. */
function safeName(s: string): string {
  const cleaned = s.trim().replace(/[^a-zA-Z0-9 _.-]/g, '').replace(/\s+/g, '_');
  return cleaned.slice(0, 60) || 'game';
}

/**
 * Hand a PGN to whatever the phone can send it with.
 *
 * A FILE rather than a wall of text: a coach who receives a .pgn can open it in
 * their own board, which is the whole point of sending it. The message fallback
 * exists because the share sheet isn't guaranteed to be available, and a PGN
 * pasted into a chat is still better than nothing.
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
      mimeType: 'application/x-chess-pgn',
      dialogTitle: 'Share PGN',
      UTI: 'public.chess-pgn',
    });
    return true;
  }

  const res = await Share.share({ message: pgn });
  return res.action !== Share.dismissedAction;
}
