import type { Circuit } from './course'
import { clamp, offset, wrap, type Section } from './path'

export interface Orbit {
  /** Radians measured from directly behind the bike, positive towards rider's right. */
  yaw: number
  lift: number
  zoom: number
}

export const initialOrbit: Orbit = { yaw: -0.31, lift: 0.41, zoom: 1 }

type Band = readonly [from: number, through: number, left: number, right?: number]

// The swept prisms in tools/clearance include the full vertical range of the
// orbit, branches in the wind and both versions of the terrain. Use gentle
// envelopes rather than breathing in and out at every individual fence post.
const limits: Record<Circuit['id'], readonly Band[]> = {
  seentour: [
    [0, 25876, 2.38],
    [118, 166, 1.65],
    [7564, 7585, 2.0, 2.38],
    [21794, 21920, 1.62],
    [22135, 22165, 1.95, 2.15],
    [22643, 22712, 1.67, 2.38],
  ],
  haxterberg: [
    [0, 24528, 2.46],
    // Neptune fountain, then the lane between the houses behind the market.
    [612, 634, 1.95],
    [663, 676, 1.2],
    [6861, 6907, 1.65],
    [15204, 15236, 1.65],
  ],
  grafenberg: [
    [6786, 6810, 2.67, 2.54],
    [11057, 11083, 2.67, 2.16],
    [18379, 18407, 2.67, 2.54],
  ],
  havel: [
    [0, 22140, 2.63, 1.78],
    // At Havelchaussee the sign for Messe Nord leaves 1.875 m on the right,
    // including the space we reserve for the lens.
    [8755, 8785, 2.63, 1.46],
    [11855, 11895, 2.63, 1.55],
    [16105, 16150, 2.63, 1.55],
    [18470, 18515, 2.63, 1.67],
    [19010, 19315, 2.35, 1.3],
    [20520, 20590, 2.35, 1.4],
    [20755, 20858, 2.35, 1.67],
  ],
  city: [
    [2200, 3560, 1.55],
    [3640, 5330, 2.14],
    // Broad shoots near the right lens limit the space in a photo orbit.
    [5060, 5090, 2.14, 2.08],
    [5560, 6980, 1.55],
    [7110, 7980, 2.14],
    [7850, 7890, 2.14, 2.08],
  ],
  north: [
    [2200, 3560, 1.55],
    [3630, 7820, 2.03],
    [7395, 7425, 2.03, 1.95],
    [7890, 8870, 1.92],
    [8630, 8660, 1.92, 1.84],
    [9100, 9130, 2.58, 2.67],
    [9430, 10990, 1.55],
    [11090, 11820, 2.23],
    [11920, 12090, 1.92],
  ],
  long: [
    [2990, 3060, 2.4],
    [4630, 6990, 1.3],
    [13750, 16265, 2.67, 2.03],
    [16730, 16900, 1.3],
    [17170, 17410, 2.5, 2.67],
    [17730, 18940, 1.3],
    [21960, 22030, 2.5],
    [24410, 24700, 1.17, 2.67],
    [25650, 25740, 2.5],
    [27970, 28440, 2.4],
  ],
}

export function photoRoom(course: Circuit, metres: number, right: boolean) {
  const s = wrap(metres, course.length)
  const open = 2.67
  let room = open
  for (const [a, b, l, r = l] of limits[course.id]) {
    const distance = Math.max(0, a - s, s - b)
    const blend = clamp(1 - distance / 64, 0, 1)
    room = Math.min(room, open - (open - (right ? r : l)) * blend * blend * (3 - 2 * blend))
  }
  return room
}

/** Move on an ellipse centred on the rider. The lens compensates for
 * narrowing paths, keeping the whole bicycle in frame at neutral zoom. */
export function photoCamera(course: Circuit, s: number, p: Section, orbit: Orbit, aspect: number) {
  const { yaw, lift, zoom } = orbit
  const side = Math.sin(yaw)
  const ahead = -Math.cos(yaw)
  const room = photoRoom(course, s, side > 0)
  const radius = 1 / Math.hypot(side / room, ahead / 3.45)
  const focus = 0.86 + 0.27 * clamp(zoom - 1, 0, 1)
  const rise = clamp(lift + 0.74 * clamp((2.35 - radius) / 1.2, 0, 1), -0.25, 2.08 - focus)
  const target = offset(p, 0, focus)
  const y = focus + rise + (course.grade(s) / 100) * ahead * radius
  const eye = offset(p, side * radius, y, ahead * radius)
  const span = Math.max(1.39, (0.88 + 0.41 * Math.abs(side)) / aspect)
  const fov = clamp((Math.atan(span / (Math.hypot(radius, rise) * zoom)) * 360) / Math.PI, 19, 104)
  return { eye, target, fov }
}
