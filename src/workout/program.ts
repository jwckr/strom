/** Extra behaviour for a workout approved before starting. Never part of a recording.
 * A restart follows a confirmed release on the same link. */
export type Program = { easyMaxBpm?: number; restart: boolean }

/** First step of a pulse warm-up or a gentle return from a stop. */
export function easyStart(watts: number) {
  return Math.min(watts, Math.max(25, Math.round((0.6 * watts) / 5) * 5))
}

/** At most one planned level every 15 seconds. The final level is actually ridden. */
export function warmupTarget(endW: number, elapsed: number, duration: number) {
  const start = easyStart(endW)
  const steps = Math.max(1, Math.ceil(duration / 15) - 1)
  const step = Math.min(steps, Math.floor(elapsed / 15))
  return start + ((endW - start) * step) / steps
}

/** Without heart rate, follow the timer. If still above the rider's easy band, reach
 * the low setting earlier. Reaching it is not evidence that heart rate has settled. */
export function cooldownTarget(
  fromW: number,
  endW: number,
  elapsed: number,
  duration: number,
  aboveSeconds: number,
) {
  const steps = Math.max(1, Math.ceil(duration / 15))
  const progress = elapsed + aboveSeconds / 2
  // Match exact step boundaries after summing many fractional packet intervals.
  const step = Math.min(steps, 1 + Math.floor((progress * steps) / duration + 1e-9))
  return fromW - (Math.max(0, fromW - endW) * step) / steps
}
