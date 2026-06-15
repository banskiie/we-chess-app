// Time-control presets. These are a CLIENT-SIDE grouping only — the backend
// just stores initialTimeMs + incrementMs. (Separate from the game `mode`
// field, which is normal | tournament for the anti-cheat rule.)
// No ELO/rating logic yet.

export type TimeControl = { initialTimeMs: number; incrementMs: number }
export type Category = "bullet" | "blitz" | "rapid" | "custom"

export function tc(minutes: number, incSeconds: number): TimeControl {
  return { initialTimeMs: minutes * 60_000, incrementMs: incSeconds * 1_000 }
}

export const PRESETS: Record<
  Exclude<Category, "custom">,
  { label: string; tc: TimeControl }[]
> = {
  bullet: [
    { label: "1+0", tc: tc(1, 0) },
    { label: "2+1", tc: tc(2, 1) },
  ],
  blitz: [
    { label: "3+0", tc: tc(3, 0) },
    { label: "3+2", tc: tc(3, 2) },
    { label: "5+0", tc: tc(5, 0) },
  ],
  rapid: [
    { label: "10+0", tc: tc(10, 0) },
    { label: "15+10", tc: tc(15, 10) },
  ],
}

// Standard category bounds (for labels/grouping):
// bullet < 3 min · blitz 3–<10 min · rapid ≥ 10 min · custom = user-entered.
