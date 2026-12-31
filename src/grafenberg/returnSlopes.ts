import { clamp, mix, offset, type Path, type Section, type XYZ } from '../world/path'
import type { Field } from './field'
import { terrainProjector, type PathSurface } from './paths'

const pathStep = 0.65
const roadStep = 2
const taper = 12

// Metres along and across each OSM way. Identify it by the mapped start
// so a change in the ordering of streets cannot move the adjustment.
function shelf({ x, z }: XYZ) {
  // Opposite footway of the B7, OSM 1130876930.
  if (x === 6289.5 && z === -2088.3)
    return { start: 670, end: 754, left: -1.45, right: 0.25, kind: 'footway' }
  // Wilhelm-Unger-Straße, OSM 20863376. The graded riding strip below
  // cuts into the road's terrace. Keep the asphalt near the crest.
  if (x === 3721.2 && z === -3304.9) return { start: 35, end: 112, left: -0.1, right: 4, kind: 'road' }
  // Boskamp-Trail, OSM 207948786.
  if (x === 3782.2 && z === -2449.6)
    return { start: 214, end: 312, left: -0.6, right: 0.6, kind: 'trail' }
}

export function returnSlopes(axis: Path, width: number, field: Field, ground: Field['ground']) {
  const site = shelf(axis.points[0])
  if (!site) return
  const { start, end, left, right, kind } = site
  const step = kind === 'road' ? roadStep : pathStep
  const project = terrainProjector(field)

  function edges(p: Section) {
    const d = p.distance
    const t = clamp(Math.min(d - start, end - d) / taper, 0, 1)
    let l = left,
      r = right
    if (kind === 'trail') {
      // Only the lateral part of the five-point mean. Round the two
      // tight corners within the tread, keeping the mapped bends.
      let shift = 0
      for (let i = -2; i <= 2; i++) {
        const q = axis.position(d + i)
        shift += ((q.z - p.z) * p.dx - (q.x - p.x) * p.dz) / 5
      }
      l += shift
      r += shift
    } else if (kind === 'footway') {
      // Ease only the uphill edge towards the local mean height.
      // Limit lateral movement where the bank flattens out.
      const height = (s: number) => {
        const q = offset(axis.at(s), right)
        return ground(q.x, q.z)
      }
      const mean = (height(d - 2) + height(d - 1) + height(d + 1) + height(d + 2)) / 4
      r += clamp((mean - height(d)) * 1.9, -0.18, 0.18)
    }
    return [offset(p, mix(-width / 2, l, t)), offset(p, mix(width / 2, r, t))]
  }

  return (surface: PathSurface, a: Section, b: Section) => {
    if (a.distance >= end || b.distance <= start) return false
    const n = Math.ceil((b.distance - a.distance) / step)
    let prev = edges(a)
    for (let i = 1; i <= n; i++) {
      const next = edges(i === n ? b : axis.at(mix(a.distance, b.distance, i / n)))
      project([prev[0], prev[1], next[1], next[0]], surface)
      prev = next
    }
    return true
  }
}
