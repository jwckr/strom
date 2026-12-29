import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three'
import { Path, bendSteps, clamp, mix, offset, type XYZ } from '../world/path'
import { LANE_SAG, type Ground } from '../deichweg/profile'
import type { Lane } from './sites'

export type Clearing = { x: number; z: number; radius: number }
const surface = { earth: 0, gravel: 1, clinker: 2, bound: 3 }

function segment(path: Path, s: number) {
  if (s < 0 || s >= path.length) throw new RangeError('Landwege benötigen die Große Rheinschleife')
  const d = path.distances
  let i = Math.floor((s / path.length) * path.points.length)
  while (d[i] > s) i--
  while (d[i + 1] <= s) i++
  return i
}

// DikeRoad's single-lane edge is a chain of straight lines between offset
// stations, not the offset of an interpolated tangent. Bends divide it further.
function edge(path: Path, s: number, side: number) {
  const d = path.distances,
    i = segment(path, s)
  const p = path.at(d[i]),
    q = path.at(d[i + 1])
  const steps = bendSteps(p, q, LANE_SAG)
  const u = ((s - d[i]) / (d[i + 1] - d[i])) * steps,
    k = Math.floor(u)
  const knot = (n: number) =>
    offset(n === 0 ? p : n === steps ? q : path.ride(mix(d[i], d[i + 1], n / steps)), side * 1.6)
  return new Vector3().copy(knot(k)).lerp(new Vector3().copy(knot(k + 1)), u - k)
}

/** Each row follows the road at the mouth, then settles into the local
 * tangent plane. Shear the section at oblique entries so neither flank
 * ever cuts back across the road. Widths are normal to the side track. */
export function rows(path: Path, ground: Ground, lane: Lane) {
  const [s, reach, forward, width, finish, , bow = 0] = lane
  const side = Math.sign(reach)
  const depth = Math.abs(reach)
  const p = path.at(s)
  const length = Math.hypot(reach, forward)
  const neck = Math.min(width * 0.83, 2.45)
  const n = Math.ceil(length / 0.76)
  const result = []
  let run = 0
  let previous = 0,
    last = 0
  // Extra transverse rows shape the asphalt lip and the two fillets.
  for (const distance of [
    0,
    0.145,
    0.32,
    0.51,
    ...Array.from({ length: n }, (_, i) => ((i + 1) * length) / n),
  ]) {
    const t = distance / length
    const along = forward * t + 4 * bow * t * (1 - t)
    run += Math.hypot(along - previous, (depth / length) * (distance - last))
    previous = along
    last = distance
    const skew = (forward + 4 * bow * (1 - 2 * t)) / depth
    const scale = Math.hypot(1, skew)
    const flare = (1 - Math.sqrt(1 - Math.max(0, 1 - distance / neck) ** 2)) * neck * 0.73
    const half = width * (0.5 - (finish === 'earth' ? 0.09 : 0.04) * t) + flare / scale
    const section = []
    const across = Math.max(3, Math.ceil(width / 0.82))
    const contact = clamp(1 - distance / 1.6, 0, 1)
    const fade = clamp((distance - length * 0.68) / (length * 0.32), 0, 1)
    for (let j = -across - 1; j <= across + 1; j++) {
      const rim = Math.abs(j) > across
      const u = rim ? Math.sign(j) * (half + 0.27) : (half * j) / across
      const du = u * scale
      const v = offset(p, side * (1.6 + depth * t), 0, along + du)
      let y = 0
      if (contact > 0) {
        const joint = edge(path, s + along + du, side)
        v.x = mix(v.x, joint.x - p.dz * reach * t, contact)
        v.z = mix(v.z, joint.z + p.dx * reach * t, contact)
        y = joint.y - 0.001
      }
      const soil = ground(v.x, v.z)
      const crown = 0.033 + 0.019 * (1 - Math.abs(u) / half)
      const worn = finish === 'earth' || finish === 'gravel'
      const rut = worn && width > 2 && Math.abs(Math.abs(u) - 0.74) < 0.24 ? 0.013 : 0
      // The outside lip and tail physically disappear below the terrain.
      const settle = (rim ? 0.059 : 0) + 0.086 * fade ** 4
      v.y = mix(soil + crown - rut - settle, y, contact)
      // Even if a coarse height sample stands above a tight bend, the
      // very first band must fall away from the crown of the road.
      if (distance <= 0.145) v.y = Math.min(v.y, y - 0.04 * distance)
      section.push({ ...v, u })
    }
    result.push({ section, half, run, scale, fade })
  }
  return result
}

export type Row = ReturnType<typeof rows>[number]
export function centre({ section }: Row): XYZ {
  return section[section.length >> 1]
}

export class Tracks {
  private xyz: number[] = []
  private paving: number[] = []
  private indices: number[] = []
  // All tracks precede the contact shadows in this bin.
  pathCount = 0

  append(path: Path, ground: Ground, lane: Lane, clear: Clearing[]) {
    const strip = rows(path, ground, lane)
    let next = 0
    const [s, reach, forward] = lane
    const vergeEnd = 16 * Math.hypot(1, forward / reach) + 3
    const side = Math.sign(reach)
    const triangle = (a: number, b: number, c: number) => {
      if (side > 0) this.indices.push(a, b, c)
      else this.indices.push(a, c, b)
    }
    let previous: number[] = []
    for (const [j, row] of strip.entries()) {
      const { section, half, run, fade } = row
      if (run >= next && run < vergeEnd) {
        const { x, z } = centre(row)
        // Verge adds three metres to every radius. A few small discs
        // preserve the grass in the crotch of a fork and on the far side.
        const radius = Math.max(0.1, half - 1.42)
        clear.push({ x, z, radius })
        // A splayed mouth can extend several metres along the main road.
        // Leave another 45 cm clear for wind at both ends of that chord.
        if (j === 0 && half * row.scale > radius + 2.45) {
          for (const tip of [section[1], section[section.length - 2]]) {
            clear.push({ x: mix(x, tip.x, 0.65), z: mix(z, tip.z, 0.65), radius: 0.1 })
          }
        }
        next = run + 3
      }
      const current: number[] = []
      for (let i = 0; i < section.length; i++) {
        const { x, y, z, u } = section[i]
        const a = this.xyz.length / 3
        this.xyz.push(x, y, z)
        this.paving.push(u, run, half, fade + 2 * surface[lane[4]])
        current.push(a)
        if (!j || !i) continue
        let first = previous[i - 1]
        triangle(first, current[i - 1], a)
        if (j === 1) {
          // Split the mouth at each DikeRoad edge vertex. A single chord
          // across a bend would either cut into the asphalt or leave a slit.
          const mouth = strip[0]
          const left = s + mouth.section[i - 1].u * mouth.scale
          const right = s + mouth.section[i].u * mouth.scale
          const at = path.distances[segment(path, left) + 1]
          if (at > left + 0.002 && at < right - 0.002) {
            const q = edge(path, at, side)
            const knot = this.xyz.length / 3
            this.xyz.push(q.x, q.y - 0.001, q.z)
            this.paving.push((at - s) / mouth.scale, 0, mouth.half, 2 * surface[lane[4]])
            triangle(first, a, knot)
            first = knot
          }
        }
        triangle(first, a, previous[i])
      }
      previous = current
    }
    this.pathCount = this.indices.length
  }

  /** Draped, feathered contact and wear at the feet of a bench, fence
   * post or building. Shares the access track's material and spatial bin. */
  contact(ground: Ground, q: XYZ, angle: number, width: number, depth: number, wear = false) {
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const nx = Math.ceil(width / 0.69),
      nz = Math.ceil(depth / 0.57)
    for (let i = 0; i <= nx; i++)
      for (let j = 0; j <= nz; j++) {
        const u = (i / nx - 0.5) * width,
          v = (j / nz - 0.5) * depth
        const x = q.x + u * c - v * s,
          z = q.z + u * s + v * c
        const a = this.xyz.length / 3
        this.xyz.push(x, ground(x, z) + 0.017, z)
        this.paving.push(u, (v * 2) / depth, width / 2, wear ? 10 : 8)
        if (i && j) this.indices.push(a - nz - 2, a - nz - 1, a, a - nz - 2, a, a - 1)
      }
  }

  build() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.xyz, 3))
    geometry.setAttribute('track', new Float32BufferAttribute(this.paving, 4))
    geometry.setIndex(this.indices)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    return geometry
  }
}
