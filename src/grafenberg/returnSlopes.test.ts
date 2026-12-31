import { Group, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { disposeGroup } from '../world/geometry'
import { offset, Path } from '../world/path'
import { buildingGround } from './buildingGround'
import { PathSurface } from './paths'
import { returnSlopes } from './returnSlopes'
import { streets } from './sites.json'
import { field } from './site.fixture'

// Mean absolute change in rise between successive half-metre samples.
function roughness(h: number[]) {
  return h.slice(2).reduce((sum, y, i) => sum + Math.abs(y - 2 * h[i + 1] + h[i]), 0) / (h.length - 2)
}

it.each([
  [1087, 670, 754, 1.5, 1.9],
  [52, 35, 112, 4, 4.2],
  [555, 214, 312, 1.15, 1.25],
])(
  'keeps street %i on the terrain and reduces the drop across its edges',
  (id, from, to, minWidth, maxWidth) => {
    const [width, ...coords] = streets[id]
    const points = []
    for (let i = 0; i < coords.length; i += 2)
      points.push({ x: coords[i] / 10, z: coords[i + 1] / 10, y: 0 })
    const axis = new Path(points, false)
    const ground = buildingGround(field)
    const draw = returnSlopes(axis, width, field, ground)!
    const path = new PathSurface(4, width === 2 ? 0.054 : 0.042)
    expect(draw(path, axis.at(0), axis.at(from))).toBe(false)
    expect(draw(path, axis.at(to), axis.at(axis.length))).toBe(false)
    draw(path, axis.at(from - 1), axis.at(to + 1))
    const root = new Group()
    path.build(root, new MeshBasicMaterial(), 'Hangweg')
    const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
    const before: number[] = [],
      after: number[] = []
    let drop = 0,
      original = 0
    for (let d = from; d <= to; d += 0.5) {
      const p = axis.at(d)
      const probe = (r: number) => {
        const q = offset(p, r)
        ray.ray.origin.set(q.x, 80, q.z)
        return ray.intersectObject(root)[0]?.point.y
      }
      expect(probe(0), String(d)).toBeCloseTo(ground(p.x, p.z) + path.lift, 3)
      // Exclude the tapers. Only the B7 edge needs the finer roughness samples.
      if (d < from + 12 || d > to - 12 || (id !== 1087 && d % 2 !== 0)) continue
      function edge(sign: number) {
        let inside = 0,
          outside = width
        for (let j = 0; j < 9; j++) {
          const mid = (inside + outside) / 2
          if (probe(mid * sign) !== undefined) inside = mid
          else outside = mid
        }
        const q = offset(p, (sign * width) / 2)
        return { span: inside, y: probe(sign * inside), old: ground(q.x, q.z) }
      }
      const l = edge(-1),
        r = edge(1)
      expect(l.span + r.span).toBeGreaterThan(minWidth)
      expect(l.span + r.span).toBeLessThan(maxWidth)
      before.push(r.old)
      after.push(r.y)
      drop = Math.max(drop, Math.abs(r.y - l.y))
      original = Math.max(original, Math.abs(r.old - l.old))
    }
    disposeGroup(root)
    expect(drop).toBeLessThan(original * 0.65)
    if (id === 1087) expect(roughness(after)).toBeLessThan(roughness(before) * 0.8)
  },
)
