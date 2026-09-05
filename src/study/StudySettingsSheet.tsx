import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F } from '@/theme';
import { PremiumTag } from '@/components/PremiumGate';
import { BOARD_THEMES, useBoardTheme } from '@/stores/boardThemeStore';
import { DEPTH_STEP, MAX_DEPTH, MIN_DEPTH, type StudySettings } from './useStudySettings';

export type StudySettingsSheetProps = {
  visible: boolean;
  onClose: () => void;
  onFlip: () => void;
  settings: StudySettings;
  // The Games-list depth row only makes sense where there IS a games list, so
  // the Study tab opts in and the post-game analysis screen leaves it out.
  showScanDepth?: boolean;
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
  showScanDepth = false,
}: StudySettingsSheetProps) {
  const {
    showArrows,
    setShowArrows,
    bestLines,
    changeBestLines,
    moveDepth,
    changeMoveDepth,
    scanDepth,
    changeScanDepth,
    isPremium,
    maxDepth,
    maxLines,
  } = settings;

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
            {!isPremium ? <PremiumTag /> : null}
            <View style={s.swatches}>
              {BOARD_THEMES.map((t) => {
                const locked = t.premium && !isPremium;
                return (
                  <Pressable
                    key={t.id}
                    disabled={locked}
                    onPress={() => setTheme(t.id)}
                    accessibilityLabel={`${t.name} board${locked ? ' (premium)' : ''}`}
                    style={[
                      s.swatch,
                      theme.id === t.id && s.swatchActive,
                      locked && s.swatchLocked,
                    ]}
                  >
                    <View style={[s.swatchHalf, { backgroundColor: t.colors.white }]} />
                    <View style={[s.swatchHalf, { backgroundColor: t.colors.black }]} />
                    {locked ? (
                      <View style={s.swatchLockWrap}>
                        <Ionicons name="lock-closed" size={10} color="#FFFFFF" />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={s.settingRow}>
            <Ionicons name="arrow-forward-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Show move arrows</Text>
            <Switch
              value={showArrows}
              onValueChange={setShowArrows}
              trackColor={{ false: C.border, true: C.accent }}
              thumbColor="#F2F2F7"
              ios_backgroundColor={C.border}
            />
          </View>

          {/* Segmented rather than a slider: a slider would mean pulling in
              @react-native-community/slider, a native module and therefore
              another rebuild, to pick between three discrete values. */}
          <View style={[s.settingRow, !showArrows && s.settingRowOff]}>
            <Ionicons name="git-branch-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Best lines</Text>
            {!isPremium ? <PremiumTag /> : null}
            {/* Locked choices stay on screen, marked, rather than the control
                quietly having fewer of them — a range that just ends looks
                like the app's limit rather than the tier's. */}
            <View style={s.segmented}>
              {[1, 2, 3].map((n) => {
                const locked = n > maxLines;
                return (
                  <Pressable
                    key={n}
                    disabled={!showArrows || locked}
                    onPress={() => changeBestLines(n)}
                    style={[
                      s.segment,
                      bestLines === n && s.segmentActive,
                      locked && s.segmentLocked,
                    ]}
                  >
                    {locked ? (
                      <Ionicons name="lock-closed" size={11} color={C.placeholder} />
                    ) : (
                      <Text style={[s.segmentText, bestLines === n && s.segmentTextActive]}>
                        {n}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Raising either depth doesn't discard anything: rows store the depth
              they were searched at, so deeper work is kept and only the
              shallower positions are re-analysed. */}
          <View style={[s.settingRow, !showScanDepth && s.settingRowLast]}>
            <Ionicons name="pulse-outline" size={20} color={C.text} />
            <Text style={s.settingLabel}>Move analysis depth</Text>
            {!isPremium && moveDepth >= maxDepth ? <PremiumTag /> : null}
            <DepthStepper value={moveDepth} onChange={changeMoveDepth} max={maxDepth} />
          </View>

          {showScanDepth ? (
            <View style={[s.settingRow, s.settingRowLast]}>
              <Ionicons name="list-outline" size={20} color={C.text} />
              <Text style={s.settingLabel}>Games list depth</Text>
              {!isPremium && scanDepth >= maxDepth ? <PremiumTag /> : null}
              <DepthStepper value={scanDepth} onChange={changeScanDepth} max={maxDepth} />
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

// A compact -/+ stepper. Depth is a range rather than a handful of choices, so
// a segmented control (as used for the line count) would be unwieldy here.
function DepthStepper({
  value,
  onChange,
  max,
}: {
  value: number;
  onChange: (n: number) => void;
  // The tier's ceiling, which may be below MAX_DEPTH. The "+" shows a lock
  // there rather than the usual grey, so it reads as something you could have
  // rather than the end of the scale.
  max: number;
}) {
  const clamp = (n: number) => Math.max(MIN_DEPTH, Math.min(max, n));
  const atMax = value >= max;
  return (
    <View style={s.stepper}>
      <Pressable
        style={[s.stepBtn, value <= MIN_DEPTH && s.stepBtnDisabled]}
        disabled={value <= MIN_DEPTH}
        onPress={() => onChange(clamp(value - DEPTH_STEP))}
      >
        <Ionicons name="remove" size={16} color={C.text} />
      </Pressable>
      <Text style={s.stepValue}>{value}</Text>
      <Pressable
        style={[s.stepBtn, atMax && s.stepBtnDisabled]}
        disabled={atMax}
        onPress={() => onChange(clamp(value + DEPTH_STEP))}
      >
        <Ionicons
          name={atMax && max < MAX_DEPTH ? 'lock-closed' : 'add'}
          size={atMax && max < MAX_DEPTH ? 13 : 16}
          color={C.text}
        />
      </Pressable>
    </View>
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
  segmentLocked: { opacity: 0.5 },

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
  swatchLocked: { opacity: 0.55 },
  swatchHalf: { flex: 1 },
  swatchLockWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  segmentActive: { backgroundColor: C.accent },
  segmentText: { fontFamily: F.bold, fontSize: 14, color: C.subtext },
  segmentTextActive: { color: '#1C1C1E' },

  stepper: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  stepBtn: {
    width: 30,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    backgroundColor: C.card,
  },
  stepBtnDisabled: { opacity: 0.35 },
  // Fixed width so the row doesn't shift as the number goes 8 -> 10 -> 12.
  stepValue: {
    minWidth: 26,
    textAlign: 'center',
    fontFamily: F.bold,
    fontSize: 15,
    color: C.text,
  },
  // flex:1 pushes the Switch to the far edge and lets long labels wrap.
  settingLabel: { flex: 1, fontFamily: F.semiBold, fontSize: 15, color: C.text },
});
