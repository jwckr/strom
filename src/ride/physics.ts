const GRAVITY = 9.81
const ROLLING_COEFFICIENT = 0.004
const DRAG = 0.5 * 1.225 * 0.32 // ½ ρ CdA, still air
const EFFICIENCY = 0.97
const MAX_DRIVE_N = 220
const STEPS_PER_SECOND = 20
/** Firm but unhurried braking on a dry road. Bends announce themselves this early. */
export const BRAKING = 2.2 // m/s²

interface Motion {
  speedMps: number
  distanceM: number
  ascentM: number
}

// For mean speed u, resistance R and k = dt / (2m):
// u = (v0 - kR) + kP/u. Solve the quadratic instead of dividing by v0 at rest.
function meanSpeed(base: number, k: number, wheelWatts: number): number {
  if (wheelWatts === 0) return base
  const limited = base + k * MAX_DRIVE_N
  if (limited * MAX_DRIVE_N <= wheelWatts) return limited
  return (base + Math.sqrt(base * base + 4 * k * wheelWatts)) / 2
}

/** One recording interval, at most one second. Distances follow the road surface. */
export function move(
  initial: Motion,
  seconds: number,
  powerW: number,
  massKg: number,
  gradeAt: (distanceM: number) => number,
  limitAt?: (distanceM: number) => number,
  /** A stopped trainer can freeze its clock at the same instant as its distance. */
  onStop?: (afterSeconds: number) => void,
): Motion {
  let { speedMps, distanceM, ascentM } = initial
  const steps = Math.ceil(seconds * STEPS_PER_SECOND)
  const dt = seconds / steps
  const k = dt / (2 * massKg)
  const wheelWatts = powerW * EFFICIENCY

  for (let i = 0; i < steps; i++) {
    const slope = gradeAt(distanceM + speedMps * dt / 2) / 100
    const cos = 1 / Math.hypot(1, slope)
    const sin = slope * cos
    const base = speedMps - k * massKg * GRAVITY * (sin + ROLLING_COEFFICIENT * cos)
    // Predict the midpoint speed, then correct the quadratic drag at that speed.
    const predicted = Math.max(0, meanSpeed(base - k * DRAG * speedMps ** 2, k, wheelWatts))
    const mean = meanSpeed(base - k * DRAG * predicted ** 2, k, wheelWatts)
    let next = 2 * mean - speedMps
    if (limitAt) {
      const limit = limitAt(distanceM + speedMps * dt)
      if (next > limit) {
        // Brake ahead of a bend. A ride resumed at an older, higher speed slows down
        // at the same rate instead of jumping to the limit.
        next = Math.max(limit, Math.min(next, speedMps - BRAKING * dt))
        distanceM += (dt * (speedMps + next)) / 2
        ascentM += Math.max(0, ((dt * (speedMps + next)) / 2) * sin)
        speedMps = next
        continue
      }
    }
    // If the bike stops inside this step, integrate only up to the stop.
    const ds = next < 0 ? dt * speedMps ** 2 / (2 * (speedMps - next)) : dt * mean
    distanceM += ds
    ascentM += Math.max(0, ds * sin)
    if (onStop && next <= 0) {
      // As in ds above, velocity falls linearly in the last integration step.
      const last = speedMps === 0 ? 0 : dt * speedMps / (speedMps - next)
      onStop(Math.min(seconds, i * dt + last))
      speedMps = 0
      break
    }
    speedMps = Math.max(0, next)
    if (speedMps === 0 && ds === 0) break
  }
  return { speedMps, distanceM, ascentM }
}
