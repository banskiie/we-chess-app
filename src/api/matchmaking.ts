import { api } from "./client"
import type { TimeControl } from "@/chess/timeControls"

// POST /matchmaking/join — enter the pool for a given time control. The pairing
// worker matches two waiting players and pushes `game_found` over the /lobby
// socket. Idempotent server-side: re-joining drops any prior queue entry first.
export const joinQueue = (tc: TimeControl) =>
  api.post<{ detail: string; queue: string }>("/matchmaking/join", tc).then((r) => r.data)

// POST /matchmaking/leave — leave the given time control's queue, or ALL queues
// if no time control is passed (server treats a missing initialTimeMs that way).
export const leaveQueue = (tc?: TimeControl) =>
  api.post<{ detail: string }>("/matchmaking/leave", tc ?? {}).then((r) => r.data)
