import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Updates from 'expo-updates';

import { LANGUAGES, useLanguage, useT, type LanguageTag } from '@/i18n';
import { C, F } from '@/theme';

/**
 * Pick the app's language.
 *
 * Each row is labelled in its OWN language, with the English name underneath —
 * someone hunting for their language scans for a word they recognise, and
 * "German" is no use to a reader who only knows "Deutsch". The English line is
 * there for the opposite case: finding the way back after choosing wrong.
 *
 * A switch takes effect immediately for text. Arabic also flips the writing
 * direction, which React Native can only apply when the view tree is built, so
 * that one reloads the app rather than half-applying and looking broken.
 */
export function LanguageSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useT();
  const current = useLanguage((s) => s.language);
  const setLanguage = useLanguage((s) => s.setLanguage);

  async function choose(tag: LanguageTag) {
    if (tag === current) return onClose();
    const needsRestart = await setLanguage(tag);
    onClose();
    if (!needsRestart) return;

    // Reload rather than ask. React Native fixes writing direction when the
    // view hierarchy is built, so switching to or from Arabic needs the tree
    // rebuilt — and telling someone to "close the app and open it again" is
    // unreliable advice on Android, where swiping it out of Recents usually
    // leaves the process alive and the direction unchanged. It then looks like
    // the setting simply did not work.
    //
    // Worded in the language just chosen: it is the first thing that language
    // says to them.
    try {
      await Updates.reloadAsync();
    } catch {
      // Reload is unavailable in some contexts. Fall back to asking, which is
      // what this used to do unconditionally.
      Alert.alert(t('settings.restartTitle'), t('settings.restartBody'));
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.root}>
        <Pressable style={s.backdrop} onPress={onClose} />
        <View style={s.sheet}>
          <View style={s.handle} />
          <Text style={s.title}>{t('settings.language')}</Text>

          <ScrollView style={s.list} showsVerticalScrollIndicator={false}>
            {LANGUAGES.map((l, i) => {
              const selected = l.tag === current;
              return (
                <Pressable
                  key={l.tag}
                  style={({ pressed }) => [
                    s.row,
                    i > 0 && s.rowDivided,
                    pressed && s.rowPressed,
                  ]}
                  onPress={() => choose(l.tag)}
                >
                  <View style={s.rowText}>
                    <Text style={[s.label, selected && s.labelSelected]}>{l.label}</Text>
                    <Text style={s.english}>{l.english}</Text>
                  </View>
                  {selected ? (
                    <Ionicons name="checkmark" size={20} color={C.accent} />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>

          <Pressable style={s.close} onPress={onClose}>
            <Text style={s.closeText}>{t('common.close')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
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
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingBottom: 12,
    maxHeight: '80%',
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: C.handle,
    marginTop: 10,
  },
  title: {
    fontFamily: F.bold,
    fontSize: 18,
    color: C.text,
    textAlign: 'center',
    marginTop: 12,
    marginBottom: 8,
  },
  list: { paddingHorizontal: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    // 56 clears the 48dp minimum tap target with room to spare.
    minHeight: 56,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 12,
  },
  rowDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border },
  rowPressed: { backgroundColor: C.card },
  rowText: { flex: 1, gap: 2 },
  label: { fontFamily: F.semiBold, fontSize: 16, color: C.text },
  labelSelected: { color: C.accent },
  english: { fontFamily: F.regular, fontSize: 12.5, color: C.subtext },
  close: { alignSelf: 'center', paddingVertical: 14, paddingHorizontal: 24, minHeight: 48 },
  closeText: { fontFamily: F.semiBold, fontSize: 15, color: C.subtext },
});
