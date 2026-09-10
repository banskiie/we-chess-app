import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F } from '@/theme';

/** What the viewer chose to save, and under what identity. */
export type SavePayload = (
  | { kind: 'game'; white: string; black: string; date: string; result: string }
  | { kind: 'study'; name: string }
) & {
  /** Write back into the open entry rather than creating another one. Only
   *  offered when there IS an existing entry to write back into. */
  overwrite: boolean;
};

export type SaveDefaults = {
  /** What the open entry is called, when saving could update it in place.
   *  Absent means there is nothing to overwrite and the choice is not shown. */
  existingName?: string;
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
  { value: '*', label: '·' },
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
//
// A field of "?" is part of the format, not a typo: PGN writes an unknown month
// or day that way, so "1862.??.??" is an ordinary date in any historical
// database. Refusing it made every such game impossible to re-save, since the
// sheet pre-fills the date it read from the game itself.
function normalizeDate(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d{4}|\?{1,4})[.\-/](\d{1,2}|\?{1,2})[.\-/](\d{1,2}|\?{1,2})$/.exec(t);
  if (!m) return null;
  const field = (raw: string, width: number, min: number, max: number) => {
    if (raw.startsWith('?')) return '?'.repeat(width);
    const n = Number(raw);
    return n >= min && n <= max ? String(n).padStart(width, '0') : null;
  };
  const y = field(m[1], 4, 1, 9999);
  const mo = field(m[2], 2, 1, 12);
  const d = field(m[3], 2, 1, 31);
  if (y == null || mo == null || d == null) return null;
  return `${y}.${mo}.${d}`;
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
 *
 * Structurally this mirrors the notes sheet in StudyBoard, which is the pattern
 * in this app that is known to take typing inside a Modal. It deliberately has
 * NO ScrollView: on Android that swallows the keyboard resize, so the sheet
 * stops lifting and the field — and the Save button under it — end up beneath
 * the keyboard, unreachable. Every stage is kept short enough not to need one.
 *
 * The two platforms then need OPPOSITE things, which is why the root is
 * conditional. Android resizes the window when the keyboard opens, so a plain
 * View is already lifted and a KeyboardAvoidingView on top of that fights it.
 * iOS does not resize at all — the keyboard overlays the app — so without a
 * KeyboardAvoidingView a bottom sheet simply ends up underneath it.
 */
export function SaveSheet({
  visible,
  defaults,
  busy,
  canShare,
  onSave,
  onShare,
  onDownload,
  onClose,
}: {
  visible: boolean;
  defaults: SaveDefaults;
  /** A save is in flight — the sheet stays up, disabled, until it lands. */
  busy?: boolean;
  canShare?: boolean;
  onSave: (payload: SavePayload) => void;
  onShare?: () => void;
  onDownload?: () => void;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>('choose');
  const [white, setWhite] = useState('');
  const [black, setBlack] = useState('');
  const [date, setDate] = useState('');
  const [result, setResult] = useState('*');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Defaults to updating: someone who opened Save on a game they already saved
  // almost always means "keep working on this one", and the alternative is a
  // library slowly filling with near-identical copies.
  const [overwrite, setOverwrite] = useState(true);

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
    setOverwrite(true);
    // Deliberately keyed on `visible` alone — reacting to `defaults` would
    // overwrite what the viewer has typed as the library reloads underneath.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // What a stage still needs before it can be saved. Drives the DISABLED state
  // of the button rather than only an error after the fact: a button that is
  // visibly not ready says "type a name" far better than one that silently
  // does nothing when you press it.
  const missing =
    stage === 'study'
      ? !name.trim()
      : stage === 'game'
        ? !white.trim() && !black.trim()
        : false;

  const submit = () => {
    if (stage === 'study') {
      if (!name.trim()) return;
      setError(null);
      onSave({ kind: 'study', name: name.trim(), overwrite });
      return;
    }
    const d = normalizeDate(date);
    if (!d) {
      setError('That date needs to look like 2026.09.06, or 1862.??.?? if you only know the year.');
      return;
    }
    setError(null);
    onSave({
      kind: 'game',
      white: white.trim() || 'White',
      black: black.trim() || 'Black',
      date: d,
      result,
      overwrite,
    });
  };

  // See the note above: iOS needs the sheet lifted, Android must be left alone.
  const Root = Platform.OS === 'ios' ? KeyboardAvoidingView : View;
  const rootProps = Platform.OS === 'ios' ? ({ behavior: 'padding' } as const) : {};

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {/* Backdrop is a SIBLING of the sheet, not its parent, so a tap on a
          field inside can't fall through and dismiss it mid-edit. */}
      <Root style={s.root} {...rootProps}>
        <Pressable style={s.backdrop} onPress={busy ? undefined : onClose} />
        <View style={s.sheet}>
          <View style={s.handle} />

          <View style={s.header}>
            {stage === 'choose' ? (
              <View style={s.headerBtn} />
            ) : (
              <Pressable
                style={s.headerBtn}
                hitSlop={8}
                disabled={busy}
                onPress={() => {
                  setStage('choose');
                  setError(null);
                }}
              >
                <Ionicons name="chevron-back" size={20} color={C.text} />
              </Pressable>
            )}
            <Text style={s.title}>
              {stage === 'game' ? 'Save as game' : stage === 'study' ? 'Save as study' : 'Save'}
            </Text>
            <Pressable style={s.headerBtn} hitSlop={8} onPress={onClose} disabled={busy}>
              <Ionicons name="close" size={20} color={C.subtext} />
            </Pressable>
          </View>

          {stage === 'choose' ? (
            <View style={s.choices}>
              <Choice
                icon="trophy-outline"
                tint={C.accent}
                label="Save as game"
                hint="Players, date and result — a record of a game that was played."
                onPress={() => setStage('game')}
              />
              <Choice
                icon="flask-outline"
                tint={C.study}
                label="Save as study"
                hint="Give it a name. Lines you are working through, under one title."
                onPress={() => setStage('study')}
              />
              {canShare && onShare ? (
                <Choice
                  icon="share-social-outline"
                  tint={C.subtext}
                  label="Share PGN"
                  hint="Send it as it stands, variations included, without saving."
                  onPress={onShare}
                />
              ) : null}
              {/* Separate from Share on purpose: this one keeps the file, rather
                  than handing it to another app. Getting a PGN onto the phone
                  used to mean opening the share sheet and sending it somewhere. */}
              {onDownload ? (
                <Choice
                  icon="download-outline"
                  tint={C.subtext}
                  label="Download PGN"
                  hint="Save the file to a folder on this phone, openable from your file manager."
                  onPress={onDownload}
                />
              ) : null}
            </View>
          ) : (
            <View style={s.form}>
              {/* autoFocus only on the single-field stage. Opening the keyboard
                  on the taller game form would push its own Save button against
                  the keyboard edge before the viewer has typed anything. */}
              {stage === 'study' ? (
                <Field
                  label="Study name"
                  value={name}
                  onChangeText={(t) => {
                    setName(t);
                    if (error) setError(null);
                  }}
                  placeholder="Sicilian — my repertoire"
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={submit}
                />
              ) : (
                <>
                  {/* Side by side: two short fields stacked would push the
                      Result row under the keyboard on a small screen. */}
                  <View style={s.pair}>
                    <View style={s.pairHalf}>
                      <Field
                        label="White"
                        value={white}
                        onChangeText={setWhite}
                        placeholder="White"
                      />
                    </View>
                    <View style={s.pairHalf}>
                      <Field
                        label="Black"
                        value={black}
                        onChangeText={setBlack}
                        placeholder="Black"
                      />
                    </View>
                  </View>
                  <Field
                    label="Date"
                    value={date}
                    onChangeText={(t) => {
                      setDate(t);
                      if (error) setError(null);
                    }}
                    placeholder={todayPgnDate()}
                  />
                  <Text style={s.fieldLabel}>Result</Text>
                  <View style={s.resultRow}>
                    {RESULTS.map((r) => (
                      <Pressable
                        key={r.value}
                        style={[s.resultBtn, result === r.value && s.resultBtnOn]}
                        onPress={() => setResult(r.value)}
                        accessibilityLabel={r.value === '*' ? 'Unfinished' : r.value}
                      >
                        <Text style={[s.resultText, result === r.value && s.resultTextOn]}>
                          {r.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}

              {/* Only when there is something to overwrite. With no existing
                  entry there is no decision to make, and an inert toggle is
                  worse than no toggle. */}
              {defaults.existingName ? (
                <View style={s.targetRow}>
                  <TargetOption
                    label={`Update "${defaults.existingName}"`}
                    selected={overwrite}
                    onPress={() => setOverwrite(true)}
                  />
                  <TargetOption
                    label="Save as new"
                    selected={!overwrite}
                    onPress={() => setOverwrite(false)}
                  />
                </View>
              ) : null}

              {/* One line, always in the same place, so it can't push the
                  buttons around as it appears and disappears. */}
              <Text style={[s.hint, error ? s.hintError : null]} numberOfLines={2}>
                {error ??
                  (stage === 'study'
                    ? 'The name is what you and your coach see in the list.'
                    : missing
                      ? 'Name at least one player, so you can tell this game from the others.'
                      : // Once it CAN be saved, the useful thing to say is which
                        // of the two things the button is about to do.
                        overwrite && defaults.existingName
                        ? 'Saving replaces the game you have open.'
                        : 'Saving adds a new game to your library.')}
              </Text>

              <View style={s.actions}>
                <Pressable style={s.cancelBtn} onPress={onClose} disabled={busy}>
                  <Text style={s.cancelText}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [
                    s.saveBtn,
                    (missing || busy) && s.saveBtnOff,
                    pressed && s.saveBtnPressed,
                  ]}
                  onPress={submit}
                  disabled={missing || busy}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#1C1C1E" />
                  ) : (
                    <>
                      <Ionicons name="checkmark" size={17} color="#1C1C1E" />
                      <Text style={s.saveText}>Save</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </Root>
    </Modal>
  );
}

/** One half of the update/new choice. A segmented pair, not a switch: both
 *  options are named, so neither is the unlabelled "other" one. */
function TargetOption({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[s.target, selected && s.targetOn]}
      onPress={onPress}
      accessibilityState={{ selected }}
    >
      <Ionicons
        name={selected ? 'radio-button-on' : 'radio-button-off'}
        size={14}
        color={selected ? C.accent : C.placeholder}
      />
      <Text style={[s.targetText, selected && s.targetTextOn]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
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
  headerBtn: { width: 28, alignItems: 'flex-start' },
  title: { fontFamily: F.bold, fontSize: 16, color: C.text },

  choices: { marginTop: 12 },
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

  form: { marginTop: 14 },
  pair: { flexDirection: 'row', gap: 10 },
  pairHalf: { flex: 1 },
  field: { marginBottom: 10 },
  fieldLabel: {
    fontFamily: F.semiBold,
    fontSize: 11.5,
    color: C.subtext,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 5,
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

  resultRow: { flexDirection: 'row', gap: 6 },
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

  targetRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  target: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
  },
  targetOn: { borderColor: C.accent },
  targetText: { flex: 1, fontFamily: F.semiBold, fontSize: 12.5, color: C.subtext },
  targetTextOn: { color: C.text },

  hint: {
    fontFamily: F.regular,
    fontSize: 12,
    color: C.placeholder,
    marginTop: 10,
    minHeight: 32,
    lineHeight: 16,
  },
  hintError: { fontFamily: F.semiBold, color: C.danger },

  actions: { flexDirection: 'row', gap: 10 },
  cancelBtn: {
    paddingVertical: 13,
    paddingHorizontal: 20,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
  saveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    borderRadius: 11,
    backgroundColor: C.accent,
  },
  saveBtnPressed: { opacity: 0.75 },
  saveBtnOff: { opacity: 0.4 },
  saveText: { fontFamily: F.bold, fontSize: 15, color: '#1C1C1E' },
});
