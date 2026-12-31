import { Mesh, Raycaster } from 'three'
import { expect, it } from 'vitest'
import { offset } from '../world/path'
import { buildingGround } from './buildingGround'
import { course, field } from './site.fixture'
import { simrockTracks } from './simrock'
import { streetLife } from './streetLife'
import { clearOfTracks } from './trackClearance'

it('continues all four Simrockstraße rails from the original joints through the bend at 3280 m', () => {
  const stage = streetLife(course, field)
  const p = course.ride(3280)
  stage.update(p.x, p.z)
  const cells = stage.root.children.filter((m): m is Mesh => m instanceof Mesh && m.visible)
  const branch = cells.find((m) => m.name.endsWith(' · -1'))!
  const ground = buildingGround(field)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  function sample(x: number, z: number) {
    ray.ray.origin.set(x, 130, z)
    return ray.intersectObject(branch).map((h) => h.point.y - ground(x, z))
  }

  // At each old cut, both cells must contain exactly the same four edge
  // vertices per rail, including heights and the reversed outbound heading.
  expect(simrockTracks).toHaveLength(2)
  for (const track of simrockTracks) {
    const start = track.points[0]
    function seam(mesh: Mesh) {
      const a = mesh.geometry.attributes.position
      const points = new Set<string>()
      for (let i = 0; i < a.count; i++)
        if (Math.hypot(a.getX(i) - start.x, a.getZ(i) - start.z) < 0.81)
          points.add([a.getX(i), a.getY(i), a.getZ(i)].join())
      return points
    }
    const original = new Set(cells.filter((m) => m !== branch).flatMap((m) => [...seam(m)]))
    expect(original.size).toBe(8)
    const added = seam(branch)
    for (const vertex of original) expect(added.has(vertex), vertex).toBe(true)
    expect(track.length).toBeGreaterThan(200)
    for (let s = 0.25; s < track.length; s += 2) {
      const axis = track.at(s, 1)
      for (const side of [-1, 1]) {
        expect(clearOfTracks(offset(axis, side * 1.69), 0)).toBe(false)
        const { x, z } = offset(axis, side * 0.745)
        const [head, bed] = sample(x, z)
        expect(head, [x, z].join()).toBeGreaterThan(0.05)
        expect(bed).toBeGreaterThan(0.031)
        expect(head - bed).toBeGreaterThan(0.005)
      }
    }
  }
  // Between tracks on open ballast, at the paved foot crossing and beyond.
  expect(sample(3597, -907)[0]).toBeCloseTo(0.032, 3)
  expect(sample(3596, -874)[0]).toBeCloseTo(0.038, 3)
  expect(sample(3594, -861)[0]).toBeCloseTo(0.032, 3)
  expect(sample(3591, -840)[0]).toBeCloseTo(0.038, 3)
  expect(sample(3591, -907)).toEqual([])
  expect(sample(3602, -907)).toEqual([])
  expect(sample(p.x, p.z)).toEqual([])
  const near = branch.geometry.drawRange.count
  expect(near / 3).toBeLessThan(3500)
  stage.update(p.x, p.z - 140)
  expect(branch.visible).toBe(true)
  expect(branch.geometry.drawRange.count).toBeLessThan(near)
  expect(sample(3596, -874)[0]).toBeCloseTo(0.038, 3)
  stage.update(-2000, -5000)
  expect(branch.visible).toBe(false)
  stage.dispose()
}, 30000)
