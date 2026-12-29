import type { Euler } from 'three'
import { mix, wrap, type Path, type Section } from './path'

/** Signed change of heading per metre. Sample equally far on either side
 * of the contact patch to avoid leaning too early and exiting a bend upright.
 * The bike faces -Z, so a right bend rotates both yaw and roll negatively. */
function curvature(back: Section, front: Section, spacing: number) {
  const sin = back.dz * front.dx - back.dx * front.dz
  const cos = back.dx * front.dx + back.dz * front.dz
  return Math.atan2(sin, cos) / spacing
}

const bends = new WeakMap<Path, Float32Array>()

/** The wheels follow the surveyed path. The centre of mass takes time
 * to move across the frame in a tight S bend. Bound the change in signed
 * curvature to 0.0018 per square metre (~0.184 rad/s at 36 km/h).
 *
 * The two envelopes agree everywhere the original curvature is smooth.
 * Traverse the loop in both directions so an isolated spike is softened
 * symmetrically, with no delay at the apex or step at the start line.
 */
function bankProfile(path: Path) {
  const n = Math.ceil(path.length)
  const dx = path.length / n
  const forward = Array.from({ length: n }, (_, i) => path.ride(i * dx, 4 * dx))
  const upper = Float32Array.from(forward, (_, i) =>
    curvature(forward[(i + n - 4) % n], forward[(i + 4) % n], 8 * dx),
  )
  const lower = upper.slice()
  const delta = 0.0018 * dx
  function limit(i: number, prev: number) {
    upper[i] = Math.max(upper[i], upper[prev] - delta)
    lower[i] = Math.min(lower[i], lower[prev] + delta)
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) limit(i, i === 0 ? n - 1 : i - 1)
    for (let i = n - 1; i >= 0; i--) limit(i, i === n - 1 ? 0 : i + 1)
  }
  for (let i = 0; i < n; i++) upper[i] = (upper[i] + lower[i]) * 0.5
  bends.set(path, upper)
  return upper
}

export function bendAt(path: Path, s: number) {
  if (!path.closed || path.length < 32) return curvature(path.at(s - 4, 4), path.at(s + 4, 4), 8)
  const values = bends.get(path) ?? bankProfile(path)
  const station = wrap((s * values.length) / path.length, values.length)
  const i = Math.floor(station)
  return mix(values[i], values[(i + 1) % values.length], station - i)
}

export const MAX_BANK = 0.23

/** Equilibrium bank from lateral acceleration. Ease into the rig's measured
 * clearance limit over the last two degrees, including at downhill speeds. */
export function bankAngle(curvature: number, speedMps: number, limit = MAX_BANK) {
  if (speedMps <= 0) return 0
  const rad = Math.atan((curvature * speedMps ** 2) / 9.81)
  const knee = 0.84 * limit
  const excess = Math.abs(rad) - knee
  if (excess <= 0) return rad
  return Math.sign(rad) * (knee + (limit - knee) * Math.tanh(excess / (limit - knee)))
}

export function orientRider(rotation: Euler, p: Section, grade: number, bend: number, speedMps: number) {
  rotation.set(Math.atan(grade / 100), Math.atan2(-p.dx, -p.dz), bankAngle(bend, speedMps), 'YXZ')
}
