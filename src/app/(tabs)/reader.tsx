import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ReplayBoard, { type PgnLoadResult } from '@/components/chess/ReplayBoard';
import { C, F } from '@/theme';

// The paste/upload UI lives inside ReplayBoard's own PGN editor (opened via
// the magnifying-glass button in its controls row) — this screen just holds
// whatever PGN is currently loaded. whiteLabel/blackLabel are left unset
// unless the loaded PGN actually named the players — ReplayBoard falls back
// to plain "White"/"Black" itself.
export default function Reader() {
  const [loaded, setLoaded] = useState<PgnLoadResult | null>(null);

  return (
    <SafeAreaView style={s.container} edges={['top']}>
      <View style={s.content}>
        <Text style={s.title}>Reader</Text>

        <View style={s.boardWrap}>
          <ReplayBoard
            moves={loaded?.moves ?? []}
            initialFen={loaded?.initialFen}
            whiteLabel={loaded?.whiteLabel}
            blackLabel={loaded?.blackLabel}
            onPgnLoad={setLoaded}
          />
        </View>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  // Same top padding as the Games tab's scroll container so the header sits
  // at the same height as every other tab — no bottom padding, and no
  // horizontal padding, since the board needs to fill down to (and across)
  // the edges of the screen (the tab bar already reserves the bottom safe
  // area, and the title gets its own horizontal inset instead).
  content: { flex: 1, paddingTop: 20 },

  title: { fontFamily: F.bold, fontSize: 28, marginBottom: 24, paddingHorizontal: 20, color: C.text },

  boardWrap: { flex: 1 },
});
