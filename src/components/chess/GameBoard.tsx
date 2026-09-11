import { forwardRef, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Square } from 'chess.js';
import { ChessboardRef, Move, MoveResult } from 'react-native-chessboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F } from '@/theme';
import ChessBoard from './ChessBoard';

export type ClockState = {
  white: number; // seconds remaining
  black: number;
};

export type StartOverlay = {
  title: string;
  subtitle?: string;
};

export type GameBoardProps = {
  fen?: string;
  boardKey?: number;
  flipped?: boolean;
  gestureEnabled?: boolean;

  clocks: ClockState;
  activeClock: 'w' | 'b' | null;

  history?: ReadonlyArray<Move>;
  onMove: (result: MoveResult) => void;
  onIllegalMove?: (from: Square, to: Square) => void;

  startOverlay?: StartOverlay | null;
  onStart?: () => void;

  gameOverMessage?: string | null;
  onNewGame?: () => void;

  whitePlayerName?: string;
  blackPlayerName?: string;

  onFlip?: () => void;
  // This game is being broadcast right now. Worth saying on the board itself
  // rather than only in a share sheet: the people playing are the ones who need
  // to know they are being watched, and they are looking at the board.
  live?: boolean;
  // Supplied only when the game is live and therefore has something to share.
  onShare?: () => void;
  onFinish?: (outcome: 'white-resigns' | 'black-resigns' | 'draw') => void;
  onSaveAndClose?: () => Promise<void>;
};

type Tab = 'board' | 'history';

function formatClock(totalSeconds: number) {
  if (!isFinite(totalSeconds)) return '∞';
  const clamped = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const GameBoard = forwardRef<ChessboardRef, GameBoardProps>(
  (
    {
      fen,
      boardKey,
      flipped = false,
      gestureEnabled = true,
      clocks,
      activeClock,
      history = [],
      onMove,
      onIllegalMove,
      startOverlay,
      onStart,
      gameOverMessage,
      onNewGame,
      onFlip,
      live,
      onShare,
      onFinish,
      onSaveAndClose,
      whitePlayerName,
      blackPlayerName,
    },
    ref,
  ) => {
    const [activeTab, setActiveTab] = useState<Tab>('board');
    const [gameOverDismissed, setGameOverDismissed] = useState(false);
    const [finishModalVisible, setFinishModalVisible] = useState(false);
    const [saving, setSaving] = useState(false);

    // Deterministic, not onLayout-measured: onLayout can settle to a
    // slightly different value a frame after mount, and since the board's
    // piece positions are driven by shared values tied to whatever pieceSize
    // was in effect when they last moved (not resynced automatically when
    // boardSize prop drifts), that drift shows up as pieces sitting a few
    // pixels off their square after every move. `boardTab`'s padding is 16
    // on each side, hence the `- 32`.
    const { width: windowWidth } = useWindowDimensions();
    const boardSize = windowWidth - 32;

    useEffect(() => {
      if (gameOverMessage) setGameOverDismissed(false);
    }, [gameOverMessage]);

    const whiteClock = (
      <ClockRow
        label={whitePlayerName || 'White'}
        sublabel="White"
        color="w"
        time={clocks.white}
        active={activeClock === 'w'}
      />
    );
    const blackClock = (
      <ClockRow
        label={blackPlayerName || 'Black'}
        sublabel="Black"
        color="b"
        time={clocks.black}
        active={activeClock === 'b'}
      />
    );

    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        {/* Board is always rendered and never touched when switching tabs.
            History and game-over render as absolute overlays on top. */}
        <View style={styles.content}>
          <View style={styles.boardTab}>
            <View style={[styles.liveBadge, live ? styles.liveBadgeOn : styles.liveBadgeOff]}>
              <View style={[styles.liveDot, live ? styles.liveDotOn : styles.liveDotOff]} />
              <Text style={[styles.liveText, live ? styles.liveTextOn : styles.liveTextOff]}>
                {live ? 'LIVE · anyone can watch this game' : 'NOT LIVE · this game is private'}
              </Text>
            </View>
            {flipped ? whiteClock : blackClock}
            <View style={styles.board}>
              <ChessBoard
                ref={ref}
                boardKey={boardKey}
                boardSize={boardSize}
                fen={fen}
                flipped={flipped}
                onMove={onMove}
                onIllegalMove={onIllegalMove}
                gestureEnabled={gestureEnabled}
              />
            </View>
            {flipped ? blackClock : whiteClock}
          </View>

          {activeTab === 'history' && (
            <View style={styles.historyOverlay}>
              <MoveList history={history} />
            </View>
          )}

          {gameOverMessage && !gameOverDismissed && activeTab === 'board' && (
            <View style={styles.gameOverOverlay}>
              <Ionicons
                name={
                  gameOverMessage.toLowerCase().includes('draw')
                    ? 'remove-circle-outline'
                    : 'trophy-outline'
                }
                size={52}
                color={
                  gameOverMessage.toLowerCase().includes('draw') ? C.subtext : C.accent
                }
              />
              <Text style={styles.gameOverTitle}>{gameOverMessage}</Text>
              <View style={styles.gameOverActions}>
                <Pressable
                  style={[styles.primaryButton, saving && styles.primaryButtonDisabled]}
                  disabled={saving}
                  onPress={async () => {
                    if (!onSaveAndClose || saving) return;
                    setSaving(true);
                    try {
                      await onSaveAndClose();
                    } catch (err: any) {
                      Alert.alert('Save failed', err.message ?? 'Could not save the game.');
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  {saving ? (
                    <ActivityIndicator size="small" color="#1C1C1E" />
                  ) : (
                    <Text style={styles.primaryButtonText}>Save & Close</Text>
                  )}
                </Pressable>
                {onNewGame && (
                  <Pressable style={styles.secondaryButton} onPress={onNewGame}>
                    <Text style={styles.secondaryButtonText}>New Game</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        </View>

        {/* Bottom navbar */}
        <View style={styles.navbar}>
          <NavItem
            icon={activeTab === 'board' ? 'grid' : 'grid-outline'}
            label="Board"
            active={activeTab === 'board'}
            onPress={() => setActiveTab('board')}
          />
          <NavItem
            icon={activeTab === 'history' ? 'list' : 'list-outline'}
            label="History"
            active={activeTab === 'history'}
            onPress={() => setActiveTab('history')}
          />
          {onFlip && (
            <NavItem
              icon="swap-vertical-outline"
              label="Flip"
              active={false}
              onPress={onFlip}
            />
          )}
          {/* Only present while this game is actually being streamed — see
              LocalGame, which supplies the handler once a broadcast exists. */}
          {onShare && (
            <NavItem
              icon="share-social-outline"
              label="Share"
              active={false}
              onPress={onShare}
            />
          )}
          {onFinish && (
            <NavItem
              icon="flag-outline"
              label="Finish"
              active={false}
              disabled={!gestureEnabled}
              onPress={() => gestureEnabled && setFinishModalVisible(true)}
            />
          )}
        </View>

        {startOverlay && (
          <View style={styles.overlay}>
            <View style={styles.overlayCard}>
              <Text style={styles.overlayTitle}>{startOverlay.title}</Text>
              {startOverlay.subtitle && (
                <Text style={styles.overlaySubtitle}>{startOverlay.subtitle}</Text>
              )}
              <Pressable style={styles.primaryButton} onPress={onStart}>
                <Text style={styles.primaryButtonText}>Start</Text>
              </Pressable>
            </View>
          </View>
        )}

        <Modal
          visible={finishModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setFinishModalVisible(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>End Game</Text>

              <FinishOption
                label={`${whitePlayerName || 'White'} resigns`}
                sublabel="Black wins"
                icon="flag"
                iconColor="#FFFFFF"
                onPress={() => {
                  setFinishModalVisible(false);
                  onFinish?.('white-resigns');
                }}
              />
              <FinishOption
                label={`${blackPlayerName || 'Black'} resigns`}
                sublabel="White wins"
                icon="flag"
                iconColor={C.border}
                onPress={() => {
                  setFinishModalVisible(false);
                  onFinish?.('black-resigns');
                }}
              />
              <FinishOption
                label="Draw by agreement"
                sublabel="½ · ½"
                icon="remove-circle-outline"
                iconColor={C.subtext}
                onPress={() => {
                  setFinishModalVisible(false);
                  onFinish?.('draw');
                }}
              />

              <Pressable
                style={styles.secondaryButton}
                onPress={() => setFinishModalVisible(false)}
              >
                <Text style={styles.secondaryButtonText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    );
  },
);

GameBoard.displayName = 'GameBoard';
export default GameBoard;

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function NavItem({
  icon,
  label,
  active,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const color = disabled ? C.border : active ? C.accent : C.subtext;
  return (
    <Pressable style={styles.navItem} onPress={onPress}>
      <Ionicons name={icon} size={24} color={color} />
      <Text
        style={[
          styles.navLabel,
          active && styles.navLabelActive,
          disabled && styles.navLabelDisabled,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function FinishOption({
  label,
  sublabel,
  icon,
  iconColor,
  onPress,
}: {
  label: string;
  sublabel: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  iconColor: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.finishOption} onPress={onPress}>
      <Ionicons name={icon} size={20} color={iconColor} />
      <View style={styles.finishOptionText}>
        <Text style={styles.finishOptionLabel}>{label}</Text>
        <Text style={styles.finishOptionSublabel}>{sublabel}</Text>
      </View>
    </Pressable>
  );
}

function ClockRow({
  label,
  sublabel,
  color,
  time,
  active,
}: {
  label: string;
  sublabel: string;
  color: 'w' | 'b';
  time: number;
  active: boolean;
}) {
  const isWhite = color === 'w';
  return (
    <View style={[styles.clockRow, active && styles.clockRowActive]}>
      <View style={styles.clockNameRow}>
        <View style={[styles.clockAvatar, isWhite ? styles.avatarWhite : styles.avatarBlack]}>
          <Ionicons name="person" size={20} color={isWhite ? '#1C1C1E' : '#F2F2F7'} />
        </View>
        <View style={styles.clockNameCol}>
          <Text style={[styles.clockLabel, active && styles.clockLabelActive]}>{label}</Text>
          <Text style={[styles.clockSublabel, active && styles.clockSublabelActive]}>
            {sublabel}
          </Text>
        </View>
      </View>
      <Text style={[styles.clockTime, active && styles.clockTimeActive]}>
        {formatClock(time)}
      </Text>
    </View>
  );
}

function MoveList({ history }: { history: ReadonlyArray<Move> }) {
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [history.length]);

  const pairs: { number: number; white: string; black?: string }[] = [];
  for (let i = 0; i < history.length; i += 2) {
    pairs.push({
      number: i / 2 + 1,
      white: history[i].san,
      black: history[i + 1]?.san,
    });
  }

  if (history.length === 0) {
    return (
      <View style={styles.emptyHistory}>
        <Text style={styles.emptyHistoryText}>No moves yet</Text>
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.moveList}
      contentContainerStyle={styles.moveListContent}
      showsVerticalScrollIndicator={false}
    >
      {pairs.map((pair) => (
        <View key={pair.number} style={styles.movePair}>
          <Text style={styles.moveNumber}>{pair.number}.</Text>
          <Text style={styles.moveWhite}>{pair.white}</Text>
          <Text style={styles.moveBlack}>{pair.black ?? ''}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  // Always present, in one of two states, and it says what the state MEANS. A
  // badge that only appears when live has to be noticed to be read; one that is
  // always there is checked at a glance, which is what the people at the board
  // actually want to know.
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    alignSelf: 'center',
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  liveBadgeOn: { backgroundColor: C.liveMuted, borderColor: C.live },
  liveBadgeOff: { backgroundColor: C.offAirMuted, borderColor: C.danger },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  liveDotOn: { backgroundColor: C.live },
  liveDotOff: { backgroundColor: C.danger },
  liveText: { fontFamily: F.bold, fontSize: 10.5, letterSpacing: 0.3 },
  liveTextOn: { color: C.live },
  liveTextOff: { color: C.danger },

  container: { flex: 1, backgroundColor: C.bg },

  content: { flex: 1 },

  historyOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: C.bg,
  },

  boardTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 16,
  },
  board: { width: '100%', aspectRatio: 1 },

  clockRow: {
    width: '100%',
    maxWidth: 360,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  clockRowActive: { borderColor: C.accent, backgroundColor: C.accentMuted },
  clockNameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  clockAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarWhite: { backgroundColor: '#F2F2F7', borderColor: '#8E8E93' },
  avatarBlack: { backgroundColor: '#1C1C1E', borderColor: '#8E8E93' },
  clockNameCol: { flexDirection: 'column', gap: 1 },
  clockLabel: { fontFamily: F.semiBold, color: C.text, fontSize: 15 },
  clockLabelActive: { color: C.accent },
  clockSublabel: { fontFamily: F.regular, color: C.subtext, fontSize: 11 },
  clockSublabelActive: { color: C.accent },
  clockTime: { fontFamily: F.bold, color: C.text, fontSize: 22 },
  clockTimeActive: { color: C.accent },

  moveList: { flex: 1, paddingHorizontal: 20 },
  moveListContent: { paddingVertical: 12 },
  movePair: {
    flexDirection: 'row',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  moveNumber: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext, width: 36 },
  moveWhite: { fontFamily: F.semiBold, fontSize: 14, color: C.text, flex: 1 },
  moveBlack: { fontFamily: F.semiBold, fontSize: 14, color: C.text, flex: 1 },
  emptyHistory: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyHistoryText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },

  navbar: {
    flexDirection: 'row',
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderTopColor: C.border,
    paddingBottom: 8,
    paddingTop: 10,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
  },
  navLabel: { fontFamily: F.semiBold, fontSize: 11, color: C.subtext },
  navLabelActive: { color: C.accent },
  navLabelDisabled: { color: C.border },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  modalCard: {
    width: '100%',
    backgroundColor: C.card,
    borderRadius: 16,
    paddingVertical: 24,
    paddingHorizontal: 20,
    gap: 10,
  },
  modalTitle: {
    fontFamily: F.bold,
    fontSize: 16,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  finishOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: C.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  finishOptionText: { gap: 2 },
  finishOptionLabel: { fontFamily: F.semiBold, fontSize: 15, color: C.text },
  finishOptionSublabel: { fontFamily: F.regular, fontSize: 12, color: C.subtext },

  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  overlayCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: C.card,
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignItems: 'center',
    gap: 16,
  },
  overlayTitle: { fontFamily: F.bold, color: C.text, fontSize: 18, textAlign: 'center' },
  overlaySubtitle: {
    fontFamily: F.semiBold,
    color: C.subtext,
    fontSize: 14,
    textAlign: 'center',
  },

  gameOverOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(244, 241, 234, 0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    padding: 28,
  },
  gameOverTitle: { fontFamily: F.bold, fontSize: 22, color: C.text, textAlign: 'center' },
  gameOverActions: { width: '100%', gap: 10, marginTop: 4 },

  primaryButton: {
    width: '100%',
    backgroundColor: C.accent,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryButtonText: { fontFamily: F.bold, color: '#1C1C1E', fontSize: 16 },
  primaryButtonDisabled: { opacity: 0.6 },

  secondaryButton: {
    width: '100%',
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  secondaryButtonText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 15 },
});
