import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F } from '@/theme';
import { BOARD_THEMES, useBoardTheme } from '@/stores/boardThemeStore';
import { ANALYSIS_DEPTH, MAX_BEST_LINES, type StudySettings } from './useStudySettings';

export type StudySettingsSheetProps = {
  visible: boolean;
  onClose: () => void;
  onFlip: () => void;
  settings: StudySettings;
};

/**
 * Board settings, shared by the Study tab and the post-game analysis screen.
 * Deliberately stays open while you use it: flipping the board is something you
 * do repeatedly, and the board is visible behind the backdrop.
 */
export function StudySettingsSheet({
  visible,
  onClose,
  onFlip,
  settings,
}: StudySettingsSheetProps) {
  const { showArrows, setShowArrows, showEngine, setShowEngine, bestLines, changeBestLines } =
    settings;

  const theme = useBoardTheme((s) => s.theme);
  const setTheme = useBoardTheme((s) => s.setTheme);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {/* Backdrop is a SIBLING of the sheet, not its parent, so a tap on a row
          inside the sheet can't fall through and dismiss it. */}
      <View style={s.modalRoot}>
        <Pressable style={s.backdrop} onPress={onClose} />
        <View style={s.sheet}>
          <View style={s.sheetHandle} />
          <Text style={s.sheetTitle}>Board settings</Text>

          <Pressable
            style={({ pressed }) => [s.settingRow, pressed && s.settingRowPressed]}
            onPress={onFlip}
          >
            <Ionicons name="swap-vertical-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Flip board</Text>
          </Pressable>

          {/* Swatches rather than a list: the thing being chosen is a colour,
              so showing the colour is the whole label. */}
          <View style={s.settingRow}>
            <Ionicons name="color-palette-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Board</Text>
            <View style={s.swatches}>
              {BOARD_THEMES.map((t) => (
                <Pressable
                  key={t.id}
                  onPress={() => setTheme(t.id)}
                  accessibilityLabel={`${t.name} board`}
                  style={[s.swatch, theme.id === t.id && s.swatchActive]}
                >
                  <View style={[s.swatchHalf, { backgroundColor: t.colors.white }]} />
                  <View style={[s.swatchHalf, { backgroundColor: t.colors.black }]} />
                </Pressable>
              ))}
            </View>
          </View>

          {/* Hides the engine's output — arrows, eval bar, best lines and the
              move-quality marks — without stopping it. The search still runs and
              its results are still stored, so this is a clean board to think
              against, not a different analysis. */}
          <View style={s.settingRow}>
            <Ionicons name="eye-off-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Show engine analysis</Text>
            <Switch
              value={showEngine}
              onValueChange={setShowEngine}
              trackColor={{ false: C.border, true: C.accent }}
              thumbColor="#F2F2F7"
              ios_backgroundColor={C.border}
            />
          </View>

          <View style={[s.settingRow, !showEngine && s.settingRowOff]}>
            <Ionicons name="arrow-forward-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Show move arrows</Text>
            <Switch
              value={showArrows && showEngine}
              onValueChange={setShowArrows}
              disabled={!showEngine}
              trackColor={{ false: C.border, true: C.accent }}
              thumbColor="#F2F2F7"
              ios_backgroundColor={C.border}
            />
          </View>

          {/* Segmented rather than a slider: a slider would mean pulling in
              @react-native-community/slider, a native module and therefore
              another rebuild, to pick between three discrete values. */}
          <View style={[s.settingRow, (!showArrows || !showEngine) && s.settingRowOff]}>
            <Ionicons name="git-branch-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Best lines</Text>
            <View style={s.segmented}>
              {Array.from({ length: MAX_BEST_LINES }, (_, i) => i + 1).map((n) => (
                <Pressable
                  key={n}
                  disabled={!showArrows || !showEngine}
                  onPress={() => changeBestLines(n)}
                  style={[s.segment, bestLines === n && s.segmentActive]}
                >
                  <Text style={[s.segmentText, bestLines === n && s.segmentTextActive]}>{n}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Stated, not adjustable. Every eval in the app comes from a search
              at this depth, which is what makes two games' numbers comparable —
              saying so is more useful than a control that could break it. */}
          <View style={[s.settingRow, s.settingRowLast]}>
            <Ionicons name="pulse-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Analysis depth</Text>
            <View style={s.depthPill}>
              <Text style={s.depthValue}>{ANALYSIS_DEPTH}</Text>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheet: {
    backgroundColor: C.sheet,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 28,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    marginBottom: 12,
  },
  sheetTitle: {
    fontFamily: F.bold,
    fontSize: 13,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  // Fixed height rather than vertical padding: the Switch has a taller
  // intrinsic height than a text row, so equal padding still produced unequal
  // rows. Pinning the height makes every row identical whatever it contains.
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.border,
  },
  settingRowPressed: { backgroundColor: C.card },
  settingRowLast: { borderBottomWidth: 0 },
  settingRowOff: { opacity: 0.4 }, // arrows switched off — line count is moot
  segmented: {
    flexDirection: 'row',
    borderRadius: 8,
    backgroundColor: C.card,
    overflow: 'hidden',
  },
  segment: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 34,
  },

  swatches: { flexDirection: 'row', gap: 6 },
  swatch: {
    width: 26,
    height: 26,
    borderRadius: 6,
    overflow: 'hidden',
    flexDirection: 'row',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchActive: { borderColor: C.accent },
  swatchHalf: { flex: 1 },
  segmentActive: { backgroundColor: C.accent },
  segmentText: { fontFamily: F.bold, fontSize: 14, color: C.subtext },
  segmentTextActive: { color: '#1C1C1E' },

  depthPill: {
    minWidth: 34,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: C.card,
    alignItems: 'center',
  },
  depthValue: { fontFamily: F.bold, fontSize: 15, color: C.text },

  // flex:1 pushes the Switch to the far edge and lets long labels wrap.
  settingLabel: { flex: 1, fontFamily: F.semiBold, fontSize: 15, color: C.text },
});
