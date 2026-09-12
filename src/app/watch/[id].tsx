import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import type { ChessboardRef } from 'react-native-chessboard';

import ChessBoard from '@/components/chess/ChessBoard';
import { getLiveGame } from '@/api/live';
import { useSpectateSocket } from '@/socket/useSpectateSocket';
import { uciToMove } from '@/chess/uci';
import { playMoveSound } from '@/audio/sounds';
import { C, F } from '@/theme';

// A capture leaves fewer pieces, so comparing the placement field before and
// after a move is what picks the sound.
const pieceCount = (fen: string) => (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length;

function formatClock(ms: number | null) {
  if (ms == null) return '—';
  // Untimed games are passed as Infinity rather than their stored 0, which
  // would render 0:00 and read as a flag having fallen.
  if (!Number.isFinite(ms)) return '∞';
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/**
 * Watch a game you are not playing in.
 *
 * Read-only throughout: no gestures on the board, nothing emitted on the
 * socket. The REST snapshot paints the position immediately so there is a board
 * to look at before the socket attaches (its first state_update then takes
 * over), which is the same order the web spectator page uses.
 */
export default function Watch() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { state, connection, refused } = useSpectateSocket(id);

  // First paint. The socket supersedes this the moment it connects, so it is
  // only ever the opening frame — hence no refetching.
  const { data: snapshot, isError: snapshotFailed } = useQuery({
    queryKey: ['live-game', id],
    queryFn: () => getLiveGame(id),
    enabled: !!id,
    staleTime: Infinity,
    retry: false,
  });

  const fen = state.fen ?? snapshot?.fen ?? null;
  const whiteName = state.whiteName ?? snapshot?.whiteName ?? 'White';
  const blackName = state.blackName ?? snapshot?.blackName ?? 'Black';
  const status = state.status ?? snapshot?.status ?? null;
  const result = state.result ?? snapshot?.result ?? null;

  // ── board ────────────────────────────────────────────────────────────────
  // The board cannot be re-themed or re-oriented in place (the library races
  // its own reset effects), so it is mounted already-oriented and a flip goes
  // through a remount — same rule as everywhere else in this app.
  const boardRef = useRef<ChessboardRef>(null);
  const appliedRef = useRef(0);
  const [mountFen, setMountFen] = useState<string | undefined>(undefined);
  const [boardKey, setBoardKey] = useState(0);
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    if (mountFen || !fen) return;
    appliedRef.current = state.moves.length;
    setMountFen(fen);
  }, [fen, mountFen, state.moves.length]);

  useEffect(() => {
    if (!mountFen || !state.fen) return;
    const target = state.moves.length;
    const applied = appliedRef.current;
    if (target === applied) return;

    const serverFen = state.fen;
    const hardResync = () => {
      appliedRef.current = target;
      setMountFen(serverFen);
      setBoardKey((k) => k + 1);
    };

    // Exactly one new move: slide it in. resetBoard (not .move()) sets every
    // square straight from the server's position while animating the moved
    // piece — .move() animates against the board's own incremental state, which
    // can drift and land a piece on the wrong square, notably when flipped.
    if (target === applied + 1 && boardRef.current) {
      appliedRef.current = target;
      const mv = uciToMove(state.moves[applied]);
      const beforeFen = boardRef.current.getState().fen;
      boardRef.current.resetBoard(serverFen, {
        slide: { from: mv.from, to: mv.to },
        lastMove: { from: mv.from, to: mv.to },
      });
      playMoveSound(pieceCount(serverFen) < pieceCount(beforeFen));
      return;
    }

    // Joined mid-game, reconnected, or jumped backwards — snap, no animation.
    hardResync();
  }, [state.moves, state.fen, mountFen]);

  // ── local clock tick ─────────────────────────────────────────────────────
  // The server sends authoritative times with every move; this only keeps the
  // side to move counting down in between, so the clock doesn't look frozen.
  // The baseline is `state.clocksAt`, stamped in the same update as the clocks.
  // A ref written in an effect ran a render too late, so the frame that received
  // a new clock charged the previous move's thinking time to the wrong side.
  const [tick, setTick] = useState(0);
  const untimed = state.whiteTimeMs === 0 && state.blackTimeMs === 0;
  useEffect(() => {
    if (status !== 'ongoing' || untimed) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [status, untimed]);

  const elapsed =
    status === 'ongoing' && state.clocksAt && !untimed ? Date.now() - state.clocksAt : 0;
  const whiteMs = untimed
    ? Infinity
    : state.whiteTimeMs != null && state.turn === 'w'
      ? state.whiteTimeMs - elapsed
      : state.whiteTimeMs;
  const blackMs = untimed
    ? Infinity
    : state.blackTimeMs != null && state.turn === 'b'
      ? state.blackTimeMs - elapsed
      : state.blackTimeMs;
  void tick; // the interval exists to re-render; the values above read the clock

  const { width, height } = useWindowDimensions();
  const boardSize = Math.floor(Math.min(width - 24, height * 0.55));

  // Top of the screen is whoever is NOT at the bottom.
  const top = flipped
    ? { name: whiteName, ms: whiteMs, color: 'w' as const, online: state.whiteOnline }
    : { name: blackName, ms: blackMs, color: 'b' as const, online: state.blackOnline };
  const bottom = flipped
    ? { name: blackName, ms: blackMs, color: 'b' as const, online: state.blackOnline }
    : { name: whiteName, ms: whiteMs, color: 'w' as const, online: state.whiteOnline };

  const gone = refused || (snapshotFailed && !state.fen);

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.header}>
        <Pressable style={s.headerBtn} onPress={() => router.back()} hitSlop={8}>
          <Ionicons name="chevron-back" size={22} color={C.text} />
        </Pressable>
        <View style={s.headerCentre}>
          {status === 'ongoing' ? (
            <View style={s.liveBadge}>
              <View style={s.liveDot} />
              <Text style={s.liveText}>LIVE</Text>
            </View>
          ) : (
            <Text style={s.headerTitle}>{result ?? 'Finished'}</Text>
          )}
        </View>
        <Pressable
          style={s.headerBtn}
          onPress={() => {
            setFlipped((f) => !f);
            setBoardKey((k) => k + 1); // remount: this board can't flip in place
          }}
          hitSlop={8}
          accessibilityLabel="Flip the board"
        >
          <Ionicons name="swap-vertical" size={20} color={C.subtext} />
        </Pressable>
      </View>

      {gone ? (
        <View style={s.centre}>
          <Ionicons name="eye-off-outline" size={30} color={C.placeholder} />
          <Text style={s.centreTitle}>Not being broadcast</Text>
          <Text style={s.centreHint}>
            {refused ?? 'This game has ended, or its players never opened it up to watchers.'}
          </Text>
        </View>
      ) : !mountFen ? (
        <View style={s.centre}>
          <ActivityIndicator color={C.accent} />
          <Text style={s.centreHint}>Joining the broadcast…</Text>
        </View>
      ) : (
        <View style={s.content}>
          <PlayerRow {...top} active={status === 'ongoing' && state.turn === top.color} />
          <View style={{ width: boardSize, height: boardSize, alignSelf: 'center' }}>
            <ChessBoard
              ref={boardRef}
              boardKey={boardKey}
              boardSize={boardSize}
              fen={mountFen}
              flipped={flipped}
              gestureEnabled={false}
            />
          </View>
          <PlayerRow {...bottom} active={status === 'ongoing' && state.turn === bottom.color} />

          {connection !== 'online' ? (
            <View style={s.banner}>
              <ActivityIndicator size="small" color={C.subtext} />
              <Text style={s.bannerText}>
                {connection === 'offline' ? 'Disconnected' : 'Reconnecting…'}
              </Text>
            </View>
          ) : status !== 'ongoing' && result ? (
            <View style={s.banner}>
              <Ionicons name="flag-outline" size={14} color={C.subtext} />
              <Text style={s.bannerText}>
                {result}
                {state.finishReason ? ` · ${state.finishReason}` : ''}
              </Text>
            </View>
          ) : null}
        </View>
      )}
    </SafeAreaView>
  );
}

function PlayerRow({
  name,
  ms,
  active,
  online,
}: {
  name: string;
  ms: number | null;
  active: boolean;
  online: boolean;
}) {
  return (
    <View style={s.playerRow}>
      <View style={[s.presence, online && s.presenceOn]} />
      <Text style={s.playerName} numberOfLines={1}>
        {name}
      </Text>
      <Text style={[s.clock, active && s.clockActive]}>{formatClock(ms)}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  headerBtn: { width: 36, alignItems: 'center' },
  headerCentre: { flex: 1, alignItems: 'center' },
  headerTitle: { fontFamily: F.bold, fontSize: 15, color: C.text },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: C.accentMuted,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.accent },
  liveText: { fontFamily: F.bold, fontSize: 11, color: C.accent, letterSpacing: 0.6 },

  content: { flex: 1, justifyContent: 'center', gap: 8 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 36 },
  centreTitle: { fontFamily: F.bold, fontSize: 16, color: C.text },
  centreHint: {
    fontFamily: F.regular,
    fontSize: 13,
    color: C.subtext,
    textAlign: 'center',
    lineHeight: 19,
  },

  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  presence: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.placeholder },
  presenceOn: { backgroundColor: C.live },
  playerName: { flex: 1, fontFamily: F.semiBold, fontSize: 14, color: C.text },
  clock: {
    fontFamily: F.bold,
    fontSize: 15,
    color: C.subtext,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: C.card,
    overflow: 'hidden',
  },
  clockActive: { color: '#1C1C1E', backgroundColor: C.accent },

  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  bannerText: { fontFamily: F.semiBold, fontSize: 12, color: C.subtext },
});
