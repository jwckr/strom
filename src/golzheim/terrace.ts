import type { rhine } from '../terrain/grid'
import { clamp, mix, Path, offset, type XYZ } from '../world/path'
import {
  bays, bed, brink, face, laneEdge, lowerLevel, lowerRoad, promenade, reach, strength, wall, walkRise,
} from './profile'

type Ground = (x: number, z: number) => number
/** The terrain must stay below this line for viewers up to `reach` metres away. */
export type Guard = { line: XYZ[]; reach: number }

/** Largest distance at which the wall is drawn, metres. */
export const wallRange = 360
// The diagonal of a one-metre cell must not carry the upper level across the face.
const cell = Math.SQRT2 + 0.05
/** The upper walk fades into the lawn at both ends of the wall. */
const fade = 6

/**
 * The bake smooths the 2.8 m high flood wall into a grass bank that buries the
 * Robert-Lehr-Ufer. Cut the surveyed step back into the decoded field, in place.
 * Lane, meadow, revetment and river keep their heights. Returns undefined away
 * from the Rheinpark, for example on the long lap.
 */
export function cutTerrace(heights: Int16Array, grid: typeof rhine, route: XYZ[]) {
  const line = promenade(route)
  if (!line) return
  const { X, Z, W, H, stride } = grid
  const xs = line.points.map((p) => p.x),
    zs = line.points.map((p) => p.z)
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 24 - X),
    x1 = Math.min(W, Math.ceil(Math.max(...xs)) + 4 - X)
  const z0 = Math.max(0, Math.floor(Math.min(...zs)) - Z),
    z1 = Math.min(H, Math.ceil(Math.max(...zs)) + 14 - Z)
  for (let j = z0; j <= z1; j++) {
    for (let i = x0; i <= x1; i++) {
      const p = line.locate(i + X, j + Z)
      if (!p || p.right < laneEdge) continue
      const w = strength(p.back)
      if (!w) continue
      // Beside a flight of stairs the wall jumps by two metres. Clear the wider side.
      const inner = Math.min(face(p.back), face(p.back - cell), face(p.back + cell)) - cell
      if (p.right < inner) continue
      const out = brink(p.back)
      const hold = 1 - clamp((p.right - out + 0.4) / 1.4, 0, 1)
      if (!hold) continue
      const k = i + stride * j
      const target = 100 * (lowerLevel(p.back, p.right) - bed)
      heights[k] = Math.min(heights[k], Math.round(mix(heights[k], target, w * hold)))
    }
  }
  return line
}

/** Feet, posts and trunks on the upper walk stand on its surface, not on the cut below it. */
export function onTerrace(raw: Ground, route: XYZ[]): Ground {
  const line = promenade(route)
  if (!line) return raw
  const box = [Infinity, -Infinity, Infinity, -Infinity]
  for (const { x, z } of line.points) {
    box[0] = Math.min(box[0], x - 12)
    box[1] = Math.max(box[1], x + 12)
    box[2] = Math.min(box[2], z - 12)
    box[3] = Math.max(box[3], z + 12)
  }
  return (x, z) => {
    if (x < box[0] || x > box[1] || z < box[2] || z > box[3]) return raw(x, z)
    const p = line.locate(x, z, 12)
    if (!p || p.right <= laneEdge || p.right >= face(p.back)) return raw(x, z)
    const inside = Math.min(bays[0].from - p.back, p.back - bays[bays.length - 1].to)
    // The last cross-section itself belongs to the walk, whatever the rounding.
    if (inside < -0.02) return raw(x, z)
    const t = clamp(inside / fade, 0, 1)
    // Carry the level beside the lane across. The cut already falls away towards the wall here.
    const k = 1 - laneEdge / p.right
    const bank = Math.max(raw(x, z), raw(x - k * p.u, z - k * p.v))
    return mix(bank, p.y + walkRise(p.back, p.right), t * t * (3 - 2 * t))
  }
}

/** Keep coarse terrain triangles below the lower road while the wall is drawn. */
export function guards(ground: Ground, route: XYZ[]): Guard[] {
  if (!promenade(route)) return []
  const lap = new Path(route)
  const at = (back: number, right: number) => {
    const { x, z } = offset(lap.at(lap.length - back, 4.4), right)
    return { x, y: ground(x, z) + 0.21, z }
  }
  const lines: XYZ[][] = []
  for (const share of [0, 0.35, 0.7, 1]) {
    for (const bay of bays) {
      const line: XYZ[] = []
      const from = Math.min(bay.from, reach.from - 4),
        to = Math.max(bay.to, reach.to + 4)
      const n = Math.ceil((from - to) / 4)
      for (let i = 0; i <= n; i++) {
        const back = mix(from, to, i / n)
        const road = lowerRoad(back)
        const near = Math.max(road.left, face(back, bay)) + 0.12
        line.push(at(back, mix(near, road.right, share)))
      }
      lines.push(line)
    }
  }
  return lines.map((line) => ({ line, reach: wallRange }))
}

/** Whether the ground really has the step. The compact fallback terrain does not. */
export function terraced(lap: Path, ground: Ground) {
  const p = lap.at(lap.length - 1700, 4.4)
  const [up, down] = [-wall.depth, 0.5].map((d) => {
    const q = offset(p, face(1700) + d)
    return ground(q.x, q.z)
  })
  return up - down > 2
}
