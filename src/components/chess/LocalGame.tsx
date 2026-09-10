import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, useNavigation } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChessboardRef, Move, MoveResult } from 'react-native-chessboard';
import GameBoard from './GameBoard';
import { Share } from 'react-native';
import { saveLocalGame } from '@/api/games';
import { watchUrl } from '@/config/env';
import { useLocalBroadcast } from '@/socket/useLocalBroadcast';
import { playInvalidSound, playMoveSound } from '@/audio/sounds';
import { C, F } from '@/theme';

const toUci = (m: Move) => m.from + m.to + (m.promotion ?? '');

type Turn = 'w' | 'b';
type PgnResult = '1-0' | '0-1' | '1/2-1/2';

export type LocalGameProps = {
  minutes: number;
  increment: number;
  // Position to start from. Undefined means the standard start. Set from the
  // custom-game sheet, either typed as a FEN or taken from a pasted PGN.
  startFen?: string;
};

function timeLabel(minutes: number, increment: number) {
  if (minutes === 0) return `No time limit${increment > 0 ? ` · ${increment}s inc` : ''}`;
  return `${minutes} min${increment > 0 ? ` · ${increment}s inc` : ''}`;
}

export default function LocalGame({
  minutes,
  increment: incrementSeconds,
  startFen,
}: LocalGameProps) {
  const infinite = minutes === 0;
  const initialSeconds = infinite ? Infinity : minutes * 60;
  // Whose move it is at the start. A custom position can begin with Black to
  // play, and the clock has to run for the right side from move one.
  const startTurn: Turn = startFen?.split(' ')[1] === 'b' ? 'b' : 'w';

  const navigation = useNavigation();
  const boardRef = useRef<ChessboardRef>(null);
  const fenRef = useRef<string | undefined>(undefined);

  // Live broadcast of this local game to the public web spectator site.
  const broadcast = useLocalBroadcast();
  // Local seconds → ms for the server/spectators (0 = untimed).
  const toMs = (secs: number) => (infinite ? 0 : Math.max(0, Math.round(secs * 1000)));

  // ── Setup phase ──────────────────────────────────────────────────────────
  const [setupDone, setSetupDone] = useState(false);
  const [whiteName, setWhiteName] = useState('');
  const [blackName, setBlackName] = useState('');
  const [swapped, setSwapped] = useState(false);
  const [whiteNameError, setWhiteNameError] = useState('');
  const [blackNameError, setBlackNameError] = useState('');

  // ── Game state ───────────────────────────────────────────────────────────
  const [orientation, setOrientation] = useState<{
    flipped: boolean;
    fen: string | undefined;
    gen: number;
  }>({ flipped: false, fen: startFen, gen: 0 });

  // whiteTime/blackTime are the COMMITTED base times in seconds — they change
  // only at move boundaries (the mover's elapsed time is deducted and its
  // increment added) and on reset, never once per tick. The side to move counts
  // down against wall-clock time from `syncedAt`; the displayed value is derived
  // below. See the countdown effect for why this is measured, not decremented.
  const [whiteTime, setWhiteTime] = useState(initialSeconds);
  const [blackTime, setBlackTime] = useState(initialSeconds);
  const [turn, setTurn] = useState<Turn>(startTurn);
  const [gameOver, setGameOver] = useState<string | null>(null);
  const [result, setResult] = useState<PgnResult | null>(null);
  const [finishReason, setFinishReason] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [history, setHistory] = useState<ReadonlyArray<Move>>([]);

  // Wall-clock instant the side-to-move's countdown last (re)started: game
  // start, and every move. Elapsed time is MEASURED against it rather than
  // counted in ticks. `tick` just forces a re-render a few times a second so the
  // derived display below re-computes; it carries no time itself.
  const syncedAt = useRef(Date.now());
  const [, setTick] = useState(0);

  // ── Back button warning ──────────────────────────────────────────────────
  useEffect(() => {
    if (!started || gameOver) return;
    const unsubscribe = navigation.addListener('beforeRemove', (e: any) => {
      e.preventDefault();
      Alert.alert(
        'Abandon game?',
        'This game will not be saved.',
        [
          { text: 'Stay', style: 'cancel' },
          {
            text: 'Leave',
            style: 'destructive',
            onPress: () => {
              // Pull the abandoned game from the public live list (delete it —
              // an unfinished game isn't saved, matching the warning above).
              broadcast.abandon();
              navigation.dispatch(e.data.action);
            },
          },
        ]
      );
    });
    return unsubscribe;
  }, [navigation, started, gameOver]);

  // ── Clock countdown ──────────────────────────────────────────────────────
  // Time is MEASURED, not counted. Subtracting a second per interval tick
  // assumes every tick lands exactly a second apart, which setInterval does not
  // promise — a backgrounded app (or a busy JS thread) has its timers throttled
  // and coalesced, so each missed tick would silently leave a second ON the
  // clock and the error would only grow. The online game screen counts the same
  // way for the same reason; a pass-and-play clock must not diverge from it.
  //
  // So `syncedAt` is reset whenever the active side changes (a move) or the
  // clock (re)starts, and the interval only nudges a re-render — the actual
  // remaining time is `base - (now - syncedAt)`, computed in `displayWhite` /
  // `displayBlack` below.
  useEffect(() => {
    syncedAt.current = Date.now();
  }, [turn, started]);

  useEffect(() => {
    if (!started || gameOver || infinite) return;
    const id = setInterval(() => setTick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [started, gameOver, infinite]);

  // Measured remaining time for each side (seconds). Only the side to move is
  // ticking down; the idle side holds its committed base.
  const elapsedSec =
    started && !gameOver && !infinite ? (Date.now() - syncedAt.current) / 1000 : 0;
  const displayWhite = Math.max(0, turn === 'w' ? whiteTime - elapsedSec : whiteTime);
  const displayBlack = Math.max(0, turn === 'b' ? blackTime - elapsedSec : blackTime);

  // Flag a timeout once the side to move's measured clock hits zero. This runs
  // as an effect (not in render) because it commits game-over state; it fires
  // exactly once because `gameOver` then gates the interval and this guard.
  useEffect(() => {
    if (!started || gameOver || infinite) return;
    if (turn === 'w' && displayWhite <= 0) {
      setWhiteTime(0);
      setResult('0-1');
      setGameOver('Black wins on time');
      setFinishReason('timeout');
    } else if (turn === 'b' && displayBlack <= 0) {
      setBlackTime(0);
      setResult('1-0');
      setGameOver('White wins on time');
      setFinishReason('timeout');
    }
  }, [started, gameOver, infinite, turn, displayWhite, displayBlack]);

  function handleMove(r: MoveResult) {
    const mover = r.move.color;
    // Capture sound if a piece was taken (incl. en passant), else move sound.
    playMoveSound(!!r.move.captured);
    fenRef.current = r.state.fen;
    setHistory((prev) => [...prev, r.move]);

    // Commit the mover's clock at the move boundary: deduct the time actually
    // elapsed since its countdown started (measured, not tick-counted) and add
    // the increment. Untimed games keep Infinity. Compute this BEFORE resetting
    // `syncedAt` (the broadcast branch below reuses the committed value), then
    // reset so the opponent's countdown is measured from now — and so a move
    // that ends the game doesn't leave a stale start instant lying around.
    const spent = infinite ? 0 : Math.max(0, (Date.now() - syncedAt.current) / 1000);
    const moverCommitted = infinite
      ? Infinity
      : Math.max(0, (mover === 'w' ? whiteTime : blackTime) - spent + incrementSeconds);
    if (!infinite) {
      if (mover === 'w') setWhiteTime(moverCommitted);
      else setBlackTime(moverCommitted);
    }
    syncedAt.current = Date.now();

    if (r.state.isCheckmate) {
      setResult(mover === 'w' ? '1-0' : '0-1');
      setGameOver(`${mover === 'w' ? 'White' : 'Black'} wins by checkmate`);
      setFinishReason('checkmate');
    } else if (r.state.isStalemate) {
      setResult('1/2-1/2');
      setGameOver('Draw by stalemate');
      setFinishReason('stalemate');
    } else if (r.state.isThreefoldRepetition) {
      setResult('1/2-1/2');
      setGameOver('Draw by repetition');
      setFinishReason('draw');
    } else if (r.state.isInsufficientMaterial) {
      setResult('1/2-1/2');
      setGameOver('Draw by insufficient material');
      setFinishReason('draw');
    } else if (r.state.isDraw) {
      setResult('1/2-1/2');
      setGameOver('Draw');
      setFinishReason('draw');
    } else {
      setTurn(mover === 'w' ? 'b' : 'w');
      // Stream this (non-terminal) move to any live web spectators using the
      // same measured commit applied to state above (which hasn't flushed yet
      // in this synchronous handler): the mover's clock is `moverCommitted`, the
      // idle side unchanged. A terminal move is streamed via the game-over
      // effect's broadcast end instead.
      const w = mover === 'w' ? moverCommitted : whiteTime;
      const b = mover === 'b' ? moverCommitted : blackTime;
      broadcast.sendMove({
        fen: r.state.fen,
        move: toUci(r.move),
        moves: [...history, r.move].map(toUci),
        whiteTimeMs: toMs(w),
        blackTimeMs: toMs(b),
      });
    }
  }

  // When the game ends (any reason), finalize the live broadcast: this persists
  // the finished game server-side and drops it from the live list. Runs once,
  // only if this game was actually being broadcast.
  useEffect(() => {
    if (!gameOver || !result) return;
    if (!broadcast.hasBroadcast()) return;
    broadcast.end({
      fen: fenRef.current,
      moves: (history as Move[]).map(toUci),
      result,
      finishReason: finishReason ?? undefined,
      whiteTimeMs: toMs(whiteTime),
      blackTimeMs: toMs(blackTime),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameOver, result]);

  // Only meaningful once a broadcast exists — broadcast.start() is refused
  // server-side when the owner hasn't opted into live spectating, so this being
  // non-null is itself the confirmation that the game is watchable.
  async function handleShare() {
    const gameId = broadcast.broadcastGameId();
    if (!gameId) return;
    const url = watchUrl(gameId);
    try {
      await Share.share({
        message: `Watch this game live on We Chess: ${url}`,
        url,
      });
    } catch {
      // Sheet dismissed, or nothing to share to.
    }
  }

  function handleFlip() {
    setOrientation((o) => ({
      flipped: !o.flipped,
      fen: fenRef.current,
      gen: o.gen + 1,
    }));
  }

  async function handleSaveAndClose(): Promise<void> {
    if (history.length === 0) {
      router.back();
      return;
    }
    // A broadcast game is already persisted server-side (finalized on end), so
    // the REST save-local below would only duplicate it — just close.
    if (broadcast.hasBroadcast()) {
      router.back();
      return;
    }
    const uciMoves = (history as Move[]).map(
      (m) => m.from + m.to + (m.promotion ?? '')
    );
    try {
      await saveLocalGame({
        whiteName: whiteName.trim(),
        blackName: blackName.trim(),
        initialTimeMs: infinite ? 0 : minutes * 60 * 1000,
        incrementMs: incrementSeconds * 1000,
        moves: uciMoves,
        startFen,
        result: result ?? undefined,
        finishReason: finishReason ?? undefined,
        playedAt: new Date().toISOString(),
      });
    } catch {
      // Save failed (server unreachable?) — swallow so we still navigate back.
      // The user isn't left stuck on the game-over screen.
    }
    router.back();
  }

  /**
   * Stop the clock of whoever is on move, keeping the time they actually spent.
   *
   * The displayed clock is `committed base − time since the countdown started`,
   * and that subtraction is switched off once the game is over. So ending a game
   * WITHOUT committing made the mover's clock jump back UP to whatever it read
   * at their opponent's last move: resign after two minutes' thought and the
   * game-over screen showed those two minutes returned. It also saved the wrong
   * clocks with the game.
   *
   * No increment: an increment is payment for making a move, and no move was
   * made here.
   */
  function commitElapsed() {
    if (infinite || !started || gameOver) return;
    const spent = Math.max(0, (Date.now() - syncedAt.current) / 1000);
    if (turn === 'w') setWhiteTime((t) => Math.max(0, t - spent));
    else setBlackTime((t) => Math.max(0, t - spent));
    syncedAt.current = Date.now();
  }

  function handleFinish(outcome: 'white-resigns' | 'black-resigns' | 'draw') {
    commitElapsed();
    if (outcome === 'white-resigns') {
      setResult('0-1');
      setGameOver(`${blackName || 'Black'} wins by resignation`);
      setFinishReason('resign');
    } else if (outcome === 'black-resigns') {
      setResult('1-0');
      setGameOver(`${whiteName || 'White'} wins by resignation`);
      setFinishReason('resign');
    } else {
      setResult('1/2-1/2');
      setGameOver('Draw by agreement');
      setFinishReason('draw');
    }
  }

  function handleNewGame() {
    // Clear the finished broadcast so the next game starts a fresh live stream.
    broadcast.reset();
    fenRef.current = undefined;
    setWhiteTime(initialSeconds);
    setBlackTime(initialSeconds);
    // Back to the custom position, not the standard one — a "new game" from a
    // set-up board means the same board again.
    setTurn(startTurn);
    setOrientation((o) => ({ flipped: false, fen: startFen, gen: o.gen + 1 }));
    setGameOver(null);
    setResult(null);
    setFinishReason(null);
    setStarted(false);
    setHistory([]);
    setSetupDone(false);
    setSwapped(false);
  }

  function handleSwap() {
    const tmp = whiteName;
    setWhiteName(blackName);
    setBlackName(tmp);
    setSwapped((s) => !s);
  }

  function handleBeginGame() {
    const wErr = whiteName.trim() === '' ? 'Name is required.' : '';
    const bErr = blackName.trim() === '' ? 'Name is required.' : '';
    setWhiteNameError(wErr);
    setBlackNameError(bErr);
    if (wErr || bErr) return;

    setOrientation((o) => ({ flipped: swapped, fen: undefined, gen: o.gen + 1 }));
    setSetupDone(true);
  }

  // ── Setup screen ─────────────────────────────────────────────────────────
  if (!setupDone) {
    return (
      // Top is already handled by the Stack header ("Local Game"); bottom
      // needs it explicitly so "Continue" clears Android's 3-button nav bar
      // instead of sitting flush against (or behind) it under edge-to-edge.
      <SafeAreaView style={s.flex1} edges={['bottom']}>
      <KeyboardAvoidingView
        style={s.flex1}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={s.setupScroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={s.setupTitle}>New Game</Text>
          <Text style={s.setupSubtitle}>{timeLabel(minutes, incrementSeconds)}</Text>

          {/* White player card */}
          <View style={s.playerCard}>
            <View style={s.playerHeader}>
              <View style={[s.dot, s.dotWhite]} />
              <Text style={s.playerLabel}>White</Text>
            </View>
            <TextInput
              style={[s.nameInput, whiteNameError ? s.nameInputError : null]}
              placeholder="Player name"
              placeholderTextColor={C.placeholder}
              value={whiteName}
              onChangeText={(v) => { setWhiteName(v); if (v.trim()) setWhiteNameError(''); }}
              returnKeyType="next"
              autoCapitalize="words"
            />
            {whiteNameError ? <Text style={s.fieldError}>{whiteNameError}</Text> : null}
          </View>

          {/* Swap sides button */}
          <Pressable style={s.swapBtn} onPress={handleSwap}>
            <Ionicons name="swap-vertical" size={20} color={C.accent} />
            <Text style={s.swapBtnText}>Swap sides</Text>
          </Pressable>

          {/* Black player card */}
          <View style={s.playerCard}>
            <View style={s.playerHeader}>
              <View style={[s.dot, s.dotBlack]} />
              <Text style={s.playerLabel}>Black</Text>
            </View>
            <TextInput
              style={[s.nameInput, blackNameError ? s.nameInputError : null]}
              placeholder="Player name"
              placeholderTextColor={C.placeholder}
              value={blackName}
              onChangeText={(v) => { setBlackName(v); if (v.trim()) setBlackNameError(''); }}
              returnKeyType="done"
              autoCapitalize="words"
            />
            {blackNameError ? <Text style={s.fieldError}>{blackNameError}</Text> : null}
          </View>

          <Pressable style={s.continueBtn} onPress={handleBeginGame}>
            <Text style={s.continueBtnText}>Continue</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ── Game screen ──────────────────────────────────────────────────────────
  return (
    <GameBoard
      ref={boardRef}
      boardKey={orientation.gen}
      fen={orientation.fen}
      flipped={orientation.flipped}
      gestureEnabled={started && !gameOver}
      clocks={{ white: displayWhite, black: displayBlack }}
      activeClock={started && !gameOver ? turn : null}
      onMove={handleMove}
      onIllegalMove={() => playInvalidSound()}
      history={history}
      onFlip={handleFlip}
      live={broadcast.broadcasting}
      onShare={broadcast.broadcasting ? handleShare : undefined}
      onFinish={handleFinish}
      onSaveAndClose={handleSaveAndClose}
      whitePlayerName={whiteName || 'White'}
      blackPlayerName={blackName || 'Black'}
      startOverlay={
        !started && !gameOver
          ? {
              title: 'Ready to play',
              subtitle: infinite
                ? 'No time limit'
                : `${minutes} min${incrementSeconds > 0 ? ` | ${incrementSeconds}s` : ''} per side`,
            }
          : null
      }
      onStart={() => {
        // Anchor the clock to the instant play begins — the player may have sat
        // on the "Ready to play" overlay for a while, and the countdown must
        // start from zero elapsed, not from mount time. (The turn/started effect
        // re-sets this to the same instant on the next render; setting it here
        // avoids one stale frame in between.)
        syncedAt.current = Date.now();
        setStarted(true);
        // Register + stream this game live to the web spectator site. Names are
        // required at setup, so they're always present here. Best-effort — a
        // broadcast failure never blocks local play.
        broadcast.start({
          whiteName: whiteName.trim() || 'White',
          blackName: blackName.trim() || 'Black',
          initialTimeMs: infinite ? 0 : minutes * 60 * 1000,
          incrementMs: incrementSeconds * 1000,
          startFen,
        });
      }}
      gameOverMessage={gameOver}
      onNewGame={handleNewGame}
    />
  );
}


const s = StyleSheet.create({
  flex1: { flex: 1, backgroundColor: C.bg },

  setupScroll: {
    padding: 24,
    paddingTop: 12,
    gap: 14,
  },

  setupTitle: {
    fontFamily: F.bold,
    fontSize: 26,
    color: C.text,
  },
  setupSubtitle: {
    fontFamily: F.semiBold,
    fontSize: 14,
    color: C.subtext,
    marginBottom: 4,
  },

  playerCard: {
    backgroundColor: C.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 16,
    gap: 10,
  },
  playerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 13,
    height: 13,
    borderRadius: 7,
  },
  dotWhite: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#8E8E93',
  },
  dotBlack: {
    backgroundColor: '#1C1C1E',
    borderWidth: 1,
    borderColor: '#8E8E93',
  },
  playerLabel: {
    fontFamily: F.semiBold,
    fontSize: 11,
    color: C.subtext,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  nameInput: {
    fontFamily: F.semiBold,
    fontSize: 16,
    color: C.text,
    backgroundColor: C.inputBg,
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: C.border,
  },
  nameInputError: {
    borderColor: C.danger,
  },
  fieldError: {
    fontFamily: F.semiBold,
    fontSize: 12,
    color: C.danger,
  },

  swapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 2,
  },
  swapBtnText: {
    fontFamily: F.semiBold,
    fontSize: 14,
    color: C.accent,
  },

  continueBtn: {
    backgroundColor: C.accent,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 6,
  },
  continueBtnText: {
    fontFamily: F.bold,
    fontSize: 16,
    color: '#1C1C1E',
  },
});
