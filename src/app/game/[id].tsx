import { useEffect, useRef } from "react"
import { StyleSheet, View } from "react-native"
import { useLocalSearchParams } from "expo-router"
import { type ChessboardRef } from "react-native-chessboard"

import { useGame } from "@/stores/gameStore"
import { useGameSocket } from "@/socket/useGameSocket"
import ChessBoard from "@/components/chess/ChessBoard"

// Live game board. Connects to the /game socket, mirrors the server's
// authoritative state, and emits the player's moves.
export default function GameScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const fen = useGame((s) => s.fen)
  const playerColor = useGame((s) => s.playerColor)
  const { move } = useGameSocket(id!)
  const boardRef = useRef<ChessboardRef>(null)

  // Server is the source of truth: snap the board to the latest FEN whenever
  // the store updates (from a state_update event).
  useEffect(() => {
    boardRef.current?.resetBoard(fen)
  }, [fen])

  return (
    <View style={styles.container}>
      <ChessBoard
        ref={boardRef}
        fen={fen}
        flipped={playerColor === "b"}
        onMove={({ move: m }) =>
          move(`${m.from}${m.to}${(m as { promotion?: string }).promotion ?? ""}`)
        }
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: "center", alignItems: "center" },
})
