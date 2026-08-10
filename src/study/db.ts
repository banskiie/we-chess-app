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
const SCHEMA_VERSION = 1;

let dbPromise: Promise<SQLiteTypes.SQLiteDatabase> | null = null;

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
        return db;
      })
      .catch((err) => {
        // Don't cache a failed open — a later call should be able to retry.
        dbPromise = null;
        throw err;
      });
  }
  return dbPromise;
}

async function migrate(db: SQLiteTypes.SQLiteDatabase): Promise<void> {
  // WAL keeps reads from blocking the analysis loop's writes.
  await db.execAsync('PRAGMA journal_mode = WAL;');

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
 * The stored eval for a position, or null when nothing is cached at `minDepth`
 * or deeper. Passing `minDepth` means raising the depth setting re-analyses
 * rather than silently serving shallower work as if it were current.
 */
export async function getEval(fen: string, minDepth = 0): Promise<PositionEval | null> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<EvalRow>(
      'SELECT depth, cp, mate, pv FROM position_eval WHERE fen = ? AND depth >= ?;',
      positionKey(fen),
      minDepth,
    );
    if (!row) return null;
    return { cp: row.cp, mate: row.mate, depth: row.depth, lines: parseLines(row.pv) };
  } catch {
    return null; // a cache miss is always a safe fallback — we just re-analyse
  }
}

/** Same as getEval but for many positions at once (the per-move sweep). */
export async function getEvals(
  fens: string[],
  minDepth = 0,
): Promise<Map<string, PositionEval>> {
  const out = new Map<string, PositionEval>();
  if (fens.length === 0) return out;
  try {
    const db = await getDb();
    const keys = [...new Set(fens.map(positionKey))];
    // Chunked to stay well under SQLite's variable limit on huge games.
    for (let i = 0; i < keys.length; i += 400) {
      const chunk = keys.slice(i, i + 400);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = await db.getAllAsync<EvalRow & { fen: string }>(
        `SELECT fen, depth, cp, mate, pv FROM position_eval
         WHERE depth >= ? AND fen IN (${placeholders});`,
        minDepth,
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
 * Store an eval.
 *
 * The upsert is CONDITIONAL on the incoming depth being at least the stored
 * one. Without that guard, lowering the depth setting (or a quick shallow pass
 * over a position that was already searched deeply) would quietly throw away
 * better work — the kind of corruption you would not notice until the numbers
 * had already drifted.
 */
export async function putEval(fen: string, e: PositionEval): Promise<void> {
  try {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO position_eval (fen, depth, cp, mate, pv, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(fen) DO UPDATE SET
         depth      = excluded.depth,
         cp         = excluded.cp,
         mate       = excluded.mate,
         pv         = excluded.pv,
         updated_at = excluded.updated_at
       WHERE excluded.depth >= position_eval.depth;`,
      positionKey(fen),
      e.depth,
      e.cp,
      e.mate,
      JSON.stringify(e.lines ?? []),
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
    }>('SELECT id, file_id, idx, headers, pgn, final_fen FROM game ORDER BY file_id, idx;');
    return rows.map((r) => ({
      id: r.id,
      fileId: r.file_id,
      idx: r.idx,
      headers: safeJson(r.headers),
      pgn: r.pgn,
      finalFen: r.final_fen,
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

/** Removes a file and, via ON DELETE CASCADE, its games. Evals are kept: they
 *  are keyed by position, so they stay useful to every other game. */
export async function removePgnFile(fileId: string): Promise<void> {
  try {
    const db = await getDb();
    await db.execAsync('PRAGMA foreign_keys = ON;');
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
