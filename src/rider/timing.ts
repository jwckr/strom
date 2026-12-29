/** Shared by the training clock and model, without importing Three into the ride engine. */
export const DRINK_DURATION_S = 6.6
export const BOTTLE_GAP_MS = Math.round((DRINK_DURATION_S + 1) * 1000)
/** The usual frame, and the slowest one that still has to show the right direction. */
export const FRAME_S = 1 / 60
export const SLOWEST_FRAME_S = 1 / 30

/** Animation cue points use the ride's active clock. They carry no sensor data. */
export function validBottleMoves(value: unknown, seconds: number): value is number[] {
  const end = Math.round(seconds * 1000)
  if (!Array.isArray(value) || value.length > Math.floor(end / BOTTLE_GAP_MS) + 1) return false
  let first = 0
  for (const ms of value) {
    if (!Number.isSafeInteger(ms) || ms < first || ms > end) return false
    first = ms + BOTTLE_GAP_MS
  }
  return true
}

export function bottleAt(starts: readonly number[], seconds: number) {
  let low = 0,
    high = starts.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (starts[mid] <= seconds * 1000) low = mid + 1
    else high = mid
  }
  return low ? drinkPhase(seconds, starts[low - 1] / 1000) : 0
}

/** Clip time advances only when the caller's animation clock does. */
export function drinkPhase(seconds: number, start: number) {
  const phase = (seconds - start) / DRINK_DURATION_S
  return phase > 0 && phase < 1 ? phase : 0
}
