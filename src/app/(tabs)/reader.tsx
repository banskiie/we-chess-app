import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Chess } from 'chess.js';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import ReplayBoard, { type ReplayStatus } from '@/components/chess/ReplayBoard';
import { C, F } from '@/theme';

const STARTING_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

type ParsedPgn = {
  moves: string[];
  initialFen: string;
  white: string;
  black: string;
  result: string | null;
};

// Replay UCI moves through chess.js's PGN parser. Throws (caught by the
// caller) on malformed PGN — chess.js's own parse error message is passed
// through since it's already specific (e.g. "unexpected token at move 4").
function parsePgn(pgnText: string): ParsedPgn {
  const chess = new Chess();
  chess.loadPgn(pgnText.trim());
  const headers = chess.header();
  const moves = chess
    .history({ verbose: true })
    .map((m) => m.from + m.to + (m.promotion || ''));
  return {
    moves,
    initialFen: headers.FEN || STARTING_FEN,
    white: headers.White && headers.White !== '?' ? headers.White : 'White',
    black: headers.Black && headers.Black !== '?' ? headers.Black : 'Black',
    result: headers.Result && headers.Result !== '*' ? headers.Result : null,
  };
}

const RESULT_LABEL: Record<string, string> = {
  '1-0': 'White wins',
  '0-1': 'Black wins',
  '1/2-1/2': 'Draw',
};

export default function Reader() {
  const [pgnText, setPgnText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedPgn | null>(null);
  const [status, setStatus] = useState<ReplayStatus>({
    atStart: true,
    atEnd: false,
    commentary: null,
  });

  function loadPgnText(text: string) {
    if (!text.trim()) return
    try {
      const result = parsePgn(text)
      if (result.moves.length === 0) {
        setError('No moves found in that PGN.')
        return
      }
      setError(null)
      setStatus({ atStart: true, atEnd: false, commentary: null })
      setParsed(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not parse that PGN.')
    }
  }

  function handleLoad() {
    loadPgnText(pgnText)
  }

  async function handlePickFile() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*', // .pgn has no registered MIME type, so accept anything
        copyToCacheDirectory: true,
      })
      if (result.canceled || !result.assets?.[0]) return

      const text = await new File(result.assets[0].uri).text()
      setPgnText(text)
      loadPgnText(text)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read that file.')
    }
  }

  function handleNewPgn() {
    setParsed(null)
    setError(null)
  }

  if (parsed) {
    const resultLabel = parsed.result ? RESULT_LABEL[parsed.result] ?? parsed.result : null
    return (
      <SafeAreaView style={s.container} edges={['top', 'bottom']}>
        <View style={s.header}>
          <Pressable style={s.backBtn} onPress={handleNewPgn}>
            <Ionicons name="chevron-back" size={18} color={C.subtext} />
            <Text style={s.backBtnText}>New PGN</Text>
          </Pressable>

          <View style={s.playersRow}>
            <View style={s.playerRow}>
              <View style={[s.dot, s.dotWhite]} />
              <Text style={s.playerName} numberOfLines={1}>{parsed.white}</Text>
            </View>
            <Text style={s.vs}>vs</Text>
            <View style={s.playerRow}>
              <View style={[s.dot, s.dotBlack]} />
              <Text style={s.playerName} numberOfLines={1}>{parsed.black}</Text>
            </View>
          </View>

          {status.atStart ? (
            <Text style={[s.headline, s.headlineMuted]} numberOfLines={1}>Game start.</Text>
          ) : status.atEnd && (status.commentary || resultLabel) ? (
            <Text style={s.headline} numberOfLines={2}>
              {status.commentary && (
                <Text>
                  {status.commentary.side} {status.commentary.lead}{' '}
                  <Text style={[s.headlineKey, { color: status.commentary.color }]}>
                    {status.commentary.key}
                  </Text>
                  , {status.commentary.san}.{resultLabel ? ' ' : ''}
                </Text>
              )}
              {resultLabel ? `${resultLabel}.` : ''}
            </Text>
          ) : status.commentary ? (
            <Text style={s.headline} numberOfLines={1}>
              {status.commentary.side} {status.commentary.lead}{' '}
              <Text style={[s.headlineKey, { color: status.commentary.color }]}>
                {status.commentary.key}
              </Text>
              , {status.commentary.san}.
            </Text>
          ) : null}
        </View>

        <ReplayBoard
          moves={parsed.moves}
          initialFen={parsed.initialFen}
          onStatusChange={setStatus}
        />
      </SafeAreaView>
    )
  }

  return (
    <KeyboardAvoidingView
      style={s.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <SafeAreaView style={s.container} edges={['top', 'bottom']}>
        <View style={s.inputHeader}>
          <Ionicons name="search-outline" size={22} color={C.accent} />
          <Text style={s.inputTitle}>Reader</Text>
        </View>
        <Text style={s.inputSubtitle}>
          Paste PGN text below to load it as a replay.
        </Text>

        <TextInput
          style={s.pgnInput}
          value={pgnText}
          onChangeText={(t) => {
            setPgnText(t)
            if (error) setError(null)
          }}
          placeholder={'[White "Player 1"]\n[Black "Player 2"]\n\n1. e4 e5 2. Nf3 Nc6 ...'}
          placeholderTextColor={C.placeholder}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          textAlignVertical="top"
        />

        {error ? <Text style={s.errorText}>{error}</Text> : null}

        <View style={s.actions}>
          <Pressable style={s.secondaryBtn} onPress={handlePickFile}>
            <Ionicons name="document-outline" size={16} color={C.subtext} />
            <Text style={s.secondaryBtnText}>Choose File</Text>
          </Pressable>
          <Pressable
            style={[s.loadBtn, !pgnText.trim() && s.loadBtnDisabled]}
            onPress={handleLoad}
            disabled={!pgnText.trim()}
          >
            <Text style={s.loadBtnText}>Load PGN</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.bg },

  // ── input mode ─────────────────────────────────────────────
  inputHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  inputTitle: { fontFamily: F.bold, fontSize: 28, color: C.text },
  inputSubtitle: {
    fontFamily: F.regular,
    fontSize: 14,
    color: C.subtext,
    paddingHorizontal: 20,
    marginTop: 4,
    marginBottom: 16,
  },
  pgnInput: {
    flex: 1,
    marginHorizontal: 20,
    backgroundColor: C.inputBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.border,
    padding: 14,
    color: C.text,
    fontFamily: F.regular,
    fontSize: 14,
  },
  errorText: {
    fontFamily: F.semiBold,
    fontSize: 13,
    color: C.danger,
    marginHorizontal: 20,
    marginTop: 10,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  secondaryBtnText: { fontFamily: F.semiBold, color: C.subtext, fontSize: 15 },
  loadBtn: {
    flex: 1,
    backgroundColor: C.accent,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  loadBtnDisabled: { opacity: 0.4 },
  loadBtnText: { fontFamily: F.bold, color: '#1C1C1E', fontSize: 15 },

  // ── replay mode (mirrors analysis/[id].tsx) ───────────────
  header: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 2,
    paddingVertical: 4,
  },
  backBtnText: { fontFamily: F.semiBold, fontSize: 13, color: C.subtext },
  playersRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  playerRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotWhite: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#8E8E93' },
  dotBlack: { backgroundColor: '#1C1C1E', borderWidth: 1, borderColor: '#8E8E93' },
  playerName: { fontFamily: F.bold, fontSize: 15, color: C.text, flexShrink: 1 },
  vs: { fontFamily: F.regular, fontSize: 12, color: C.subtext },
  headline: { fontFamily: F.semiBold, fontSize: 14, color: C.text },
  headlineMuted: { color: C.subtext },
  headlineKey: { fontFamily: F.bold },
});
