export const C = {
  // Sampled from the app icon's tile so the icon, splash and app surface are
  // literally the same color — a blue-tinted slate, not a neutral gray.
  // The neutral ramp below is built on that same hue (213°): each surface keeps
  // the lightness it always had, so contrast is unchanged, but nothing reads as
  // a warm gray sitting on a cool background.
  bg: "#1B2026",
  card: "#252C35",
  sheet: "#1F242B",
  accent: "#F4A261",
  accentMuted: "#4A3020",
  text: "#F2F2F7",
  subtext: "#858F9C",
  border: "#313A45",
  handle: "#3D4855",
  danger: "#FF6B6B",
  inputBg: "#252C35",
  placeholder: "#5A646F",
  // Study copies. Blue rather than the orange accent so a scratch copy is
  // distinguishable at a glance from a selected row, which is also tinted.
  // Same 213° hue as the surfaces above, so it sits in the palette rather than
  // on top of it.
  study: "#6EA8DC",
  studyMuted: "#1E2B3B",
  // Broadcast state. Green says this game is being watched right now; the
  // danger red above is what says it is not — the two share one badge, so the
  // colour is the whole signal and has to be readable without the words.
  live: "#5BD68A",
  liveMuted: "rgba(91,214,138,0.14)",
  offAirMuted: "rgba(255,107,107,0.14)",
}

/**
 * How wide a column of text or settings rows is allowed to get.
 *
 * A phone never reaches it. A tablet does, and without it every list row runs
 * the full width of the screen with its label on the far left and its control
 * on the far right — technically responsive, unreadable in practice.
 */
export const MAX_CONTENT_WIDTH = 760

export const F = {
  regular: "SourceSansPro_400Regular",
  semiBold: "SourceSansPro_600SemiBold",
  bold: "SourceSansPro_700Bold",
}
