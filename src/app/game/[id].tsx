import type { ComponentProps } from "react"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { router, useLocalSearchParams } from "expo-router"
import Ionicons from "@expo/vector-icons/Ionicons"
import { Chess } from "chess.js"

import { useGame } from "@/stores/gameStore"
import { useGameSocket } from "@/socket/useGameSocket"
import ChessBoard from "@/components/chess/ChessBoard"
import type { ChessboardRef } from "react-native-chessboard"
import { uciToMove } from "@/chess/uci"
import { playInvalidSound, playMoveSound } from "@/audio/sounds"
import type { Color } from "@/types/api"
import { C, F } from "@/theme"

// Count pieces in a FEN's placement field — a capture leaves fewer pieces, so
// comparing before/after tells the opponent-move handler which sound to play.
const pieceCount = (fen: string) => (fen.split(" ")[0].match(/[a-zA-Z]/g) || []).length

// One row per full move number: White's SAN, then Black's (if played yet).
type MoveRow = { num: number; white: string; black: string | null }

// How a finished game ended → human suffix shown after the result line.
const REASON_SUFFIX: Record<string, string> = {
  checkmate: "by checkmate",
  resign: "by resignation",
  timeout: "on time",
  abandonment: "by abandonment",
  stalemate: "by stalemate",
  agreement: "by agreement",
  draw: "",
}

function formatClock(ms: number) {
  const clamped = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(clamped / 60)
  const s = clamped % 60
  return `${m}:${s.toString().padStart(2, "0")}`
}

// Live game board. Connects to the /game socket, mirrors the server's
// authoritative state, and emits the player's moves. The server owns clocks,
// legality and game end — we only render and forward intent.
export default function GameScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { move, resign, offerDraw, drawOfferPending, connection } = useGameSocket(id)

  // The Skia chessboard needs an explicit square size — without it the
  // library defaults its canvas to the full window width, which overflows
  // (and gets clipped by) this padded, flex-sized container.
  const { width: windowWidth } = useWindowDimensions()
  const boardSize = windowWidth - s.content.paddingHorizontal * 2

  const fen = useGame((s) => s.fen)
  const turn = useGame((s) => s.turn)
  const status = useGame((s) => s.status)
  const playerColor = useGame((s) => s.playerColor)
  const whiteTimeMs = useGame((s) => s.whiteTimeMs)
  const blackTimeMs = useGame((s) => s.blackTimeMs)
  const clocksAt = useGame((s) => s.clocksAt)
  const whiteName = useGame((s) => s.whiteName)
  const blackName = useGame((s) => s.blackName)
  const whiteOnline = useGame((s) => s.whiteOnline)
  const blackOnline = useGame((s) => s.blackOnline)
  const watchable = useGame((s) => s.watchable)
  const result = useGame((s) => s.result)
  const finishReason = useGame((s) => s.finishReason)
  const moves = useGame((s) => s.moves)

  // "Game" and "Moves" switch the panel below the player rows. "Resign" isn't
  // a panel — it's an action, handled by handleResign below.
  const [activeTab, setActiveTab] = useState<"game" | "moves">("game")

  // Replay the server's UCI move list through chess.js to get SAN/PGN-style
  // move pairs for the Moves tab. Assumes a standard starting position.
  const moveRows = useMemo(() => {
    const chess = new Chess()
    const rows: MoveRow[] = []
    for (let i = 0; i < moves.length; i++) {
      let san: string | null = null
      try {
        san = chess.move(uciToMove(moves[i]))?.san ?? null
      } catch {
        break
      }
      if (san === null) break
      if (i % 2 === 0) {
        rows.push({ num: i / 2 + 1, white: san, black: null })
      } else {
        rows[rows.length - 1].black = san
      }
    }
    return rows
  }, [moves])

  const flipped = playerColor === "b"
  const isOver = status === "finished" || status === "abandoned"

  const myTurn = status === "ongoing" && turn === playerColor

  // ── Animated board sync ────────────────────────────────────
  // The board must NOT be driven by a live controlled `fen` prop: the library
  // snaps pieces to a changed `fen` without animation (a teleport). Instead we
  // mount it once at the current position and push each *new* move in
  // imperatively, so the opponent's pieces slide. My own moves are already
  // animated by the gesture that made them, so only the opponent's are
  // replayed here. `mountFen`/`boardKey` change only for a hard resync
  // (rejoin / reconnect / a multi-move jump), where snapping is correct.
  const boardRef = useRef<ChessboardRef>(null)
  const appliedCountRef = useRef(0) // moves the board currently reflects
  const initedRef = useRef(false)
  const [inited, setInited] = useState(false)
  const [mountFen, setMountFen] = useState<string | undefined>(undefined)
  const [boardKey, setBoardKey] = useState(0)

  // Capture the authoritative position the moment we know our color, and mount
  // the board there (already oriented). One extra placeholder frame is fine.
  useEffect(() => {
    if (initedRef.current || !playerColor) return
    initedRef.current = true
    appliedCountRef.current = moves.length
    setMountFen(fen)
    setInited(true)
  }, [playerColor, fen, moves])

  useEffect(() => {
    if (!inited) return
    const target = moves.length
    const applied = appliedCountRef.current
    if (target === applied) return

    const serverFen = fen
    const hardResync = () => {
      const st = useGame.getState()
      appliedCountRef.current = st.moves.length
      setMountFen(st.fen)
      setBoardKey((k) => k + 1)
    }
    // The board and server agree iff their piece placement (the first FEN
    // field) matches — the trailing clock/turn fields can differ harmlessly.
    // Any mismatch (a dropped move, an out-of-sync gesture, a wrong-perspective
    // render) snaps straight to the authoritative position via a remount, which
    // redraws every piece correctly for the current orientation.
    const reconcile = () => {
      const boardFen = boardRef.current?.getState().fen
      if (!boardFen || boardFen.split(" ")[0] !== serverFen.split(" ")[0]) {
        hardResync()
      }
    }

    // Normal live play: exactly one new move arrived. My own move is already
    // on the board from the gesture that made it (just reconcile). For the
    // opponent's move, reload the full authoritative position and slide the
    // moved piece in via resetBoard — NOT .move(): .move() animates relative to
    // the board's incremental internal state, which can drift out of sync and
    // land the piece on the wrong square (notably on a flipped board), whereas
    // resetBoard sets every square straight from the server's `fen` (so the
    // board can't drift) while still animating the single moved piece.
    if (target === applied + 1) {
      appliedCountRef.current = target
      const i = applied
      const isMine = (i % 2 === 0) === (playerColor === "w")
      if (isMine) {
        reconcile()
        return
      }
      const mv = uciToMove(moves[i])
      if (boardRef.current) {
        // The board's current fen is the position BEFORE this move — a capture
        // leaves the new position with fewer pieces, which drives the sound.
        const beforeFen = boardRef.current.getState().fen
        const isCapture = pieceCount(serverFen) < pieceCount(beforeFen)
        boardRef.current.resetBoard(serverFen, {
          slide: { from: mv.from, to: mv.to },
          lastMove: { from: mv.from, to: mv.to },
        })
        playMoveSound(isCapture)
      } else {
        hardResync()
      }
      return
    }

    // Jumped by more than one move, or backwards (rejoin / reconnect / new
    // game) — snap straight to the authoritative position, no animation.
    hardResync()
  }, [moves, inited, playerColor, fen])

  // ── Local clock tick ───────────────────────────────────────
  // The server sends authoritative times on every move; between moves the side
  // to move counts down locally for a live feel, re-syncing on each update.
  //
  // Time is MEASURED, not counted. Subtracting 1000 per interval tick assumes
  // every tick lands exactly a second apart, which is the one thing setInterval
  // does not promise — a backgrounded app has its timers throttled and
  // coalesced, so each missed tick silently ADDED a second to the clock and the
  // error only grew. On your own game screen that is worse than cosmetic: the
  // clock you are playing to would read later than the one the server flags on.
  // The baseline is `clocksAt` from the store, stamped in the same update as the
  // clocks themselves. It used to be a ref written in an effect, which runs
  // AFTER render: the render that received a new clock still held the previous
  // move's timestamp, so it subtracted that whole move's thinking time from the
  // side that had just been handed the move, and only the next tick corrected
  // it. With an increment that dip hid under the time being added; without one
  // the clock visibly jumped backwards.
  const [, setTick] = useState(0)

  // A custom room set to "no time limit" stores 0/0 and never counts down.
  // Without this it renders 0:00, which reads as both sides having flagged.
  const untimed = whiteTimeMs === 0 && blackTimeMs === 0

  useEffect(() => {
    if (status !== "ongoing" || !turn || untimed) return
    const tick = setInterval(() => setTick((n) => n + 1), 250)
    return () => clearInterval(tick)
  }, [status, turn, untimed])

  const elapsed =
    status === "ongoing" && turn && clocksAt && !untimed ? Date.now() - clocksAt : 0
  const displayWhite = Math.max(0, turn === "w" ? whiteTimeMs - elapsed : whiteTimeMs)
  const displayBlack = Math.max(0, turn === "b" ? blackTimeMs - elapsed : blackTimeMs)

  function leave() {
    router.replace("/")
  }

  function handleResign() {
    Alert.alert("Resign", "Are you sure you want to resign this game?", [
      { text: "Cancel", style: "cancel" },
      { text: "Resign", style: "destructive", onPress: () => resign() },
    ])
  }

  function handleOfferDraw() {
    if (drawOfferPending) return
    Alert.alert("Offer Draw", "Offer your opponent a draw?", [
      { text: "Cancel", style: "cancel" },
      { text: "Offer", onPress: () => offerDraw() },
    ])
  }

  // Perspective-aware result text for the game-over overlay.
  const outcome = useMemo(() => {
    if (!isOver) return null
    const suffix = finishReason ? REASON_SUFFIX[finishReason] ?? "" : ""
    if (result === "1/2-1/2" || status === "abandoned") {
      return { title: "Draw", win: null as boolean | null, suffix }
    }
    const winner: Color | null =
      result === "1-0" ? "w" : result === "0-1" ? "b" : null
    if (!winner) return { title: "Game over", win: null, suffix }
    const win = winner === playerColor
    return { title: win ? "You won" : "You lost", win, suffix }
  }, [isOver, result, status, finishReason, playerColor])

  const opponentName = playerColor === "w" ? blackName : whiteName
  const opponentOnline = playerColor === "w" ? blackOnline : whiteOnline
  const myName = playerColor === "w" ? whiteName : blackName
  const myOnline = playerColor === "w" ? whiteOnline : blackOnline

  const clockText = (ms: number) => (untimed ? "∞" : formatClock(ms))
  const opponentTime = playerColor === "w" ? clockText(displayBlack) : clockText(displayWhite)
  const myTime = playerColor === "w" ? clockText(displayWhite) : clockText(displayBlack)
  const opponentColor: Color = playerColor === "w" ? "b" : "w"

  return (
    <SafeAreaView style={s.container} edges={["bottom"]}>
      {connection === "reconnecting" && (
        <View style={s.connBanner}>
          <ActivityIndicator size="small" color={C.text} />
          <Text style={s.connBannerText}>Reconnecting…</Text>
        </View>
      )}
      {connection === "offline" && (
        <View style={[s.connBanner, s.connBannerOffline]}>
          <Ionicons name="cloud-offline-outline" size={16} color={C.text} />
          <Text style={s.connBannerText}>Connection lost</Text>
          <Pressable onPress={leave}>
            <Text style={s.connBannerAction}>Leave</Text>
          </Pressable>
        </View>
      )}

      {/* The board is ALWAYS mounted — the Moves list renders as an absolute
          overlay on top (like GameBoard does for local play). Conditionally
          unmounting the board here reset it: the current position lives in the
          board's own internal state (moves are applied imperatively for the
          slide animation), and a remount re-initialises it at the stale
          `mountFen`, so switching Game↔Moves blanked it back to the start until
          the next move snapped it forward. */}
      <View style={s.content}>
        {/* Anyone can watch an ongoing game unless both players opted out, so
            say so rather than leaving players to discover an audience. The
            server decides (isWatchableBy) — this only reports it. */}
        {status === "ongoing" && watchable && (
          <View style={s.liveBadge}>
            <View style={s.liveDot} />
            <Text style={s.liveText}>LIVE</Text>
          </View>
        )}

        {/* Opponent (top) */}
        <PlayerRow
          name={opponentName}
          color={opponentColor}
          online={opponentOnline}
          time={opponentTime}
          active={status === "ongoing" && turn === opponentColor}
        />

        {/* Don't mount the board until we've captured our color + the current
            position: the library can't reliably flip after mount (pieces end
            up on wrong-colored squares), so we render it already-oriented from
            the first frame. After mount, moves are applied imperatively (see
            the sync effects above) so the opponent's pieces slide instead of
            teleporting; `mountFen`/`boardKey` change only for a hard resync. */}
        <View style={[s.board, { width: boardSize, height: boardSize }]}>
          {inited ? (
            <ChessBoard
              ref={boardRef}
              boardKey={boardKey}
              boardSize={boardSize}
              fen={mountFen}
              flipped={flipped}
              gestureEnabled={myTurn}
              onMove={({ move: m }) => {
                // My move is applied optimistically by the gesture — play its
                // sound now (the server echo is skipped by the sync effect, so
                // no double sound).
                playMoveSound(!!m.captured)
                move(`${m.from}${m.to}${(m as { promotion?: string }).promotion ?? ""}`)
              }}
              onIllegalMove={() => playInvalidSound()}
            />
          ) : (
            <View style={s.boardPlaceholder}>
              <ActivityIndicator size="large" color={C.accent} />
            </View>
          )}
        </View>

        {/* Me (bottom) */}
        <PlayerRow
          name={myName}
          color={playerColor}
          online={myOnline}
          time={myTime}
          active={myTurn}
        />

        {status === "waiting" && (
          <View style={s.waitRow}>
            <ActivityIndicator size="small" color={C.subtext} />
            <Text style={s.waitText}>Waiting for opponent…</Text>
          </View>
        )}

        {activeTab === "moves" && (
          <View style={s.movesOverlay}>
            <MovesList rows={moveRows} />
          </View>
        )}
      </View>

      {/* Bottom navbar */}
      <View style={s.navBar}>
        <NavItem
          icon="grid"
          label="Game"
          active={activeTab === "game"}
          onPress={() => setActiveTab("game")}
        />
        <NavItem
          icon="list"
          label="Moves"
          active={activeTab === "moves"}
          onPress={() => setActiveTab("moves")}
        />
        <NavItem
          icon="remove-circle"
          label={drawOfferPending ? "Offered" : "Draw"}
          active={false}
          disabled={status !== "ongoing" || drawOfferPending}
          onPress={handleOfferDraw}
        />
        <NavItem
          icon="flag"
          label="Resign"
          active={false}
          danger
          disabled={status !== "ongoing"}
          onPress={handleResign}
        />
      </View>

      {/* Game-over overlay */}
      {isOver && outcome && (
        <View style={s.overlay}>
          <Ionicons
            name={
              outcome.win === null
                ? "remove-circle-outline"
                : outcome.win
                  ? "trophy-outline"
                  : "sad-outline"
            }
            size={56}
            color={outcome.win ? C.accent : C.subtext}
          />
          <Text style={s.overlayTitle}>{outcome.title}</Text>
          {outcome.suffix ? (
            <Text style={s.overlaySuffix}>{outcome.suffix}</Text>
          ) : null}
          <Pressable style={s.leaveBtn} onPress={leave}>
            <Text style={s.leaveText}>Back to lobby</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  )
}

function PlayerRow({
  name,
  color,
  online,
  time,
  active,
}: {
  name: string
  color: Color | null
  online: boolean
  time: string
  active: boolean
}) {
  return (
    <View style={[s.playerRow, active && s.playerRowActive]}>
      <View style={s.nameCol}>
        <View
          style={[
            s.playerAvatar,
            color === "w" ? s.avatarWhite : color === "b" ? s.avatarBlack : null,
          ]}
        >
          <Ionicons
            name="person"
            size={20}
            color={color === "w" ? "#1C1C1E" : color === "b" ? "#F2F2F7" : C.subtext}
          />
          <View style={[s.presenceBadge, online ? s.presenceOnline : s.presenceOffline]} />
        </View>
        <View>
          <Text style={s.playerName} numberOfLines={1}>{name}</Text>
          {color ? (
            <Text style={s.playerSubtitle}>{color === "w" ? "White" : "Black"}</Text>
          ) : null}
        </View>
      </View>
      <Text style={[s.clock, active && s.clockActive]}>{time}</Text>
    </View>
  )
}

function MovesList({ rows }: { rows: MoveRow[] }) {
  if (rows.length === 0) {
    return (
      <View style={s.movesEmpty}>
        <Ionicons name="list-outline" size={28} color={C.subtext} />
        <Text style={s.movesEmptyText}>No moves yet</Text>
      </View>
    )
  }
  return (
    <ScrollView
      style={s.movesList}
      contentContainerStyle={s.movesListContent}
      showsVerticalScrollIndicator={false}
    >
      {rows.map((row) => (
        <View key={row.num} style={s.moveRow}>
          <Text style={s.moveNum}>{row.num}.</Text>
          <Text style={s.moveSan}>{row.white}</Text>
          <Text style={s.moveSan}>{row.black ?? ""}</Text>
        </View>
      ))}
    </ScrollView>
  )
}

function NavItem({
  icon,
  label,
  active,
  danger,
  disabled,
  onPress,
}: {
  icon: "grid" | "list" | "flag" | "remove-circle"
  label: string
  active: boolean
  danger?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const tint = disabled
    ? C.border
    : danger
      ? C.danger
      : active
        ? C.accent
        : C.subtext
  const name = (active ? icon : `${icon}-outline`) as ComponentProps<
    typeof Ionicons
  >["name"]
  return (
    <Pressable style={s.navItem} onPress={onPress} disabled={disabled}>
      <Ionicons name={name} size={24} color={tint} style={s.navIcon} />
      <Text style={[s.navLabel, { color: tint }]}>{label}</Text>
    </Pressable>
  )
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: C.bg,
    flexDirection: "column",
  },
  content: {
    flex: 1,
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  // Mirrors the watch screen's badge so the same state reads the same way on
  // both sides of the glass.
  liveBadge: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "center",
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: C.accentMuted,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.accent },
  liveText: { fontFamily: F.bold, fontSize: 11, color: C.accent, letterSpacing: 0.6 },
  board: { alignSelf: "center" },
  boardPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },
  // Covers the (still-mounted) board when the Moves tab is active.
  movesOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: C.bg,
  },

  playerRow: {
    width: "100%",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: C.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  playerRowActive: { borderColor: C.accent, backgroundColor: C.accentMuted },

  connBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#CC8A2E",
    paddingVertical: 8,
  },
  connBannerOffline: { backgroundColor: C.danger },
  connBannerText: { fontFamily: F.semiBold, color: C.text, fontSize: 13 },
  connBannerAction: {
    fontFamily: F.bold,
    color: C.text,
    fontSize: 13,
    textDecorationLine: "underline",
    marginLeft: 4,
  },
  nameCol: { flexDirection: "row", alignItems: "center", gap: 10 },
  playerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarWhite: { backgroundColor: "#F2F2F7", borderColor: "#8E8E93" },
  avatarBlack: { backgroundColor: "#1C1C1E", borderColor: "#8E8E93" },
  presenceBadge: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: C.bg,
  },
  presenceOnline: { backgroundColor: C.live },
  presenceOffline: { backgroundColor: "#8E8E93" },
  playerName: { fontFamily: F.semiBold, color: C.text, fontSize: 15 },
  playerSubtitle: { fontFamily: F.regular, color: C.subtext, fontSize: 12 },
  clock: { fontFamily: F.bold, color: C.text, fontSize: 22 },
  clockActive: { color: C.accent },

  waitRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  waitText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 14 },

  movesList: { flex: 1 },
  movesListContent: { paddingBottom: 16 },
  moveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  moveNum: { width: 28, fontFamily: F.semiBold, color: C.subtext, fontSize: 14 },
  moveSan: { flex: 1, fontFamily: F.semiBold, color: C.text, fontSize: 15 },
  movesEmpty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8 },
  movesEmptyText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 14 },

  navBar: {
    flexDirection: "row",
    backgroundColor: C.card,
    borderTopWidth: 1,
    borderTopColor: C.border,
    height: 84,
    paddingTop: 14,
    paddingBottom: 18,
  },
  navItem: { flex: 1, alignItems: "center" },
  navIcon: { marginBottom: 6 },
  navLabel: { fontFamily: F.semiBold, fontSize: 12 },

  overlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(244, 241, 234, 0.94)",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 28,
  },
  overlayTitle: { fontFamily: F.bold, fontSize: 28, color: C.text },
  overlaySuffix: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
  leaveBtn: {
    marginTop: 12,
    backgroundColor: C.accent,
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: 10,
  },
  leaveText: { fontFamily: F.bold, color: "#1C1C1E", fontSize: 16 },
})
