import { useCallback, useEffect, useState } from 'react';
import { getSetting, setSetting } from '@/study/db';

/**
 * The one depth every search in the app runs at.
 *
 * There used to be a configurable range (6–22, stepped, with a separate and
 * shallower depth for the games-list scan). It is now a single constant, on
 * purpose: a game analysed at one depth and displayed next to a game analysed
 * at another invites comparing two numbers that were never comparable, and the
 * stored results are keyed by (position, depth) — so every extra depth in
 * circulation is another set of rows that has to be searched again.
 *
 * 14 is deep enough for the verdicts to be worth trusting and shallow enough
 * that a whole-game sweep finishes on a phone.
 */
export const ANALYSIS_DEPTH = 14;

// Every search asks for this many lines and stores all of them, whatever the
// display setting says. The whole-game sweep included: paying for three lines
// up front is what makes stepping instant later, since the alternatives are
// already in hand rather than costing a search on arrival. Changing "best
// lines" then only shows or hides what is already stored.
export const MAX_BEST_LINES = 3;

// Persisted settings keys.
const SETTING_BEST_LINES = 'study.bestLines';
const SETTING_PANELS_OPEN = 'study.panelsOpen';
const SETTING_SHOW_ENGINE = 'study.showEngine';

export type StudySettings = {
  // False until the stored values have been read back. Callers that ACT on a
  // setting (rather than just display it) must wait for this, or they'll act on
  // the default in the moment before the real value arrives.
  ready: boolean;
  // Whether the analysis panels under the board are expanded. Persisted so the
  // choice survives switching games and relaunching — someone who wants the
  // detail every time shouldn't have to ask for it every time.
  panelsOpen: boolean;
  setPanelsOpen: (open: boolean) => void;
  showArrows: boolean;
  setShowArrows: (v: boolean) => void;
  // Whether the engine's OUTPUT is drawn at all — arrows, eval bar, best lines
  // and move-quality marks. Hiding is not disabling: the engine keeps searching
  // and the results keep being stored, so turning it back on shows the numbers
  // already in hand rather than starting a fresh sweep.
  showEngine: boolean;
  setShowEngine: (v: boolean) => void;
  bestLines: number;
  changeBestLines: (n: number) => void;
};

/**
 * Board settings shared by every screen that renders a StudyBoard (the Study
 * tab and the post-game analysis screen). They live in the `setting` table, so
 * changing one on either screen carries to the other and survives a restart.
 * `showArrows` is deliberately session-only — it's a "quiet the board for a
 * moment" toggle, not a preference.
 */
export function useStudySettings(): StudySettings {
  const [ready, setReady] = useState(false);
  const [panelsOpen, setPanelsOpenState] = useState(false);
  const [showArrows, setShowArrows] = useState(true);
  const [showEngine, setShowEngineState] = useState(true);
  const [bestLines, setBestLines] = useState(1);

  // Restore saved settings. Degrades silently on a client without expo-sqlite —
  // getSetting returns null and the defaults stand.
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getSetting(SETTING_BEST_LINES),
      getSetting(SETTING_PANELS_OPEN),
      getSetting(SETTING_SHOW_ENGINE),
    ]).then(
      ([lines, panels, engine]) => {
        if (cancelled) return;
        const n = Number(lines);
        if (n >= 1 && n <= MAX_BEST_LINES) setBestLines(n);
        setPanelsOpenState(panels === '1');
        // Nothing stored means never turned off — default on.
        setShowEngineState(engine !== '0');
        // Also reached when nothing was stored (getSetting resolves null rather
        // than rejecting), which is the correct moment: the defaults are final.
        setReady(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Purely presentational: the search always fetches and stores MAX_BEST_LINES,
  // so changing this shows or hides lines already in hand rather than
  // invalidating anything or triggering a re-search.
  const changeBestLines = useCallback((n: number) => {
    const v = Math.max(1, Math.min(n, MAX_BEST_LINES));
    setBestLines(v);
    void setSetting(SETTING_BEST_LINES, String(v));
  }, []);

  const setPanelsOpen = useCallback((open: boolean) => {
    setPanelsOpenState(open);
    void setSetting(SETTING_PANELS_OPEN, open ? '1' : '0');
  }, []);

  const setShowEngine = useCallback((v: boolean) => {
    setShowEngineState(v);
    void setSetting(SETTING_SHOW_ENGINE, v ? '1' : '0');
  }, []);

  return {
    ready,
    panelsOpen,
    setPanelsOpen,
    showArrows,
    setShowArrows,
    showEngine,
    setShowEngine,
    bestLines,
    changeBestLines,
  };
}
