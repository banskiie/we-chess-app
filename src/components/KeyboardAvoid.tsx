import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, StyleSheet, View, type ViewProps } from 'react-native';

/**
 * A View that keeps what is inside it clear of the on-screen keyboard, by
 * padding its own bottom by exactly as much as the keyboard covers it.
 *
 * Every screen and sheet with a text field sits inside one of these, and it
 * exists because React Native's own KeyboardAvoidingView was being used with
 * `behavior={Platform.OS === 'ios' ? 'padding' : undefined}` — trusting Android
 * to shrink the window for the keyboard by itself. It no longer does. The app
 * draws edge-to-edge (React Native 0.85 makes it so, dialogs included), and an
 * edge-to-edge window is handed the keyboard's size to deal with rather than
 * being resized around it. So on Android nothing moved at all: fields near the
 * bottom of a screen, and every sheet, ended up under the keyboard.
 *
 * Why not KeyboardAvoidingView with "padding" on both platforms: it works out
 * the overlap from its position relative to its PARENT, which is only right
 * when the parent happens to start at the top of the screen. This measures
 * itself on the screen, so it is right anywhere — inside a tab, under a header,
 * or in a Modal. Checked on each of those by feeding the app a keyboard event
 * with a known top edge and measuring where the content ended up.
 *
 * It also cannot over-correct on a phone that DOES still resize the window: a
 * resized view no longer reaches down under the keyboard, so the overlap it
 * measures is zero and it adds nothing.
 */
export function KeyboardAvoid({ style, onLayout, children, ...rest }: ViewProps) {
  const ref = useRef<View>(null);
  // Top edge of the keyboard on screen, or null while it is hidden.
  const keyboardTop = useRef<number | null>(null);
  const [inset, setInset] = useState(0);

  const update = useCallback(() => {
    const top = keyboardTop.current;
    if (top == null) {
      setInset(0);
      return;
    }
    // measure(), not measureInWindow(). On Android the latter still subtracts
    // the status bar height from y — a leftover from before edge-to-edge, when
    // the window began below it — so on an ordinary screen it put the view 50dp
    // higher than it is and left the bottom 50dp of it under the keyboard.
    // Inside a Modal it happens to be right, which is how the mistake hides.
    // pageY is the real position on screen in both, the same coordinates the
    // keyboard's own screenY is given in.
    ref.current?.measure((_x, _y, _w, height, _pageX, pageY) => {
      // Measured against the view's OUTER frame, which the padding added here
      // does not change — so applying it cannot trigger a second, different
      // measurement.
      setInset(Math.max(0, Math.round(pageY + height - top)));
    });
  }, []);

  useEffect(() => {
    // iOS announces the keyboard before it moves, so the content can move with
    // it; Android only says so once it is up.
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subs = [
      Keyboard.addListener(show, (e) => {
        keyboardTop.current = e.endCoordinates.screenY;
        update();
      }),
      Keyboard.addListener(hide, () => {
        keyboardTop.current = null;
        update();
      }),
    ];
    // Already up when this mounted — a sheet whose field focuses itself opens
    // after the keyboard has been asked for.
    const metrics = Keyboard.metrics();
    if (metrics) {
      keyboardTop.current = metrics.screenY;
      update();
    }
    return () => subs.forEach((s) => s.remove());
  }, [update]);

  // Added on top of whatever bottom padding the view already has, so that
  // spacing still sits between the last control and the keyboard.
  const flat = StyleSheet.flatten(style) ?? {};
  const base = Number(flat.paddingBottom ?? flat.paddingVertical ?? flat.padding ?? 0) || 0;

  return (
    <View
      ref={ref}
      style={[style, inset > 0 && { paddingBottom: base + inset }]}
      onLayout={(e) => {
        // A new size or position changes how much of it the keyboard covers.
        update();
        onLayout?.(e);
      }}
      {...rest}
    >
      {children}
    </View>
  );
}
