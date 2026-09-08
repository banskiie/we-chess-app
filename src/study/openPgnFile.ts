import * as LegacyFileSystem from 'expo-file-system/legacy';
import { addPgnFile } from '@/study/db';
import { hashPgn, parsePgnHeaders, splitPgnGames } from '@/chess/pgn';

/** What a PGN handed to us from outside the app turned into. */
export type OpenedPgn = {
  fileId: string;
  name: string;
  /** Library ids of the games it contained, in file order. */
  gameIds: string[];
};

/** Best-effort filename from a content:// or file:// URI, minus the extension. */
function nameFromUri(uri: string): string {
  try {
    const last = decodeURIComponent(uri).split(/[/\\]/).pop() ?? '';
    const cleaned = last.split('?')[0].replace(/\.pgn$/i, '').trim();
    return cleaned || 'Opened PGN';
  } catch {
    return 'Opened PGN';
  }
}

/**
 * Take a .pgn the phone handed us — from a file manager, a mail attachment, a
 * chat app — and put it in the library.
 *
 * The legacy filesystem module is the one that can read a `content://` URI at
 * all; the new `File` API works on paths inside the app's own sandbox, which an
 * incoming share is never in.
 *
 * Keyed by CONTENT, exactly as the in-app importer is: opening the same file
 * twice updates the same rows rather than filling the library with copies of
 * one game, and a game already studied keeps the tree and notes on it.
 *
 * Throws when the URI cannot be read or holds no games — the caller is the one
 * that knows whether that deserves a dialog.
 */
export async function openPgnFile(uri: string): Promise<OpenedPgn> {
  const text = await LegacyFileSystem.readAsStringAsync(uri);
  const chunks = splitPgnGames(text);
  if (chunks.length === 0) throw new Error('That file has no games in it.');

  const name = nameFromUri(uri);
  const fileId = hashPgn(chunks.join('\n'));
  const rows = chunks.map((pgn, i) => ({
    id: hashPgn(pgn),
    idx: i,
    headers: parsePgnHeaders(pgn),
    pgn,
  }));

  await addPgnFile({ id: fileId, name }, rows);
  return { fileId, name, gameIds: rows.map((r) => r.id) };
}
