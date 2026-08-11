import { forwardRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
  type TextInputProps,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C } from '@/theme';

/**
 * A password field with a reveal toggle.
 *
 * The eye sits *inside* the field rather than beside it, so callers can pass the
 * exact same `style` they use for their other inputs and get an identically
 * sized row. To make that work the incoming style is split: box properties
 * (border, padding, background) go on the wrapper, text properties (font, size,
 * colour) go on the TextInput, which is otherwise transparent.
 *
 * `secureTextEntry` is owned here and deliberately not accepted as a prop —
 * that's the whole point of the component.
 */

// Only the text keys the app's input styles actually use. Anything not listed
// stays on the wrapper, which is the right default for box properties.
const TEXT_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'color', 'letterSpacing'] as const;

function splitStyle(style: StyleProp<TextStyle>): { box: ViewStyle; text: TextStyle } {
  const flat = (StyleSheet.flatten(style) ?? {}) as Record<string, unknown>;
  const box: Record<string, unknown> = {};
  const text: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(flat)) {
    if ((TEXT_KEYS as readonly string[]).includes(k)) text[k] = v;
    else box[k] = v;
  }
  return { box: box as ViewStyle, text: text as TextStyle };
}

const PasswordInput = forwardRef<TextInput, Omit<TextInputProps, 'secureTextEntry'>>(
  function PasswordInput({ style, ...props }, ref) {
    const [visible, setVisible] = useState(false);
    const { box, text } = splitStyle(style);

    return (
      <View style={[styles.wrap, box]}>
        <TextInput
          ref={ref}
          style={[styles.input, text]}
          placeholderTextColor={C.placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={!visible}
          {...props}
        />
        <Pressable
          hitSlop={10}
          onPress={() => setVisible((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={visible ? 'Hide password' : 'Show password'}
        >
          <Ionicons
            name={visible ? 'eye-off-outline' : 'eye-outline'}
            size={20}
            color={C.subtext}
          />
        </Pressable>
      </View>
    );
  },
);

export default PasswordInput;

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // The wrapper carries the padding from the caller's style, so the field itself
  // must contribute none — Android's TextInput has a default vertical padding.
  input: { flex: 1, padding: 0, color: C.text },
});
