import { Group, InstancedMesh, Mesh, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { disposeGroup } from '../world/geometry'
import { mix, offset } from '../world/path'
import { buildingGround } from './buildingGround'
import { duesselBridges } from './duesselBridges'
import { course, field, cost } from './site.fixture'
import { grain } from './terrain'

function bridges() {
  const root = new Group()
  const updates = duesselBridges(root, buildingGround(field), grain(251, 0.51))
  root.updateMatrixWorld()
  return {
    root,
    at(s: number) {
      const { x, z } = course.at(s)
      for (const update of updates) update(x, z)
    },
  }
}

it('carries both paths and the carriageway over the Düssel, with open water below', () => {
  const { root } = bridges()
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  // OSM bridge axes, independent of the skewed outline. Test beyond the
  // mapped ends too, where the normal ground projection slides into the cut.
  for (const [ax, az, bx, bz, start, low, high] of [
    [3223.06, -1336.1, 3239.41, -1309.91, -5, 13.4, 13.8],
    [3216.33, -1338.6, 3231.83, -1313.15, -5, 13.45, 13.95],
    [3414.46, -1170.52, 3403.95, -1157.81, 1, 11.9, 12.65],
  ]) {
    let last = 0
    for (let i = start; i <= 105; i++) {
      const x = mix(ax, bx, i / 100),
        z = mix(az, bz, i / 100)
      ray.ray.origin.set(x, 18, z)
      const hits = ray.intersectObject(root)
      const y = hits[0]?.point.y
      expect(y).toBeGreaterThan(low)
      expect(y).toBeLessThan(high)
      if (last) expect(Math.abs(y - last)).toBeLessThan(0.09)
      if (i === 50) {
        expect(hits.length).toBeGreaterThanOrEqual(2)
        expect(hits.at(-1)!.point.y).toBeGreaterThan(11.4)
      }
      last = y
    }
  }
  disposeGroup(root)
})

it('joins the side path to the approach and switches off both bridges in the distance', () => {
  const { root, at } = bridges()
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  let last = 13.56
  for (let i = -50; i <= 120; i++) {
    if (i < 0) ray.ray.origin.set(mix(3228.8, 3223.1, -i / 50), 18, mix(-1337.6, -1336.1, -i / 50))
    else ray.ray.origin.set(mix(3228.8, 3240.8, i / 120), 18, mix(-1337.6, -1332.85, i / 120))
    const y = ray.intersectObject(root)[0]?.point.y
    expect(Math.abs(y - last), String(i)).toBeLessThan(0.06)
    last = y
  }
  expect(last).toBeCloseTo(field.ground(3240.8, -1332.85) + 0.054, 1)
  at(2744)
  expect(cost(root).draws).toBeLessThanOrEqual(4)
  at(5200)
  expect(cost(root).draws).toBe(0)
  disposeGroup(root)
})

it('maps grain onto the decks and vertical cheeks and a separate grid onto the ramp', () => {
  const { root, at } = bridges()
  const maps = new Set()
  root.traverse((mesh) => {
    if (!(mesh instanceof Mesh) || mesh instanceof InstancedMesh) return
    const { position, uv } = mesh.geometry.attributes
    expect(mesh.material.map?.generateMipmaps).toBe(true)
    maps.add(mesh.material.map)
    expect(uv.count).toBe(position.count)
    let smallest = Infinity
    for (let i = 0; i < uv.count; i += 3) {
      const x = uv.getX(i),
        y = uv.getY(i)
      const area =
        (uv.getX(i + 1) - x) * (uv.getY(i + 2) - y) - (uv.getY(i + 1) - y) * (uv.getX(i + 2) - x)
      smallest = Math.min(smallest, Math.abs(area))
    }
    expect(smallest, mesh.name).toBeGreaterThan(0)
  })
  expect(maps.size).toBe(2)
  at(2870)
  expect(cost(root).draws).toBeLessThanOrEqual(5)
  expect(cost(root).triangles).toBeLessThan(4000)
  disposeGroup(root)
})

it('rounds the ramp ends, slopes the bank away from its edge and keeps the riding shoulder clear', () => {
  const { root } = bridges()
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  const height = (x: number, z: number) => {
    ray.ray.origin.set(x, 18, z)
    return ray.intersectObject(root)[0]?.point.y
  }
  // Two cross sections at the east lip, before and inside the opening.
  const raised = height(3217.988, -1350.877) - height(3217.762, -1350.966)
  const lowered = height(3226.284, -1337.229) - height(3226.057, -1337.319)
  expect(raised).toBeCloseTo(0.075, 2)
  expect(lowered).toBeCloseTo(0, 2)
  // Way 86927205, on the line from its bend to the riverside path.
  const path = (t: number) => height(mix(3228.8, 3240.8, t), mix(-1337.6, -1332.85, t))
  expect(path(0) - path(0.1)).toBeLessThan(0.11)
  expect(path(0.9) - path(1)).toBeLessThan(0.11)
  expect(path(0.4) - path(0.6)).toBeGreaterThan(0.4)
  // Half a metre outside the northern edge, halfway down the ramp.
  const ground = buildingGround(field)
  const bank = height(3234.7, -1337)
  expect(bank).toBeGreaterThan(ground(3234.7, -1337) + 0.1)
  expect(bank).toBeLessThan(path(0.5))
  // Cross section 1.5 m past the far abutment of the smaller bridge.
  const flank = height(3404.5, -1155.42)
  expect(flank).toBeGreaterThan(ground(3404.5, -1155.42) + 0.05)
  expect(flank).toBeLessThan(height(3403, -1156.66))
  expect(height(3401.12, -1154.39)).toBeCloseTo(ground(3401.12, -1154.39) + 0.04, 1)
  for (let s = 2705; s <= 2764; s++) {
    const { x, z } = offset(course.ride(s, 3.8), 3.75)
    expect(height(x, z), String(s)).toBeUndefined()
  }
  disposeGroup(root)
})
