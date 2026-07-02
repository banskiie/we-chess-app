import { useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { router, useLocalSearchParams } from "expo-router"
import Ionicons from "@expo/vector-icons/Ionicons"

import { useGame } from "@/stores/gameStore"
import { useGameSocket } from "@/socket/useGameSocket"
import ChessBoard from "@/components/chess/ChessBoard"
import type { Color } from "@/types/api"
import { C, F } from "@/theme"

// How a finished game ended → human suffix shown after the result line.
const REASON_SUFFIX: Record<string, string> = {
  checkmate: "by checkmate",
  resign: "by resignation",
  timeout: "on time",
  abandonment: "by abandonment",
  stalemate: "by stalemate",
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
  const { move, resign } = useGameSocket(id)

  const fen = useGame((s) => s.fen)
  const turn = useGame((s) => s.turn)
  const status = useGame((s) => s.status)
  const playerColor = useGame((s) => s.playerColor)
  const whiteTimeMs = useGame((s) => s.whiteTimeMs)
  const blackTimeMs = useGame((s) => s.blackTimeMs)
  const whiteName = useGame((s) => s.whiteName)
  const blackName = useGame((s) => s.blackName)
  const whiteOnline = useGame((s) => s.whiteOnline)
  const blackOnline = useGame((s) => s.blackOnline)
  const result = useGame((s) => s.result)
  const finishReason = useGame((s) => s.finishReason)

  const flipped = playerColor === "b"
  const isOver = status === "finished" || status === "abandoned"
  const myTurn = status === "ongoing" && turn === playerColor

  // ── Local clock tick ───────────────────────────────────────
  // The server sends authoritative times on every move; between moves we tick
  // the side to move down locally for a live feel, re-syncing on each update.
  const [displayWhite, setDisplayWhite] = useState(whiteTimeMs)
  const [displayBlack, setDisplayBlack] = useState(blackTimeMs)

  useEffect(() => setDisplayWhite(whiteTimeMs), [whiteTimeMs])
  useEffect(() => setDisplayBlack(blackTimeMs), [blackTimeMs])

  useEffect(() => {
    if (status !== "ongoing" || !turn) return
    const tick = setInterval(() => {
      if (turn === "w") setDisplayWhite((t) => Math.max(0, t - 1000))
      else setDisplayBlack((t) => Math.max(0, t - 1000))
    }, 1000)
    return () => clearInterval(tick)
  }, [status, turn])

  function handleResign() {
    Alert.alert("Resign", "Are you sure you want to resign this game?", [
      { text: "Cancel", style: "cancel" },
      { text: "Resign", style: "destructive", onPress: () => resign() },
    ])
  }

  function leave() {
    router.replace("/")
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

  const opponentTime =
    playerColor === "w" ? formatClock(displayBlack) : formatClock(displayWhite)
  const myTime =
    playerColor === "w" ? formatClock(displayWhite) : formatClock(displayBlack)
  const opponentColor: Color = playerColor === "w" ? "b" : "w"

  return (
    <SafeAreaView style={s.container} edges={["bottom"]}>
      {/* Opponent (top) */}
      <PlayerRow
        name={opponentName}
        online={opponentOnline}
        time={opponentTime}
        active={status === "ongoing" && turn === opponentColor}
      />

      {/* Don't mount the board until we know our color: the chessboard library
          can't reliably flip after mount (pieces end up on wrong-colored
          squares), so we render it already-oriented from the first frame.
          The controlled `fen` prop then keeps it in sync with the server. */}
      <View style={s.board}>
        {playerColor ? (
          <ChessBoard
            boardKey={flipped ? 1 : 0}
            fen={fen}
            flipped={flipped}
            gestureEnabled={myTurn}
            onMove={({ move: m }) =>
              move(`${m.from}${m.to}${(m as { promotion?: string }).promotion ?? ""}`)
            }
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
        online={myOnline}
        time={myTime}
        active={myTurn}
      />

      {/* Action bar */}
      <View style={s.actions}>
        {status === "ongoing" ? (
          <Pressable style={s.resignBtn} onPress={handleResign}>
            <Ionicons name="flag-outline" size={18} color={C.danger} />
            <Text style={s.resignText}>Resign</Text>
          </Pressable>
        ) : status === "waiting" ? (
          <View style={s.waitRow}>
            <ActivityIndicator size="small" color={C.subtext} />
            <Text style={s.waitText}>Waiting for opponent…</Text>
          </View>
        ) : null}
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
  online,
  time,
  active,
}: {
  name: string
  online: boolean
  time: string
  active: boolean
}) {
  return (
    <View style={[s.playerRow, active && s.playerRowActive]}>
      <View style={s.nameCol}>
        <View style={[s.dot, online ? s.dotOnline : s.dotOffline]} />
        <Text style={s.playerName}>{name}</Text>
      </View>
      <Text style={[s.clock, active && s.clockActive]}>{time}</Text>
    </View>
  )
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: C.bg,
    flexDirection: "column",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  board: { flex: 1, aspectRatio: 1, alignSelf: "center" },
  boardPlaceholder: { flex: 1, alignItems: "center", justifyContent: "center" },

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
  playerRowActive: { borderColor: C.accent, backgroundColor: "#3A2810" },
  nameCol: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  dotOnline: { backgroundColor: "#34C759" },
  dotOffline: { backgroundColor: "#8E8E93" },
  playerName: { fontFamily: F.semiBold, color: C.text, fontSize: 15 },
  clock: { fontFamily: F.bold, color: C.text, fontSize: 22 },
  clockActive: { color: C.accent },

  actions: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  resignBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 22,
  },
  resignText: { fontFamily: F.semiBold, color: C.danger, fontSize: 15 },
  waitRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  waitText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 14 },

  overlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(28, 28, 30, 0.9)",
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
