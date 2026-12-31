import { ShapeUtils, Vector2 } from 'three'
import { circuits, type Circuit } from '../world/course'
import { mix, offset, type XYZ } from '../world/path'
import { bridgeLawns } from '../zoopark/banks'
import type { Field } from './field'
import { apronStart, apronEnd } from './fahneburg'
import { plots, yards } from './streets.json'
import { benderFrontages } from './bender'

export const plotLift = [0.032, 0.104, 0.024, 0.036]
export const yardLift = 0.029

export function plotTriangles(flat: number[]) {
  // Wildpark: the 15 m road blend carries the bank into the mapped
  // parking bays. Trim only the road-facing edge to the model terrace.
  if (flat[0] === 48894 && flat[1] === -17655 && flat[2] === 48975 && flat[3] === -17097)
    flat = [48940, -17663, 48980, -17400, 48980, -17086, ...flat.slice(4)]
  const polygon: Vector2[] = []
  for (let i = 0; i < flat.length; i += 2) polygon.push(new Vector2(flat[i] / 10, flat[i + 1] / 10))
  const corners = polygon.map((p) => ({ x: p.x, z: p.y, y: 0 }))
  return ShapeUtils.triangulateShape(polygon, []).map(([a, b, c]) => [
    corners[a],
    corners[c],
    corners[b],
  ])
}

/** Ordinary plots and yards under the approaches. The park lawns at
 * the bridge already clear the paths. Raised islands sit above them.
 * Supply a datum for a local height survey, omit it for the footprints. */
export function lawns(ground?: Field['ground']) {
  const onBank = bridgeLawns(circuits.grafenberg)
  return (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    visit: (face: XYZ[], lift: number) => void,
  ) => {
    function add(face: XYZ[], lift: number) {
      if (
        face.every((p) => p.x < x0) ||
        face.every((p) => p.x > x1) ||
        face.every((p) => p.z < z0) ||
        face.every((p) => p.z > z1)
      )
        return
      if (ground) face = face.map(({ x, z }) => ({ x, z, y: ground(x, z) + lift }))
      visit(face, lift)
    }
    for (const [type, ...points] of plots) {
      if (type === 1 || (type === 2 && onBank(points))) continue
      for (const face of plotTriangles(points)) add(face, plotLift[type])
    }
    frontages(circuits.grafenberg, (_s, _green, outline) => add(outline, yardLift))
  }
}

export function frontages(course: Circuit, visit: (s: number, green: number, outline: XYZ[]) => void) {
  // Continuous parking strip up to the gardens on the Fahneburgstraße.
  // DOP 348534/5680140: parking continues alongside the open garden.
  // Keep the remaining yards separate beyond the outer edge of the bays.
  const baysEnd = 5547
  frontage(apronStart, baysEnd, 1, 7.8, 0)
  for (const [from, to, side, start, end] of benderFrontages)
    frontage(from, to, side, start, 0, 3.75, end)
  // DOP 349/5678 shows paving right up to the side streets on Benderstraße.
  // At junctions the façade rays miss. Carry only the shallower of the two
  // paved frontages underneath the crossing road, leaving mapped lawns alone.
  for (const [i, yard] of yards.entries()) {
    const [from, to, side, end, green] = yard
    if (side === 1 && from >= apronStart && from < apronEnd) continue
    if (side === 1 && from >= apronEnd && from < baysEnd) {
      if (end > 7.8) frontage(from, Math.min(to, baysEnd), side, end, green, 7.8)
      if (to > baysEnd) frontage(baysEnd, to, side, end, green)
      continue
    }
    const next = yards[i + 1]
    if (
      to >= 8331 &&
      to < 8493 &&
      !green &&
      next?.[2] === side &&
      !next[4] &&
      next[0] > to &&
      next[0] - to <= 12
    )
      frontage(to, next[0], side, Math.min(end, next[3]), 0)
    // The two tree crowns obscure paving and parked cars on Benderstraße.
    frontage(from, to, side, end, side === -1 && (from === 8505 || from === 8940) ? 0 : green)
  }
  function frontage(
    from: number,
    to: number,
    side: number,
    end: number,
    green: number,
    inner = 3.75,
    last = end,
  ) {
    for (let s = from; s < to; s += 3) {
      const row = (distance: number) => {
        const p = course.at(distance, 3.8)
        return [
          offset(p, side * inner),
          offset(p, side * mix(end, last, (distance - from) / (to - from))),
        ]
      }
      const [a, b] = row(s),
        [d, c] = row(s + 3)
      // A single convex outline covers the full depth. Clip both sides
      // with the upward winding expected by terrainProjector.
      visit(s, green, side > 0 ? [a, b, c, d] : [d, c, b, a])
    }
  }
}
