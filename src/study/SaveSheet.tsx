import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F } from '@/theme';

/** What the viewer chose to save, and under what identity. */
export type SavePayload =
  | { kind: 'game'; white: string; black: string; date: string; result: string }
  | { kind: 'study'; name: string };

export type SaveDefaults = {
  white?: string;
  black?: string;
  date?: string;
  result?: string;
  /** Study name — the Event tag, for a row that was saved as a study before. */
  name?: string;
};

const RESULTS: { value: string; label: string }[] = [
  { value: '1-0', label: '1–0' },
  { value: '0-1', label: '0–1' },
  { value: '1/2-1/2', label: '½–½' },
  { value: '*', label: 'Ongoing' },
];

/** Today as PGN writes dates: YYYY.MM.DD. */
export function todayPgnDate(now: Date = new Date()): string {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('.');
}

// Accepts what people actually type — dots, dashes or slashes — and normalises
// to the dots PGN uses. Returns null when it isn't a date at all, so the sheet
// can say so rather than writing a tag no reader will understand.
function normalizeDate(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/.exec(t);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}.${String(mo).padStart(2, '0')}.${String(d).padStart(2, '0')}`;
}

type Stage = 'choose' | 'game' | 'study';

/**
 * The Save window.
 *
 * Two ways to keep what's on the board, because they are two different things:
 * a GAME is a record of who played what, when, and how it ended; a STUDY is a
 * named piece of work. Either way it gets an identity of its own — without one
 * every row in the library reads the same, which is exactly what makes a shared
 * PGN useless to whoever receives it.
 */
export function SaveSheet({
  visible,
  defaults,
  busy,
  canShare,
  onSave,
  onShare,
  onClose,
}: {
  visible: boolean;
  defaults: SaveDefaults;
  /** A save is in flight — the sheet stays up, disabled, until it lands. */
  busy?: boolean;
  canShare?: boolean;
  onSave: (payload: SavePayload) => void;
  onShare?: () => void;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>('choose');
  const [white, setWhite] = useState('');
  const [black, setBlack] = useState('');
  const [date, setDate] = useState('');
  const [result, setResult] = useState('*');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Refill from the open game every time the sheet is opened, not once on
  // mount: the sheet outlives the game it was opened for.
  useEffect(() => {
    if (!visible) return;
    setStage('choose');
    setError(null);
    setWhite(defaults.white ?? '');
    setBlack(defaults.black ?? '');
    setDate(defaults.date || todayPgnDate());
    setResult(defaults.result || '*');
    setName(defaults.name ?? '');
    // Deliberately keyed on `visible` alone — reacting to `defaults` would
    // overwrite what the viewer has typed as the library reloads underneath.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const submitGame = () => {
    if (!white.trim() && !black.trim()) {
      setError('Give at least one player a name, so you can tell this game from the others.');
      return;
    }
    const d = normalizeDate(date);
    if (!d) {
      setError('That date needs to look like 2026.09.05.');
      return;
    }
    setError(null);
    onSave({
      kind: 'game',
      white: white.trim() || 'White',
      black: black.trim() || 'Black',
      date: d,
      result,
    });
  };

  const submitStudy = () => {
    if (!name.trim()) {
      setError('A study needs a name — it is how you find it again, and what your coach sees.');
      return;
    }
    setError(null);
    onSave({ kind: 'study', name: name.trim() });
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={s.root}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={s.backdrop} onPress={busy ? undefined : onClose} />
        <View style={s.sheet}>
          <View style={s.handle} />

          <View style={s.header}>
            {stage !== 'choose' ? (
              <Pressable
                hitSlop={10}
                onPress={() => {
                  setStage('choose');
                  setError(null);
                }}
                disabled={busy}
              >
                <Ionicons name="chevron-back" size={20} color={C.text} />
              </Pressable>
            ) : (
              <View style={s.headerSpacer} />
            )}
            <Text style={s.title}>
              {stage === 'game' ? 'Save as game' : stage === 'study' ? 'Save as study' : 'Save'}
            </Text>
            <Pressable hitSlop={10} onPress={onClose} disabled={busy}>
              <Ionicons name="close" size={20} color={C.subtext} />
            </Pressable>
          </View>

          <ScrollView keyboardShouldPersistTaps="handled" style={s.body}>
            {stage === 'choose' ? (
              <>
                <Choice
                  icon="trophy-outline"
                  tint={C.accent}
                  label="Save as game"
                  hint="Both players, the date and the result — a record of a game that was played."
                  onPress={() => setStage('game')}
                />
                <Choice
                  icon="flask-outline"
                  tint={C.study}
                  label="Save as study"
                  hint="Give it a name. Lines you are working through, kept together under one title."
                  onPress={() => setStage('study')}
                />
                {canShare && onShare ? (
                  <Choice
                    icon="share-social-outline"
                    tint={C.subtext}
                    label="Share PGN"
                    hint="Send it as it stands — variations included — without saving it here."
                    onPress={onShare}
                  />
                ) : null}
              </>
            ) : stage === 'game' ? (
              <>
                <Field
                  label="White"
                  value={white}
                  onChangeText={setWhite}
                  placeholder="White player"
                />
                <Field
                  label="Black"
                  value={black}
                  onChangeText={setBlack}
                  placeholder="Black player"
                />
                <Field
                  label="Date"
                  value={date}
                  onChangeText={setDate}
                  placeholder="2026.09.05"
                  keyboardType="numbers-and-punctuation"
                />
                <Text style={s.fieldLabel}>Result</Text>
                <View style={s.resultRow}>
                  {RESULTS.map((r) => (
                    <Pressable
                      key={r.value}
                      style={[s.resultBtn, result === r.value && s.resultBtnOn]}
                      onPress={() => setResult(r.value)}
                    >
                      <Text style={[s.resultText, result === r.value && s.resultTextOn]}>
                        {r.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </>
            ) : (
              <Field
                label="Study name"
                value={name}
                onChangeText={setName}
                placeholder="Sicilian — my repertoire"
                autoFocus
              />
            )}

            {error ? <Text style={s.error}>{error}</Text> : null}
          </ScrollView>

          {stage !== 'choose' ? (
            <Pressable
              style={({ pressed }) => [s.saveBtn, (pressed || busy) && s.saveBtnPressed]}
              onPress={stage === 'game' ? submitGame : submitStudy}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator size="small" color="#1C1C1E" />
              ) : (
                <>
                  <Ionicons name="checkmark" size={17} color="#1C1C1E" />
                  <Text style={s.saveBtnText}>Save</Text>
                </>
              )}
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Choice({
  icon,
  tint,
  label,
  hint,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  label: string;
  hint: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={({ pressed }) => [s.choice, pressed && s.choicePressed]} onPress={onPress}>
      <View style={[s.choiceIcon, { borderColor: tint }]}>
        <Ionicons name={icon} size={18} color={tint} />
      </View>
      <View style={s.choiceText}>
        <Text style={s.choiceLabel}>{label}</Text>
        <Text style={s.choiceHint}>{hint}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={C.placeholder} />
    </Pressable>
  );
}

function Field({
  label,
  ...input
}: { label: string } & React.ComponentProps<typeof TextInput>) {
  return (
    <View style={s.field}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput
        style={s.input}
        placeholderTextColor={C.placeholder}
        autoCapitalize="words"
        autoCorrect={false}
        {...input}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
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
    paddingBottom: 24,
    maxHeight: '85%',
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    marginBottom: 10,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerSpacer: { width: 20 },
  title: { fontFamily: F.bold, fontSize: 16, color: C.text },
  body: { marginTop: 12 },

  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: C.card,
    marginBottom: 10,
  },
  choicePressed: { backgroundColor: C.border },
  choiceIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceText: { flex: 1 },
  choiceLabel: { fontFamily: F.bold, fontSize: 15, color: C.text },
  choiceHint: { fontFamily: F.regular, fontSize: 12, color: C.subtext, marginTop: 2 },

  field: { marginBottom: 12 },
  fieldLabel: {
    fontFamily: F.semiBold,
    fontSize: 12,
    color: C.subtext,
    marginBottom: 6,
  },
  input: {
    backgroundColor: C.inputBg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: C.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: C.text,
    fontFamily: F.regular,
    fontSize: 15,
  },

  resultRow: { flexDirection: 'row', gap: 6, marginBottom: 4 },
  resultBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 9,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  resultBtnOn: { backgroundColor: C.accent, borderColor: C.accent },
  resultText: { fontFamily: F.semiBold, fontSize: 13, color: C.subtext },
  resultTextOn: { color: '#1C1C1E' },

  error: { fontFamily: F.semiBold, fontSize: 12.5, color: C.danger, marginTop: 4 },

  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 14,
    paddingVertical: 13,
    borderRadius: 11,
    backgroundColor: C.accent,
  },
  saveBtnPressed: { opacity: 0.75 },
  saveBtnText: { fontFamily: F.bold, fontSize: 15, color: '#1C1C1E' },
});
