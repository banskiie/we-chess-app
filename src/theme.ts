export const C = {
  // Brand navy, not a neutral slate — the ramp below is built on this hue
  // (~219°) at rising lightness, so a surface further from the background
  // reads as literally lighter navy rather than as a different, grayer color
  // sitting on top of it.
  bg: "#1E3C72",
  card: "#2A4A7A",
  sheet: "#1A3566",
  accent: "#FF8C00",
  accentMuted: "#3D2810",
  text: "#F4F1EA",
  subtext: "#9FB0CE",
  border: "#3B5C90",
  handle: "#4A6BA0",
  danger: "#FF6B6B",
  inputBg: "#2A4A7A",
  placeholder: "#6E85AC",
  // Study copies. Gold rather than the orange accent so a scratch copy is
  // distinguishable at a glance from a selected row, which is also tinted.
  study: "#FFD700",
  studyMuted: "#3D3410",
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
