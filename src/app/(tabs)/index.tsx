import { C, F } from "@/theme"
import Ionicons from "@expo/vector-icons/Ionicons"
import { router, useFocusEffect } from "expo-router"
import { useCallback, useState } from "react"
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import { tc } from "@/chess/timeControls"
import { parseFenText, parsePgnText, STARTING_FEN } from "@/chess/pgn"
import { useMatchmaking } from "@/socket/useMatchmaking"
import { useCustomRoom } from "@/socket/useCustomRoom"

type IoniconsName = React.ComponentProps<typeof Ionicons>["name"]
type ModeId = "bullet" | "blitz" | "rapid"

const MODE_ICONS: Record<ModeId, IoniconsName> = {
  bullet: "flash",
  blitz: "flame",
  rapid: "time",
}

const MODES = [
  {
    id: "bullet" as const,
    label: "Bullet",
    variations: [
      { label: "1 min", minutes: 1, increment: 0 },
      { label: "1 | 1", minutes: 1, increment: 1 },
      { label: "2 | 1", minutes: 2, increment: 1 },
    ],
  },
  {
    id: "blitz" as const,
    label: "Blitz",
    variations: [
      { label: "3 min", minutes: 3, increment: 0 },
      { label: "3 | 2", minutes: 3, increment: 2 },
      { label: "5 min", minutes: 5, increment: 0 },
    ],
  },
  {
    id: "rapid" as const,
    label: "Rapid",
    variations: [
      { label: "10 min", minutes: 10, increment: 0 },
      { label: "15 | 10", minutes: 15, increment: 10 },
      { label: "30 min", minutes: 30, increment: 0 },
    ],
  },
] as const

type Variation = { label: string; minutes: number; increment: number }
type Selection = { modeId: ModeId; variation: Variation } | null

function customLabel(minutes: number, increment: number) {
  return increment > 0 ? `${minutes} | ${increment}` : `${minutes} min`
}

function clamp(val: number, min: number, max: number) {
  return Math.min(max, Math.max(min, val))
}

export default function Games() {
  const [selection, setSelection] = useState<Selection>(null)
  const [navigating, setNavigating] = useState(false)
  const [findingMatch, setFindingMatch] = useState(false)
  const { find, cancel } = useMatchmaking()
  const {
    create: createRoom,
    cancel: cancelRoom,
    join: joinRoom,
  } = useCustomRoom()

  // Custom mode
  const [customModalVisible, setCustomModalVisible] = useState(false)
  const [infiniteTime, setInfiniteTime] = useState(false)
  const [editMinutes, setEditMinutes] = useState(5)
  const [editIncrement, setEditIncrement] = useState(0)
  // Starting position for a custom game, local or online. Pre-filled with the
  // standard start so the field shows what a normal game actually is — editing
  // from a real FEN is far easier than composing one into an empty box.
  const [customFen, setCustomFen] = useState(STARTING_FEN)
  // A PGN is a convenience for filling the field above: paste a game, take the
  // position it ended in. The moves themselves don't carry into the new game —
  // it starts from that position with an empty history.
  const [customPgn, setCustomPgn] = useState("")
  const [fenError, setFenError] = useState<string | null>(null)

  // Custom online room — hosting
  const [creatingRoom, setCreatingRoom] = useState(false)
  const [hostRoomCode, setHostRoomCode] = useState<string | null>(null)

  // Custom online room — joining
  const [joinModalVisible, setJoinModalVisible] = useState(false)
  const [joinCode, setJoinCode] = useState("")
  const [joiningRoom, setJoiningRoom] = useState(false)

  useFocusEffect(
    useCallback(() => {
      setNavigating(false)
      setFindingMatch(false)
    }, []),
  )

  function handleLocal() {
    if (navigating || !selection) return
    setNavigating(true)
    const { minutes, increment } = selection.variation
    setSelection(null)
    router.push({
      pathname: "/local-game",
      params: { minutes: String(minutes), increment: String(increment) },
    })
  }

  function handleOnline() {
    if (!selection) return
    const { minutes, increment } = selection.variation
    setFindingMatch(true)
    find(tc(minutes, increment), (message) => {
      setFindingMatch(false)
      Alert.alert("Matchmaking", message)
    })
  }

  function handleCancelFindMatch() {
    setFindingMatch(false)
    cancel()
  }

  function handleCustomCardPress() {
    setCustomModalVisible(true)
  }

  // The FEN field is the single source of truth for the starting position;
  // this only fills it in from a pasted game.
  function handleUsePgnPosition() {
    const text = customPgn.trim()
    if (!text) return
    try {
      const parsed = parsePgnText(text)
      setCustomFen(parsed.finalFen)
      setFenError(null)
    } catch {
      setFenError("Couldn't read that PGN. Check the formatting and try again.")
    }
  }

  // Validated here rather than left to the server, so a bad position is caught
  // before a local game starts (which never round-trips) and the online path
  // fails in the sheet rather than as an alert after a request.
  //
  // Returns undefined for BOTH "standard start" and "invalid", which are not
  // the same thing — hence the separate `ok` flag. Collapsing them would start
  // a normal game from a typo instead of reporting it.
  function resolveStartFen(): { ok: boolean; fen?: string } {
    const fen = customFen.trim()
    if (!fen || fen === STARTING_FEN) return { ok: true } // standard start
    if (!parseFenText(fen)) {
      setFenError("That doesn't look like a valid FEN.")
      return { ok: false }
    }
    setFenError(null)
    return { ok: true, fen }
  }

  function handleCustomLocal() {
    if (navigating) return
    const { ok, fen } = resolveStartFen()
    if (!ok) return
    setNavigating(true)
    setCustomModalVisible(false)
    router.push({
      pathname: "/local-game",
      params: {
        minutes: String(infiniteTime ? 0 : editMinutes),
        increment: String(infiniteTime ? 0 : editIncrement),
        ...(fen ? { fen } : null),
      },
    })
  }

  function handleCustomCancel() {
    setCustomModalVisible(false)
  }

  async function handleCreateRoom() {
    if (creatingRoom) return
    const { ok, fen } = resolveStartFen()
    if (!ok) return
    setCreatingRoom(true)
    try {
      const code = await createRoom(
        infiniteTime ? tc(0, 0) : tc(editMinutes, editIncrement),
        "normal",
        fen,
      )
      setCustomModalVisible(false)
      setHostRoomCode(code)
    } catch (err) {
      Alert.alert(
        "Custom Online Room",
        err instanceof Error ? err.message : "Could not create room.",
      )
    } finally {
      setCreatingRoom(false)
    }
  }

  function handleCancelRoom() {
    setHostRoomCode(null)
    cancelRoom()
  }

  function handleShareRoomCode() {
    if (!hostRoomCode) return
    Share.share({
      message: `Join my we-chess game! Room code: ${hostRoomCode}`,
    })
  }

  function handleJoinCardPress() {
    setJoinCode("")
    setJoinModalVisible(true)
  }

  async function handleJoinRoom() {
    if (joiningRoom || joinCode.trim().length === 0) return
    setJoiningRoom(true)
    try {
      const gameId = await joinRoom(joinCode)
      setJoinModalVisible(false)
      router.replace(`/game/${gameId}`)
    } catch (err) {
      Alert.alert(
        "Join Room",
        err instanceof Error ? err.message : "Could not join room.",
      )
    } finally {
      setJoiningRoom(false)
    }
  }

  function handleJoinCancel() {
    setJoinModalVisible(false)
  }

  const modeLabel = MODES.find((m) => m.id === selection?.modeId)?.label

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        <Text style={styles.title}>Games</Text>

        {MODES.map((mode) => (
          <View key={mode.id} style={styles.modeGroup}>
            <View style={styles.modeHeader}>
              <Ionicons
                name={MODE_ICONS[mode.id]}
                size={18}
                color={C.subtext}
              />
              <Text style={styles.modeTitle}>{mode.label}</Text>
            </View>

            <View style={styles.variationGrid}>
              {mode.variations.map((variation) => {
                const isSelected =
                  selection?.modeId === mode.id &&
                  selection?.variation.label === variation.label

                return (
                  <Pressable
                    key={variation.label}
                    style={[
                      styles.variationCell,
                      isSelected && styles.variationCellActive,
                    ]}
                    onPress={() =>
                      setSelection(
                        isSelected ? null : { modeId: mode.id, variation },
                      )
                    }
                  >
                    <Text
                      style={[
                        styles.variationLabel,
                        isSelected && styles.variationLabelActive,
                      ]}
                    >
                      {variation.label}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </View>
        ))}

        {/* Custom mode */}
        <View style={styles.modeGroup}>
          <View style={styles.modeHeader}>
            <Ionicons name="options-outline" size={18} color={C.subtext} />
            <Text style={styles.modeTitle}>Custom</Text>
          </View>

          <Pressable style={styles.customCard} onPress={handleCustomCardPress}>
            <Ionicons name="create-outline" size={16} color={C.subtext} />
            <Text style={styles.variationLabel}>Create Custom</Text>
          </Pressable>

          <Pressable style={styles.joinRoomCard} onPress={handleJoinCardPress}>
            <Ionicons name="key-outline" size={16} color={C.accent} />
            <Text style={styles.joinRoomText}>Join Room by Code</Text>
          </Pressable>
        </View>
      </ScrollView>

      {selection && (
        <View style={styles.actionBar}>
          <View style={styles.actionBarLabelRow}>
            <Ionicons
              name={MODE_ICONS[selection.modeId]}
              size={18}
              color={C.accent}
            />
            <Text style={styles.actionBarLabel}>
              {modeLabel} · {selection.variation.label}
            </Text>
          </View>

          {/* Local leads. It is the one that always works — no opponent to
              wait for, no connection to depend on — so it gets the top slot and
              the filled green treatment, and Find Match sits under it. */}
          <View style={styles.actionBarButtons}>
            <Pressable
              style={styles.primaryBtn}
              onPress={handleLocal}
              disabled={navigating}
            >
              {navigating ? (
                <ActivityIndicator size="small" color="#A8D5B5" />
              ) : (
                <Text style={styles.primaryBtnText}>Local</Text>
              )}
            </Pressable>
            <Pressable style={styles.secondaryBtn} onPress={handleOnline}>
              <Text style={styles.secondaryBtnText}>Find Match</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Custom time picker */}
      <Modal
        visible={customModalVisible}
        transparent
        animationType="fade"
        onRequestClose={handleCustomCancel}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Custom Time Control</Text>

            <Pressable
              style={styles.toggleRow}
              onPress={() => setInfiniteTime((v) => !v)}
            >
              <Text style={styles.stepperLabel}>No time limit</Text>
              <Ionicons
                name={infiniteTime ? "checkmark-circle" : "ellipse-outline"}
                size={22}
                color={infiniteTime ? C.accent : C.subtext}
              />
            </Pressable>

            <View
              style={[
                styles.stepperSection,
                infiniteTime && styles.stepperDisabled,
              ]}
            >
              <Text style={styles.stepperLabel}>Time per side</Text>
              <View style={styles.stepper}>
                <Pressable
                  style={styles.stepperBtn}
                  onPress={() =>
                    !infiniteTime && setEditMinutes((m) => clamp(m - 1, 1, 60))
                  }
                >
                  <Text style={styles.stepperBtnText}>−</Text>
                </Pressable>
                <Text style={styles.stepperValue}>{editMinutes} min</Text>
                <Pressable
                  style={styles.stepperBtn}
                  onPress={() =>
                    !infiniteTime && setEditMinutes((m) => clamp(m + 1, 1, 60))
                  }
                >
                  <Text style={styles.stepperBtnText}>+</Text>
                </Pressable>
              </View>
            </View>

            <View
              style={[
                styles.stepperSection,
                infiniteTime && styles.stepperDisabled,
              ]}
            >
              <Text style={styles.stepperLabel}>Increment per move</Text>
              <View style={styles.stepper}>
                <Pressable
                  style={styles.stepperBtn}
                  onPress={() =>
                    !infiniteTime &&
                    setEditIncrement((i) => clamp(i - 1, 0, 60))
                  }
                >
                  <Text style={styles.stepperBtnText}>−</Text>
                </Pressable>
                <Text style={styles.stepperValue}>{editIncrement}s</Text>
                <Pressable
                  style={styles.stepperBtn}
                  onPress={() =>
                    !infiniteTime &&
                    setEditIncrement((i) => clamp(i + 1, 0, 60))
                  }
                >
                  <Text style={styles.stepperBtnText}>+</Text>
                </Pressable>
              </View>
            </View>

            {/* Starting position — applies to both Play Local and Create
                Online Room. Pre-filled with the standard start. */}
            <View style={styles.stepperSection}>
              <Text style={styles.stepperLabel}>Starting position (FEN)</Text>
              <TextInput
                style={styles.fenInput}
                value={customFen}
                onChangeText={(t) => {
                  setCustomFen(t)
                  if (fenError) setFenError(null)
                }}
                placeholder={STARTING_FEN}
                placeholderTextColor={C.subtext}
                autoCapitalize="none"
                autoCorrect={false}
                multiline
              />
              <View style={styles.fenActions}>
                <Pressable
                  style={styles.fenResetBtn}
                  onPress={() => {
                    setCustomFen(STARTING_FEN)
                    setFenError(null)
                  }}
                >
                  <Text style={styles.fenResetText}>Reset</Text>
                </Pressable>
              </View>
            </View>

            {/* PGN is a shortcut for filling the field above, not a second way
                to start a game — see handleUsePgnPosition. */}
            <View style={styles.stepperSection}>
              <Text style={styles.stepperLabel}>Or start from a game (PGN)</Text>
              <TextInput
                style={[styles.fenInput, styles.pgnInput]}
                value={customPgn}
                onChangeText={setCustomPgn}
                placeholder={'1. e4 e5 2. Nf3 Nc6 ...'}
                placeholderTextColor={C.subtext}
                autoCapitalize="none"
                autoCorrect={false}
                multiline
                textAlignVertical="top"
              />
              <View style={styles.fenActions}>
                <Pressable
                  style={[styles.fenResetBtn, !customPgn.trim() && styles.fenBtnDisabled]}
                  disabled={!customPgn.trim()}
                  onPress={handleUsePgnPosition}
                >
                  <Text style={styles.fenResetText}>Use final position</Text>
                </Pressable>
              </View>
            </View>

            {fenError ? <Text style={styles.fenError}>{fenError}</Text> : null}

            <View style={styles.modalActions}>
              <Pressable
                style={styles.primaryBtn}
                onPress={handleCreateRoom}
                disabled={creatingRoom}
              >
                {creatingRoom ? (
                  <ActivityIndicator size="small" color="#A8D5B5" />
                ) : (
                  <Text style={styles.primaryBtnText}>Create Online Room</Text>
                )}
              </Pressable>
              <Pressable
                style={styles.confirmBtn}
                onPress={handleCustomLocal}
                disabled={navigating}
              >
                {navigating ? (
                  <ActivityIndicator size="small" color="#1C1C1E" />
                ) : (
                  <Text style={styles.confirmBtnText}>Play Local</Text>
                )}
              </Pressable>
              <Pressable
                style={styles.modalCancelBtn}
                onPress={handleCustomCancel}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Finding match */}
      <Modal
        visible={findingMatch}
        transparent
        animationType="fade"
        onRequestClose={handleCancelFindMatch}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <ActivityIndicator size="large" color={C.accent} />
            <Text style={styles.modalTitle}>Finding Match…</Text>
            {selection && (
              <Text style={styles.modalSubtitle}>
                {modeLabel} · {selection.variation.label}
              </Text>
            )}
            <Pressable
              style={styles.modalCancelBtn}
              onPress={handleCancelFindMatch}
            >
              <Text style={styles.modalCancelBtnText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Hosting a custom room — waiting for the guest to join */}
      <Modal
        visible={hostRoomCode !== null}
        transparent
        animationType="fade"
        onRequestClose={handleCancelRoom}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Room Created</Text>
            <Text style={styles.modalSubtitle}>
              Share this code with your opponent
            </Text>
            <View style={styles.roomCodeBox}>
              <Text style={styles.roomCodeText}>{hostRoomCode}</Text>
            </View>
            <Pressable style={styles.shareBtn} onPress={handleShareRoomCode}>
              <Ionicons name="share-outline" size={16} color={C.text} />
              <Text style={styles.shareBtnText}>Share Code</Text>
            </Pressable>
            <View style={styles.waitingRow}>
              <ActivityIndicator size="small" color={C.subtext} />
              <Text style={styles.modalSubtitle}>Waiting for opponent…</Text>
            </View>
            <Pressable style={styles.modalCancelBtn} onPress={handleCancelRoom}>
              <Text style={styles.modalCancelBtnText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Join a custom room by code */}
      <Modal
        visible={joinModalVisible}
        transparent
        animationType="fade"
        onRequestClose={handleJoinCancel}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Join Room</Text>
            <TextInput
              style={styles.roomCodeInput}
              value={joinCode}
              onChangeText={(t) => setJoinCode(t.toUpperCase())}
              placeholder="ROOM CODE"
              placeholderTextColor={C.subtext}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={6}
            />
            <View style={styles.modalActions}>
              <Pressable
                style={[
                  styles.confirmBtn,
                  joinCode.trim().length === 0 && styles.stepperDisabled,
                ]}
                onPress={handleJoinRoom}
                disabled={joiningRoom || joinCode.trim().length === 0}
              >
                {joiningRoom ? (
                  <ActivityIndicator size="small" color="#1C1C1E" />
                ) : (
                  <Text style={styles.confirmBtnText}>Join</Text>
                )}
              </Pressable>
              <Pressable
                style={styles.modalCancelBtn}
                onPress={handleJoinCancel}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: 20, paddingBottom: 8 },

  title: { fontFamily: F.bold, fontSize: 28, marginBottom: 24, color: C.text },

  modeGroup: { marginBottom: 12 },
  modeHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 8,
  },
  modeTitle: { fontFamily: F.semiBold, fontSize: 16, color: C.subtext },

  variationGrid: { flexDirection: "row", gap: 8 },
  variationCell: {
    flex: 1,
    backgroundColor: C.card,
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  variationCellActive: { backgroundColor: "#3A2810" },
  variationLabel: { fontFamily: F.semiBold, fontSize: 14, color: C.text },
  variationLabelActive: { color: C.accent },

  customCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.card,
    borderRadius: 10,
    paddingVertical: 14,
  },

  joinRoomCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: C.card,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.accent,
    paddingVertical: 12,
    marginTop: 8,
  },
  joinRoomText: { fontFamily: F.semiBold, fontSize: 14, color: C.accent },

  actionBar: {
    flexDirection: "column",
    gap: 12,
    backgroundColor: C.card,
    paddingHorizontal: 20,
    paddingVertical: 20,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  actionBarLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  actionBarLabel: { fontFamily: F.bold, fontSize: 20, color: C.text },
  actionBarButtons: { flexDirection: "column", gap: 8 },

  // Named for their WEIGHT, not their action — the green used to belong to
  // Find Match, and tying the style to the action is what made swapping them a
  // rename rather than a reorder.
  primaryBtn: {
    backgroundColor: "#2D5A3D",
    borderWidth: 1,
    borderColor: "#4A8C62",
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center",
  },
  primaryBtnText: { fontFamily: F.bold, color: "#A8D5B5", fontSize: 16 },

  secondaryBtn: {
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  secondaryBtnText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 15 },

  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  modalCard: {
    width: "100%",
    backgroundColor: C.card,
    borderRadius: 16,
    paddingVertical: 28,
    paddingHorizontal: 24,
    alignItems: "center",
    gap: 20,
  },
  modalTitle: { fontFamily: F.bold, fontSize: 18, color: C.text },
  modalSubtitle: { fontFamily: F.semiBold, fontSize: 14, color: C.subtext },

  roomCodeBox: {
    width: "100%",
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 18,
    alignItems: "center",
  },
  roomCodeText: {
    fontFamily: F.bold,
    fontSize: 32,
    letterSpacing: 6,
    color: C.accent,
  },
  shareBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 18,
  },
  shareBtnText: { fontFamily: F.semiBold, fontSize: 14, color: C.text },
  waitingRow: { flexDirection: "row", alignItems: "center", gap: 8 },

  roomCodeInput: {
    width: "100%",
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 14,
    textAlign: "center",
    fontFamily: F.bold,
    fontSize: 24,
    letterSpacing: 6,
    color: C.text,
  },

  toggleRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
  },
  stepperSection: { width: "100%", gap: 8 },
  fenInput: {
    width: "100%",
    backgroundColor: C.inputBg,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: C.text,
    fontFamily: F.regular,
    fontSize: 12,
  },
  pgnInput: { minHeight: 60 },
  fenActions: { flexDirection: "row", justifyContent: "flex-end" },
  fenResetBtn: { paddingHorizontal: 10, paddingVertical: 4 },
  fenResetText: { fontFamily: F.semiBold, fontSize: 12, color: C.accent },
  fenBtnDisabled: { opacity: 0.4 },
  fenError: { fontFamily: F.semiBold, fontSize: 12, color: C.danger, width: "100%" },
  stepperDisabled: { opacity: 0.3 },
  stepperLabel: { fontFamily: F.semiBold, fontSize: 13, color: C.subtext },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: C.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    overflow: "hidden",
  },
  stepperBtn: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperBtnText: { fontFamily: F.bold, fontSize: 20, color: C.text },
  stepperValue: { fontFamily: F.bold, fontSize: 16, color: C.text },

  modalActions: { width: "100%", gap: 8 },
  confirmBtn: {
    width: "100%",
    backgroundColor: C.accent,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  confirmBtnText: { fontFamily: F.bold, color: "#1C1C1E", fontSize: 16 },
  modalCancelBtn: {
    width: "100%",
    borderWidth: 1,
    borderColor: C.border,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
  },
  modalCancelBtnText: {
    fontFamily: F.semiBold,
    color: C.subtext,
    fontSize: 15,
  },
})
