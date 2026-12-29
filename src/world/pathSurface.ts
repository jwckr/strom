import { BufferGeometry, Float32BufferAttribute, Mesh, type Object3D } from 'three'
import { cycleMark } from '../deichweg/cycleMark'
import { pavement } from '../deichweg/material'
import { gravelWeight } from '../golzheim/profile'
import type { Circuit } from './course'
import { clamp, offset, type Section } from './path'

/** Shoulders left and right. `deck` is 1 on a bridge and blends its finish into the next edge. */
export type Widths = { left: number; right: number; deck: number }

// Hand-placed pairs at connections and access ramps. The rider can approach a
// symbol from either side. Both circuits share most stations near the Rhine.
export function cyclingSymbols(course: Circuit) {
  const north = course.id === 'north'
  return [
    849,
    1168,
    1752,
    2183,
    2338,
    3479,
    3893,
    ...(north ? [4531, 5310, 6293, 7248, 7989, 8850, 9439] : [4687, 5256, 5535]),
    ...[2195, 1883, 1388, 1048, 705].map((left) => course.length - left),
  ]
}

export function vergeWeight(course: Circuit, s: number) {
  // More exposed aggregate and soil at the meadows, dressed stone along
  // the city frontage. Interpolate the boundary over multiple sections.
  const west = course.id === 'north' ? 9520 : 5590
  const back = course.length - s
  const ramp = (t: number) => clamp(t / 24, 0, 1)
  if (s < 3525) return 1
  if (s < west) {
    const village = course.id === 'city' ? ramp(s - 4220) * ramp(5370 - s) : ramp(s - 8870)
    return Math.max(village, ramp(3572 - s), ramp(s - west + 68))
  }
  return Math.max(ramp(back - 2190), ramp(1340 - back))
}

/** Unit UVs in metres. The lane, gutter, granite and dirt verge form a single
 * draw. The third paving channel holds the mark's station on city paths only. */
export function citySurface(course: Circuit) {
  const positions: number[] = [],
    uv: number[] = [],
    finish: number[] = [],
    indices: number[] = []
  const marks = cyclingSymbols(course)
  let current = 0
  function vertex(
    p: Section,
    r: number,
    y: number,
    u: number,
    width: number,
    mark: number,
    deck: number,
  ) {
    const v = offset(p, r, y)
    positions.push(v.x, v.y, v.z)
    uv.push(u, p.distance)
    // Negative values stand for compacted gravel, see deichweg/material.ts.
    const gravel = course.downtownRhine ? gravelWeight(course.length - p.distance) : 0
    finish.push(width, vergeWeight(course, p.distance) - gravel, mark, deck)
  }
  function quad() {
    const i = positions.length / 3 - 4
    indices.push(i, i + 1, i + 2, i + 2, i + 3, i)
  }
  /** `apron` holds for the whole surveyed edge, also when a bend divides it. */
  function add(p: Section, q: Section, a: Widths, b: Widths, apron: boolean) {
    while (current < marks.length && marks[current] < p.distance - 2) current++
    const mark = marks[current] <= q.distance + 2 ? marks[current] : 0
    vertex(p, -2, 0, -2, 2, mark, a.deck)
    vertex(p, 2, 0, 2, 2, mark, a.deck)
    vertex(q, 2, 0, 2, 2, mark, b.deck)
    vertex(q, -2, 0, -2, 2, mark, b.deck)
    quad()
    for (const sign of [-1, 1]) {
      const left = sign === -1
      const first = left ? q : p,
        last = left ? p : q
      const near = left ? b.deck : a.deck,
        far = left ? a.deck : b.deck
      vertex(first, sign * 2, 0, 0, -1, 0, near)
      vertex(first, sign * 2.15, 0.014, 0.15, -1, 0, near)
      vertex(last, sign * 2.15, 0.014, 0.15, -1, 0, far)
      vertex(last, sign * 2, 0, 0, -1, 0, far)
      quad()
      if (apron) continue
      const start = left ? b.left : a.right,
        end = left ? a.left : b.right
      vertex(first, sign * 2.15, 0.014, 0.15, -1, 0, near)
      vertex(first, sign * start, -0.035, start - 2, -1, 0, near)
      vertex(last, sign * end, -0.035, end - 2, -1, 0, far)
      vertex(last, sign * 2.15, 0.014, 0.15, -1, 0, far)
      quad()
    }
  }
  function build(root: Object3D) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    geometry.setAttribute('paving', new Float32BufferAttribute(finish, 4))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, pavement(cycleMark()))
    mesh.name = 'Radweg'
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
    return mesh
  }
  return { add, build }
}
