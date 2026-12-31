import { Group, Mesh } from 'three'
import { mix, offset, Path, type XYZ } from '../world/path'
import type { Field } from './field'
import { Panels } from './site'

// OSM 50977702 and 531633911, uphill. The mapped step counts are known,
// the spacing and width within the two-metre footways are estimates.
export const eastSteps = [
  { x: 3875.2, z: -3693.4, y: 0 },
  { x: 3880.2, z: -3689.2, y: 0 },
  { x: 3883.3, z: -3683.8, y: 0 },
  { x: 3885.2, z: -3676.4, y: 0 },
]
export const westSteps = [
  { x: 3826.8, z: -3708.4, y: 0 },
  { x: 3835, z: -3708.4, y: 0 },
]
const halfWidth = 0.94
const stepRange = 110
const footing = 0.1
const lift = 0.085 // clear the 54 mm projected finish

// The projected footways remain the distant surface. Close the treads
// down into the bank on both sides, including the low side of the turn.
export function stadiumSteps(root: Group, ground: Field['ground']) {
  const group = new Group()
  const faces = new Panels()
  function flight(points: XYZ[], count: number) {
    const axis = new Path(points, false)
    const row = (distance: number) => {
      const centre = axis.at(distance, 1)
      return [-halfWidth, halfWidth].map((r) => {
        const p = offset(centre, r)
        p.y = ground(p.x, p.z) - footing
        return p
      })
    }
    let [a, b] = row(0)
    const high = ([left, right]: XYZ[]) => Math.max(left.y, right.y) + footing
    const base = high([a, b]),
      crest = high(row(axis.length))
    let bottom = Math.min(a.y, b.y)
    for (let i = 1; i <= count; i++) {
      // Both banks rise monotonically. Fit equal risers to the high edge
      // so the treads shorten where the surveyed slope steepens.
      const level = mix(base, crest, i / count)
      let lo = 0,
        hi = axis.length
      for (let k = 0; k < 15; k++) {
        const mid = (lo + hi) / 2
        if (high(row(mid)) < level) lo = mid
        else hi = mid
      }
      const [d, c] = row(hi)
      const y = level + lift
      const top = (p: XYZ) => ({ ...p, y })
      faces.quad(top(a), top(b), top(c), top(d), 0xb9b2a7)
      faces.quad({ ...a, y: bottom }, { ...b, y: bottom }, top(b), top(a), 0x857f76)
      faces.quad(a, top(a), top(d), d, 0x938d83)
      faces.quad(b, c, top(c), top(b), 0x938d83)
      if (i === count) faces.quad(d, top(d), top(c), c, 0x938d83)
      a = d
      b = c
      bottom = y
    }
  }
  flight(eastSteps, 35)
  flight(westSteps, 20)
  faces.build(group, 'Rather Waldstadion · Treppen')
  for (const mesh of group.children) if (mesh instanceof Mesh) mesh.material.userData.roadLight = true
  root.add(group)
  const foot = eastSteps[0]
  return (x: number, z: number) => {
    group.visible = (x - foot.x) ** 2 + (z - foot.z) ** 2 < stepRange ** 2
  }
}
