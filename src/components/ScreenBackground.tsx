import { ImageBackground, StyleSheet, type ViewProps } from 'react-native';
import { C } from '@/theme';

/**
 * The patterned page behind the screens you pass through rather than work in —
 * the welcome menu, sign-in, register, and the two PIN screens.
 *
 * It keeps C.bg underneath the image: the pattern is drawn on the same cream,
 * so anything the image does not cover (a frame before it decodes, an aspect
 * ratio that leaves a sliver) matches instead of flashing white.
 *
 * Not applied to the board, the game list or Study on purpose — a pattern
 * behind dense content fights with it.
 */
export function ScreenBackground({ style, children, ...rest }: ViewProps) {
  return (
    <ImageBackground
      source={require('@/assets/images/background.png')}
      style={[s.bg, style]}
      resizeMode="cover"
      {...rest}
    >
      {children}
    </ImageBackground>
  );
}

const s = StyleSheet.create({
  bg: { flex: 1, backgroundColor: C.bg },
});
