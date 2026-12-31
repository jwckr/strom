import { Group, MeshBasicMaterial, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { disposeGroup } from '../world/geometry'
import { offset, Path } from '../world/path'
import { buildingGround } from './buildingGround'
import { fahneburgWalk } from './fahneburgWalk'
import { PathSurface } from './paths'
import { streets } from './sites.json'
import { field } from './site.fixture'

it('keeps the Fahneburg gravel path on its shelf and smooths the uphill edge', () => {
  const [, ...coords] = streets[469]
  const points = []
  for (let i = 0; i < coords.length; i += 2)
    points.push({ x: coords[i] / 10, z: coords[i + 1] / 10, y: 0 })
  const axis = new Path(points, false)
  const ground = buildingGround(field)
  const walk = fahneburgWalk(axis, field, ground)!
  const path = new PathSurface(4, 0.054)
  walk(path, axis.at(80), axis.at(170))
  const root = new Group()
  path.build(root, new MeshBasicMaterial(), 'Fußweg')
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  const before: number[] = [],
    after: number[] = []
  for (let s = 94; s <= 154; s += 0.5) {
    const p = axis.at(s)
    const probe = (r: number) => {
      const q = offset(p, r)
      ray.ray.origin.set(q.x, 60, q.z)
      return ray.intersectObject(root)[0]?.point.y
    }
    expect(probe(0)).toBeCloseTo(ground(p.x, p.z) + 0.054, 3)
    let l = -1.2,
      r = 0
    for (let i = 0; i < 9; i++) {
      const m = (l + r) / 2
      if (probe(m)) r = m
      else l = m
    }
    const a = offset(p, -1)
    before.push(ground(a.x, a.z))
    after.push(probe(r))
  }
  // Mean absolute change in rise between successive half-metre samples.
  function roughness(h: number[]) {
    return h.slice(2).reduce((sum, y, i) => sum + Math.abs(y - 2 * h[i + 1] + h[i]), 0) / (h.length - 2)
  }
  disposeGroup(root)
  expect(roughness(after)).toBeLessThan(roughness(before) * 0.65)
})
