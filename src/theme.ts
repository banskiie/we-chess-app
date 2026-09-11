export const C = {
  // Light, warm and orange, after the other We Chess app: a cream page, white
  // cards with a firm grey outline, and orange for anything you can act on.
  // The cream is what lets a white card read as a card at all — on a pure
  // white page it would only be an outline.
  bg: "#F4F1EA",
  card: "#FFFFFF",
  sheet: "#FFFFFF",
  accent: "#EF7030",
  // A pale wash of the accent, behind whatever is selected or active.
  accentMuted: "#FDE8DA",
  text: "#2B2622",
  subtext: "#6E675E",
  border: "#CFC7B8",
  handle: "#CFC7B8",
  danger: "#FF6B6B",
  inputBg: "#FFFFFF",
  placeholder: "#A39B8F",
  // Study copies. Gold rather than the orange accent so a scratch copy is
  // distinguishable at a glance from a selected row, which is also tinted.
  // A deep, old gold: the bright one it replaced disappeared on a light page.
  study: "#B8860B",
  studyMuted: "#FBF1D0",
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
