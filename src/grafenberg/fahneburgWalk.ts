import { clamp, mix, offset, type Path, type Section } from '../world/path'
import type { Field } from './field'
import { terrainProjector, type PathSurface } from './paths'

const start = 84
const end = 164
const sampleStep = 0.5

// The mapped footway sits on the narrow shelf above the Fahneburgstraße.
// Follow a smoothed contour on each side instead of drawing over the slope.
export function fahneburgWalk(axis: Path, field: Field, ground: Field['ground']) {
  // OSM 150386820, sites.streets[469]. Use the mapped endpoint so a
  // reordering of the streets cannot move this adjustment to another path.
  if (axis.points[0].x !== 3776 || axis.points[0].z !== -2399.2) return
  const project = terrainProjector(field)
  function height(p: Section, r: number) {
    const q = offset(p, r)
    return ground(q.x, q.z)
  }
  function edge(p: Section, sign: number) {
    const weight = clamp(Math.min(p.distance - start, end - p.distance) / 10, 0, 1)
    if (!weight) return offset(p, sign)
    // Estimate a 1.7 m gravel strip, keeping the OSM centreline covered.
    // Aim for the local mean height without lifting the path off its mesh.
    const r = sign < 0 ? -0.72 : 0.98
    let mean = 0
    for (let i = -4; i <= 4; i++) mean += height(axis.at(p.distance + i), r) / 9
    const grade = (height(p, r + 0.25) - height(p, r - 0.25)) * 2
    // A weak crossfall cannot locate an edge reliably. Dampen the
    // horizontal correction below a 5% grade and cap it on both sides.
    const shift = ((mean - height(p, r)) * grade) / (grade * grade + 0.05 ** 2)
    const limit = sign < 0 ? 0.35 : 0.18
    return offset(p, mix(sign, r + clamp(shift, -limit, limit), weight))
  }
  return (surface: PathSurface, a: Section, b: Section) => {
    if (a.distance >= end || b.distance <= start) return false
    const n = Math.ceil((b.distance - a.distance) / sampleStep)
    let left = edge(a, -1),
      right = edge(a, 1)
    for (let i = 1; i <= n; i++) {
      const p = i === n ? b : axis.at(mix(a.distance, b.distance, i / n))
      const l = edge(p, -1),
        r = edge(p, 1)
      project([left, right, r, l], surface)
      left = l
      right = r
    }
    return true
  }
}
