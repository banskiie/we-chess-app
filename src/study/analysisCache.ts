import * as LegacyFileSystem from 'expo-file-system/legacy';

// Persistent cache of the multi-game scan's per-game evaluations, so a database
// is never re-analyzed once scanned. Keyed by the game's PGN hash (see hashPgn).
// A single JSON file in the app's document directory — a few hundred KB even for
// thousands of games, and read/written in one shot (debounced by the caller).

export type StoredEval = {
  cp: number | null; // white-POV centipawns (null when it's a mate)
  mate: number | null; // white-POV mate distance
  depth: number;
  ply: number; // half-move the eval was taken at
};

const FILE = (LegacyFileSystem.documentDirectory ?? '') + 'study-analysis.json';

export async function loadAnalysisCache(): Promise<Record<string, StoredEval>> {
  try {
    const text = await LegacyFileSystem.readAsStringAsync(FILE);
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {}; // no file yet / unreadable → start empty
  }
}

export async function saveAnalysisCache(cache: Record<string, StoredEval>): Promise<void> {
  try {
    await LegacyFileSystem.writeAsStringAsync(FILE, JSON.stringify(cache));
  } catch {
    // Best-effort persistence; losing the cache only means a re-scan.
  }
}
