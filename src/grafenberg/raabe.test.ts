import { Mesh, Raycaster, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { offset } from '../world/path'
import { course, field } from './site.fixture'
import { createHillRoad } from './road'

vi.mock('../pack', () => ({ baseOnly: true }))

it('joins Wilhelm-Raabe-Straße and Mörsenbroicher Weg across the cycle crossing', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const meshes = road.root.children.filter((m): m is Mesh => m instanceof Mesh)
  for (const mesh of meshes) mesh.geometry.computeBoundingBox()
  function top(s: number, r: number) {
    const p = offset(course.at(s, 3.8), r)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    return ray.intersectObjects(meshes)[0]?.object.name
  }
  // Measure the actual fall across the sloping closure. Its outer edge
  // is oblique to the route, so the change in height per route offset
  // alone would miss the steep lip facing riders at the approach.
  const tapers = meshes.filter((m) => m.name === 'Raabe · Auslauf')
  expect(tapers).toHaveLength(2)
  let steepest = 0
  for (const { geometry } of tapers) {
    const indices = geometry.getIndex()!
    const point = (i: number) =>
      new Vector3().fromBufferAttribute(geometry.attributes.position, indices.getX(i))
    for (let i = 0; i < indices.count; i += 3) {
      const n = new Triangle(point(i), point(i + 1), point(i + 2)).getNormal(new Vector3())
      steepest = Math.max(steepest, Math.hypot(n.x, n.z) / Math.abs(n.y))
    }
  }
  expect(tapers.reduce((sum, mesh) => sum + mesh.geometry.index!.count / 3, 0)).toBe(48)
  expect(steepest).toBeLessThan(0.13)
  // The mapped footway used to cut through the asphalt on the right.
  for (const s of [20442, 20446, 20450, 20452]) {
    expect(top(s, 0.4)).toBe('Pflaster')
    for (const r of [1.25, 2.4, 4.25, 5.2]) expect(top(s, r), [s, r].join()).toBe('Asphalt')
  }
  // Inside edge of the adjacent OSM lane, allowing for the smoothed left turn.
  for (const [s, r] of [
    [20440, -5.9],
    [20451, -8.25],
    [20454, -7.85],
    [20458, -6.5],
    [20461, -5],
    [20463, -6],
  ]) {
    for (let i = 0; i <= 40; i++) {
      const x = -1.2 + ((r + 1.2) * i) / 40
      expect(top(s, x), [s, x].join()).toBe('Asphalt')
    }
  }
  for (const s of [20439, 20449])
    for (const r of [-0.95, 0.95]) {
      expect(top(s + 0.2, r)).toBe('Markierungen')
      expect(top(s + 0.8, r)).not.toBe('Markierungen')
    }
  for (const r of [2.4, 3.3])
    for (const s of [20455, 20458, 20462, 20466]) expect(top(s, r)).toBe('Pflaster')
  // The left edge of the cycle strip ends first. The right edge
  // meets the sidewalk beyond the tyre seam without a second tongue.
  for (const [s, r, name] of [
    [20460, -0.5, 'Pflaster'],
    [20460.7, -0.6, 'Asphalt'],
    [20461.5, 0.3, 'Asphalt'],
    [20461.5, 1.3, 'Pflaster'],
    [20463, 1.8, 'Asphalt'],
  ] as const)
    expect(top(s, r), [s, r].join()).toBe(name)
  expect(top(20432, -2.25)).toBe('Bankett')
  expect(top(20468, -2.55)).toBe('Bordsteine')
  road.dispose()
})
