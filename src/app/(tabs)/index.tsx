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
import { useMatchmaking } from "@/socket/useMatchmaking"
import { useCustomRoom } from "@/socket/useCustomRoom"
import { useT } from "@/i18n"
import { KeyboardAvoid } from "@/components/KeyboardAvoid"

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
  const t = useT();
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

  function handleCustomLocal() {
    if (navigating) return
    setNavigating(true)
    setCustomModalVisible(false)
    router.push({
      pathname: "/local-game",
      params: {
        minutes: String(infiniteTime ? 0 : editMinutes),
        increment: String(infiniteTime ? 0 : editIncrement),
      },
    })
  }

  function handleCustomCancel() {
    setCustomModalVisible(false)
  }

  async function handleCreateRoom() {
    if (creatingRoom) return
    setCreatingRoom(true)
    try {
      const code = await createRoom(
        infiniteTime ? tc(0, 0) : tc(editMinutes, editIncrement),
        "normal",
      )
      setCustomModalVisible(false)
      setHostRoomCode(code)
    } catch (err) {
      Alert.alert(
        "Custom Online Room",
        err instanceof Error ? err.message : t('home.couldNotCreateRoom'),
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
        err instanceof Error ? err.message : t('home.couldNotJoinRoom'),
      )
    } finally {
      setJoiningRoom(false)
    }
  }

  function handleJoinCancel() {
    setJoinModalVisible(false)
  }

  // The mode id doubles as its translation key ('bullet' -> home.bullet), so
  // the label never has to be carried alongside it.
  const modeLabel = selection?.modeId ? t(`home.${selection.modeId}`) : undefined

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
      >
        <Text style={styles.title}>{t('home.title')}</Text>

        {MODES.map((mode) => (
          <View key={mode.id} style={styles.modeGroup}>
            <View style={styles.modeHeader}>
              <Ionicons
                name={MODE_ICONS[mode.id]}
                size={18}
                color={C.subtext}
              />
              <Text style={styles.modeTitle}>{t(`home.${mode.id}`)}</Text>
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
            <Text style={styles.modeTitle}>{t('home.custom')}</Text>
          </View>

          <Pressable style={styles.customCard} onPress={handleCustomCardPress}>
            <Ionicons name="create-outline" size={16} color={C.subtext} />
            <Text style={styles.variationLabel}>{t('home.createCustom')}</Text>
          </Pressable>

          <Pressable style={styles.joinRoomCard} onPress={handleJoinCardPress}>
            <Ionicons name="key-outline" size={16} color={C.accent} />
            <Text style={styles.joinRoomText}>{t('home.joinByCode')}</Text>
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
                <Text style={styles.primaryBtnText}>{t('home.playLocal')}</Text>
              )}
            </Pressable>
            <Pressable style={styles.secondaryBtn} onPress={handleOnline}>
              <Text style={styles.secondaryBtnText}>{t('home.findMatch')}</Text>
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
            <Text style={styles.modalTitle}>{t('home.customTimeControl')}</Text>

            <Pressable
              style={styles.toggleRow}
              onPress={() => setInfiniteTime((v) => !v)}
            >
              <Text style={styles.stepperLabel}>{t('home.noTimeLimit')}</Text>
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
              <Text style={styles.stepperLabel}>{t('home.timePerSide')}</Text>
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
              <Text style={styles.stepperLabel}>{t('home.incrementPerMove')}</Text>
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

            {/* Local first, and green — the same order and colouring the home
                screen gives these two, so the pair reads the same way wherever
                it appears rather than swapping meaning between screens. */}
            <View style={styles.modalActions}>
              <Pressable
                style={styles.primaryBtn}
                onPress={handleCustomLocal}
                disabled={navigating}
              >
                {navigating ? (
                  <ActivityIndicator size="small" color="#A8D5B5" />
                ) : (
                  <Text style={styles.primaryBtnText}>{t('home.playLocal')}</Text>
                )}
              </Pressable>
              <Pressable
                style={styles.confirmBtn}
                onPress={handleCreateRoom}
                disabled={creatingRoom}
              >
                {creatingRoom ? (
                  <ActivityIndicator size="small" color="#1C1C1E" />
                ) : (
                  <Text style={styles.confirmBtnText}>{t('home.createOnlineRoom')}</Text>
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
        {/* Keeps the card — the code field and the Join button under it —
            above the keyboard, which otherwise covers its lower half. */}
        <KeyboardAvoid style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{t('home.joinRoom')}</Text>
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
        </KeyboardAvoid>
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
  variationCellActive: { backgroundColor: C.accentMuted },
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
