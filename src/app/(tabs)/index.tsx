import { C, F } from "@/theme"
import Ionicons from "@expo/vector-icons/Ionicons"
import { BlurView } from "expo-blur"
import { router } from "expo-router"
import { useState } from "react"
import { Modal, Pressable, StyleSheet, Text, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"

type ModeId = "bullet" | "blitz" | "rapid"

const MODE_ICONS: Record<
  ModeId,
  React.ComponentProps<typeof Ionicons>["name"]
> = {
  bullet: "flash",
  blitz: "flame",
  rapid: "time",
}

const MODES = [
  {
    id: "bullet" as ModeId,
    label: "Bullet",
    variations: [
      { label: "1 min", minutes: 1, increment: 0 },
      { label: "1 + 1", minutes: 1, increment: 1 },
      { label: "2 + 1", minutes: 2, increment: 1 },
    ],
  },
  {
    id: "blitz" as ModeId,
    label: "Blitz",
    variations: [
      { label: "3 min", minutes: 3, increment: 0 },
      { label: "3 + 2", minutes: 3, increment: 2 },
      { label: "5 min", minutes: 5, increment: 0 },
    ],
  },
  {
    id: "rapid" as ModeId,
    label: "Rapid",
    variations: [
      { label: "10 min", minutes: 10, increment: 0 },
      { label: "15 + 10", minutes: 15, increment: 10 },
      { label: "30 min", minutes: 30, increment: 0 },
    ],
  },
] as const

type Mode = (typeof MODES)[number]
type Variation = Mode["variations"][number]

export default function Games() {
  const [selectedMode, setSelectedMode] = useState<Mode | null>(null)

  function handleLocal(variation: Variation) {
    setSelectedMode(null)
    router.push("/practice")
  }

  function handleFindMatch(_variation: Variation) {
    // placeholder — matchmaking not yet implemented
  }

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.title}>Games</Text>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>QUICK PLAY</Text>

        <View style={styles.modeRow}>
          {MODES.map((mode) => (
            <Pressable
              key={mode.id}
              style={({ pressed }) => [
                styles.modeCard,
                (pressed || selectedMode?.id === mode.id) &&
                  styles.modeCardActive,
              ]}
              onPress={() => setSelectedMode(mode)}
            >
              {({ pressed }) => {
                const active = pressed || selectedMode?.id === mode.id
                return (
                  <>
                    <Ionicons
                      name={MODE_ICONS[mode.id]}
                      size={48}
                      color={active ? C.accent : C.subtext}
                    />
                    <Text
                      style={[
                        styles.modeName,
                        { color: active ? C.accent : C.subtext },
                      ]}
                    >
                      {mode.label}
                    </Text>
                  </>
                )
              }}
            </Pressable>
          ))}
        </View>
      </View>

      <Modal
        visible={selectedMode !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedMode(null)}
      >
        <View style={styles.sheetWrapper}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSelectedMode(null)}
          >
            <BlurView tint="dark" />
          </Pressable>
          <View style={styles.sheet}>
            <View style={styles.sheetLabel}>
              {selectedMode && (
                <Ionicons
                  name={MODE_ICONS[selectedMode.id]}
                  size={24}
                  color={C.accent}
                />
              )}
              <Text style={styles.sheetTitle}>{selectedMode?.label}</Text>
            </View>

            {selectedMode?.variations.map((variation) => (
              <View key={variation.label} style={styles.variationRow}>
                <Text style={styles.variationLabel}>{variation.label}</Text>

                <View style={styles.variationActions}>
                  <Pressable
                    style={styles.onlineBtn}
                    onPress={() => handleFindMatch(variation)}
                  >
                    <Text style={styles.onlineBtnText}>Online</Text>
                  </Pressable>
                  <Pressable
                    style={styles.localBtn}
                    onPress={() => handleLocal(variation)}
                  >
                    <Text style={styles.localBtnText}>Local</Text>
                  </Pressable>
                </View>
              </View>
            ))}

            <Pressable
              style={styles.cancelButton}
              onPress={() => setSelectedMode(null)}
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg, padding: 20 },

  title: { fontFamily: F.bold, fontSize: 28, marginBottom: 24, color: C.text },

  section: { marginBottom: 24 },
  sectionLabel: {
    fontFamily: F.bold,
    fontSize: 11,
    color: C.subtext,
    letterSpacing: 1.2,
    marginBottom: 12,
  },

  modeRow: { flexDirection: "row", gap: 8 },
  modeCard: {
    flex: 1,
    backgroundColor: C.card,
    borderRadius: 14,
    paddingVertical: 18,
    alignItems: "center",
    gap: 6,
  },
  modeCardActive: {
    backgroundColor: "#3A2810",
  },
  modeName: { fontFamily: F.regular, fontSize: 14 },

  sheetWrapper: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 40,
    gap: 4,
    shadowColor: "#000",
    shadowOpacity: 0.4,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: -4 },
    elevation: 16,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    alignSelf: "center",
    marginBottom: 16,
  },
  sheetLabel: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 10,
    gap: 4,
  },
  sheetTitle: {
    fontFamily: F.bold,
    fontSize: 28,
    color: C.text,
    textAlign: "center",
  },

  variationRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  variationLabel: { fontFamily: F.semiBold, fontSize: 16, color: C.text },
  variationActions: { flexDirection: "row", gap: 8 },

  onlineBtn: {
    backgroundColor: "#2D5A3D",
    borderWidth: 1,
    borderColor: "#4A8C62",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  onlineBtnText: { fontFamily: F.bold, color: "#A8D5B5", fontSize: 14 },

  localBtn: {
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  localBtnText: { fontFamily: F.bold, color: C.subtext, fontSize: 14 },

  cancelButton: {
    marginTop: 12,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: "center",
  },
  cancelText: { fontFamily: F.regular, fontSize: 16, color: C.subtext },
})
