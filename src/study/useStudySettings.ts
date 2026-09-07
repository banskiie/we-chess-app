import { useCallback, useEffect, useState } from 'react';
import { getSetting, setSetting } from '@/study/db';
import { usePremium } from '@/hooks/usePremium';

// Analysis depth defaults, both user-configurable (see StudySettingsSheet).
//   • move depth — the per-move sweep of the OPEN game, drives the eval bar.
//     12: a whole-game sweep is per-ply work and each step up roughly doubles
//     it, so this is the depth that finishes a game in a reasonable time on a
//     phone. Every analysed depth is kept, so going deeper on a game you care
//     about only re-searches what hasn't already been done at least that deep.
//   • scan depth — one eval per game for the Games list (its final position).
//     Stays at 12: this runs across a whole library, where cost multiplies.
// 14, matching the free tier's ceiling: the depth most analysis actually runs
// at, so the default is the best a free account can have rather than a step
// below it. The games-list scan stays at 12 — that one runs across a whole
// library, where the cost multiplies.
export const DEFAULT_MOVE_DEPTH = 14;
export const DEFAULT_SCAN_DEPTH = 12;
// Below ~6 the engine's verdicts are close to noise; above ~22 a whole-game
// sweep on a phone takes long enough to be impractical.
export const MIN_DEPTH = 6;
export const MAX_DEPTH = 22;
export const DEPTH_STEP = 2;

// Every search asks for this many lines and stores all of them, whatever the
// display setting says. The PRE-ANALYSIS sweep included: paying for three lines
// up front is what makes stepping instant later, since the alternatives are
// already in hand rather than costing a search on arrival. Changing "best
// lines" then only shows or hides what is already stored.
export const MAX_BEST_LINES = 3;

// What the free tier gets. The engine is the phone's own, so this costs nothing
// to serve either way — which is exactly why it is a good thing to sell: a
// deeper search and a wider view of the position, with no bill behind it.
//
// 14 is one step above the 12 default, so free analysis is still useful rather
// than crippled; 22 is where a whole-game sweep stops being practical on a
// phone at all, premium or not.
export const FREE_MAX_DEPTH = 14;
export const FREE_MAX_LINES = 1;

// Persisted settings keys.
const SETTING_BEST_LINES = 'study.bestLines';
const SETTING_PANELS_OPEN = 'study.panelsOpen';
const SETTING_MOVE_DEPTH = 'study.moveDepth';
const SETTING_SCAN_DEPTH = 'study.scanDepth';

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
  bestLines: number;
  changeBestLines: (n: number) => void;
  moveDepth: number;
  changeMoveDepth: (n: number) => void;
  scanDepth: number;
  changeScanDepth: (n: number) => void;
  // Tier ceilings, so the UI can show what is locked instead of pretending the
  // range simply ends there.
  isPremium: boolean;
  /** Unlocked by the demo preview rather than by the account — the controls
   *  stay usable but keep their "coming soon" mark. */
  previewing: boolean;
  maxDepth: number;
  maxLines: number;
};

/**
 * Board settings shared by every screen that renders a StudyBoard (the Study
 * tab and the post-game analysis screen). Depth and line-count live in the
 * `setting` table, so changing them on one screen carries to the other and
 * survives a restart. `showArrows` is deliberately session-only — it's a
 * "quiet the board for a moment" toggle, not a preference.
 */
export function useStudySettings(): StudySettings {
  // Read here rather than passed in by every screen: this is the one place the
  // depth and line count are decided, so it is the one place the ceiling on
  // them belongs.
  const { isPremium, previewing, ready: premiumReady } = usePremium();
  const [ready, setReady] = useState(false);
  const [panelsOpen, setPanelsOpenState] = useState(false);
  const [showArrows, setShowArrows] = useState(true);
  const [bestLines, setBestLines] = useState(1);
  const [moveDepth, setMoveDepth] = useState(DEFAULT_MOVE_DEPTH);
  const [scanDepth, setScanDepth] = useState(DEFAULT_SCAN_DEPTH);

  const maxDepth = isPremium ? MAX_DEPTH : FREE_MAX_DEPTH;
  const maxLines = isPremium ? MAX_BEST_LINES : FREE_MAX_LINES;

  // Restore saved settings. Degrades silently on a client without expo-sqlite —
  // getSetting returns null and the defaults stand.
  useEffect(() => {
    let cancelled = false;
    const readDepth = (raw: string | null, fallback: number) => {
      const n = Number(raw);
      return Number.isFinite(n) && n >= MIN_DEPTH && n <= MAX_DEPTH ? n : fallback;
    };
    Promise.all([
      getSetting(SETTING_BEST_LINES),
      getSetting(SETTING_MOVE_DEPTH),
      getSetting(SETTING_SCAN_DEPTH),
      getSetting(SETTING_PANELS_OPEN),
    ]).then(([lines, move, scan, panels]) => {
      if (cancelled) return;
      const n = Number(lines);
      if (n >= 1 && n <= MAX_BEST_LINES) setBestLines(n);
      setMoveDepth(readDepth(move, DEFAULT_MOVE_DEPTH));
      setScanDepth(readDepth(scan, DEFAULT_SCAN_DEPTH));
      setPanelsOpenState(panels === '1');
      // Also reached when nothing was stored (getSetting resolves null rather
      // than rejecting), which is the correct moment: the defaults are final.
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Changing depth doesn't clear anything: the cache stores the depth each row
  // was searched at, so a deeper request simply misses and re-analyses, while a
  // shallower one keeps serving the deeper work it already has.
  const changeMoveDepth = useCallback(
    (n: number) => {
      // Clamped at the SETTER as well as in the UI: the playback bar's depth
      // stepper is a second way into this same value, and gating only the
      // settings sheet would leave that one open.
      const v = Math.min(n, maxDepth);
      setMoveDepth(v);
      void setSetting(SETTING_MOVE_DEPTH, String(v));
    },
    [maxDepth],
  );

  const changeScanDepth = useCallback(
    (n: number) => {
      const v = Math.min(n, maxDepth);
      setScanDepth(v);
      void setSetting(SETTING_SCAN_DEPTH, String(v));
    },
    [maxDepth],
  );

  // Purely presentational: the search always fetches and stores MAX_BEST_LINES,
  // so changing this shows or hides lines already in hand rather than
  // invalidating anything or triggering a re-search.
  const changeBestLines = useCallback(
    (n: number) => {
      const v = Math.min(n, maxLines);
      setBestLines(v);
      void setSetting(SETTING_BEST_LINES, String(v));
    },
    [maxLines],
  );

  const setPanelsOpen = useCallback((open: boolean) => {
    setPanelsOpenState(open);
    void setSetting(SETTING_PANELS_OPEN, open ? '1' : '0');
  }, []);

  return {
    // Not ready until the TIER is known too. The stored depth may be above the
    // free ceiling from a lapsed subscription, and clamping it before the tier
    // arrives would quietly analyse a paying account's game at the free depth.
    ready: ready && premiumReady,
    panelsOpen,
    setPanelsOpen,
    showArrows,
    setShowArrows,
    // Clamped on the way OUT, not on the way in from storage: a subscription
    // that lapses shouldn't erase the preference, so the stored 22 survives and
    // comes back the moment the tier does.
    bestLines: Math.min(bestLines, maxLines),
    changeBestLines,
    moveDepth: Math.min(moveDepth, maxDepth),
    changeMoveDepth,
    scanDepth: Math.min(scanDepth, maxDepth),
    changeScanDepth,
    isPremium,
    previewing,
    maxDepth,
    maxLines,
  };
}
