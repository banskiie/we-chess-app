import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { C, F } from '@/theme';

// Premium's own colour. Not the orange accent (that means "selected") and not
// the blue study tint (that means "your own work") — a tier needs to be
// recognisable at a glance wherever it appears.
export const PREMIUM = '#E8C468';
export const PREMIUM_MUTED = '#302A1B';

/** Everything the tier includes, in one place so the copy can't drift apart. */
export const PREMIUM_FEATURES: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  { icon: 'radio-outline', text: 'Watch live games as they are played' },
  { icon: 'download-outline', text: "Download other players' games as PGN" },
  { icon: 'pulse-outline', text: 'Analyse deeper, and see three lines at once' },
  { icon: 'git-branch-outline', text: 'Eight variations per position instead of three' },
  { icon: 'color-palette-outline', text: 'Every board theme' },
  { icon: 'cloud-upload-outline', text: 'Analyse a whole game in the cloud' },
];

/**
 * The one upsell surface.
 *
 * Shown IN PLACE of a locked feature rather than instead of the entry point to
 * it: a tab that disappears for free accounts changes the shape of the app on
 * sign-in, and nobody buys what they cannot see. So the door is always there
 * and this is what is behind it.
 *
 * There is no payment provider yet, so the button is deliberately inert and
 * says so — an "Upgrade" that silently does nothing is worse than one that
 * admits it isn't ready.
 */
export function PremiumGate({
  title,
  blurb,
  icon = 'lock-closed',
}: {
  title: string;
  blurb: string;
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  return (
    <ScrollView
      style={s.scroll}
      contentContainerStyle={s.container}
      showsVerticalScrollIndicator={false}
    >
      <View style={s.badge}>
        <Ionicons name={icon} size={26} color={PREMIUM} />
      </View>
      <Text style={s.title}>{title}</Text>
      <Text style={s.blurb}>{blurb}</Text>

      <View style={s.card}>
        <View style={s.cardHeader}>
          <Ionicons name="star" size={14} color={PREMIUM} />
          <Text style={s.cardTitle}>We Chess Premium</Text>
        </View>
        {PREMIUM_FEATURES.map((f) => (
          <View key={f.text} style={s.row}>
            <Ionicons name={f.icon} size={16} color={PREMIUM} style={s.rowIcon} />
            <Text style={s.rowText}>{f.text}</Text>
          </View>
        ))}
      </View>

      <Pressable style={s.cta} disabled accessibilityLabel="Upgrade — not yet available">
        <Text style={s.ctaText}>Upgrade — coming soon</Text>
      </Pressable>
      <Text style={s.foot}>
        Nothing to buy yet — everything above is switched on while the app is
        being built. These are the features that will need a subscription later.
      </Text>
    </ScrollView>
  );
}

/**
 * A one-line strip for a whole screen that is free today and premium later.
 * Sits above the content rather than in place of it — the feature works, this
 * only says what it will cost.
 */
export function PremiumPreviewBar({ text }: { text: string }) {
  return (
    <View style={s.bar}>
      <Ionicons name="star" size={12} color={PREMIUM} />
      <Text style={s.barText} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

/**
 * A small mark on a control that BECOMES premium later.
 *
 * "Soon" rather than "Premium" while the demo has everything unlocked: the
 * point is to show where the tier will fall without implying the control is
 * unavailable, which it isn't.
 */
export function PremiumTag({ label = 'Soon' }: { label?: string }) {
  return (
    <View style={s.tag}>
      <Ionicons name="star" size={10} color={PREMIUM} />
      <Text style={s.tagText}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: C.bg },
  container: { alignItems: 'center', paddingHorizontal: 28, paddingTop: 40, paddingBottom: 32 },
  badge: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: PREMIUM_MUTED,
    borderWidth: 1,
    borderColor: PREMIUM,
  },
  title: { fontFamily: F.bold, fontSize: 19, color: C.text, marginTop: 16, textAlign: 'center' },
  blurb: {
    fontFamily: F.regular,
    fontSize: 14,
    color: C.subtext,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 20,
  },

  card: {
    alignSelf: 'stretch',
    marginTop: 24,
    padding: 16,
    borderRadius: 14,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 },
  cardTitle: {
    fontFamily: F.bold,
    fontSize: 12,
    color: PREMIUM,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 10 },
  rowIcon: { marginTop: 1 },
  rowText: { flex: 1, fontFamily: F.regular, fontSize: 13.5, color: C.text, lineHeight: 19 },

  cta: {
    alignSelf: 'stretch',
    marginTop: 20,
    paddingVertical: 13,
    borderRadius: 11,
    alignItems: 'center',
    backgroundColor: PREMIUM_MUTED,
    borderWidth: 1,
    borderColor: PREMIUM,
    opacity: 0.6,
  },
  ctaText: { fontFamily: F.bold, fontSize: 15, color: PREMIUM },
  foot: {
    fontFamily: F.regular,
    fontSize: 12,
    color: C.placeholder,
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 17,
  },

  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: PREMIUM_MUTED,
    borderBottomWidth: 1,
    borderBottomColor: PREMIUM,
  },
  barText: { flex: 1, fontFamily: F.semiBold, fontSize: 11.5, color: PREMIUM },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: PREMIUM_MUTED,
    borderWidth: 1,
    borderColor: PREMIUM,
  },
  tagText: { fontFamily: F.bold, fontSize: 9.5, color: PREMIUM, letterSpacing: 0.3 },
});
