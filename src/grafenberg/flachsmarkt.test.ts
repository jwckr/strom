import { Mesh, Raycaster } from 'three'
import { expect, it, vi } from 'vitest'
import { offset } from '../world/path'
import { createHillRoad } from './road'
import { course, field } from './site.fixture'
import { streetLife } from './streetLife'
import { trackBed } from './trackBed'

vi.mock('../pack', () => ({ baseOnly: true }))

it('joins both tram tracks to Neusser Tor and follows the kerb around the paved corner', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const update = trackBed(course, field, road)!
  const p = course.at(9190)
  update(p.x, p.z)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const fill = road.root.children.filter((m) => m.name === 'Gleisbett' || m.name === 'Neusser Tor')
  function surface(x: number, z: number) {
    ray.ray.origin.set(x, 130, z)
    return ray.intersectObjects(fill)[0]
  }
  // Between the OSM ribbons at the split, both refuges and the exit.
  for (const [x, z] of [
    [6209.46, -802.77],
    [6222.03, -799.94],
    [6226.47, -798.17],
    [6240.38, -800.77],
    [6247.88, -793.29],
    [6250.29, -782.85],
    [6256.63, -777.74],
    [6256.06, -762.91],
  ])
    expect(surface(x, z)?.object.name, [x, z].join()).toBe('Gleisbett')
  // Paved approaches on both sides of the tracks, including the end
  // of the pale path on the right. Leave grass under the trees and
  // between the rails beyond the southern edge of the crossing.
  for (const [x, z] of [
    [6233.31, -776.06],
    [6247.55, -763.46],
    [6253.26, -763.13],
    [6260.8, -764.75],
    [6264.08, -765.25],
    [6264.63, -777.07],
  ])
    expect(surface(x, z)?.object.name, [x, z].join()).toBe('Neusser Tor')
  // Check across the whole southern lip, including the seam between
  // asphalt and paving. The two tree pits lie just beyond it.
  for (let x = 6251.1; x < 6266; x += 0.1) expect(surface(x, -763.3), String(x)).toBeDefined()
  expect(surface(6252.09, -758.49)).toBeUndefined()
  expect(surface(6252.32, -750.5)).toBeUndefined()
  expect(surface(6233.85, -808.99)).toBeUndefined()
  expect(surface(6257.86, -759.16)).toBeUndefined()

  // Follow the pale frontage past the lamp to the waiting area. The
  // same mesh also covers the other side of the tracks and the exit.
  function tint(x: number, z: number) {
    const hit = surface(x, z)
    expect(hit.object.name).toBe('Neusser Tor')
    const color = (hit.object as Mesh).geometry.getAttribute('color')
    const { a, b, c } = hit.face!
    const w = hit.barycoord!
    return w.x * color.getX(a) + w.y * color.getX(b) + w.z * color.getX(c)
  }
  for (let s = 9168; s <= 9193; s++) {
    const q = offset(course.ride(s, 3.8), 4.5)
    const value = tint(q.x, q.z)
    expect(value, String(s)).toBeGreaterThan(1.35)
    expect(value, String(s)).toBeLessThanOrEqual(1.701)
  }
  expect(tint(6231.69, -775.04)).toBeGreaterThan(1.35)
  expect(tint(6234.09, -785.6)).toBeCloseTo(1)
  expect(tint(6233.31, -776.06)).toBeGreaterThan(1.35)
  expect(tint(6264.63, -777.07)).toBeCloseTo(1)
  expect(tint(6247.55, -763.46)).toBeCloseTo(1)

  const scene = streetLife(course, field)
  scene.update(p.x, p.z)
  const parts = scene.root.children.filter((m) => m.visible)
  for (const [x, z] of [
    [6235.992, -804.948],
    [6236.324, -796.732],
    [6255.952, -787.843],
    [6254.914, -773.531],
  ]) {
    const bed = surface(x, z)
    const head = ray.intersectObjects(parts)[0]
    const gap = head.point.y - bed.point.y
    expect(gap, [x, z].join()).toBeGreaterThan(0.004)
    expect(gap).toBeLessThan(0.075)
  }
  scene.dispose()

  for (const [s, side, material] of [
    [9178, 1.5, 'Pflaster'],
    [9181, -1.5, 'Asphalt'],
    [9190, -1.5, 'Pflaster'],
    [9198, -1.5, 'Asphalt'],
    [9199, 1.5, 'Pflaster'],
  ] as const) {
    const q = offset(course.ride(s, 3.8), side)
    ray.ray.origin.set(q.x, 130, q.z)
    expect(ray.intersectObject(road.root)[0]?.object.name, [s, side].join()).toBe(material)
  }
  for (let s = 9131; s <= 9222; s++) {
    const lane = course.ride(s, 3.8)
    for (const side of [-1.95, 0, 1.95]) {
      const q = offset(lane, side)
      expect(surface(q.x, q.z)?.point.y ?? -Infinity).toBeLessThan(q.y - 0.01)
    }
  }
  update(-2000, -5000)
  expect(fill.every((m) => !m.visible)).toBe(true)
  road.dispose()
}, 15000)
