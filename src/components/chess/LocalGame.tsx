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
import { ChessboardRef, Move, MoveResult } from 'react-native-chessboard';
import ChessBoard from './ChessBoard';
import { C, F } from '@/theme';

type Turn = 'w' | 'b';

export type LocalGameProps = {
  minutes: number;
  increment: number;
};

function timeLabel(minutes: number, increment: number) {
  if (minutes === 0) return `No time limit${increment > 0 ? ` · ${increment}s inc` : ''}`;
  return `${minutes} min${increment > 0 ? ` · ${increment}s inc` : ''}`;
}

export default function LocalGame({ minutes, increment: incrementSeconds }: LocalGameProps) {
  const infinite = minutes === 0;
  const initialSeconds = infinite ? Infinity : minutes * 60;

  const navigation = useNavigation();
  const boardRef = useRef<ChessboardRef>(null);
  const fenRef = useRef<string | undefined>(undefined);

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
  }>({ flipped: false, fen: undefined, gen: 0 });

  const [whiteTime, setWhiteTime] = useState(initialSeconds);
  const [blackTime, setBlackTime] = useState(initialSeconds);
  const [turn, setTurn] = useState<Turn>('w');
  const [gameOver, setGameOver] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [history, setHistory] = useState<ReadonlyArray<Move>>([]);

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
          { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
        ]
      );
    });
    return unsubscribe;
  }, [navigation, started, gameOver]);

  // ── Clock countdown ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!started || gameOver || infinite) return;
    const id = setInterval(() => {
      if (turn === 'w') {
        setWhiteTime((t) => {
          const next = t - 1;
          if (next <= 0) { setGameOver('Black wins on time'); return 0; }
          return next;
        });
      } else {
        setBlackTime((t) => {
          const next = t - 1;
          if (next <= 0) { setGameOver('White wins on time'); return 0; }
          return next;
        });
      }
    }, 1000);
    return () => clearInterval(id);
  }, [turn, gameOver, started, infinite]);

  function handleMove(result: MoveResult) {
    const mover = result.move.color;
    fenRef.current = result.state.fen;
    setHistory((prev) => [...prev, result.move]);

    if (incrementSeconds > 0) {
      if (mover === 'w') setWhiteTime((t) => t + incrementSeconds);
      else setBlackTime((t) => t + incrementSeconds);
    }

    if (result.state.isCheckmate) {
      setGameOver(`${mover === 'w' ? 'White' : 'Black'} wins by checkmate`);
    } else if (result.state.isStalemate) {
      setGameOver('Draw by stalemate');
    } else if (result.state.isThreefoldRepetition) {
      setGameOver('Draw by repetition');
    } else if (result.state.isInsufficientMaterial) {
      setGameOver('Draw by insufficient material');
    } else if (result.state.isDraw) {
      setGameOver('Draw');
    } else {
      setTurn(mover === 'w' ? 'b' : 'w');
    }
  }

  function handleFlip() {
    setOrientation((o) => ({
      flipped: !o.flipped,
      fen: fenRef.current,
      gen: o.gen + 1,
    }));
  }

  function handleSaveAndClose() {
    // TODO: POST to /api/games/local with whiteName, blackName, history (UCI),
    // time control (minutes, incrementSeconds), result, and today's date.
    router.back();
  }

  function handleFinish(outcome: 'white-resigns' | 'black-resigns' | 'draw') {
    if (outcome === 'white-resigns') {
      setGameOver(`${blackName || 'Black'} wins by resignation`);
    } else if (outcome === 'black-resigns') {
      setGameOver(`${whiteName || 'White'} wins by resignation`);
    } else {
      setGameOver('Draw by agreement');
    }
  }

  function handleNewGame() {
    fenRef.current = undefined;
    setWhiteTime(initialSeconds);
    setBlackTime(initialSeconds);
    setTurn('w');
    setGameOver(null);
    setStarted(false);
    setHistory([]);
    // Return to setup so players can change names or sides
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

    setOrientation({ flipped: swapped, fen: undefined, gen: 0 });
    setSetupDone(true);
  }

  // ── Setup screen ─────────────────────────────────────────────────────────
  if (!setupDone) {
    return (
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
    );
  }

  // ── Game screen ──────────────────────────────────────────────────────────
  return (
    <ChessBoard
      ref={boardRef}
      boardKey={orientation.gen}
      fen={orientation.fen}
      flipped={orientation.flipped}
      gestureEnabled={started && !gameOver}
      clocks={{ white: whiteTime, black: blackTime }}
      activeClock={started && !gameOver ? turn : null}
      onMove={handleMove}
      history={history}
      onFlip={handleFlip}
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
      onStart={() => setStarted(true)}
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
