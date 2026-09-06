import type * as SQLiteTypes from 'expo-sqlite';

// `import type` only — the runtime module is loaded lazily below.
//
// expo-sqlite resolves its native module at MODULE SCOPE
// (`export default requireNativeModule('ExpoSQLite')`), which throws outright
// when the native side isn't linked. A static import here would therefore take
// down the whole Study route on any client built before expo-sqlite was added,
// rather than merely losing persistence. Requiring it lazily means an old build
// keeps working exactly as it did — every call below degrades to a cache miss.
let SQLiteMod: typeof SQLiteTypes | null = null;
let sqliteUnavailable = false;

function loadSQLite(): typeof SQLiteTypes | null {
  if (SQLiteMod) return SQLiteMod;
  if (sqliteUnavailable) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    SQLiteMod = require('expo-sqlite') as typeof SQLiteTypes;
    return SQLiteMod;
  } catch {
    sqliteUnavailable = true;
    console.warn(
      '[study/db] expo-sqlite unavailable — analysis will not persist. ' +
        'Rebuild the dev client to enable it.',
    );
    return null;
  }
}

/** False on a client built before expo-sqlite was added. */
export function isPersistenceAvailable(): boolean {
  return loadSQLite() != null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Study persistence — the ONLY module that talks SQL. Callers deal in plain
// objects so the storage engine can change without touching them.
//
// Two things live here:
//
//   • position_eval — engine evaluations keyed by POSITION, not by move number.
//     Keying on the position (rather than "ply 12 of game X") is what lets an
//     analysis survive a game switch, lets a variation's positions be evaluated
//     with no extra machinery, and makes transpositions reuse each other's work
//     for free. It is also why the games list's "overall" eval needs no table of
//     its own — that eval is simply the eval of the game's final position.
//
//   • pgn_file / game — the imported library, so a PGN is picked once rather
//     than re-uploaded every session.
//
// `updated_at` is on every row deliberately: a future cross-device sync to the
// Postgres backend needs a watermark to send deltas against.
// ─────────────────────────────────────────────────────────────────────────────

const DB_NAME = 'study.db';

// Bump when the schema changes and add a matching step in `migrate`.
const SCHEMA_VERSION = 4;

let dbPromise: Promise<SQLiteTypes.SQLiteDatabase> | null = null;
// Every read/write below swallows its error and reports a cache miss, which is
// the right behaviour per call but makes a broken database look exactly like an
// empty one: analysis silently re-runs forever with nothing in the logs. Warn
// once, loudly, so that failure mode is visible.
let openFailureLogged = false;
// The last open failure, kept so the UI can SAY the library is broken rather
// than drawing it as empty. A warning in a console nobody can read on a
// released build is not a diagnosis.
let openFailure: string | null = null;

/**
 * Why the library could not be opened, or null if it opened (or has not been
 * tried yet). "Empty" and "unreadable" look identical in the data; this is what
 * tells them apart.
 */
export function persistenceError(): string | null {
  if (!isPersistenceAvailable()) {
    return 'This build has no storage module, so nothing can be saved.';
  }
  return openFailure;
}

/**
 * Opens (and migrates) the database once, reusing the connection thereafter.
 * Rejects when expo-sqlite isn't available; every caller treats that as a miss.
 */
export function getDb(): Promise<SQLiteTypes.SQLiteDatabase> {
  if (!dbPromise) {
    const SQLite = loadSQLite();
    if (!SQLite) return Promise.reject(new Error('expo-sqlite unavailable'));
    dbPromise = SQLite.openDatabaseAsync(DB_NAME)
      .then(async (db) => {
        await migrate(db);
        openFailure = null; // a later retry succeeded — stop reporting the old one
        return db;
      })
      .catch((err) => {
        openFailure = err instanceof Error ? err.message : String(err);
        if (!openFailureLogged) {
          openFailureLogged = true;
          console.warn(
            '[study/db] could not open the study database — analysis will not ' +
              'persist and every game will be re-analysed on each launch:',
            err,
          );
        }
        // Don't cache a failed open — a later call should be able to retry.
        dbPromise = null;
        throw err;
      });
  }
  return dbPromise;
}

async function migrate(db: SQLiteTypes.SQLiteDatabase): Promise<void> {
  // WAL keeps reads from blocking the analysis loop's writes.
  //
  // getFirstAsync, NOT execAsync: this PRAGMA REPORTS the resulting journal mode
  // as a row, and execAsync is for statements that return nothing — handed one
  // that does, the Android native side throws a NullPointerException. (The other
  // PRAGMAs here are setters and return nothing, so they're fine on execAsync.)
  // Still guarded: the database works correctly without WAL, so a failure here
  // must not take the whole open down with it.
  try {
    await db.getFirstAsync('PRAGMA journal_mode = WAL;');
  } catch (err) {
    console.warn('[study/db] could not enable WAL (continuing without it):', err);
  }

  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version;');
  const current = row?.user_version ?? 0;
  if (current >= SCHEMA_VERSION) return;

  if (current < 1) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS position_eval (
        fen        TEXT PRIMARY KEY NOT NULL,
        depth      INTEGER NOT NULL,
        cp         INTEGER,
        mate       INTEGER,
        pv         TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pgn_file (
        id         TEXT PRIMARY KEY NOT NULL,
        name       TEXT NOT NULL,
        added_at   INTEGER NOT NULL,
        game_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS game (
        id         TEXT PRIMARY KEY NOT NULL,
        file_id    TEXT NOT NULL REFERENCES pgn_file(id) ON DELETE CASCADE,
        idx        INTEGER NOT NULL,
        headers    TEXT,
        pgn        TEXT NOT NULL,
        final_fen  TEXT,
        tree       TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS game_file_idx ON game (file_id, idx);

      CREATE TABLE IF NOT EXISTS setting (
        key   TEXT PRIMARY KEY NOT NULL,
        value TEXT
      );
    `);
  }

  // v2: one row per (position, DEPTH) instead of one row per position.
  //
  // v1 kept only the deepest result, which meant changing the depth setting
  // discarded nothing but could no longer *find* anything: a request for depth
  // 14 doesn't match a stored depth-12 row, so a whole library analysed at 12
  // silently re-analysed from scratch. Keeping every depth means the shallower
  // work stays readable and can be shown immediately while the engine deepens.
  //
  // `line_count` exists only for the conflict rule below — at equal depth, a
  // 3-line MultiPV result should replace a 1-line one, never the reverse.
  // Migrated rows get 0 so any new write at that depth wins.
  if (current < 2) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS position_eval_v2 (
        fen        TEXT NOT NULL,
        depth      INTEGER NOT NULL,
        line_count INTEGER NOT NULL DEFAULT 0,
        cp         INTEGER,
        mate       INTEGER,
        pv         TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (fen, depth)
      );

      INSERT OR IGNORE INTO position_eval_v2 (fen, depth, line_count, cp, mate, pv, updated_at)
        SELECT fen, depth, 0, cp, mate, pv, updated_at FROM position_eval;

      DROP TABLE position_eval;
      ALTER TABLE position_eval_v2 RENAME TO position_eval;
    `);
  }

  // v3: which games are COMPLETELY analysed, and at what depth.
  //
  // position_eval says what a single position is worth; it can't say whether a
  // game's move list is whole. A half-finished sweep leaves a game with some
  // positions at depth 16 and the rest at 12, and showing that as "analysed at
  // 16" is a lie. A row here is written only when a sweep reached the END of a
  // game at that depth, so opening a game can load the deepest depth it was
  // actually finished at and ignore everything else.
  //
  // Partial position rows are still kept — they're keyed by position, so they
  // stay useful to other games and make re-running an interrupted sweep quick.
  // They just never decide what gets displayed.
  if (current < 3) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS game_analysis (
        game_id    TEXT NOT NULL,
        depth      INTEGER NOT NULL,
        ply_count  INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (game_id, depth)
      );
    `);
  }

  // v4: per-move notes, as JSON keyed by the same path keys the variation tree
  // uses (see src/study/tree.ts). Its own column rather than a field inside
  // `tree`, because a note can hang off a MAINLINE move — which the tree
  // deliberately doesn't store.
  if (current < 4) {
    await db.execAsync(`ALTER TABLE game ADD COLUMN notes TEXT;`);
  }

  await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
}

// ── position evals ───────────────────────────────────────────────────────────

// One stored candidate line. Scores are per LINE — a MultiPV result's second
// and third lines have their own evaluations, and storing only the top score
// would mean a cached multi-line result couldn't be displayed without
// re-searching it.
export type StoredLine = {
  pv: string[]; // UCI
  cp: number | null; // white-POV centipawns (null when the line is a forced mate)
  mate: number | null; // white-POV mate distance
};

export type PositionEval = {
  cp: number | null; // the BEST line's score, flattened for quick reads
  mate: number | null;
  depth: number;
  lines: StoredLine[]; // best first; length > 1 only for MultiPV searches
};

/**
 * The cache key for a position: a FEN with the halfmove and fullmove counters
 * stripped.
 *
 * Those two fields say how the game GOT here, not what the position IS, so
 * keeping them would store the same position many times over and lose every
 * transposition. Everything that changes legal play — placement, side to move,
 * castling rights, en passant target — is retained.
 */
export function positionKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

type EvalRow = { depth: number; cp: number | null; mate: number | null; pv: string | null };

/**
 * The DEEPEST eval stored for a position, whatever depth that is, or null when
 * the position has never been analysed.
 *
 * There is deliberately no `minDepth` filter. Filtering here was what made a
 * library analysed at depth 12 re-analyse from scratch the moment the depth
 * setting moved to 14 — the work was still in the table, just no longer
 * visible. Callers get whatever is cached, show it immediately, and compare
 * `.depth` against their target to decide whether to search again.
 */
export async function getEval(fen: string): Promise<PositionEval | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<EvalRow>(
      'SELECT depth, cp, mate, pv FROM position_eval WHERE fen = ? ORDER BY depth DESC LIMIT 1;',
      positionKey(fen),
    );
    if (!row) return null;
    return { cp: row.cp, mate: row.mate, depth: row.depth, lines: parseLines(row.pv) };
  } catch {
    return null; // a cache miss is always a safe fallback — we just re-analyse
  }
}

/** Same as getEval but for many positions at once (the per-move sweep). */
export async function getEvals(fens: string[]): Promise<Map<string, PositionEval>> {
  const out = new Map<string, PositionEval>();
  if (fens.length === 0) return out;
  try {
    const db = await getDb();
    const keys = [...new Set(fens.map(positionKey))];
    // Chunked to stay well under SQLite's variable limit on huge games.
    for (let i = 0; i < keys.length; i += 400) {
      const chunk = keys.slice(i, i + 400);
      const placeholders = chunk.map(() => '?').join(',');
      // SQLite-specific: with a bare MAX() aggregate, the other selected columns
      // come from the row that supplied the maximum. That gives one row per
      // position — its deepest — without a correlated subquery per key.
      const rows = await db.getAllAsync<EvalRow & { fen: string }>(
        `SELECT fen, MAX(depth) AS depth, cp, mate, pv FROM position_eval
         WHERE fen IN (${placeholders})
         GROUP BY fen;`,
        ...chunk,
      );
      for (const r of rows) {
        out.set(r.fen, { cp: r.cp, mate: r.mate, depth: r.depth, lines: parseLines(r.pv) });
      }
    }
  } catch {
    // fall through with whatever was collected
  }
  return out;
}

/**
 * The evals for a set of positions AS SEEN AT `depth` — for each position, the
 * SHALLOWEST row that is at least that deep.
 *
 * Shallowest, not deepest, because this answers "show me the depth-12 analysis":
 * a position with rows at 12 and 16 should report its 12. It can't be an exact
 * `depth = ?` match, though. A sweep skips positions already searched deeper, so
 * a game marked complete at 12 may hold a position whose only row is the 16 from
 * an earlier run — there is no 12 for it, and 16 is the honest answer. What the
 * completion marker guarantees is that every position has SOME row at or beyond
 * the marked depth, which is exactly what this returns.
 */
export async function getEvalsAtDepth(
  fens: string[],
  depth: number,
): Promise<Map<string, PositionEval>> {
  const out = new Map<string, PositionEval>();
  if (fens.length === 0) return out;
  try {
    const db = await getDb();
    const keys = [...new Set(fens.map(positionKey))];
    for (let i = 0; i < keys.length; i += 400) {
      const chunk = keys.slice(i, i + 400);
      const placeholders = chunk.map(() => '?').join(',');
      // Same SQLite bare-column rule as getEvals, with MIN instead of MAX.
      const rows = await db.getAllAsync<EvalRow & { fen: string }>(
        `SELECT fen, MIN(depth) AS depth, cp, mate, pv FROM position_eval
         WHERE depth >= ? AND fen IN (${placeholders})
         GROUP BY fen;`,
        depth,
        ...chunk,
      );
      for (const r of rows) {
        out.set(r.fen, { cp: r.cp, mate: r.mate, depth: r.depth, lines: parseLines(r.pv) });
      }
    }
  } catch {
    // fall through with whatever was collected
  }
  return out;
}

/**
 * Store an eval, keyed by position AND depth, so every depth a position has
 * been searched at is kept rather than only the deepest.
 *
 * The only conflict is a re-search at the SAME depth, where the result with
 * more lines wins: the games scan searches one line and the board sweep three,
 * and a later single-line pass must not clobber the three-line entry the arrows
 * are drawn from.
 */
export async function putEval(fen: string, e: PositionEval): Promise<void> {
  try {
    const db = await getDb();
    const lines = e.lines ?? [];
    await db.runAsync(
      `INSERT INTO position_eval (fen, depth, line_count, cp, mate, pv, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(fen, depth) DO UPDATE SET
         line_count = excluded.line_count,
         cp         = excluded.cp,
         mate       = excluded.mate,
         pv         = excluded.pv,
         updated_at = excluded.updated_at
       WHERE excluded.line_count >= position_eval.line_count;`,
      positionKey(fen),
      e.depth,
      lines.length,
      e.cp,
      e.mate,
      JSON.stringify(lines),
      Date.now(),
    );
  } catch {
    // Best-effort: losing a write only costs a re-analysis.
  }
}

/**
 * Store many evals in one transaction. The per-move sweep produces a result
 * every few hundred milliseconds; committing each individually would mean a
 * disk write per position.
 */
export async function putEvals(
  entries: { fen: string; eval: PositionEval }[],
): Promise<void> {
  if (entries.length === 0) return;
  try {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      for (const { fen, eval: e } of entries) await putEval(fen, e);
    });
  } catch {
    // Best-effort, as above.
  }
}

// Tolerates every shape this column has held: the current
// [{pv,cp,mate}, …], the earlier string[][] (lines without their own scores)
// and a bare string[] (a single line). Older rows come back with null scores
// rather than being discarded — the moves are still worth showing.
function parseLines(raw: string | null): StoredLine[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    if (typeof parsed[0] === 'string') {
      return [{ pv: parsed as string[], cp: null, mate: null }];
    }
    if (Array.isArray(parsed[0])) {
      return (parsed as string[][]).map((pv) => ({ pv, cp: null, mate: null }));
    }
    return (parsed as StoredLine[]).filter((l) => Array.isArray(l?.pv));
  } catch {
    return [];
  }
}

// ── completed game analyses ──────────────────────────────────────────────────

/**
 * Record that a game's ENTIRE move list has been analysed at `depth`.
 *
 * Call this only after a sweep runs to the end without being cancelled. A row
 * here is the single thing that makes an analysis loadable — the per-position
 * evals alone can't distinguish "finished" from "abandoned halfway".
 */
export async function markGameAnalyzed(
  gameId: string,
  depth: number,
  plyCount: number,
): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO game_analysis (game_id, depth, ply_count, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(game_id, depth) DO UPDATE SET
         ply_count = excluded.ply_count, updated_at = excluded.updated_at;`,
      gameId,
      depth,
      plyCount,
      Date.now(),
    );
  } catch {
    // Best-effort: losing this only means the game is offered for analysis again.
  }
}

/**
 * Every depth this game was fully analysed at, shallowest first.
 *
 * More than one is normal and useful: having run a game at 12 and again at 14,
 * you can switch between the two views without the engine doing anything.
 */
export async function getAnalyzedDepths(gameId: string): Promise<number[]> {
  try {
    const db = await getDb();
    const rows = await db.getAllAsync<{ depth: number }>(
      'SELECT depth FROM game_analysis WHERE game_id = ? ORDER BY depth;',
      gameId,
    );
    return rows.map((r) => r.depth);
  } catch {
    return [];
  }
}

/** The deepest depth this game was fully analysed at, or null if never. */
export async function getBestAnalyzedDepth(gameId: string): Promise<number | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ depth: number | null }>(
      'SELECT MAX(depth) AS depth FROM game_analysis WHERE game_id = ?;',
      gameId,
    );
    return row?.depth ?? null;
  } catch {
    return null;
  }
}

/** Bulk form, so the library can show which games are analysed in one read. */
export async function getBestAnalyzedDepths(
  gameIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (gameIds.length === 0) return out;
  try {
    const db = await getDb();
    for (let i = 0; i < gameIds.length; i += 400) {
      const chunk = gameIds.slice(i, i + 400);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = await db.getAllAsync<{ game_id: string; depth: number }>(
        `SELECT game_id, MAX(depth) AS depth FROM game_analysis
         WHERE game_id IN (${placeholders})
         GROUP BY game_id;`,
        ...chunk,
      );
      for (const r of rows) out.set(r.game_id, r.depth);
    }
  } catch {
    // fall through with whatever was collected
  }
  return out;
}

// ── library ──────────────────────────────────────────────────────────────────

export type LibraryFile = {
  id: string;
  name: string;
  addedAt: number;
  gameCount: number;
};

export type LibraryGame = {
  id: string;
  fileId: string;
  idx: number; // position within its file, so display order is stable
  headers: Record<string, string | undefined>;
  pgn: string;
  finalFen: string | null;
  // Carried so a study copy can inherit whatever work was already done on the
  // original at the moment of branching.
  tree: string | null;
  notes: string | null;
};

/**
 * Import a PGN file and its games in one transaction.
 *
 * Games carry the caller's own id (a hash of the game text), so re-importing
 * the same file is idempotent rather than duplicating every game. `final_fen`
 * is deliberately left null: filling it would mean parsing every game's MOVES
 * at import, which is exactly what keeps a 3000-game file fast to add. The
 * scan backfills it as it goes (see setGameFinalFen).
 */
export async function addPgnFile(
  file: { id: string; name: string },
  games: { id: string; idx: number; headers: unknown; pgn: string }[],
): Promise<void> {
  const db = await getDb(); // let the caller see a hard failure here
  const now = Date.now();
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO pgn_file (id, name, added_at, game_count) VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, game_count = excluded.game_count;`,
      file.id,
      file.name,
      now,
      games.length,
    );
    for (const g of games) {
      await db.runAsync(
        `INSERT INTO game (id, file_id, idx, headers, pgn, final_fen, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)
         ON CONFLICT(id) DO UPDATE SET
           file_id = excluded.file_id, idx = excluded.idx, headers = excluded.headers;`,
        g.id,
        file.id,
        g.idx,
        JSON.stringify(g.headers ?? {}),
        g.pgn,
        now,
      );
    }
  });
}

/**
 * The reserved file that study copies live in. A fixed id rather than a flag
 * column: "is this a study copy?" is then just `fileId === STUDY_FILE_ID`, it
 * groups itself in the library for free, and it needs no migration.
 */
export const STUDY_FILE_ID = '__study__';
export const STUDY_FILE_NAME = 'For Study';

/** Where games you actually played land once opened from your history. */
export const PLAYED_FILE_ID = '__played__';
export const PLAYED_FILE_NAME = 'My Games';

/**
 * Insert a game into a reserved file, creating the file on first use.
 *
 * Idempotent by id: a game already there is left exactly as it is, so opening
 * it again never discards the variations, notes or analysis attached to it.
 */
async function addToReservedFile(
  fileId: string,
  fileName: string,
  row: {
    id: string;
    headers: unknown;
    pgn: string;
    finalFen: string | null;
    tree?: string | null;
    notes?: string | null;
  },
): Promise<{ id: string; created: boolean }> {
  const db = await getDb(); // let the caller see a hard failure — this is a user action
  const now = Date.now();

  const existing = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM game WHERE id = ?;',
    row.id,
  );
  if (existing) return { id: row.id, created: false };

  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO pgn_file (id, name, added_at, game_count) VALUES (?, ?, ?, 0)
       ON CONFLICT(id) DO NOTHING;`,
      fileId,
      fileName,
      now,
    );
    const count = await db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM game WHERE file_id = ?;',
      fileId,
    );
    await db.runAsync(
      `INSERT INTO game (id, file_id, idx, headers, pgn, final_fen, tree, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      row.id,
      fileId,
      count?.n ?? 0,
      JSON.stringify(row.headers ?? {}),
      row.pgn,
      row.finalFen,
      row.tree ?? null,
      row.notes ?? null,
      now,
    );
    await db.runAsync(
      `UPDATE pgn_file SET game_count = (SELECT COUNT(*) FROM game WHERE file_id = ?)
       WHERE id = ?;`,
      fileId,
      fileId,
    );
  });
  return { id: row.id, created: true };
}

/**
 * Bring one of the viewer's own finished games into the library, so it can be
 * studied with everything the Study board offers rather than a replay screen
 * that reimplements a subset of it.
 *
 * Keyed on the SERVER game id, so re-opening the same game finds the copy that
 * already carries its analysis and notes instead of making another.
 */
export async function addPlayedGame(row: {
  id: string;
  headers: unknown;
  pgn: string;
  finalFen: string | null;
}): Promise<{ id: string; created: boolean }> {
  return addToReservedFile(PLAYED_FILE_ID, PLAYED_FILE_NAME, row);
}

/** Marks a game that was started from an empty board rather than imported. */
const BLANK_ID_PREFIX = 'blank-';
/** Marks a row the SAVE window created (see saveLibraryEntry). */
const SAVED_ID_PREFIX = 'saved-';

export function isBlankBoardId(gameId: string): boolean {
  return gameId.startsWith(BLANK_ID_PREFIX);
}

/**
 * Whether this row is one the viewer MADE here — a board started from scratch,
 * or an entry the Save window wrote — as opposed to one that arrived from
 * somewhere: an imported PGN, or a game pulled from their online history.
 *
 * This is what decides whether Save rewrites a row or copies it. It cannot be
 * the row's GROUP: saving as a game moves it into "My Games", which also holds
 * real match history that a save must never overwrite. The id says where a row
 * came from; the group only says where it sits now.
 */
export function isOwnEntryId(gameId: string): boolean {
  return gameId.startsWith(BLANK_ID_PREFIX) || gameId.startsWith(SAVED_ID_PREFIX);
}

/**
 * Start a game from scratch: an empty mainline in "For Study", where every move
 * played on it is the viewer's own.
 *
 * Unlike the other reserved-file writers this one is NOT idempotent — there is
 * no source game to key it on, and two boards started from scratch are two
 * different boards. The caller is responsible for not making a second one while
 * an untouched one is already sitting there.
 */
export async function addBlankGame(row: {
  headers: unknown;
  pgn: string;
  finalFen: string | null;
}): Promise<string> {
  const id = `${BLANK_ID_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await addToReservedFile(STUDY_FILE_ID, STUDY_FILE_NAME, {
    id,
    headers: row.headers,
    pgn: row.pgn,
    finalFen: row.finalFen,
  });
  return id;
}

/**
 * Write the board to the library under a name the viewer chose — the "Save"
 * action.
 *
 * Create OR update, because saving twice should not leave two copies: pass the
 * id of the row being edited and it is rewritten in place, pass null and a new
 * one is made. An updated row may also CHANGE FILE (a study saved as a game
 * moves from "For Study" to "My Games"), which is why idx is recomputed and
 * both files are recounted.
 *
 * The whole thing is one transaction: a half-applied save would leave a game
 * counted in a file it is no longer in.
 */
export async function saveLibraryEntry(entry: {
  /** Row to rewrite, or null to create one. */
  id: string | null;
  fileId: string;
  fileName: string;
  headers: unknown;
  pgn: string;
  finalFen: string | null;
  tree: string | null;
  notes: string | null;
}): Promise<string> {
  const db = await getDb(); // a user action — let a hard failure surface
  const now = Date.now();
  const id =
    entry.id ??
    `${SAVED_ID_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const headers = JSON.stringify(entry.headers ?? {});

  await db.withTransactionAsync(async () => {
    const recount = (fileId: string) =>
      db.runAsync(
        `UPDATE pgn_file SET game_count = (SELECT COUNT(*) FROM game WHERE file_id = ?)
         WHERE id = ?;`,
        fileId,
        fileId,
      );

    await db.runAsync(
      `INSERT INTO pgn_file (id, name, added_at, game_count) VALUES (?, ?, ?, 0)
       ON CONFLICT(id) DO NOTHING;`,
      entry.fileId,
      entry.fileName,
      now,
    );

    const existing = await db.getFirstAsync<{ file_id: string }>(
      'SELECT file_id FROM game WHERE id = ?;',
      id,
    );
    const moved = !!existing && existing.file_id !== entry.fileId;
    // Only recomputed when the row lands in a different file — keeping its
    // place in the list is the point of an in-place save.
    let idx: number | null = null;
    if (!existing || moved) {
      const c = await db.getFirstAsync<{ n: number }>(
        'SELECT COUNT(*) AS n FROM game WHERE file_id = ?;',
        entry.fileId,
      );
      idx = c?.n ?? 0;
    }

    if (existing) {
      await db.runAsync(
        `UPDATE game SET file_id = ?, idx = COALESCE(?, idx), headers = ?, pgn = ?,
           final_fen = ?, tree = ?, notes = ?, updated_at = ?
         WHERE id = ?;`,
        entry.fileId,
        idx,
        headers,
        entry.pgn,
        entry.finalFen,
        entry.tree,
        entry.notes,
        now,
        id,
      );
    } else {
      await db.runAsync(
        `INSERT INTO game (id, file_id, idx, headers, pgn, final_fen, tree, notes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        id,
        entry.fileId,
        idx ?? 0,
        headers,
        entry.pgn,
        entry.finalFen,
        entry.tree,
        entry.notes,
        now,
      );
    }

    await recount(entry.fileId);
    if (moved) {
      await recount(existing.file_id);
      // A reserved group that has just lost its last game is an empty header
      // row nobody can act on. It is recreated the moment something goes back
      // in, so dropping it costs nothing.
      if (existing.file_id === STUDY_FILE_ID || existing.file_id === PLAYED_FILE_ID) {
        await db.runAsync(
          'DELETE FROM pgn_file WHERE id = ? AND game_count = 0;',
          existing.file_id,
        );
      }
    }
  });
  return id;
}

export async function listFiles(): Promise<LibraryFile[]> {
  try {
    const db = await getDb();
    const rows = await db.getAllAsync<{
      id: string;
      name: string;
      added_at: number;
      game_count: number;
    }>('SELECT id, name, added_at, game_count FROM pgn_file ORDER BY added_at DESC;');
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      addedAt: r.added_at,
      gameCount: r.game_count,
    }));
  } catch {
    return [];
  }
}

export async function listGames(): Promise<LibraryGame[]> {
  try {
    const db = await getDb();
    const rows = await db.getAllAsync<{
      id: string;
      file_id: string;
      idx: number;
      headers: string | null;
      pgn: string;
      final_fen: string | null;
      tree: string | null;
      notes: string | null;
    }>(
      'SELECT id, file_id, idx, headers, pgn, final_fen, tree, notes FROM game ORDER BY file_id, idx;',
    );
    return rows.map((r) => ({
      id: r.id,
      fileId: r.file_id,
      idx: r.idx,
      headers: safeJson(r.headers),
      pgn: r.pgn,
      finalFen: r.final_fen,
      tree: r.tree,
      notes: r.notes,
    }));
  } catch {
    return [];
  }
}

/** Backfills the final position once something has had to parse the game. */
export async function setGameFinalFen(gameId: string, fen: string): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync('UPDATE game SET final_fen = ? WHERE id = ?;', fen, gameId);
  } catch {
    // ignore — it's an optimisation, not correctness
  }
}

/**
 * The game's variation tree, as stored JSON — see src/study/tree.ts for the
 * shape. Null when the viewer has never branched off this game.
 */
export async function getGameTree(gameId: string): Promise<string | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ tree: string | null }>(
      'SELECT tree FROM game WHERE id = ?;',
      gameId,
    );
    return row?.tree ?? null;
  } catch {
    return null;
  }
}

/**
 * Persist the variation tree. Pass null to clear it.
 *
 * Deliberately last-write-wins on this device: the tree is small and written
 * only when the viewer actually branches, so there is nothing to reconcile
 * locally. Cross-device merging is a property of the tree's SHAPE (a set of
 * edges) rather than of this write.
 */
export async function setGameTree(gameId: string, tree: string | null): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync(
      'UPDATE game SET tree = ?, updated_at = ? WHERE id = ?;',
      tree,
      Date.now(),
      gameId,
    );
  } catch {
    // Best-effort: losing a write costs the viewer their variations, so this is
    // the one place here worth a warning rather than silence.
    console.warn('[study/db] could not save variations for game', gameId);
  }
}

/** The game's per-move notes, as stored JSON. Null when it has none. */
export async function getGameNotes(gameId: string): Promise<string | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ notes: string | null }>(
      'SELECT notes FROM game WHERE id = ?;',
      gameId,
    );
    return row?.notes ?? null;
  } catch {
    return null;
  }
}

/** Persist the notes. Pass null to clear them. */
export async function setGameNotes(gameId: string, notes: string | null): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync(
      'UPDATE game SET notes = ?, updated_at = ? WHERE id = ?;',
      notes,
      Date.now(),
      gameId,
    );
  } catch {
    // Notes are typed by hand and can't be recomputed — worth saying so out loud
    // rather than losing them quietly.
    console.warn('[study/db] could not save notes for game', gameId);
  }
}

/** Removes a file and, via ON DELETE CASCADE, its games. Evals are kept: they
 *  are keyed by position, so they stay useful to every other game. */
export async function removePgnFile(fileId: string): Promise<void> {
  try {
    const db = await getDb();
    await db.execAsync('PRAGMA foreign_keys = ON;');
    // Completion markers are per GAME, so they'd otherwise outlive the games
    // they describe and claim a re-imported file was already analysed.
    await db.runAsync(
      'DELETE FROM game_analysis WHERE game_id IN (SELECT id FROM game WHERE file_id = ?);',
      fileId,
    );
    await db.runAsync('DELETE FROM game WHERE file_id = ?;', fileId);
    await db.runAsync('DELETE FROM pgn_file WHERE id = ?;', fileId);
  } catch {
    // ignore
  }
}

function safeJson(raw: string | null): Record<string, string | undefined> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

// ── settings ─────────────────────────────────────────────────────────────────

export async function getSetting(key: string): Promise<string | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string | null }>(
      'SELECT value FROM setting WHERE key = ?;',
      key,
    );
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export async function setSetting(key: string, value: string): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO setting (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
      key,
      value,
    );
  } catch {
    // Best-effort; the caller falls back to its default.
  }
}

// ── maintenance ──────────────────────────────────────────────────────────────

/** Rough size of the analysis cache, for a future settings screen. */
export async function countEvals(): Promise<number> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM position_eval;',
    );
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

export async function clearEvals(): Promise<void> {
  try {
    const db = await getDb();
    await db.execAsync('DELETE FROM position_eval;');
  } catch {
    // ignore
  }
}
