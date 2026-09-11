import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';
import { C, F } from '@/theme';

/**
 * Copyright line shown at the bottom of the auth pages and Settings.
 * The year is read at render time so it never needs updating — these screens
 * mount fresh often enough that a long-running session can't show a stale year.
 */
export default function CopyrightFooter({ style }: { style?: StyleProp<TextStyle> }) {
  return (
    <Text style={[styles.text, style]}>© {new Date().getFullYear()} We Chess Live</Text>
  );
}

const styles = StyleSheet.create({
  text: {
    fontFamily: F.regular,
    fontSize: 12,
    color: C.placeholder,
    textAlign: 'center',
    paddingVertical: 12,
  },
});
