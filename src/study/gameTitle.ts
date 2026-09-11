import type { PgnHeaders } from '@/chess/pgn';
import { STUDY_FILE_ID } from '@/study/db';

/**
 * What a game is CALLED — the one rule, used everywhere a game is named.
 *
 * The Games list and the share filename used to decide this separately, and
 * they disagreed: a game saved as "Ivan vs Coach" listed under that name but
 * shared as `Saved_game.pgn`, because the share reached for the Event tag while
 * the list reached for the players. A file that arrives called something other
 * than what you saw is a small thing that makes you doubt the bigger ones.
 *
 * The rule: a STUDY is titled by its name, because that name is the whole
 * reason it was given one. Everything else is titled by its players, because
 * that is what a game record is. A game with neither falls back to its event.
 */
export function gameTitle(headers: PgnHeaders, fileId?: string): string {
  const players =
    headers.white || headers.black
      ? `${headers.white ?? 'White'} vs ${headers.black ?? 'Black'}`
      : null;

  const named = !!headers.event && (fileId === STUDY_FILE_ID || !players);
  if (named) return headers.event as string;
  return players ?? headers.event ?? 'We Chess Live game';
}
