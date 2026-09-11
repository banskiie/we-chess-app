import {
  Fragment,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Chess } from 'chess.js';
import { ChessboardRef, type MoveResult } from 'react-native-chessboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
// The legacy module has the only API that can save a file directly to a
// user-chosen device folder (Storage Access Framework) rather than through the
// share sheet.
import * as LegacyFileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';
import { Canvas, Path, Skia } from '@shopify/react-native-skia';
import ChessBoard, { LICHESS_BROWN } from './ChessBoard';
import { playMoveSound } from '@/audio/sounds';
import { C, F } from '@/theme';
import { KeyboardAvoid } from '@/components/KeyboardAvoid';
import type { Color } from '@/types/api';
import { uciToMove } from '@/chess/uci';
import { findOpening } from '@/chess/openings';
import { pathKey, type TreeLine, type TreeMove } from '@/study/tree';
import { positionKey } from '@/study/db';
import { ANALYSIS_DEPTH } from '@/study/useStudySettings';
import {
  evalToWhitePct,
  movesToPgn,
  normalizePgn,
  fenToPgn,
  parseFenText,
  parsePgnHeaders,
  parsePgnText,
  readPickedFile,
  splitPgnGames,
  wasCapture,
  type PgnHeaders,
  type PgnLoadResult,
} from '@/chess/pgn';

// ─────────────────────────────────────────────────────────────────────────────
// StudyBoard — the standalone replay board for the Study tab. Step / flip / load
// PGN, with an eval bar fed by the on-device engine analyzing the current
// position (when the host wires one in). Whole-game analysis for the Games list
// is done separately by the host (reader.tsx).
// ─────────────────────────────────────────────────────────────────────────────

// Re-exported so callers can `import StudyBoard, { PgnLoadResult }` in one line.
export type { PgnLoadResult };

// Android SAF directory grants are persistable — once the user picks a folder
// (e.g. Downloads), remember it so future downloads save there silently.
const DOWNLOAD_DIR_KEY = 'pgn_download_dir_uri';
const EVAL_BAR_WIDTH = 9;
const EVAL_BAR_GAP = 0; // eval bar sits flush against the board
// Eval bar slide. Short enough to keep up when you hold down the step button —
// at 350ms each move's animation was still running when the next one started, so
// the bar visibly trailed the position.
const EVAL_ANIM_MS = 180;
// Only the "equal" line at 50% is drawn. The 12.5% gauge ticks Lichess uses were
// noise at this width — the centre mark is the one you actually read against.
// Kept as a constant because the render offsets the tick by half its thickness
// to centre it on the mark; the style alone isn't enough to compute that.
const EVAL_TICK_MID_H = 3;
// The move list is the FLEXIBLE element in the column: the board is a fixed
// square (width-driven), the engine panel and playback board size to content,
// and the move list takes whatever vertical space is left. That way a taller
// phone shows more moves instead of more empty space, with no per-device
// tuning. This floor just stops it collapsing to nothing on a short screen.
const MOVE_LIST_MIN_HEIGHT = 68;

// What the board must leave room for below and around it. Measured against the
// styles they describe, and used to cap the board so the playback bar can never
// be pushed off the bottom of the column.
const PLAYER_ROWS_HEIGHT = 60; // two rows: 20px avatar + 5px padding each side
const PANEL_TOGGLE_HEIGHT = 30;
const CONTROLS_HEIGHT = 48;
// One engine line, and the move list's own "Moves / opening" header. Measured
// on a device rather than guessed at.
const ENGINE_LINE_HEIGHT = 33;
const MOVE_LIST_HEADER_HEIGHT = 34;

/**
 * What the panels need beneath the board when they are stacked under it.
 *
 * Scaled by the number of engine lines on show, rather than one constant. A
 * fixed 150 was fine while the board's WIDTH was the binding constraint — a
 * phone's board is capped well below the height budget, so the panels kept
 * their room whatever this said. On a wider screen the HEIGHT budget binds
 * instead, and 150 left the move list 48dp of viewport with its second row
 * sliced in half and its variation row pushed out of sight entirely.
 *
 * Built on MOVE_LIST_MIN_HEIGHT so the board leaves at least the room the list
 * already refuses to shrink below, instead of a second figure that could drift
 * away from it.
 */
const panelsReserve = (visibleLines: number) =>
  MOVE_LIST_MIN_HEIGHT +
  MOVE_LIST_HEADER_HEIGHT +
  Math.max(1, visibleLines) * ENGINE_LINE_HEIGHT;
// Past this the board stops giving ground: a board too small to read is worse
// than a scrollable column, and a screen this short is out of scope anyway.
const MIN_BOARD_SIZE = 200;

// Past this width the column layout stops making sense: the board grows to fill
// a screen it does not need, and the move list is squeezed into a strip beneath
// it. ~700dp is a small tablet in portrait, and a large phone in landscape —
// both of which have room to put the detail BESIDE the board instead of under
// it. Below it, nothing changes at all.
const WIDE_MIN_WIDTH = 700;
// How much of a wide screen the board column takes. The rest goes to the
// panels, which need enough width for a PV line to be readable.
const WIDE_BOARD_FRACTION = 0.55;

// One stable identity for "the host tracks games but has none open" — the
// scratch board you get with an empty library. Any constant works; it only has
// to be the same value on every render, so the board is not re-identified (and
// reset) every time a piece moves. See gameIdentity below.
const NO_GAME = '__no_game__';

// Engine move arrows, drawn as single translucent polygons — one shape means
// one uniform wash of colour, so the pieces underneath stay readable through it.
const ARROW_OPACITY = 0.55;
// Candidates are distinguished by COLOUR rather than by weight — all three
// arrows keep the same thickness and opacity. Best is green, second white,
// third grey. The grey is the same mid-tone the eval bar's ticks use, chosen
// because it reads against both the light and dark squares.
const ARROW_RANK_COLOR = ['#15803D', '#FFFFFF', '#808080'];
// The same three identities as text on the panel: green for the best line,
// then the "white" arrow's line, then grey. On the light panel the best line's
// green reads as it is, and the second line takes the ink colour — a literal
// white would vanish against a white card.
const LINE_RANK_TEXT = ['#15803D', C.text, '#7A828C'];

// One candidate line from the host's live MultiPV search.
export type BoardLine = {
  pv: string[]; // UCI
  whiteCp: number | null; // white-POV centipawns (null on a forced mate)
  mate: number | null; // white-POV mate distance
};
// Quick cross-fade, shared by the best-move arrow and the board flip so both
// transitions feel like the same gesture. Out is shorter than in: the old state
// clears fast, the new one settles in. Kept well under the ~150ms where a
// transition stops reading as instant — a flip is out + one frame + in.
// Loading placeholders: a slow breath, well clear of both extremes so it reads
// as "waiting" rather than blinking.
const PULSE_MIN = 0.3;
const PULSE_MAX = 0.75;
const PULSE_MS = 700;
const SLIDE_MS = 1100;

// Variation lines are indented per level, capped: past a few levels the runs get
// too narrow to read, and a deep tree would march off the screen entirely.
const VARIATION_INDENT = 14;
const MAX_VARIATION_INDENT = 3;

const FADE_IN_MS = 90;
const FADE_OUT_MS = 60;
// How long a backward step's slide takes. resetBoard() returns void rather than
// a promise, so the pump times this out instead of awaiting it; it matches the
// board's MOVE_SPRING settle time with a little headroom.
const BOARD_SLIDE_MS = 170;
// Press-and-hold auto-advance. The repeat has to clear more than the spring's
// ~150ms settle: every step also re-renders the move list, re-runs the eval
// bar's (JS-driven) animation and scrolls the list, and that work competes with
// the animation on the JS thread. 250ms and 350ms both still ran into that;
// 450ms leaves each move room to finish cleanly and makes it easy to release on
// the position you want. The delay is keyboard-repeat behaviour: it keeps a
// slightly long tap from firing twice.
const HOLD_DELAY_MS = 350;
const HOLD_REPEAT_MS = 450;

// Move quality glyphs, Lichess-style. Derived from how much the mover's winning
// chances dropped across the move — the same win-% model Lichess uses. Using
// evalToWhitePct (0–100, white POV): a 0.1/0.2/0.3 drop on Lichess's -1..1
// "winning chances" scale is 5/10/15 percentage points here.
type MoveGlyph = 'inaccuracy' | 'mistake' | 'blunder';
const GLYPH_TEXT: Record<MoveGlyph, string> = {
  inaccuracy: '?!',
  mistake: '?',
  blunder: '??',
};
const GLYPH_COLOR: Record<MoveGlyph, string> = {
  inaccuracy: '#E1C34B', // yellow
  mistake: '#E08E3C', // orange
  blunder: '#CA3431', // red
};

// Format a white-POV centipawn eval for display (e.g. "+1.2", "-0.5", "#").
// moveEvals encodes forced mate as a saturated ±100000, so |cp| ≥ 10000 → mate.
function formatEval(cp: number | null): string {
  if (cp == null) return '—';
  if (cp >= 10000) return '#';
  if (cp <= -10000) return '-#';
  const v = cp / 100;
  if (v > 0) return '+' + v.toFixed(1);
  if (v < 0) return v.toFixed(1);
  return '0.0';
}

// Turn the engine's best line (UCI moves from `fen`) into a numbered SAN string
// like "23. Rxd8 Bxc2 24. Rxc2 …" for the engine-lines panel. Stops at the first
// move that doesn't apply (defensive — the PV should always be legal).
function pvToSanLine(fen: string, uciPv: string[]): string {
  const chess = new Chess(fen);
  const fields = fen.split(' ');
  let fullmove = parseInt(fields[5] || '1', 10);
  let whiteToMove = fields[1] !== 'b';
  let out = '';
  for (let i = 0; i < uciPv.length; i++) {
    const uci = uciPv[i];
    let san: string;
    try {
      san = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.slice(4) || undefined,
      }).san;
    } catch {
      break;
    }
    if (whiteToMove) out += `${fullmove}. `;
    else if (i === 0) out += `${fullmove}… `;
    out += san + ' ';
    if (!whiteToMove) fullmove++;
    whiteToMove = !whiteToMove;
  }
  return out.trim();
}

// ── EvalBar ────────────────────────────────────────────────────────────────

function EvalBar({ cp, flipped, boardHeight }: { cp: number | null; flipped: boolean; boardHeight: number }) {
  const animPct = useRef(new Animated.Value(evalToWhitePct(cp))).current;

  useEffect(() => {
    Animated.timing(animPct, {
      toValue: evalToWhitePct(cp),
      duration: EVAL_ANIM_MS,
      // Decelerating rather than the default ease-in-out: the bar leaves for the
      // new value immediately instead of easing in, which is most of what makes
      // a short animation read as "snappy" rather than merely short.
      easing: Easing.out(Easing.quad),
      useNativeDriver: false,
    }).start();
  }, [cp]);

  const whiteH = animPct.interpolate({ inputRange: [0, 100], outputRange: [0, boardHeight] });
  const blackH = animPct.interpolate({ inputRange: [0, 100], outputRange: [boardHeight, 0] });

  return (
    <View style={[styles.evalBar, { height: boardHeight }]}>
      {flipped ? (
        <>
          <Animated.View style={[styles.evalBarWhite, { height: whiteH }]} />
          <Animated.View style={[styles.evalBarBlack, { height: blackH }]} />
        </>
      ) : (
        <>
          <Animated.View style={[styles.evalBarBlack, { height: blackH }]} />
          <Animated.View style={[styles.evalBarWhite, { height: whiteH }]} />
        </>
      )}
      {/* The "equal" mark at 50%, overlaid across the fill. `top` places an
          element's TOP edge, so it's pulled up by half its thickness to straddle
          the mark instead of hanging entirely below true centre. */}
      <View
        style={[
          styles.evalTickMid,
          { top: Math.round(boardHeight / 2 - EVAL_TICK_MID_H / 2) },
        ]}
      />
    </View>
  );
}

// ── loading placeholders ─────────────────────────────────────────────────────

// A pill that breathes. Used where a real value is coming but isn't here yet, so
// the panel keeps its shape instead of collapsing and then jumping back.
// Native-driven: the sweep keeps the JS thread busy, and a JS-driven pulse would
// stutter exactly when it's on screen.
function PulseBar({
  width,
  height = 11,
  delay = 0,
  style,
}: {
  width: number | `${number}%`;
  height?: number;
  delay?: number;
  style?: object;
}) {
  const opacity = useRef(new Animated.Value(PULSE_MIN)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: PULSE_MAX,
          duration: PULSE_MS,
          delay,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: PULSE_MIN,
          duration: PULSE_MS,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, delay]);

  return (
    <Animated.View
      style={[{ width, height, borderRadius: height / 2, backgroundColor: C.border, opacity }, style]}
    />
  );
}

// ── shared move-list pulse ───────────────────────────────────────────────────
// One driver for every pending dot in the move list.
//
// A sweep can leave eighty moves waiting at once, and eighty independent
// Animated.loops is eighty animations to schedule — on the same thread already
// servicing the engine. They all breathe in time anyway, so they can share a
// single value. (The engine panel keeps its own per-bar loops: there are three
// of them and they're deliberately staggered.)
const movePulse = new Animated.Value(PULSE_MIN);
let pulseUsers = 0;
let pulseLoop: Animated.CompositeAnimation | null = null;

function acquireMovePulse() {
  pulseUsers += 1;
  if (pulseLoop) return;
  pulseLoop = Animated.loop(
    Animated.sequence([
      Animated.timing(movePulse, {
        toValue: PULSE_MAX,
        duration: PULSE_MS,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(movePulse, {
        toValue: PULSE_MIN,
        duration: PULSE_MS,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
    ]),
  );
  pulseLoop.start();
}

function releaseMovePulse() {
  pulseUsers = Math.max(0, pulseUsers - 1);
  if (pulseUsers > 0 || !pulseLoop) return;
  pulseLoop.stop();
  pulseLoop = null;
  movePulse.setValue(PULSE_MIN);
}

/** The "no verdict yet" marker on a move chip. Sits where its glyph will go. */
function MoveDot() {
  useEffect(() => {
    acquireMovePulse();
    return releaseMovePulse;
  }, []);
  return <Animated.View style={[styles.moveDot, { opacity: movePulse }]} />;
}

// A stripe that sweeps left to right, for work whose duration isn't known at the
// point it's shown. The depth button carries the percentage; this only says
// "still going", which is what the move list needs.
function IndeterminateBar() {
  const [width, setWidth] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (width <= 0) return;
    x.setValue(0);
    const loop = Animated.loop(
      Animated.timing(x, {
        toValue: 1,
        duration: SLIDE_MS,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [x, width]);

  const travel = width * 0.65;
  return (
    <View style={styles.indeterminate} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 ? (
        <Animated.View
          style={[
            styles.indeterminateFill,
            {
              width: travel,
              transform: [
                { translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-travel, width] }) },
              ],
            },
          ]}
        />
      ) : null}
    </View>
  );
}

// ── BestMoveArrow ────────────────────────────────────────────────────────────

// Center (in board pixels) of a square like "e4", accounting for orientation.
function squareCenter(sq: string, boardSize: number, flipped: boolean) {
  const file = sq.charCodeAt(0) - 97; // a=0 … h=7
  const rank = parseInt(sq[1], 10); // 1 … 8
  const s = boardSize / 8;
  const col = flipped ? 7 - file : file;
  const rowFromTop = flipped ? rank - 1 : 8 - rank;
  return { x: (col + 0.5) * s, y: (rowFromTop + 0.5) * s };
}

// An arrow over the board from the best move's source square to its target,
// laid out as an absolute overlay (never intercepts touch). `uci` is the engine's
// best move (e.g. "g1f3"), or undefined for "no arrow".
//
// When the arrow animates, by case:
//   • entering (nothing → arrow)      fade in
//   • leaving  (arrow → nothing)      fade out
//   • flipping (same arrow, mirrored) fade in, on top of the board's flip fade
//   • scrubbing (move → move)         INSTANT — fading on every step just made
//                                     the arrow blink, which read as flicker
//
// The component stays mounted and owns its own visibility so it can still
// animate OUT before disappearing — a parent that conditionally rendered it
// would unmount it mid-fade.
//
// What's painted is tracked as a "<uci>|<flipped>" token rather than just the
// move, so a flip repaints the arrow at its mirrored position too.
function BestMoveArrow({
  uci,
  boardSize,
  flipped,
  rank = 0,
}: {
  uci?: string;
  boardSize: number;
  flipped: boolean;
  // 0 = the engine's best move. Rank selects the arrow's colour (green / white
  // / grey); thickness and opacity are identical across all three.
  rank?: number;
}) {
  const target = uci && uci.length >= 4 ? `${uci}|${flipped ? 1 : 0}` : undefined;
  // State holds ONLY the arrow being faded out, i.e. one that no longer has a
  // target but must stay on screen until its fade finishes. A live arrow renders
  // straight from `target`.
  //
  // It used to copy target into state on every change, which cost a whole render
  // cycle per step: the first render after a move still drew the OLD arrow and
  // only the second drew the new one. Under the move animation that reads as a
  // lag rather than a frame.
  const [fadingOut, setFadingOut] = useState<string | undefined>(undefined);
  const shown = target ?? fadingOut;
  const opacity = useRef(new Animated.Value(0)).current;
  const prevTargetRef = useRef<string | undefined>(undefined);

  // useLayoutEffect, NOT useEffect: a passive effect runs after the frame is
  // painted, so the arrow would show one frame at its new squares at full
  // opacity before the fade started — reading as a jump, then a fade. Running
  // before paint means the first frame at the new position is already correct.
  useLayoutEffect(() => {
    const prev = prevTargetRef.current;
    if (target === prev) return;
    prevTargetRef.current = target;

    if (target) {
      if (fadingOut) setFadingOut(undefined);
      // stopAnimation matters here: a fade-out may be in flight (the arrow was
      // switching off when a new one arrived) and would otherwise keep driving
      // opacity to 0 right after we set it to 1.
      opacity.stopAnimation();
      // Fade only when ENTERING (nothing was on screen) or when the board FLIPS
      // — the board runs its own flip fade at the same time and the two
      // opacities multiply into one combined transition. Scrubbing through moves
      // repaints instantly; fading there just made it blink.
      const entering = !prev;
      const flipping = !!prev && prev.split('|')[1] !== target.split('|')[1];
      if (!entering && !flipping) {
        opacity.setValue(1);
        return;
      }
      opacity.setValue(0);
      Animated.timing(opacity, {
        toValue: 1,
        duration: FADE_IN_MS,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
      return;
    }

    // Leaving: keep drawing the last arrow while it fades, then drop it. Setting
    // state from a layout effect re-renders before paint, so there's no frame
    // where the arrow has vanished.
    if (!prev) return;
    setFadingOut(prev);
    Animated.timing(opacity, {
      toValue: 0,
      duration: FADE_OUT_MS,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setFadingOut(undefined);
    });
  }, [target, fadingOut, opacity]);

  if (!shown || boardSize <= 0) return null;
  const [shownUci, shownFlip] = shown.split('|');
  const shownFlipped = shownFlip === '1';
  const from = squareCenter(shownUci.slice(0, 2), boardSize, shownFlipped);
  const to = squareCenter(shownUci.slice(2, 4), boardSize, shownFlipped);
  const s = boardSize / 8;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy; // unit perpendicular
  const py = ux;
  // Never let the head eat the whole arrow on a one-square move.
  const headLen = Math.min(s * 0.42, len * 0.55);
  const headW = s * 0.3; // half-width at the barbs
  const shaftW = s * 0.07; // half-width of the shaft
  const baseX = to.x - ux * headLen; // where the head meets the shaft
  const baseY = to.y - uy * headLen;

  // ONE closed polygon for the whole arrow. Drawing the shaft and head as two
  // separate shapes left a visible hairline where they met (anti-aliasing along
  // the shared edge) and the round line cap bulged past the head's base — so the
  // arrow read as "a line plus a triangle" rather than one object.
  //
  //        p2────p3
  //  p1    │      ＼
  //  │     │        p4 (tip)
  //  p0    │      ／
  //        p6────p5
  const arrow = Skia.Path.Make();
  arrow.moveTo(from.x + px * shaftW, from.y + py * shaftW); // p1
  arrow.lineTo(baseX + px * shaftW, baseY + py * shaftW); // p2
  arrow.lineTo(baseX + px * headW, baseY + py * headW); // p3
  arrow.lineTo(to.x, to.y); // p4 — tip
  arrow.lineTo(baseX - px * headW, baseY - py * headW); // p5
  arrow.lineTo(baseX - px * shaftW, baseY - py * shaftW); // p6
  arrow.lineTo(from.x - px * shaftW, from.y - py * shaftW); // p0
  arrow.close();

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity }]} pointerEvents="none">
      <Canvas style={{ width: boardSize, height: boardSize }}>
        <Path
          path={arrow}
          color={ARROW_RANK_COLOR[Math.min(rank, ARROW_RANK_COLOR.length - 1)]}
          opacity={ARROW_OPACITY}
        />
      </Canvas>
    </Animated.View>
  );
}

// ── MoveGlyphBadge ───────────────────────────────────────────────────────────

// The quality mark for the move just played, pinned to the corner of the square
// it landed on — the same ?!/?/?? the move list shows, so a blunder is visible
// on the board itself rather than only in the list.
//
// Drawn as a normal view rather than into the Skia canvas: Skia text needs a
// loaded font object, and this is a two-character label that RN renders sharper
// anyway. pointerEvents none so it never blocks the board.
function MoveGlyphBadge({
  square,
  glyph,
  boardSize,
  flipped,
}: {
  square: string;
  glyph: MoveGlyph;
  boardSize: number;
  flipped: boolean;
}) {
  const s = boardSize / 8;
  const size = Math.round(s * 0.44);
  const { x, y } = squareCenter(square, boardSize, flipped);
  // Sit over the square's top-right, then clamp to the board so a badge on the
  // h-file or 8th rank doesn't hang off the edge.
  const clamp = (v: number) => Math.max(0, Math.min(boardSize - size, v));
  return (
    <View
      pointerEvents="none"
      style={[
        styles.glyphBadge,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          left: clamp(Math.round(x + s * 0.36 - size / 2)),
          top: clamp(Math.round(y - s * 0.36 - size / 2)),
          backgroundColor: GLYPH_COLOR[glyph],
        },
      ]}
    >
      <Text style={[styles.glyphBadgeText, { fontSize: Math.round(size * 0.5) }]}>
        {GLYPH_TEXT[glyph]}
      </Text>
    </View>
  );
}

// ── PlayerRow ──────────────────────────────────────────────────────────────

function PlayerRow({ label, color }: { label: string; color: Color }) {
  const isWhite = color === 'w';
  return (
    <View style={styles.playerRow}>
      <View style={[styles.playerAvatar, isWhite ? styles.avatarWhite : styles.avatarBlack]}>
        <Ionicons name="person" size={12} color={isWhite ? '#1C1C1E' : '#F2F2F7'} />
      </View>
      <Text style={styles.playerName} numberOfLines={1}>{label}</Text>
    </View>
  );
}

// ── component ──────────────────────────────────────────────────────────────

export type StudyBoardProps = {
  moves: string[];
  initialFen?: string;
  // Player names shown as avatar rows above/below the board — swap sides
  // automatically with Flip. Always shown; falls back to "White"/"Black".
  whiteLabel?: string;
  blackLabel?: string;
  // Called when the viewer loads a different PGN via the controls row's editor.
  // The host owns the actual moves/initialFen/label state (see reader.tsx).
  onPgnLoad?: (result: PgnLoadResult) => void;
  // Called when a MULTI-game PGN database is loaded — the host lists the games
  // under the "Games" tab and picks which one to show (see reader.tsx).
  onGamesLoad?: (games: { pgn: string; headers: PgnHeaders }[], fileName?: string) => void;
  // Opens the host's Save window — "keep this board, under a name". The host
  // owns it because saving is a library operation, not a board one.
  onRequestSave?: () => void;
  // Send the board out as PGN, variations included.
  onShare?: () => void;
  onDownload?: () => void;
  // Called when the viewer asks for an empty board to play their own moves on.
  // Offered from the PGN editor because that is where "where does a game come
  // from" is already answered; the host makes the game and opens it.
  onNewBlankBoard?: () => void;
  // Whether the PGN editor lets the viewer change the PGN (editable textarea +
  // "Choose File"/"Set") vs. just view/download it. Defaults to true.
  pgnEditable?: boolean;
  // Per-move evals for the open game (white-POV centipawns), indexed by POSITION
  // (0 = initial, i = after move i). Precomputed by the host's engine, so the
  // eval bar just reads moveEvals[index] as you step — the board makes no engine
  // calls itself. null entries = that position isn't analyzed yet.
  moveEvals?: (number | null)[];
  // Candidate lines for each POSITION, same indexing as moveEvals — the host's
  // pre-analysis. Drives both the board arrows and the engine-lines panel.
  // Undefined when no engine is wired; null entries = not analyzed yet.
  moveLines?: (BoardLine[] | null)[];
  // True while the host's engine is still working through this game's positions.
  // Surfaced as a spinner beside the move list title.
  analyzing?: boolean;
  // Whether to draw the engine's best-move arrow(s). Controlled by the host so
  // the toggle can live in its settings menu rather than the board's toolbar.
  showArrows?: boolean;
  // How many of those lines to actually show. The host always searches and
  // stores the full set, so this hides rather than discards — changing it needs
  // no re-search.
  visibleLines?: number;
  // Fires whenever the displayed ply changes, so the host knows which position
  // to run that live search against.
  onIndexChange?: (index: number) => void;
  // The analysis control in the playback board. True shows the button; false
  // (the default) hides it, for hosts with no engine wired.
  showAnalysis?: boolean;
  // Whether this game has a finished analysis. This is what the button reports
  // — a sweep you haven't run yet would be a claim about numbers that don't
  // exist.
  analyzed?: boolean;
  // Sweep progress while running, for the popover's readout.
  analysisProgress?: { done: number; total: number } | null;
  onAnalyze?: () => void;
  // Let the viewer pick up pieces on the board. Selecting a piece shows the
  // move hints (dot = quiet move, ring = capture) that the patched board library
  // draws for free — so this is the single switch that lights them up here.
  //
  // Only useful with onPlayMove wired: without a host to record the move, the
  // board would accept it and every panel would immediately disagree.
  interactive?: boolean;
  // A move the viewer played on the board, with the ply it was played FROM. The
  // host records it and hands back a new `moves` projection; this component has
  // already advanced its own index, because the gesture moved the piece.
  onPlayMove?: (uci: string, atPly: number) => void;
  // Every line in the variation tree, for the move list. Omitted (or a single
  // line) means there is nothing to nest and the list reads as it always did.
  treeLines?: TreeLine[];
  // Tapping a move that is NOT on the current line — the host re-projects and
  // then jumps the board with the goToPly handle.
  onSelectPath?: (path: string[]) => void;
  onDeleteVariation?: (path: string[]) => void;
  onPromoteVariation?: (path: string[]) => void;
  // White-POV centipawns by positionKey for positions off the current line, so
  // variation moves can carry quality glyphs too.
  // True while the board is showing a variation rather than the game as played.
  // Surfaces the way back, which otherwise means hunting for a mainline move to
  // tap.
  onVariationLine?: boolean;
  onExitVariation?: () => void;
  // pathKey -> the viewer's note on that move, and the writer for it. Omitting
  // onSaveNote hides the notes button entirely.
  notes?: Record<string, string>;
  onSaveNote?: (path: string[], text: string) => void;
  // Whether the analysis panels below the board are expanded. Owned by the host
  // so the choice persists across games rather than resetting on every open.
  panelsOpen?: boolean;
  onTogglePanels?: (open: boolean) => void;
  nodeEvals?: Record<string, number | null>;
  // positionKey -> being searched right now. Shows a loading marker on the move
  // that produced it.
  pendingFens?: Record<string, boolean>;
  // Identifies the GAME, as distinct from the line being shown. `moves` changing
  // identity used to mean "a new game opened"; once a line can be re-projected
  // it no longer does, so the reset-to-ply-0 effect keys on this instead. Falls
  // back to `moves` identity when the host doesn't supply it.
  gameKey?: string | null;
};

// Imperative actions the host's settings menu drives. Flip has to stay in here:
// it isn't just a boolean, it sequences a fade-out, a remount and a fade-in.
export type StudyBoardHandle = {
  flip: () => void;
  openEditor: () => void;
  /** Jump to a ply of the CURRENT line. Used by the host after re-projecting. */
  goToPly: (ply: number) => void;
};

const StudyBoard = forwardRef<StudyBoardHandle, StudyBoardProps>(function StudyBoard(
  {
    moves,
    initialFen,
    whiteLabel = 'White',
    blackLabel = 'Black',
    pgnEditable = true,
    onPgnLoad,
    onGamesLoad,
    onRequestSave,
    onShare,
    onDownload,
    onNewBlankBoard,
    moveEvals,
    moveLines,
    analyzing,
    showArrows = true,
    visibleLines = 1,
    onIndexChange,
    showAnalysis = false,
    analyzed = false,
    analysisProgress,
    onAnalyze,
    interactive = false,
    onPlayMove,
    gameKey,
    treeLines,
    onSelectPath,
    onDeleteVariation,
    onPromoteVariation,
    onVariationLine,
    onExitVariation,
    notes,
    onSaveNote,
    panelsOpen = false,
    onTogglePanels,
    nodeEvals,
    pendingFens,
  },
  ref,
) {
  const boardRef = useRef<ChessboardRef>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  // Board sized to the MEASURED board section (the flex:1 area above the bottom
  // controls) — exactly like ReplayBoard, which fits the board to the view width
  // correctly. board = min(sectionWidth − evalBar, sectionHeight − playerRows).
  // Initial values are a screen estimate that onLayout corrects on mount.
  const evalBarSpace = EVAL_BAR_WIDTH + EVAL_BAR_GAP;
  const [sectionSize, setSectionSize] = useState({ width: screenWidth, height: screenHeight });
  // Width-driven, but never at the cost of the playback bar.
  //
  // The board spanning the screen is the point, so width leads. What it cannot
  // do is push the step controls off the bottom: on a short screen with the
  // panels open, board + rows + panels + controls exceeded the column and the
  // controls — the one thing you always need — were the part that went. So the
  // board is also capped by what height is actually left after reserving for
  // everything below it. In portrait with the panels closed, width still wins
  // and nothing changes.
  const [availableHeight, setAvailableHeight] = useState(0);

  // On a wide screen the details sit BESIDE the board rather than under it, so
  // they stop competing for the same vertical space. Only when they are open,
  // though: with them closed there is nothing to put in a second column, and a
  // board using the full width is the better use of the screen.
  const isWide = screenWidth >= WIDE_MIN_WIDTH;
  const twoColumn = isWide && panelsOpen;

  const heightBudget =
    availableHeight > 0
      ? availableHeight -
        PLAYER_ROWS_HEIGHT -
        PANEL_TOGGLE_HEIGHT -
        CONTROLS_HEIGHT -
        // Reserved only when the panels are stacked BELOW the board. Side by
        // side they take no height from it.
        (panelsOpen && !twoColumn ? panelsReserve(visibleLines) : 0)
      : Infinity;

  // Two-column takes its width from the SCREEN, not from a measured section:
  // the board column's width is derived from the board, so measuring it to size
  // the board would be circular.
  const boardColumnWidth = Math.floor(screenWidth * WIDE_BOARD_FRACTION);
  const widthBudget = twoColumn
    ? boardColumnWidth - evalBarSpace
    : sectionSize.width - evalBarSpace;
  const boardSize = Math.floor(
    Math.max(MIN_BOARD_SIZE, Math.min(widthBudget, heightBudget)),
  );
  const boardSizeRef = useRef(boardSize);
  useEffect(() => {
    boardSizeRef.current = boardSize;
  }, [boardSize]);

  // boardKey/boardFen are stable during move navigation — they only change on
  // flip (remount at current position) or when the game changes (remount at
  // initial position), so react-native-chessboard doesn't re-init on every step.
  // False until the board section reports its real size. The board only mounts
  // once this flips, so it never paints at the pre-measure estimate.
  const [measured, setMeasured] = useState(false);
  const measuredRef = useRef(false);

  const [boardKey, setBoardKey] = useState(0);
  const [boardFen, setBoardFen] = useState<string | undefined>(initialFen);

  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  // Drives the flip transition across the player rows, eval bar and board.
  const boardOpacity = useRef(new Animated.Value(1)).current;
  // Set between "faded out for a flip" and "new board painted, fade it back in".
  const flipPendingRef = useRef(false);

  // Mirror of index for reads inside async/imperative callbacks (avoids stale closure).
  const indexRef = useRef(0);
  // Board pump state (see pumpBoard): which ply the BOARD is actually showing,
  // whether an animation is in flight, and a stable handle to the latest pump so
  // a finishing animation can drain taps that arrived while it ran.
  const boardShownRef = useRef(0);
  const boardBusyRef = useRef(false);
  // WHICH POSITION the board is showing, not just which ply. The ply alone is
  // not enough: stepping between the mainline and a variation at the same move
  // number changes the position without changing the index, and a pump that
  // compared indices saw nothing to do and left the old line on the board.
  // Null means "wherever the index says" — set after a move played by hand,
  // where the board is already correct and the new FEN has not arrived yet.
  const boardShownFenRef = useRef<string | null>(null);
  const pumpRef = useRef<() => void>(() => {});
  // navigateTo is declared below the handlers that call it; a ref keeps them
  // stable rather than forcing a hoist that would tangle the pump's deps.
  const navigateToRef = useRef<(ply: number) => void>(() => {});
  // The move the long-press menu is open for, or null.
  const [moveMenu, setMoveMenu] = useState<TreeMove | null>(null);
  // The notes editor, and its in-progress text.
  const [notesOpen, setNotesOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  // The "all notes" drawer.
  const [notesListOpen, setNotesListOpen] = useState(false);

  // ── PGN editor ───────────────────────────────────────────────────────────
  const [editorVisible, setEditorVisible] = useState(false);
  // The depth popover above the playback board's depth button.
  const [depthOpen, setDepthOpen] = useState(false);
  const [draftText, setDraftText] = useState('');
  // FEN gets its own single-line field above the PGN box. It's one line of text
  // with completely different semantics — a POSITION, not a game — and sharing
  // the textarea meant a pasted FEN sat in a box captioned "paste a game",
  // wrapped across several lines, next to a Set button that might do either.
  const [draftFen, setDraftFen] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);

  // ── derived data ─────────────────────────────────────────────────────────

  const parsedMoves = useMemo(() => moves.map(uciToMove), [moves]);

  // Pre-computed FEN for every position — used by backward-snap and flip.
  const positions = useMemo(() => {
    const chess = new Chess(initialFen);
    const fens: string[] = [chess.fen()];
    for (const m of parsedMoves) {
      try {
        chess.move(m);
        fens.push(chess.fen());
      } catch {
        break;
      }
    }
    return fens;
  }, [parsedMoves, initialFen]);

  // SAN for every move — what the move list actually displays (chess.js derives
  // check/capture/disambiguation notation as it walks the line).
  const sanList = useMemo(() => {
    const chess = new Chess(initialFen);
    const out: string[] = [];
    for (const m of parsedMoves) {
      try {
        out.push(chess.move(m).san);
      } catch {
        break;
      }
    }
    return out;
  }, [parsedMoves, initialFen]);

  // Per-move quality glyph, from the eval swing across each move. Needs BOTH the
  // before and after positions analyzed (null while the engine is still working).
  const glyphs = useMemo<(MoveGlyph | null)[]>(() => {
    return sanList.map((_, i) => {
      const before = moveEvals?.[i];
      const after = moveEvals?.[i + 1];
      if (before == null || after == null) return null;
      const wBefore = evalToWhitePct(before);
      const wAfter = evalToWhitePct(after);
      // Whoever was to move at position i made move i; measure THEIR win-% loss.
      const mover = positions[i]?.split(' ')[1] === 'b' ? 'b' : 'w';
      const loss = mover === 'w' ? wBefore - wAfter : wAfter - wBefore;
      if (loss >= 15) return 'blunder';
      if (loss >= 10) return 'mistake';
      if (loss >= 5) return 'inaccuracy';
      return null;
    });
  }, [sanList, positions, moveEvals]);

  // The lines the move list renders. With no tree supplied (a host that only
  // replays, like the post-game analysis screen) this synthesises a single line
  // from `moves`, so that case never has to know variations exist.
  const renderLines = useMemo<TreeLine[]>(() => {
    if (treeLines && treeLines.length > 0) return treeLines;
    if (sanList.length === 0) return [];
    const path: string[] = [];
    const out: TreeMove[] = [];
    for (let i = 0; i < sanList.length; i++) {
      const fields = (positions[i] ?? '').split(' ');
      path.push(moves[i]);
      out.push({
        path: [...path],
        key: pathKey(path),
        uci: moves[i],
        san: sanList[i],
        fromFen: positions[i],
        fen: positions[i + 1],
        ply: i,
        moveNumber: parseInt(fields[5] || String(Math.floor(i / 2) + 1), 10),
        whiteToMove: fields[1] ? fields[1] !== 'b' : i % 2 === 0,
        isVariation: false,
      });
    }
    return [{ key: out[0].key, depth: 0, moves: out }];
  }, [treeLines, sanList, positions, moves]);

  // pathKey of the move currently on the board — the move list's highlight, and
  // what the auto-scroll aims at. '' at the start position.
  const activeKey = useMemo(() => pathKey(moves.slice(0, index)), [moves, index]);

  // pathKey -> glyph, for EVERY move the list renders, including moves on other
  // lines. Computed from the positions either side of each move rather than from
  // a ply index, which is the only way an off-line move can carry a verdict at
  // all: `moveEvals` is indexed into the current line and knows nothing about
  // the rest of the tree.
  //
  // The current line's own evals are folded in first so a move never loses its
  // glyph while the node cache is still filling.
  // Moves with no verdict yet, filled in alongside the glyphs below. Rebuilt on
  // the same pass rather than derived after it, since "no glyph" and "not
  // analysed" are indistinguishable once the map is flat.
  const unresolvedRef = useRef<Set<string>>(new Set());
  const glyphMap = useMemo(() => {
    const unresolved = new Set<string>();
    unresolvedRef.current = unresolved;
    const byFen: Record<string, number | null> = { ...(nodeEvals ?? {}) };
    for (let i = 0; i < positions.length; i++) {
      const cp = moveEvals?.[i];
      if (cp != null) byFen[positionKey(positions[i])] = cp;
    }

    const out: Record<string, MoveGlyph | null> = {};
    for (const line of renderLines) {
      for (const m of line.moves) {
        const before = byFen[positionKey(m.fromFen)];
        const after = byFen[positionKey(m.fen)];
        // An absent eval means "not analysed", which must not read as "fine" —
        // recorded separately so the list can show a wait instead of a verdict.
        if (before == null || after == null) {
          out[m.key] = null;
          unresolved.add(m.key);
          continue;
        }
        const wBefore = evalToWhitePct(before);
        const wAfter = evalToWhitePct(after);
        // Measure the MOVER's loss — whoever was to play in the before position.
        const loss = m.whiteToMove ? wBefore - wAfter : wAfter - wBefore;
        out[m.key] =
          loss >= 15 ? 'blunder' : loss >= 10 ? 'mistake' : loss >= 5 ? 'inaccuracy' : null;
      }
    }
    return out;
  }, [renderLines, positions, moveEvals, nodeEvals]);

  // Every annotated move, in reading order — mainline first, then variations as
  // the walk emits them. Built from the rendered lines rather than from the
  // notes map alone, because a note only means something next to the move it is
  // about: its number, its SAN, and whether it sits on a variation.
  const notedMoves = useMemo(() => {
    if (!notes || Object.keys(notes).length === 0) return [];
    const out: { move: TreeMove; text: string }[] = [];
    for (const line of renderLines) {
      for (const m of line.moves) {
        const text = notes[m.key];
        if (text) out.push({ move: m, text });
      }
    }
    return out;
  }, [renderLines, notes]);

  // pathKey -> this move has a note. Derived rather than passed as the notes map
  // itself, so MoveList's memo compares a small object of booleans instead of
  // re-rendering every chip whenever any note's TEXT changes.
  const notedMap = useMemo(() => {
    if (!notes) return {};
    const out: Record<string, boolean> = {};
    for (const key of Object.keys(notes)) out[key] = true;
    return out;
  }, [notes]);

  // pathKey -> "a verdict is coming for this move".
  //
  // Two sources. An explicit node search names the exact position it's working
  // on. A SWEEP doesn't — it walks the whole game — so during one, any move
  // still missing an eval on either side is genuinely waiting on it. Both cases
  // are work in progress, and the alternative is a blank chip that looks
  // indistinguishable from "analysed, nothing wrong".
  //
  // Gated on something actually running: with the engine idle, a move with no
  // eval isn't pending, it's just un-analysed, and pulsing at it forever would
  // be a lie.
  const pendingMap = useMemo(() => {
    const out: Record<string, boolean> = {};
    const unresolved = unresolvedRef.current;
    for (const line of renderLines) {
      for (const m of line.moves) {
        if (pendingFens?.[positionKey(m.fen)] || (analyzing && unresolved.has(m.key))) {
          out[m.key] = true;
        }
      }
    }
    return out;
    // glyphMap is the dependency that matters: it rebuilds unresolvedRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderLines, pendingFens, analyzing, glyphMap]);

  // Auto-scroll the move list so the current move stays in view as you step.
  const moveScrollRef = useRef<ScrollView>(null);
  const chipYs = useRef<Record<string, number>>({});

  // Opening for the position on the board — the deepest book line matching the
  // moves played so far. Sticks at the last known name once play leaves theory.
  const opening = useMemo(() => findOpening(sanList.slice(0, index)), [sanList, index]);

  // The engine's best line for the position on the board, as a numbered SAN
  // string (empty while unanalyzed or at a terminal position).
  // One SAN string per candidate line, from the same pre-analysed source as the
  // arrows so the two can never disagree.
  const pvLines = useMemo<{ san: string; cp: number | null }[]>(() => {
    const fen = positions[index];
    if (!fen) return [];
    return (moveLines?.[index] ?? [])
      .slice(0, visibleLines)
      .filter((l) => l.pv.length > 0)
      .map((l) => ({
        san: pvToSanLine(fen, l.pv),
        // formatEval encodes a forced mate as a saturated ±100000.
        cp: l.whiteCp ?? (l.mate != null ? (l.mate > 0 ? 100000 : -100000) : null),
      }));
  }, [moveLines, visibleLines, index, positions]);

  // Whenever a layout pass would actually change boardSize, force a fresh mount
  // at the current position so the library's shared piece positions don't drift.
  //
  // The FIRST pass is special: until it runs, sectionSize is only a full-screen
  // estimate, so mounting the board then would paint it at the wrong size and
  // immediately remount it at the right one — the visible flash. We hold the
  // board back until this fires (see `measured`) and skip the remount on that
  // first pass, since there's nothing mounted yet to remount.
  const onBoardSectionLayout = useCallback(
    (e: { nativeEvent: { layout: { width: number; height: number } } }) => {
      const { width, height } = e.nativeEvent.layout;
      const newSize = Math.floor(Math.max(0, width - evalBarSpace));
      if (newSize > 0 && newSize !== boardSizeRef.current && measuredRef.current) {
        setBoardFen(positions[indexRef.current]);
        setBoardKey((k) => k + 1);
        // Remounting paints the current ply directly, so the pump is already
        // up to date — telling it otherwise would make it re-animate.
        boardShownRef.current = indexRef.current;
      }
      setSectionSize({ width, height });
      if (newSize > 0 && !measuredRef.current) {
        measuredRef.current = true;
        setMeasured(true);
      }
    },
    [positions, evalBarSpace],
  );

  // ── sync ─────────────────────────────────────────────────────────────────

  useEffect(() => { indexRef.current = index; }, [index]);

  // Let the host follow the displayed ply (it runs the live MultiPV search).
  useEffect(() => {
    onIndexChange?.(index);
  }, [index, onIndexChange]);

  // Keep the active move visible as you navigate. index N highlights move N-1
  // (the move just played); index 0 (start) scrolls to the top.
  useEffect(() => {
    if (index <= 0) {
      moveScrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const y = chipYs.current[activeKey];
    if (y != null) {
      moveScrollRef.current?.scrollTo({ y: Math.max(0, y - 32), animated: true });
    }
  }, [index, activeKey]);

  // When the GAME changes, remount the board at the initial position.
  //
  // Keyed on gameKey, not on `moves`. Once a line can be re-projected — playing
  // a variation, switching branches — `moves` changes identity constantly
  // WITHIN one game, and resetting to ply 0 on each of those would throw the
  // board back to the start every time you moved a piece.
  //
  // UNDEFINED and NULL mean different things here, and collapsing them was a
  // bug: `gameKey ?? moves` sent both down the legacy path.
  //   • undefined — the host does not track games at all (the view-only board).
  //     Falling back to `moves` is right: it is the only identity available.
  //   • null — the host DOES track games and simply has none open, which is the
  //     scratch board you get with an empty library. That board is interactive,
  //     so `moves` changes with every piece you move — and the fallback then
  //     reset the board to the start on each one.
  const gameIdentity = gameKey === undefined ? moves : (gameKey ?? NO_GAME);
  useEffect(() => {
    setBoardFen(initialFen);
    setBoardKey((k) => k + 1);
    indexRef.current = 0;
    boardShownRef.current = 0;
    boardShownFenRef.current = null;
    boardBusyRef.current = false; // abandon any in-flight step from the old game
    setIndex(0);
    setFlipped(false);
  }, [gameIdentity, initialFen]);

  // ── navigation ────────────────────────────────────────────────────────────

  // The board is driven by a PUMP rather than directly by the buttons.
  //
  // `ref.move()` is async — the piece spring takes ~150ms — and `resetBoard()`
  // mutates board state synchronously. Firing either while the previous one was
  // still animating (which is exactly what spamming the step buttons did) left
  // the library's internal state inconsistent: stuck check highlights, pieces
  // that never arrived. So only ONE board operation is ever in flight.
  //
  // Taps still update `index` immediately, so the move list, eval bar and arrow
  // stay responsive; the board catches up. If taps outrun the animation, the
  // pump coalesces — it jumps straight to wherever you ended up instead of
  // replaying every intervening ply.
  const pumpBoard = useCallback(() => {
    if (boardBusyRef.current) return;
    const target = indexRef.current;
    const shown = boardShownRef.current;
    const want = positions[target];
    if (target === shown) {
      // Same ply. Either the board is already right, or the LINE changed under
      // it and it is showing another line's position at this move number.
      if (boardShownFenRef.current == null || boardShownFenRef.current === want) {
        boardShownFenRef.current = want ?? null;
        return;
      }
    }
    if (!boardRef.current) return;

    boardBusyRef.current = true;
    const done = () => {
      boardBusyRef.current = false;
      pumpRef.current(); // drain taps that landed during the animation
    };

    // Single step forward — animate the piece to its square.
    if (target === shown + 1) {
      boardShownRef.current = target;
      boardShownFenRef.current = want ?? null;
      playMoveSound(wasCapture(positions[shown], positions[target]));
      Promise.resolve(boardRef.current.move(parsedMoves[shown])).then(done, done);
      return;
    }

    // Single step back — snap to the previous FEN, sliding the undone piece home.
    if (target === shown - 1) {
      const undone = parsedMoves[shown - 1];
      const prevMove = shown - 2 >= 0 ? parsedMoves[shown - 2] : null;
      boardShownRef.current = target;
      boardShownFenRef.current = want ?? null;
      playMoveSound(wasCapture(positions[target], positions[shown]));
      boardRef.current.resetBoard(positions[target], {
        slide: { from: undone.to, to: undone.from },
        lastMove: prevMove ? { from: prevMove.from, to: prevMove.to } : null,
      });
      // resetBoard returns void, so time the slide out rather than awaiting it.
      setTimeout(done, BOARD_SLIDE_MS);
      return;
    }

    // More than a ply away — a skip button, a move-list tap, or taps that
    // outran the animation. Snap straight there; replaying each ply would take
    // seconds and is not what "go to the end" should look like.
    const last = target > 0 ? parsedMoves[target - 1] : null;
    boardShownRef.current = target;
    boardShownFenRef.current = want ?? null;
    boardRef.current.resetBoard(positions[target], {
      lastMove: last ? { from: last.from, to: last.to } : null,
    });
    setTimeout(done, 0);
  }, [parsedMoves, positions]);

  useEffect(() => {
    pumpRef.current = pumpBoard;
  }, [pumpBoard]);


  // The controls exist before the board is measured, so an early tap would move
  // `index` while there was no board to drive. Once it mounts, let the pump
  // catch up to wherever navigation already got to.
  useEffect(() => {
    if (measured) pumpRef.current();
  }, [measured]);

  // The line under the board can change with no navigation at all — the host
  // re-projects after a variation is added, promoted or deleted, or simply
  // re-reads its library. The pump compares positions, so kicking it here is
  // what keeps the board showing the line the move list is highlighting.
  useEffect(() => {
    pumpRef.current();
  }, [positions]);

  // A move played BY HAND on the board.
  //
  // The gesture has already animated the piece and the library's internal state
  // is one ply ahead, so this advances both the display index AND the pump's
  // idea of what the board is showing. Skipping the second half would leave the
  // pump believing it owed an animation, and it would replay the move you just
  // made. The host then records it and hands back a new `moves` projection —
  // which no longer resets the board, thanks to gameKey above.
  const handleBoardMove = useCallback(
    (result: MoveResult) => {
      if (!onPlayMove) return;
      // The library fires onMove for PROGRAMMATIC moves too, so the pump's own
      // boardRef.move() lands here when you press step-forward. Treating that as
      // a hand-played move advanced the index a second time and told the pump
      // the board was a ply further along than it was — after which the pump
      // had nothing to do and the board froze while the move list kept moving.
      //
      // boardBusyRef is true exactly while the pump is driving, which is the
      // distinction we need. A gesture made mid-animation is dropped, which is
      // the right call anyway: the board is between positions.
      if (boardBusyRef.current) return;
      const m = result?.move;
      if (!m?.from || !m?.to) return;
      const atPly = indexRef.current;
      const uci = `${m.from}${m.to}${m.promotion ?? ''}`;

      indexRef.current = atPly + 1;
      boardShownRef.current = atPly + 1;
      // The board already shows the new position; its FEN arrives with the
      // host's next projection. Null says "trust the index" so the pump adopts
      // it rather than snapping over the animation that just ran.
      boardShownFenRef.current = null;
      setIndex(atPly + 1);
      playMoveSound(!!m.captured);
      onPlayMove(uci, atPly);
    },
    [onPlayMove],
  );

  // Tapping a move in the list. When it's on the line already showing, this is
  // ordinary navigation and stays entirely inside this component — no
  // re-projection, no board remount. Only a move on a DIFFERENT line has to go
  // back to the host, which re-projects and then jumps us with goToPly.
  const handleSelectMove = useCallback(
    (path: string[]) => {
      const onCurrentLine =
        path.length <= moves.length && path.every((uci, i) => moves[i] === uci);
      if (onCurrentLine) {
        navigateToRef.current(path.length);
        return;
      }
      onSelectPath?.(path);
    },
    [moves, onSelectPath],
  );

  // Any navigation just moves the target and kicks the pump.
  const navigateTo = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(parsedMoves.length, target));
      // Still pumps when the ply is unchanged: jumping into a variation at the
      // same move number moves the board without moving the index, and
      // returning early here is what left the old position on the board.
      if (clamped !== indexRef.current) {
        indexRef.current = clamped;
        setIndex(clamped);
      }
      pumpBoard();
    },
    [parsedMoves.length, pumpBoard],
  );

  useEffect(() => {
    navigateToRef.current = navigateTo;
  }, [navigateTo]);

  // ── press-and-hold ────────────────────────────────────────────────────────
  // Stepping runs on press-IN (not press-out) so the first move lands the
  // instant you touch down, and holding simply keeps that going. Doing the
  // single step on onPress instead would fire an extra move when you released
  // after a hold.
  const holdDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdRepeatRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopHold = useCallback(() => {
    if (holdDelayRef.current) {
      clearTimeout(holdDelayRef.current);
      holdDelayRef.current = null;
    }
    if (holdRepeatRef.current) {
      clearInterval(holdRepeatRef.current);
      holdRepeatRef.current = null;
    }
  }, []);

  const startHold = useCallback(
    (dir: 1 | -1) => {
      stopHold();
      navigateTo(indexRef.current + dir); // immediate first step
      holdDelayRef.current = setTimeout(() => {
        holdRepeatRef.current = setInterval(() => {
          const next = indexRef.current + dir;
          // Stop at the ends rather than ticking uselessly against the clamp.
          if (next < 0 || next > parsedMoves.length) {
            stopHold();
            return;
          }
          navigateTo(next);
        }, HOLD_REPEAT_MS);
      }, HOLD_DELAY_MS);
    },
    [navigateTo, parsedMoves.length, stopHold],
  );

  // A hold survives unmount / game change otherwise.
  useEffect(() => stopHold, [stopHold]);
  useEffect(() => {
    stopHold();
  }, [moves, initialFen, stopHold]);

  // ── flip ──────────────────────────────────────────────────────────────────

  // Flipping remounts the board (the library can't flip a live instance), which
  // otherwise swaps the pieces, the eval bar's orientation and the arrow in one
  // hard cut. Fade the whole board area out first, do the swap while it's
  // invisible, then fade back in — same timing as the arrow's cross-fade.
  const handleFlip = useCallback(() => {
    Animated.timing(boardOpacity, {
      toValue: 0,
      duration: FADE_OUT_MS,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) return;
      // Pin the JS-side value at 0. The animation ran on the UI thread, so the
      // JS value can still read 1 — and the setStates below re-render this
      // subtree, which re-applies opacity from that JS value. Without this the
      // swapped board (and the arrow, jumping to its new squares) paints at FULL
      // opacity for a frame before the fade-in starts.
      boardOpacity.setValue(0);
      // Only queue the swap here. The fade back IN is deliberately NOT started
      // now: these setStates haven't rendered yet, so fading in at this point
      // reveals the OLD board for a frame before it swaps — the visible flash.
      // The effect below picks it up once the new board has actually painted.
      flipPendingRef.current = true;
      setBoardFen(positions[indexRef.current]);
      setBoardKey((k) => k + 1);
      boardShownRef.current = indexRef.current; // remount paints the current ply
      setFlipped((f) => !f);
    });
  }, [positions, boardOpacity]);


  // Fade back in only after the remounted board has committed — the flash came
  // from fading in before React had rendered the flipped board. One frame is
  // enough: the fade starts at zero opacity, so the Skia board's own re-init
  // paint lands while it's still essentially invisible.
  useEffect(() => {
    if (!flipPendingRef.current) return;
    flipPendingRef.current = false;
    const raf = requestAnimationFrame(() => {
      Animated.timing(boardOpacity, {
        toValue: 1,
        duration: FADE_IN_MS,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
    });
    return () => cancelAnimationFrame(raf);
  }, [boardKey, boardOpacity]);

  // ── PGN editor actions ───────────────────────────────────────────────────

  // Load one OR many games from arbitrary PGN text. A single game goes straight
  // to the board (onPgnLoad); a multi-game database is handed to the host to list
  // under the "Games" tab (onGamesLoad).
  function loadFromText(text: string) {
    if (!text.trim()) return;

    // A bare FEN loads as a position to analyze (no moves). Wrapped as a minimal
    // PGN with a [FEN] header so it flows through the normal load path — the
    // board, engine and panels already handle a custom starting position.
    const fen = parseFenText(text);
    if (fen) {
      setDraftError(null);
      setEditorVisible(false);
      onPgnLoad?.({ moves: [], initialFen: fen, pgn: fenToPgn(fen), finalFen: fen });
      return;
    }

    const parts = splitPgnGames(text);
    if (parts.length === 0) {
      setDraftError('No games found in that PGN. Check the formatting and try again.');
      return;
    }
    if (parts.length === 1) {
      try {
        const result = parsePgnText(parts[0]);
        if (result.moves.length === 0) {
          setDraftError('No moves found in that PGN. Check the formatting and try again.');
          return;
        }
        setDraftError(null);
        setEditorVisible(false);
        onPgnLoad?.(result);
      } catch {
        setDraftError('That doesn’t look like valid PGN or FEN. Check the formatting and try again.');
      }
      return;
    }
    // Multi-game database — light header parse only (no moves), fast for 1000s.
    const games = parts.map((p) => ({ pgn: p, headers: parsePgnHeaders(p) }));
    setDraftError(null);
    setEditorVisible(false);
    onGamesLoad?.(games);
  }

  function handleSetPgn() {
    loadFromText(draftText);
  }

  // The FEN field is deliberately strict: it takes a position and nothing else,
  // so a mistyped one says so here rather than falling through to the PGN parser
  // and coming back as "that doesn't look like valid PGN".
  function handleSetFen() {
    const fen = parseFenText(draftFen);
    if (!fen) {
      setDraftError('That doesn’t look like a valid FEN. It should be one line, starting with the piece placement.');
      return;
    }
    setDraftError(null);
    setEditorVisible(false);
    onPgnLoad?.({ moves: [], initialFen: fen, pgn: fenToPgn(fen), finalFen: fen });
  }

  // Prefill the editor with whatever game is on the board (view-only contexts)
  // or a blank textarea (Reader/Study, so opening it doesn't imply "here's
  // what's set").
  // useCallback so the imperative handle below keeps a stable identity.
  const openEditor = useCallback(() => {
    setDraftText(pgnEditable ? '' : movesToPgn(parsedMoves, initialFen, whiteLabel, blackLabel));
    setDraftError(null);
    setEditorVisible(true);
  }, [pgnEditable, parsedMoves, initialFen, whiteLabel, blackLabel]);

  // Actions the host drives from the header. Declared here, below openEditor,
  // because the dependency array is evaluated at this call site — referencing a
  // `const` declared further down would hit the temporal dead zone.
  useImperativeHandle(
    ref,
    () => ({ flip: handleFlip, openEditor, goToPly: navigateTo }),
    [handleFlip, openEditor, navigateTo],
  );

  async function handlePickFile() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*', // .pgn has no registered MIME type, so accept anything
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]) return;

      const text = await readPickedFile(result.assets[0].uri);
      const parts = splitPgnGames(text);
      if (parts.length > 1) {
        // A multi-game database — don't dump megabytes into the TextInput (it
        // freezes). Parse the list directly and hand it to the host's Games tab.
        const games = parts.map((p) => ({ pgn: p, headers: parsePgnHeaders(p) }));
        setDraftError(null);
        setEditorVisible(false);
        // Pass the picked file's name so the library lists it by filename
        // rather than a generic label.
        onGamesLoad?.(games, result.assets[0].name);
        return;
      }
      // Single game — show it in the editor for review before loading.
      setDraftText(parts[0] ?? normalizePgn(text));
      setDraftError(null);
    } catch (err) {
      console.error('handlePickFile failed:', err);
      setDraftError('Could not read that file.');
    }
  }

  // Saves the currently displayed PGN (view-only contexts) as a device file.
  async function handleDownloadPgn() {
    const filename = `${whiteLabel}_vs_${blackLabel}`.replace(/[^a-zA-Z0-9_.-]/g, '_');

    if (Platform.OS === 'android') {
      try {
        let dirUri = await SecureStore.getItemAsync(DOWNLOAD_DIR_KEY);

        const writeInto = (uri: string) =>
          LegacyFileSystem.StorageAccessFramework.createFileAsync(
            uri,
            `${filename}.pgn`,
            // MUST be octet-stream so SAF doesn't append a '.txt' to the .pgn name.
            'application/octet-stream',
          ).then((fileUri) => LegacyFileSystem.StorageAccessFramework.writeAsStringAsync(fileUri, draftText));

        if (dirUri) {
          try {
            await writeInto(dirUri);
            ToastAndroid.show(`Saved ${filename}.pgn`, ToastAndroid.SHORT);
            return;
          } catch {
            dirUri = null;
          }
        }

        const perm = await LegacyFileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
        if (!perm.granted) return;
        await SecureStore.setItemAsync(DOWNLOAD_DIR_KEY, perm.directoryUri);
        await writeInto(perm.directoryUri);
        ToastAndroid.show(`Saved ${filename}.pgn`, ToastAndroid.SHORT);
      } catch {
        setDraftError('Could not download that file.');
      }
      return;
    }

    try {
      const file = new File(Paths.cache, `${filename}.pgn`);
      if (file.exists) file.delete();
      file.create();
      file.write(draftText);

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/x-chess-pgn',
          dialogTitle: 'Save PGN',
        });
      }
    } catch {
      setDraftError('Could not download that file.');
    }
  }

  // ── render ────────────────────────────────────────────────────────────────

  const atStart = index === 0;
  const atEnd = index === parsedMoves.length;
  // Whether the move list is actually ON SCREEN — not merely whether the game
  // has moves. The board section grows to absorb leftover height when the list
  // is absent, and with the panels collapsed it IS absent, so keying this on
  // move count alone left dead space under a collapsed board.
  const showsMoveList = panelsOpen && parsedMoves.length > 0;

  // Whoever's at the bottom sees their own back rank — matches Flip.
  const topLabel = flipped ? whiteLabel : blackLabel;
  const topColor: Color = flipped ? 'w' : 'b';
  const bottomLabel = flipped ? blackLabel : whiteLabel;
  const bottomColor: Color = flipped ? 'b' : 'w';

  // Eval bar fill: the current position's eval (white-POV centipawns), read from
  // the precomputed per-move array. null → neutral 50/50 (not analyzed yet).
  const evalCp = moveEvals?.[index] ?? null;


  // What the collapsed strip says instead of showing the panels. Enough to know
  // whether it's worth opening: where you are, and the current evaluation.
  const collapsedSummary = useMemo(() => {
    const bits: string[] = [];
    if (parsedMoves.length > 0) bits.push(`Move ${index}/${parsedMoves.length}`);
    if (evalCp != null) bits.push(formatEval(evalCp));
    if (opening) bits.push(opening.name);
    return bits.length > 0 ? bits.join('  ·  ') : 'Details';
  }, [index, parsedMoves.length, evalCp, opening]);
  // Whether the flexible move list is on screen — decides who absorbs the
  // leftover column space (see boardSectionGrow).

  // Arrows for the current position. Prefer the host's live MultiPV lines; fall
  // back to the sweep's single best move so an arrow shows while that search is
  // still running (or when only one line is requested).
  const arrowMoves = useMemo(() => {
    if (!showArrows) return [];
    return (moveLines?.[index] ?? [])
      .slice(0, visibleLines)
      .map((l) => l.pv[0])
      .filter(Boolean);
  }, [showArrows, moveLines, visibleLines, index]);

  // The move that produced the position on the board, and its quality mark —
  // index N means move N-1 was just played. Null at the start, or while that
  // move's two positions haven't both been analyzed yet.
  // Lines for THIS position haven't arrived yet and something is still working
  // on them. A terminal position is excluded — there is no best move to wait
  // for, so a placeholder there would wait forever.
  const enginePending = !!analyzing && pvLines.length === 0 && !atEnd;

  const playedMove = index > 0 ? parsedMoves[index - 1] : undefined;
  const playedGlyph = index > 0 ? glyphs[index - 1] : null;

  // PGN editor — replaces the board entirely (full page) so typing/pasting gets
  // real screen space.
  if (editorVisible) {
    return (
      // Shrinks the PGN box rather than letting the keyboard sit on top of it —
      // and on the Set button below it, which is the whole point of the screen.
      <KeyboardAvoid style={styles.container}>
        <View style={styles.editorHeader}>
          <Pressable style={styles.editorBackBtn} onPress={() => setEditorVisible(false)}>
            <Ionicons name="chevron-back" size={20} color={C.text} />
            <Text style={styles.editorBackBtnText}>Back</Text>
          </Pressable>
          <Text style={styles.editorTitle}>{pgnEditable ? 'Set PGN' : 'PGN'}</Text>
          <View style={styles.editorBackBtn} />
        </View>

        {/* The FEN field is hidden for now, pending a rework. The plumbing it
            used (draftFen, handleSetFen, parseFenText, fenToPgn) is intact and
            still exercised by loadFromText below, which accepts a bare FEN
            pasted into the PGN box — so pasting a position still works, it just
            has no field of its own. */}

        <TextInput
          style={styles.editorInput}
          value={draftText}
          onChangeText={(t) => {
            setDraftText(t);
            if (draftError) setDraftError(null);
          }}
          placeholder={'Paste a game (PGN):\n[White "Player 1"]\n\n1. e4 e5 2. Nf3 Nc6 ...'}
          placeholderTextColor={C.placeholder}
          multiline
          editable={pgnEditable}
          autoCapitalize="none"
          autoCorrect={false}
          textAlignVertical="top"
        />

        {draftError ? <Text style={styles.editorErrorText}>{draftError}</Text> : null}

        {/* The other way to get a game: don't bring one. Blue rather than the
            orange "Set" beside it, because a board started from scratch lands in
            the blue "For Study" group — the colour says where it goes. */}
        {pgnEditable && onNewBlankBoard ? (
          <Pressable
            style={({ pressed }) => [styles.editorBlankBtn, pressed && styles.editorBlankBtnPressed]}
            onPress={() => {
              setEditorVisible(false);
              onNewBlankBoard();
            }}
          >
            <Ionicons name="add-circle-outline" size={17} color={C.study} />
            <Text style={styles.editorBlankBtnText}>New Blank Board</Text>
          </Pressable>
        ) : null}

        {pgnEditable ? (
          <View style={styles.editorActions}>
            <Pressable style={styles.editorFileBtn} onPress={handlePickFile}>
              <Ionicons name="document-outline" size={16} color={C.subtext} />
              <Text style={styles.editorFileBtnText}>Choose File</Text>
            </Pressable>
            <Pressable
              style={[styles.editorSetBtn, !draftText.trim() && styles.editorSetBtnDisabled]}
              onPress={handleSetPgn}
              disabled={!draftText.trim()}
            >
              <Text style={styles.editorSetBtnText}>Set</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.editorActions}>
            <Pressable style={styles.editorSetBtn} onPress={handleDownloadPgn}>
              <Ionicons name="download-outline" size={16} color="#1C1C1E" />
              <Text style={styles.editorSetBtnText}>Download PGN</Text>
            </Pressable>
          </View>
        )}
      </KeyboardAvoid>
    );
  }

  return (
    <View
      style={styles.container}
      // The whole column's height, which is what the board is budgeted against.
      // Measured here rather than on the board section: that section is
      // content-sized whenever a move list is present, so asking IT how much
      // room there is would just be asking how big it already made itself.
      onLayout={(e) => setAvailableHeight(e.nativeEvent.layout.height)}
    >
      {/* On a wide screen these two panes sit side by side; on a phone Pane
          renders nothing at all, so the column below is byte-for-byte what it
          always was. */}
      <Pane on={twoColumn} style={styles.wideRow}>
        <Pane on={twoColumn} style={[styles.wideLeft, { width: boardColumnWidth }]}>
      {/* Player rows + board (with eval bar), centered in the space above the
          bottom controls toolbar. */}
      <View
        style={[styles.boardSection, !showsMoveList && styles.boardSectionGrow]}
        onLayout={onBoardSectionLayout}
      >
        {measured ? (
          // One opacity for the whole board area, so a flip fades the pieces,
          // the eval bar and the player names together instead of the eval bar
          // snapping while the board cross-fades.
          <Animated.View style={{ opacity: boardOpacity }}>
            <PlayerRow label={topLabel} color={topColor} />

            <View style={[styles.boardRow, { height: boardSize }]}>
              <EvalBar cp={evalCp} flipped={flipped} boardHeight={boardSize} />
              <View style={{ width: boardSize, height: boardSize }}>
                <ChessBoard
                  ref={boardRef}
                  boardKey={boardKey}
                  boardSize={boardSize}
                  fen={boardFen}
                  flipped={flipped}
                  gestureEnabled={interactive && !!onPlayMove}
                  onMove={handleBoardMove}
                />
                {/* One arrow per candidate line, each kept mounted so it owns
                    its own fade in/out — unmounting would cut the exit
                    animation off. Fixed slots (not arrowMoves.map) for the same
                    reason: a shrinking list must fade its extra arrows out
                    rather than have them vanish. */}
                {[0, 1, 2].map((rank) => (
                  <BestMoveArrow
                    key={rank}
                    rank={rank}
                    uci={arrowMoves[rank]}
                    boardSize={boardSize}
                    flipped={flipped}
                  />
                ))}
                {/* Quality mark for the move that produced this position. */}
                {playedGlyph && playedMove ? (
                  <MoveGlyphBadge
                    square={playedMove.to}
                    glyph={playedGlyph}
                    boardSize={boardSize}
                    flipped={flipped}
                  />
                ) : null}
              </View>
            </View>

            <PlayerRow label={bottomLabel} color={bottomColor} />
          </Animated.View>
        ) : (
          // Shown for the single layout pass before the section is measured.
          // Reserves the height the board is about to take, so swapping it in
          // doesn't shove the move list down a frame later.
          <View style={[styles.boardLoading, { height: boardSize }]}>
            <ActivityIndicator size="large" color={C.accent} />
          </View>
        )}
      </View>
        </Pane>

        <Pane on={twoColumn} style={styles.wideRight}>
      {/* Everything between the board and the playback bar is collapsible, and
          starts COLLAPSED. Opening a game should be a board, not a briefing —
          the eval numbers, candidate lines and move list are all things you go
          looking for, not things to be thrown at you before you have even
          looked at the position. */}
      <Pressable
        style={({ pressed }) => [styles.panelToggle, pressed && styles.panelTogglePressed]}
        onPress={() => onTogglePanels?.(!panelsOpen)}
        accessibilityLabel={panelsOpen ? 'Hide analysis panels' : 'Show analysis panels'}
      >
        <Ionicons
          name={panelsOpen ? 'chevron-down' : 'chevron-up'}
          size={14}
          color={C.subtext}
        />
        <Text style={styles.panelToggleText} numberOfLines={1}>
          {panelsOpen ? 'Hide details' : collapsedSummary}
        </Text>
        <View style={{ flex: 1 }} />
        {analyzing ? (
          <ActivityIndicator size="small" color={C.subtext} style={styles.moveSpinner} />
        ) : null}
      </Pressable>

      {/* Engine's best line for the current position (best move + PV). Shown
          whenever a position is loaded — including a bare FEN import, which has
          no moves but is exactly the case you want analyzed. */}
      {panelsOpen && moveLines !== undefined && (parsedMoves.length > 0 || !!initialFen) && (
        <View style={styles.engineLines}>
          {enginePending ? (
            // One placeholder per line the viewer has asked for, so the panel is
            // already the height it will be when the real lines land. Staggered
            // and progressively shorter, which reads as a list rather than three
            // identical bars. Alternatives are dimmer, matching their arrows.
            Array.from({ length: Math.max(1, visibleLines) }).map((_, i) => (
              <View key={i} style={styles.engineLine}>
                <PulseBar width={34} delay={i * 120} />
                {/* Flexed wrapper so the percentage resolves against the space
                    LEFT of the score, not the whole row — otherwise the bars
                    overflow it. */}
                <View style={styles.enginePvSkeleton}>
                  <PulseBar
                    width={i === 0 ? '82%' : i === 1 ? '64%' : '48%'}
                    delay={i * 120 + 60}
                    style={{ opacity: i === 0 ? 1 : 0.7 }}
                  />
                </View>
              </View>
            ))
          ) : pvLines.length === 0 ? (
            <View style={styles.engineLine}>
              <Text style={styles.engineEmpty}>
                {atEnd ? 'End of game' : 'Not analysed at this depth'}
              </Text>
            </View>
          ) : (
            pvLines.map((line, i) => (
              <View key={i} style={styles.engineLine}>
                {/* Each line carries its own score, tinted to match the arrow it
                    draws on the board, so a score and an arrow can be paired up
                    at a glance. */}
                <Text
                  style={[
                    styles.engineEval,
                    { color: LINE_RANK_TEXT[Math.min(i, LINE_RANK_TEXT.length - 1)] },
                  ]}
                >
                  {formatEval(line.cp)}
                </Text>
                <Text style={[styles.enginePv, i > 0 && styles.enginePvAlt]} numberOfLines={1}>
                  {line.san}
                </Text>
              </View>
            ))
          )}
        </View>
      )}

      {/* Numbered, tappable move list with per-move eval glyphs — Lichess-style.
          This is the column's flexible element: it absorbs whatever height the
          board and the fixed panels don't use, so a taller phone shows more
          moves rather than more empty space. */}
      {showsMoveList && (
        <MoveList
          lines={renderLines}
          activeKey={activeKey}
          glyphs={glyphMap}
          pending={pendingMap}
          noted={notedMap}
          onVariationLine={!!onVariationLine}
          onExitVariation={onExitVariation}
          openingLabel={opening ? `${opening.eco} · ${opening.name}` : null}
          analyzing={!!analyzing}
          scrollRef={moveScrollRef}
          chipYs={chipYs}
          onSelectMove={handleSelectMove}
          onLongPressMove={setMoveMenu}
        />
      )}

      {/* The "playback board" — the step controls at the BOTTOM. Flip and the
          arrow toggle live in the host's settings menu; loading a PGN is in its
          header. */}
        </Pane>
      </Pane>

      <View style={styles.controls}>
        {/* The transport keeps its own evenly-spaced group so adding the depth
            button beside it doesn't re-space the four step controls. */}
        <View style={styles.controlsTransport}>
          {/* One media-transport family: |◀ ◀ ▶ ▶| — the outlined chevrons sat
              oddly next to the solid skip glyphs. Single solid triangle = one
              move; the barred ones jump to the ends. */}
          <CtrlBtn
            icon="play-skip-back"
            size={22}
            disabled={atStart}
            onPress={() => navigateTo(0)}
          />
          {/* Hold to keep stepping. The step itself fires on press-in, so there's
              no extra move when you let go after a hold. */}
          <CtrlBtn
            icon="caret-back"
            size={26}
            disabled={atStart}
            onPressIn={() => startHold(-1)}
            onPressOut={stopHold}
          />
          <CtrlBtn
            icon="caret-forward"
            size={26}
            disabled={atEnd}
            onPressIn={() => startHold(1)}
            onPressOut={stopHold}
          />
          <CtrlBtn
            icon="play-skip-forward"
            size={22}
            disabled={atEnd}
            onPress={() => navigateTo(parsedMoves.length)}
          />
        </View>

        {/* Keep what's on the board — the only thing that writes it to the
            library, so nothing has to be decided the moment a piece moves. */}
        {onRequestSave ? (
          <Pressable
            style={({ pressed }) => [
              styles.depthBtn,
              styles.barBtn,
              pressed && styles.depthBtnPressed,
            ]}
            onPress={onRequestSave}
            accessibilityLabel="Save this board"
          >
            <Ionicons name="save-outline" size={15} color={C.subtext} />
          </Pressable>
        ) : null}

        {/* Send it on. Dropped on a narrow screen rather than letting the bar
            overflow — the Save window offers the same action, and this bar must
            never be the thing that gets cut off. */}
        {onShare && screenWidth >= 350 ? (
          <Pressable
            style={({ pressed }) => [
              styles.depthBtn,
              styles.barBtn,
              pressed && styles.depthBtnPressed,
            ]}
            onPress={onShare}
            accessibilityLabel="Share this game as PGN"
          >
            <Ionicons name="share-social-outline" size={15} color={C.subtext} />
          </Pressable>
        ) : null}

        {/* Keep the file, rather than hand it to another app. Same width rule as
            Share: the Save window offers it too, so the bar can drop it on a
            narrow screen without the action becoming unreachable. */}
        {onDownload && screenWidth >= 350 ? (
          <Pressable
            style={({ pressed }) => [
              styles.depthBtn,
              styles.barBtn,
              pressed && styles.depthBtnPressed,
            ]}
            onPress={onDownload}
            accessibilityLabel="Download this game as a PGN file"
          >
            <Ionicons name="download-outline" size={15} color={C.subtext} />
          </Pressable>
        ) : null}

        {/* Notes on the move currently on the board. Disabled at the start
            position, which is not a move and so has nothing to annotate. */}
        {onSaveNote ? (
          <Pressable
            style={({ pressed }) => [
              styles.depthBtn,
              styles.notesBtn,
              index === 0 && notedMoves.length === 0 && styles.notesBtnDisabled,
              pressed && styles.depthBtnPressed,
            ]}
            // Only truly dead at the start position with nothing written yet:
            // the start isn't a move and can't be annotated, but the notes you
            // already have must stay reachable from there.
            disabled={index === 0 && notedMoves.length === 0}
            onPress={() => {
              if (index === 0) {
                setNotesListOpen(true);
                return;
              }
              setNoteDraft(notes?.[activeKey] ?? '');
              setNotesOpen(true);
            }}
            // Straight to the list, for when you want to read rather than write.
            onLongPress={() => notedMoves.length > 0 && setNotesListOpen(true)}
            delayLongPress={350}
            accessibilityLabel={
              index === 0
                ? 'View all notes'
                : notes?.[activeKey]
                  ? 'Edit note on this move'
                  : 'Add a note to this move'
            }
          >
            <Ionicons
              name={notes?.[activeKey] ? 'document-text' : 'document-text-outline'}
              size={14}
              color={notes?.[activeKey] ? C.accent : C.subtext}
            />
            {/* The count doubles as the hint that a list exists at all. */}
            {notedMoves.length > 0 ? (
              <Text style={styles.notesCount}>{notedMoves.length}</Text>
            ) : null}
          </Pressable>
        ) : null}

        {/* Says whether this game has been analysed, and opens the popover to
            run it. Every search is at ANALYSIS_DEPTH, so the depth itself is
            not a number worth spending a button on. */}
        {showAnalysis ? (
          <Pressable
            style={({ pressed }) => [
              styles.depthBtn,
              !analyzed && styles.depthBtnUnanalyzed,
              pressed && styles.depthBtnPressed,
            ]}
            onPress={() => setDepthOpen((v) => !v)}
            accessibilityLabel={analyzed ? 'Analysed — tap for details' : 'Not analysed — tap to analyse'}
          >
            <Ionicons
              name="pulse-outline"
              size={13}
              color={!analyzed ? C.placeholder : C.subtext}
            />
            <Text style={[styles.depthBtnText, !analyzed && styles.depthBtnTextOff]}>
              {analysisProgress
                ? `${Math.round((analysisProgress.done / Math.max(1, analysisProgress.total)) * 100)}%`
                : analyzed
                  ? String(ANALYSIS_DEPTH)
                  : '–'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {/* Notes editor for the move on the board. A sheet rather than a popover:
          this one takes typing, and needs the keyboard-avoiding room. */}
      {notesOpen && onSaveNote ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setNotesOpen(false)}>
          <KeyboardAvoid style={styles.modalRoot}>
            <Pressable style={styles.backdrop} onPress={() => setNotesOpen(false)} />
            <View style={styles.sheet}>
              <View style={styles.sheetHandle} />
              <Text style={[styles.sheetTitle, styles.sheetTitleMove]}>
                Note on {index > 0 ? sanList[index - 1] : ''}
              </Text>
              <TextInput
                style={styles.noteInput}
                value={noteDraft}
                onChangeText={setNoteDraft}
                placeholder="What is worth remembering about this move?"
                placeholderTextColor={C.placeholder}
                multiline
                autoFocus
                textAlignVertical="top"
              />
              {/* The way into the full list. Lives here rather than as a second
                  toolbar button: adding a note to the move you're on is the
                  common action and stays one tap, and this is where you already
                  are when you start thinking about your other notes. */}
              {notedMoves.length > 0 ? (
                <Pressable
                  style={({ pressed }) => [styles.allNotesRow, pressed && styles.settingRowPressed]}
                  onPress={() => {
                    setNotesOpen(false);
                    setNotesListOpen(true);
                  }}
                >
                  <Ionicons name="list-outline" size={16} color={C.accent} />
                  <Text style={styles.allNotesText}>
                    All notes ({notedMoves.length})
                  </Text>
                  <Ionicons name="chevron-forward" size={14} color={C.subtext} />
                </Pressable>
              ) : null}

              <View style={styles.noteActions}>
                <Pressable
                  style={styles.noteCancelBtn}
                  onPress={() => setNotesOpen(false)}
                >
                  <Text style={styles.noteCancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={styles.noteSaveBtn}
                  onPress={() => {
                    // Empty text clears the note — no separate delete needed.
                    onSaveNote(moves.slice(0, index), noteDraft);
                    setNotesOpen(false);
                  }}
                >
                  <Text style={styles.noteSaveText}>
                    {noteDraft.trim() ? 'Save' : 'Clear'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </KeyboardAvoid>
        </Modal>
      ) : null}

      {/* Every note for this game, as a scrollable stack of cards. Slides in from
          the side rather than up from the bottom: it's a place you browse, not a
          single decision, and it wants the full height. */}
      {notesListOpen && onSaveNote ? (
        <Modal
          visible
          transparent
          animationType="slide"
          onRequestClose={() => setNotesListOpen(false)}
        >
          <View style={styles.drawerRoot}>
            <Pressable style={styles.backdrop} onPress={() => setNotesListOpen(false)} />
            <View style={styles.drawer}>
              <View style={styles.drawerHeader}>
                <Text style={styles.drawerTitle}>Notes</Text>
                <Text style={styles.drawerCount}>{notedMoves.length}</Text>
                <View style={{ flex: 1 }} />
                <Pressable hitSlop={10} onPress={() => setNotesListOpen(false)}>
                  <Ionicons name="close" size={22} color={C.subtext} />
                </Pressable>
              </View>

              <ScrollView
                style={styles.drawerScroll}
                contentContainerStyle={styles.drawerContent}
                showsVerticalScrollIndicator
              >
                {notedMoves.length === 0 ? (
                  <Text style={styles.drawerEmpty}>
                    No notes yet. Step to a move and tap the notes button to add one.
                  </Text>
                ) : (
                  notedMoves.map(({ move, text }) => (
                    <Pressable
                      key={move.key}
                      style={({ pressed }) => [styles.noteCard, pressed && styles.noteCardPressed]}
                      // Tapping a card takes you to the move it's about, which is
                      // the only reason to be reading it.
                      onPress={() => {
                        setNotesListOpen(false);
                        handleSelectMove(move.path);
                      }}
                    >
                      <View style={styles.noteCardHead}>
                        <Text style={styles.noteCardMove}>
                          {move.moveNumber}
                          {move.whiteToMove ? '.' : '…'} {move.san}
                        </Text>
                        {move.isVariation ? (
                          <Text style={styles.noteCardTag}>variation</Text>
                        ) : null}
                        <View style={{ flex: 1 }} />
                        <Pressable
                          hitSlop={8}
                          onPress={() => onSaveNote(move.path, '')}
                          accessibilityLabel={`Delete note on ${move.san}`}
                        >
                          <Ionicons name="trash-outline" size={15} color={C.subtext} />
                        </Pressable>
                      </View>
                      <Text style={styles.noteCardText}>{text}</Text>
                    </Pressable>
                  ))
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Long-press a move. Only offered for the viewer's OWN moves: a mainline
          move belongs to the PGN and there is nothing here to do to it. */}
      {moveMenu && moveMenu.isVariation && (onDeleteVariation || onPromoteVariation) ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setMoveMenu(null)}>
          <View style={styles.modalRoot}>
            <Pressable style={styles.backdrop} onPress={() => setMoveMenu(null)} />
            <View style={styles.sheet}>
              <View style={styles.sheetHandle} />
              <Text style={[styles.sheetTitle, styles.sheetTitleMove]}>
                {moveMenu.moveNumber}
                {moveMenu.whiteToMove ? '.' : '…'} {moveMenu.san}
              </Text>

              {onPromoteVariation ? (
                <Pressable
                  style={({ pressed }) => [styles.settingRow, pressed && styles.settingRowPressed]}
                  onPress={() => {
                    onPromoteVariation(moveMenu.path);
                    setMoveMenu(null);
                  }}
                >
                  <Ionicons name="arrow-up-outline" size={20} color={C.text} />
                  <Text style={styles.settingLabel}>Show this line first</Text>
                </Pressable>
              ) : null}

              {onDeleteVariation ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.settingRow,
                    styles.settingRowLast,
                    pressed && styles.settingRowPressed,
                  ]}
                  onPress={() => {
                    onDeleteVariation(moveMenu.path);
                    setMoveMenu(null);
                  }}
                >
                  <Ionicons name="trash-outline" size={20} color={C.danger} />
                  <Text style={[styles.settingLabel, { color: C.danger }]}>
                    Delete this variation
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Modal>
      ) : null}

      {/* Analysis popover. Anchored above the playback board rather than shown
          as a sheet: it belongs to the button you just tapped, and the board
          stays visible behind it. The backdrop is a sibling so a tap on a row
          inside can't fall through and dismiss it. */}
      {depthOpen && showAnalysis ? (
        <>
          <Pressable style={styles.depthBackdrop} onPress={() => setDepthOpen(false)} />
          <View style={styles.depthPopover}>
            <Text style={styles.depthPopoverStatus}>
              {analysisProgress
                ? `Analysing ${analysisProgress.done}/${analysisProgress.total}`
                : analyzed
                  ? `Analysed at depth ${ANALYSIS_DEPTH}`
                  : 'Not analysed yet'}
            </Text>

            {analyzed && !analysisProgress ? (
              <View style={styles.depthDoneRow}>
                <Ionicons name="checkmark-circle" size={16} color={C.accent} />
                <Text style={styles.depthDoneText}>Every move scored</Text>
              </View>
            ) : (
              <Pressable
                style={({ pressed }) => [
                  styles.analyzeBtn,
                  pressed && styles.analyzeBtnPressed,
                  !!analysisProgress && styles.analyzeBtnDisabled,
                ]}
                disabled={!!analysisProgress}
                onPress={() => {
                  onAnalyze?.();
                  setDepthOpen(false);
                }}
              >
                <Text style={styles.analyzeBtnText}>
                  {analysisProgress ? 'Analysing…' : `Analyse at depth ${ANALYSIS_DEPTH}`}
                </Text>
              </Pressable>
            )}

            {/* Where the work happens. Said plainly because it is the reason
                analysis keeps running with no signal and costs nothing. */}
            <Text style={styles.depthFoot}>
              Runs on this phone. Results are saved here, so a game is only ever
              analysed once.
            </Text>
          </View>
        </>
      ) : null}
    </View>
  );
});

export default StudyBoard;

// ── MoveList ───────────────────────────────────────────────────────────────
// A wrapping, scrollable run of numbered SAN moves. The current move is
// highlighted; tapping any move jumps the board there; mistakes carry a colored
// glyph. A small eval readout for the current position sits in the header.

/**
 * One variation and everything nested inside it, with the side it branches
 * from. The side decides which column the block is drawn under: an alternative
 * to Black's move belongs beneath Black's move, not at the left margin where it
 * would read as an alternative to White's.
 */
type VariationBlock = { lines: TreeLine[]; black: boolean };

// memo'd: this renders a chip per move across every line, so a studied game is
// hundreds of views. The board re-renders for plenty of reasons that don't touch
// the list at all — sweep progress, the depth popover, arrow changes — and
// without this every one of those rebuilt the whole thing.
const MoveList = memo(function MoveList({
  lines,
  activeKey,
  glyphs,
  pending,
  noted,
  openingLabel,
  analyzing,
  onVariationLine,
  onExitVariation,
  scrollRef,
  chipYs,
  onSelectMove,
  onLongPressMove,
}: {
  lines: TreeLine[];
  /** pathKey of the move currently on the board; '' at the start position. */
  activeKey: string;
  /** pathKey -> quality glyph. Absent means "not analysed", not "fine". */
  glyphs: Record<string, MoveGlyph | null>;
  /** pathKey -> the engine is working on this move's position right now. */
  pending: Record<string, boolean>;
  /** pathKey -> this move carries a note. */
  noted: Record<string, boolean>;
  openingLabel: string | null;
  // Engine still working through this game's positions — glyphs and eval values
  // are still filling in, so say so rather than letting gaps look like verdicts.
  analyzing: boolean;
  onVariationLine: boolean;
  onExitVariation?: () => void;
  scrollRef: { current: ScrollView | null };
  chipYs: { current: Record<string, number> };
  onSelectMove: (path: string[]) => void;
  onLongPressMove: (move: TreeMove) => void;
}) {
  // ── shape the walk output into rows ───────────────────────────────────────
  //
  // The tree gives back LINES; this list shows ROWS, one per full move, the way
  // a scoresheet does. So the mainline is paired up here, and each variation is
  // filed under the row it branches from rather than trailing the whole game.
  const { rows, blocksByRow, trailing } = useMemo(() => {
    const mainline = lines.find((l) => l.depth === 0)?.moves ?? [];

    // Built by walking rather than by chunking in twos, because a game can
    // start on Black (a position loaded from a FEN), which would put every
    // later pair on the wrong side of the row.
    const rows: { number: number; white?: TreeMove; black?: TreeMove }[] = [];
    const rowOfPly: number[] = [];
    for (const m of mainline) {
      const last = rows[rows.length - 1];
      if (m.whiteToMove) {
        rows.push({ number: m.moveNumber, white: m });
      } else if (last && last.number === m.moveNumber && !last.black) {
        last.black = m;
      } else {
        rows.push({ number: m.moveNumber, black: m });
      }
      rowOfPly[m.ply] = rows.length - 1;
    }

    // walk() emits a variation and then, immediately after it, anything nested
    // inside it. So a depth-1 line opens a block and every deeper line until the
    // next depth-1 line belongs to it — which keeps a sub-variation with its
    // parent instead of filing it under an unrelated mainline row.
    const blocks: TreeLine[][] = [];
    for (const line of lines) {
      if (line.depth === 0) continue;
      if (line.depth === 1) blocks.push([line]);
      else if (blocks.length > 0) blocks[blocks.length - 1].push(line);
    }

    const blocksByRow = new Map<number, VariationBlock[]>();
    const trailing: VariationBlock[] = [];
    for (const lines of blocks) {
      // A variation stands in for the mainline move at the same ply, so it
      // belongs under whichever row holds that move — and in the COLUMN of the
      // side that played it, so an alternative to Black's 2nd sits under
      // Black's 2nd rather than at the left margin.
      const head = lines[0].moves[0];
      const ply = head?.ply ?? 0;
      const block: VariationBlock = { lines, black: head ? !head.whiteToMove : false };
      const row = rowOfPly[ply];
      if (row == null) {
        // Branches from beyond the end of the recorded game — nothing above to
        // sit under, so they go after everything.
        trailing.push(block);
        continue;
      }
      const at = blocksByRow.get(row);
      if (at) at.push(block);
      else blocksByRow.set(row, [block]);
    }

    return { rows, blocksByRow, trailing };
  }, [lines]);

  const renderVariationLine = (line: TreeLine) => (
      <View
        key={line.key}
        style={[
          styles.moveLine,
          styles.moveLineVariation,
          // Indent is capped: past a few levels the runs get too narrow to
          // read, and a deep tree would otherwise march off the screen.
          { paddingLeft: Math.min(line.depth - 1, MAX_VARIATION_INDENT) * VARIATION_INDENT },
        ]}
      >
        {line.moves.map((m, i) => {
          // Numbered the way a PGN prints a variation: before White's move, and
          // once at the head of a line that opens on Black's.
          const label = m.whiteToMove ? `${m.moveNumber}.` : i === 0 ? `${m.moveNumber}…` : null;
          return (
            <Fragment key={m.key}>
              {label ? <Text style={styles.moveNumVariation}>{label}</Text> : null}
              <MoveCell
                move={m}
                variation
                active={m.key === activeKey}
                glyph={glyphs[m.key] ?? null}
                pending={!!pending[m.key]}
                noted={!!noted[m.key]}
                chipYs={chipYs}
                onSelectMove={onSelectMove}
                onLongPressMove={onLongPressMove}
              />
            </Fragment>
          );
        })}
      </View>
  );

  // A block sits in its own row under the move it branches from, offset to that
  // move's column: the number gutter is always skipped, and a branch off Black
  // also skips White's half. Spacers rather than a fixed inset, so the offset
  // tracks the columns themselves at any panel width.
  const renderBlock = (block: VariationBlock) => (
    <View style={styles.varRow}>
      <View style={styles.varNumSpacer} />
      {block.black ? <View style={styles.varColSpacer} /> : null}
      <View style={block.black ? styles.varBodyBlack : styles.varBodyWhite}>
        {block.lines.map(renderVariationLine)}
      </View>
    </View>
  );

  return (
    <View style={styles.moveList}>
      <View style={styles.moveListHeader}>
        <View style={styles.moveListTitleRow}>
          <Text style={styles.moveListTitle}>Moves</Text>
          {analyzing ? (
            <>
              <ActivityIndicator size="small" color={C.subtext} style={styles.moveSpinner} />
              <Text style={styles.moveAnalyzing}>Analysing</Text>
            </>
          ) : null}
        </View>
        {/* The way back out of a branch. Without it, returning to the game means
            hunting the list for a mainline move to tap. */}
        {onVariationLine && onExitVariation ? (
          <Pressable
            style={({ pressed }) => [styles.exitVariation, pressed && styles.exitVariationPressed]}
            onPress={onExitVariation}
          >
            <Ionicons name="return-up-back-outline" size={13} color={C.accent} />
            <Text style={styles.exitVariationText}>Main line</Text>
          </Pressable>
        ) : openingLabel ? (
          <Text style={styles.openingName} numberOfLines={1}>
            {openingLabel}
          </Text>
        ) : null}
      </View>
      {/* A moving stripe under the header while the sweep runs. Deliberately
          indeterminate: the depth button already carries the percentage, and
          this only needs to say the glyphs aren't final yet. */}
      {analyzing ? <IndeterminateBar /> : null}
      <ScrollView
        ref={scrollRef}
        style={styles.moveScroll}
        contentContainerStyle={styles.moveScrollContent}
        showsVerticalScrollIndicator
      >
        {rows.map((row, i) => (
          <Fragment key={`${row.number}-${i}`}>
            {/* One full move per row: number, White, Black. Zebra striping
                rather than rules — at this row height a border per line reads
                as a grid, and the eye only needs help tracking across. */}
            <View style={[styles.moveRow, i % 2 === 1 && styles.moveRowAlt]}>
              <Text style={styles.moveRowNum}>{row.number}.</Text>
              {row.white ? (
                <MoveCell
                  move={row.white}
                  active={row.white.key === activeKey}
                  glyph={glyphs[row.white.key] ?? null}
                  pending={!!pending[row.white.key]}
                  noted={!!noted[row.white.key]}
                  chipYs={chipYs}
                  onSelectMove={onSelectMove}
                  onLongPressMove={onLongPressMove}
                />
              ) : (
                // Keeps Black in its own column when a line opens on Black.
                <View style={styles.moveCell} />
              )}
              {row.black ? (
                <MoveCell
                  move={row.black}
                  active={row.black.key === activeKey}
                  glyph={glyphs[row.black.key] ?? null}
                  pending={!!pending[row.black.key]}
                  noted={!!noted[row.black.key]}
                  chipYs={chipYs}
                  onSelectMove={onSelectMove}
                  onLongPressMove={onLongPressMove}
                />
              ) : (
                <View style={styles.moveCell} />
              )}
            </View>
            {(blocksByRow.get(i) ?? []).map((block, b) => (
              <Fragment key={b}>{renderBlock(block)}</Fragment>
            ))}
          </Fragment>
        ))}
        {trailing.map((block, b) => (
          <Fragment key={`t${b}`}>{renderBlock(block)}</Fragment>
        ))}
      </ScrollView>
    </View>
  );
});

/**
 * One move, in a row or in a variation run.
 *
 * The same cell serves both so a move looks and behaves identically wherever it
 * appears — tap to jump, long-press for the menu, glyph and note mark inline.
 * In a row it flexes to fill its column; in a variation it sizes to its text so
 * the run wraps like prose.
 */
function MoveCell({
  move,
  active,
  glyph,
  pending,
  noted,
  variation,
  chipYs,
  onSelectMove,
  onLongPressMove,
}: {
  move: TreeMove;
  active: boolean;
  glyph: MoveGlyph | null;
  pending: boolean;
  noted: boolean;
  variation?: boolean;
  chipYs: { current: Record<string, number> };
  onSelectMove: (path: string[]) => void;
  onLongPressMove: (move: TreeMove) => void;
}) {
  return (
    <Pressable
      // Recorded per move so the list can scroll the current one into view.
      // In a row both moves share the row's y, which is what we want: the row
      // is the thing to bring on screen.
      onLayout={(e) => {
        chipYs.current[move.key] = e.nativeEvent.layout.y;
      }}
      onPress={() => onSelectMove(move.path)}
      // Long-press is where deleting and promoting live; the host decides what
      // is offered, since only IT knows whether this move is the viewer's or
      // the game's.
      onLongPress={() => onLongPressMove(move)}
      delayLongPress={350}
      style={[
        variation ? styles.moveChip : styles.moveCell,
        active && (variation ? styles.moveChipActive : styles.moveCellActive),
      ]}
    >
      <Text
        style={[
          styles.moveSan,
          variation && styles.moveSanVariation,
          active && styles.moveSanActive,
        ]}
        numberOfLines={1}
      >
        {move.san}
        {glyph ? <Text style={{ color: GLYPH_COLOR[glyph] }}>{GLYPH_TEXT[glyph]}</Text> : null}
        {noted ? <Text style={styles.moveNoteMark}>{'●'}</Text> : null}
      </Text>
      {/* Sits where the glyph would go, so a move being analysed reads as
          "verdict pending" rather than "verdict: fine". */}
      {pending ? <MoveDot /> : null}
    </Pressable>
  );
}

// ── CtrlBtn ────────────────────────────────────────────────────────────────

/**
 * A wrapper that only exists when it is needed.
 *
 * On a wide screen it is a View that makes a column; on a phone it renders its
 * children directly, so the layout below is unchanged — no extra node, no extra
 * flex context to reason about. Writing the two layouts as separate JSX would
 * have meant two copies of everything between the board and the playback bar.
 */
function Pane({
  on,
  style,
  children,
}: {
  on: boolean;
  style: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  if (!on) return <>{children}</>;
  return <View style={style}>{children}</View>;
}

function CtrlBtn({
  icon,
  disabled,
  // Sizes are set per-glyph: the barred skip icons carry more ink than a bare
  // triangle, so they're drawn smaller to look the same weight.
  size = 26,
  onPress,
  onPressIn,
  onPressOut,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  disabled?: boolean;
  size?: number;
  onPress?: () => void;
  // The step buttons act on press-in and repeat while held (see startHold).
  onPressIn?: () => void;
  onPressOut?: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.ctrlBtn,
        pressed && !disabled && styles.ctrlBtnPressed,
        disabled && styles.ctrlBtnDisabled,
      ]}
      disabled={disabled}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
    >
      <Ionicons name={icon} size={size} color={disabled ? C.border : C.text} />
    </Pressable>
  );
}

// ── styles ─────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  // Deliberately slight: these rows exist to say whose game this is, and every
  // pixel they take is a pixel off the board.
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  playerAvatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarWhite: { backgroundColor: '#F2F2F7', borderColor: '#8E8E93' },
  avatarBlack: { backgroundColor: '#1C1C1E', borderColor: '#8E8E93' },
  playerName: { fontFamily: F.bold, fontSize: 13, color: C.text, flexShrink: 1 },

  // Sized to its contents (two player rows + the square board) rather than
  // flex:1 — claiming the leftover space here is what left the move list with
  // only whatever fixed height it was given.
  boardSection: {
    justifyContent: 'center',
  },
  // ...except when there's no move list to absorb the slack, in which case the
  // board should still sit centred rather than clinging to the top.
  boardSectionGrow: { flex: 1 },

  // ── wide layout ──────────────────────────────────────────────────────────
  // Board on the left, details on the right, playback bar full width beneath
  // both. Only mounted above WIDE_MIN_WIDTH; a phone never sees these.
  wideRow: { flex: 1, flexDirection: 'row', gap: 12, paddingHorizontal: 8 },
  wideLeft: { justifyContent: 'center' },
  // minWidth stops the panels collapsing to nothing if the board column is
  // wide; flex lets them take whatever is left over.
  wideRight: { flex: 1, minWidth: 240 },
  boardRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    alignSelf: 'center',
  },
  // Height is set inline to the incoming board size — see the render site.
  boardLoading: { alignItems: 'center', justifyContent: 'center' },
  glyphBadge: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    // A rim so the badge reads against both light and dark squares.
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.25)',
  },
  glyphBadgeText: { fontFamily: F.bold, color: '#FFFFFF' },
  evalBar: {
    width: EVAL_BAR_WIDTH,
    marginRight: EVAL_BAR_GAP,
    overflow: 'hidden',
    backgroundColor: C.border,
  },
  evalBarBlack: { backgroundColor: '#1E1E1E' },
  evalBarWhite: { backgroundColor: '#EFEFEF' },
  // The "equal" line at 50% — the only gauge mark left. Uses the board's
  // dark-square brown so it reads as part of the board rather than a grey rule.
  evalTickMid: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: EVAL_TICK_MID_H,
    backgroundColor: LICHESS_BROWN.black,
  },

  // ── move list ──────────────────────────────────────────────────────────────
  moveList: {
    // Grows into the leftover column space, and is the FIRST thing to give it
    // back when there is not enough — minHeight: 0 is what lets it actually
    // shrink inside a flex column rather than forcing an overflow.
    flex: 1,
    flexShrink: 1,
    minHeight: MOVE_LIST_MIN_HEIGHT,
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  moveListHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    // Even above and below, so the title sits centred in its own strip rather
    // than crowding the moves underneath it.
    paddingTop: 4,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  moveListTitleRow: { flexDirection: 'row', alignItems: 'center' },
  // Scaled down — the stock "small" indicator dwarfs a 12px label.
  // Scaled rather than sized: ActivityIndicator only takes "small"/"large", and
  // "small" still reads as bigger than the 13px title it sits beside.
  moveSpinner: { marginLeft: 6, transform: [{ scale: 0.55 }] },
  // Sits right after the spinner, which is scaled down and so leaves a gap.
  moveAnalyzing: { fontFamily: F.semiBold, fontSize: 11, color: C.subtext, marginLeft: -2 },

  indeterminate: {
    height: 2,
    overflow: 'hidden',
    backgroundColor: C.border,
  },
  indeterminateFill: { height: 2, backgroundColor: C.accent, borderRadius: 1 },
  engineEmpty: { flex: 1, fontFamily: F.semiBold, fontSize: 12, color: C.placeholder },
  enginePvSkeleton: { flex: 1, marginLeft: 10, justifyContent: 'center' },
  moveListTitle: {
    fontFamily: F.semiBold,
    fontSize: 12,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  moveEval: { fontFamily: F.bold, fontSize: 14, color: C.text },
  // Opening name sits opposite the "Moves" label; shrinks/ellipsizes rather than
  // pushing the label around on long names.
  openingName: {
    flexShrink: 1,
    marginLeft: 12,
    fontFamily: F.semiBold,
    fontSize: 12,
    color: C.subtext,
  },
  moveScroll: { flex: 1 },
  // A COLUMN of lines now, not one wrapping run: each line wraps within itself
  // so a variation stays visually its own block rather than flowing into the
  // mainline's text.
  // No horizontal padding here: the move rows carry their own, so their zebra
  // banding runs edge to edge instead of floating in an 8px gutter. Variation
  // runs re-add it below.
  moveScrollContent: {
    // Clears the header's divider so the first row of moves isn't sitting on it.
    paddingTop: 4,
    paddingBottom: 6,
  },
  moveLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  // Mirrors moveRow's own geometry so the spacers below land exactly on the
  // column edges rather than approximately.
  varRow: { flexDirection: 'row', paddingHorizontal: 8 },
  varNumSpacer: { width: 34 },
  varColSpacer: { flex: 1 },
  // A branch off White may use both halves; one off Black gets Black's, so it
  // stays under the move it is an alternative to.
  varBodyWhite: { flex: 2 },
  varBodyBlack: { flex: 1 },
  // The collapsed strip between board and playback bar. Reads as a seam rather
  // than a button: it is a disclosure, not an action.
  panelToggle: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: C.card,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
  },
  panelTogglePressed: { backgroundColor: C.border },
  panelToggleText: { fontFamily: F.semiBold, fontSize: 12, color: C.subtext, flexShrink: 1 },
  // A rule down the left edge reads as "this hangs off the move above" far more
  // clearly than indentation alone, especially once two variations sit adjacent.
  moveLineVariation: {
    borderLeftWidth: 2,
    borderLeftColor: C.border,
    marginLeft: 2,
    marginVertical: 2,
    paddingVertical: 1,
  },
  // ── move rows ────────────────────────────────────────────────────────────
  // One full move per row — number, White, Black — the way a scoresheet reads.
  moveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    minHeight: 30,
  },
  // Zebra rather than rules: at this row height a border on every line reads as
  // a grid, and the eye only needs help tracking across a row.
  moveRowAlt: { backgroundColor: C.sheet },
  moveRowNum: {
    width: 34,
    paddingRight: 8,
    textAlign: 'right',
    fontFamily: F.semiBold,
    fontSize: 12.5,
    color: C.placeholder,
  },
  // Equal halves, so White and Black line up down the list however long the
  // SAN is — the column edge is what makes a scoresheet scannable.
  moveCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 7,
    borderRadius: 6,
  },
  moveCellActive: { backgroundColor: C.accentMuted },
  moveNumVariation: { fontSize: 11, color: C.placeholder },
  moveSanVariation: { fontSize: 13, color: C.subtext },
  // A dot in the glyph's position — same footprint, so the chip doesn't resize
  // when the verdict finally lands.
  // Sits where the glyph goes, at roughly the glyph's footprint, so a chip does
  // not resize when its verdict finally lands.
  moveDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginLeft: 3,
    alignSelf: 'center',
    backgroundColor: C.subtext,
  },
  exitVariation: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: C.accentMuted,
  },
  exitVariationPressed: { opacity: 0.7 },
  exitVariationText: { fontFamily: F.bold, fontSize: 11, color: C.accent },

  // ── long-press move menu ───────────────────────────────────────────────────
  // Same bottom-sheet shape as the board settings, kept local rather than
  // shared: this one is about a single move, not a screen-wide preference.
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 28,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    marginBottom: 12,
  },
  sheetTitle: {
    fontFamily: F.bold,
    fontSize: 13,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  // For a title that CONTAINS a move. Case is meaningful in chess notation —
  // "Bc4" is a bishop, "bc4" a pawn capture — so folding it to "BC4" is wrong
  // rather than merely loud. Bigger too, since the move is the subject here and
  // not a section label.
  sheetTitleMove: { textTransform: 'none', fontSize: 15, color: C.text, letterSpacing: 0 },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  settingRowPressed: { backgroundColor: C.card },
  settingRowLast: { borderBottomWidth: 0 },
  settingLabel: { flex: 1, fontFamily: F.semiBold, fontSize: 15, color: C.text },
  moveNum: {
    fontFamily: F.semiBold,
    fontSize: 14,
    color: C.subtext,
    marginLeft: 6,
    marginRight: 2,
  },
  moveChip: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 5,
  },
  // Neutral gray selection pill — deliberately NOT the orange accent, so the
  // "selected move" never reads as a move-quality annotation (those own the
  // orange/yellow/red glyph colors). Text stays its normal light color.
  moveChipActive: { backgroundColor: C.handle },
  moveSan: { fontFamily: F.semiBold, fontSize: 15, color: C.text },
  moveSanActive: { color: C.text },

  // ── engine lines panel ──────────────────────────────────────────────────────
  // The border/background sit on the container so extra lines don't each draw
  // their own divider.
  engineLines: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    backgroundColor: C.bg,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  engineLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 1,
  },
  engineEval: {
    fontFamily: F.bold,
    fontSize: 13,
    // Colour is set per line to match that line's arrow.
    color: C.text,
    backgroundColor: C.card,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    overflow: 'hidden',
    // Fixed width so scores of different lengths ("+0.4", "-12.5", "#") keep
    // their chips the same size and the lines beside them start at one x.
    minWidth: 52,
    textAlign: 'center',
  },
  enginePv: { flex: 1, fontFamily: F.semiBold, fontSize: 13, color: C.subtext },
  // Alternatives are dimmer, mirroring the arrows' ranking on the board.
  enginePvAlt: { color: C.placeholder, fontSize: 12 },

  controls: {
    // Never yields: if the column is over budget, the move list gives ground,
    // not the one bar you always need.
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
    paddingHorizontal: 6,
    gap: 4,
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  controlsTransport: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  // Pill rather than another 44px round button: it sits beside the transport
  // family without reading as a fifth step control.
  depthBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    backgroundColor: C.sheet,
    borderWidth: 1,
    borderColor: C.border,
  },
  depthBtnPressed: { backgroundColor: C.border },
  // Square rather than the depth pill's wider shape — it holds an icon, not a
  // number, and shouldn't read as a second badge.
  notesBtn: { paddingHorizontal: 8 },
  // Icon-only pills. Narrower than the depth badge beside them, so four
  // controls still fit next to the 44pt transport on a 360dp phone.
  barBtn: { paddingHorizontal: 7 },
  notesBtnDisabled: { opacity: 0.35 },
  notesCount: { fontFamily: F.bold, fontSize: 11, color: C.subtext },

  noteInput: {
    minHeight: 110,
    marginTop: 8,
    backgroundColor: C.inputBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    padding: 12,
    color: C.text,
    fontFamily: F.regular,
    fontSize: 14,
  },
  noteActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  noteCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
  },
  noteCancelText: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext },
  noteSaveBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: C.accent,
  },
  noteSaveText: { fontFamily: F.bold, fontSize: 14, color: '#1C1C1E' },
  allNotesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.border,
  },
  allNotesText: { fontFamily: F.semiBold, fontSize: 14, color: C.accent },

  // ── all-notes drawer ───────────────────────────────────────────────────────
  // Anchored right and short of the full width, so the board stays visible
  // behind it and the drawer reads as sitting ON the screen rather than
  // replacing it.
  drawerRoot: { flex: 1, flexDirection: 'row', justifyContent: 'flex-end' },
  drawer: {
    width: '86%',
    maxWidth: 420,
    flex: 1,
    backgroundColor: C.sheet,
    borderTopLeftRadius: 16,
    borderBottomLeftRadius: 16,
    paddingTop: 44,
    paddingHorizontal: 14,
  },
  drawerHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 10 },
  drawerTitle: { fontFamily: F.bold, fontSize: 20, color: C.text },
  drawerCount: {
    fontFamily: F.bold,
    fontSize: 12,
    color: C.accent,
    backgroundColor: C.accentMuted,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 9,
    overflow: 'hidden',
  },
  drawerScroll: { flex: 1 },
  drawerContent: { paddingBottom: 32, gap: 10 },
  drawerEmpty: {
    fontFamily: F.regular,
    fontSize: 13,
    color: C.placeholder,
    lineHeight: 19,
    paddingTop: 24,
    textAlign: 'center',
  },
  // Warm-tinted card with a heavier left edge — a sticky note, set off from
  // the page rather than a literal yellow square pasted onto it.
  noteCard: {
    backgroundColor: '#FFF4E3',
    borderRadius: 10,
    borderLeftWidth: 3,
    borderLeftColor: C.accent,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  noteCardPressed: { opacity: 0.75 },
  noteCardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  noteCardMove: { fontFamily: F.bold, fontSize: 14, color: C.text },
  noteCardTag: {
    fontFamily: F.semiBold,
    fontSize: 10,
    color: C.subtext,
    backgroundColor: C.card,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    overflow: 'hidden',
  },
  noteCardText: { fontFamily: F.regular, fontSize: 13.5, color: C.text, lineHeight: 19 },
  // A tick above the move's baseline, so an annotated move can be spotted
  // without opening anything.
  moveNoteMark: { fontSize: 9, color: C.accent },
  // Un-analysed reads as an empty slot rather than a filled control, so the
  // difference between "depth 14" and "nothing here yet" is visible at a glance.
  depthBtnUnanalyzed: { backgroundColor: 'transparent' },
  depthBtnText: { fontFamily: F.bold, fontSize: 13, color: C.text },
  depthBtnTextOff: { color: C.placeholder },

  depthBackdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  depthPopover: {
    position: 'absolute',
    right: 6,
    // Clears the playback board (44px control + its padding) so the popover sits
    // directly above the button that opened it.
    bottom: 54,
    minWidth: 190,
    padding: 12,
    gap: 10,
    borderRadius: 12,
    backgroundColor: C.sheet,
    borderWidth: 1,
    borderColor: C.border,
    // Android needs elevation for this to sit above the controls' own surface.
    elevation: 8,
  },
  depthPopoverStatus: { fontFamily: F.semiBold, fontSize: 12, color: C.subtext },
  depthFoot: {
    fontFamily: F.regular,
    fontSize: 11.5,
    color: C.placeholder,
    lineHeight: 16,
    marginTop: 2,
  },
  analyzeBtn: {
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: C.accent,
  },
  analyzeBtnPressed: { opacity: 0.85 },
  analyzeBtnDisabled: { opacity: 0.4 },
  analyzeBtnText: { fontFamily: F.bold, fontSize: 14, color: '#1C1C1E' },
  depthDoneRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 34 },
  depthDoneText: { fontFamily: F.semiBold, fontSize: 13, color: C.accent },
  // 44 is the smallest comfortable touch target, so the bar shrinks by cutting
  // the surrounding padding rather than going below it.
  ctrlBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  ctrlBtnPressed: { backgroundColor: C.border },
  ctrlBtnDisabled: { opacity: 0.3 },

  // ── PGN editor ───────────────────────────────────────────────────────────
  editorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingTop: 8,
  },
  editorBackBtn: {
    width: 72,
    flexDirection: 'row',
    alignItems: 'center',
  },
  editorBackBtnText: { fontFamily: F.semiBold, fontSize: 15, color: C.text },
  editorTitle: { fontFamily: F.bold, fontSize: 18, color: C.text },
  editorInput: {
    flex: 1,
    margin: 16,
    backgroundColor: C.inputBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    color: C.text,
    fontFamily: F.regular,
    fontSize: 14,
  },
  fenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 16,
  },
  fenInput: {
    flex: 1,
    backgroundColor: C.inputBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: C.text,
    fontFamily: F.regular,
    fontSize: 13,
  },
  fenBtn: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  fenBtnText: { fontFamily: F.bold, fontSize: 14, color: C.text },
  editorErrorText: {
    fontFamily: F.semiBold,
    fontSize: 13,
    color: C.danger,
    marginHorizontal: 16,
    marginTop: -8,
    marginBottom: 8,
  },
  editorBlankBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingVertical: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.study,
    backgroundColor: C.studyMuted,
  },
  editorBlankBtnPressed: { opacity: 0.7 },
  editorBlankBtnText: { fontFamily: F.bold, fontSize: 15, color: C.study },
  editorActions: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  editorFileBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  editorFileBtnText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 15 },
  editorSetBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    backgroundColor: C.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorSetBtnDisabled: { opacity: 0.4 },
  editorSetBtnText: { fontFamily: F.bold, color: '#1C1C1E', fontSize: 15 },
});
