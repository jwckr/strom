import { Mesh, Raycaster } from 'three'
import { expect, it, vi } from 'vitest'
import { surfaceAt } from '../grafenberg-course'
import { surfaces as changes } from '../grafenberg-course/route.json'
import { offset } from '../world/path'
import { createHillRoad } from './road'
import { course, field } from './site.fixture'

vi.mock('../pack', () => ({ baseOnly: true }))

it('separates the uphill path from the B7 and lowers its kerb at real driveways', () => {
  const road = createHillRoad(course, undefined, field.ground)
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const surfaces = road.root.children.filter((m): m is Mesh => m instanceof Mesh)
  for (const mesh of surfaces) mesh.geometry.computeBoundingBox()
  function probe(s: number, lateral: number) {
    const p = offset(course.at(s, 3.8), lateral)
    ray.ray.origin.set(p.x, p.y + 1, p.z)
    const hit = ray.intersectObjects(surfaces)[0]
    return { name: hit?.object.name, height: hit?.point.y - p.y }
  }
  // Also probe between the long false openings, where the old verge
  // appeared and disappeared as the two mapped lines drifted apart.
  for (const [from, to] of [
    [10780, 11130],
    [11700, 12240],
  ]) {
    for (let s = from; s <= to; s += 5) {
      expect(probe(s, -2.08).name, String(s)).toBe('Bordsteine')
      expect(probe(s, -3).name, String(s)).toBe('Asphalt')
      for (const side of [-1.95, 1.95]) {
        const path = probe(s, side)
        expect(path.name, [s, side].join()).toBe('Asphalt')
        expect(Math.abs(path.height)).toBeLessThan(0.005)
      }
    }
  }
  for (const s of [10844, 11068, 11720, 11930, 12150])
    expect(probe(s, -2.1).height - probe(s, -2.3).height, String(s)).toBeGreaterThan(0.025)
  for (const s of [11729, 11808, 11935, 12018, 12039, 12116, 12231])
    expect(Math.abs(probe(s, -2.1).height - probe(s, -2.3).height), String(s)).toBeLessThan(0.012)
  // Neither the old panel boundaries nor the false left openings can
  // interrupt the kerb, even where the path is paved beside a bus bay.
  for (const s of [11156, 11185, 11240, 11322, 11436, 11478, 11534, 11570, 11684, 12261, 12295, 13321]) {
    expect(probe(s, -2.08).name, String(s)).toBe('Bordsteine')
    expect(probe(s, -3).name, String(s)).toBe('Asphalt')
  }
  for (const s of [11185, 11322, 11368, 11384]) expect(probe(s, -4.27).name).toBe('Markierungen')
  for (const s of [11215, 11331, 11376, 11478]) expect(probe(s, -4.27).name).toBe('Asphalt')

  // The grassy strips meet the carriageway, including the two bends
  // where the mapped asphalt starts more than seven metres to the left.
  for (const [s, r] of [
    [12336, -7.8],
    [12450, -5.2],
    [12618, -5.9],
    [12762, -8],
    [12870, -6.7],
    [13000, -5.5],
    [13200, -6.1],
    [13295, -5.6],
  ]) {
    expect(probe(s, -2.8).name, String(s)).toBe('Trennstreifen')
    expect(probe(s, r).name, String(s)).toBe('Asphalt')
  }
  for (const s of [12375, 12718, 12920, 13229, 13241, 13321])
    expect(probe(s, -3).name, String(s)).toBe('Asphalt')

  // The four-metre path changes material at the tyre seams. The B7
  // remains asphalt beside both platforms and the short refuge.
  for (const [index] of changes) {
    const seam = course.distances[index]
    if (seam < 10720 || seam >= 13333) continue
    for (const s of [seam - 0.1, seam + 0.1]) {
      for (const r of [-1.9, 1.9])
        expect(probe(s, r).name, [s, r].join()).toBe(surfaceAt(s) === 'paving' ? 'Pflaster' : 'Asphalt')
      expect(probe(s, -4).name, String(s)).toBe('Asphalt')
    }
  }
  // No step where the former isolated sections joined the gravel.
  for (const s of [10720, 11156, 11684, 12261]) {
    const before = probe(s - 1, -2.4)
    const after = probe(s + 1, -2.4)
    expect(Math.abs(after.height - before.height), String(s)).toBeLessThan(0.012)
  }
  for (const s of [11450.2, 11455, 11459.8]) {
    expect(probe(s, -0.65).name).toBe('Radfurt')
    expect(probe(s, -2.08).name).toBe('Asphalt')
  }
  for (const s of [11272, 13229]) expect(probe(s, -0.65).name).toBe('Radfurt')
  for (const s of [12375, 13241]) expect(probe(s, -0.65).name).toBe('Asphalt')
  for (const s of [11272, 12375, 13229, 13241]) expect(probe(s, -2.08).name).toBe('Asphalt')
  // Check the smooth wheel path against both edges of the actual red mesh.
  for (const [from, to, half] of [
    [11268, 11277, 0.85],
    [11450, 11460, 0.755],
  ]) {
    for (let s = from + 0.15; s < to - 0.1; s += 0.25) {
      for (const sign of [-1, 1]) {
        const point = offset(course.ride(s, 3.8), sign * (half - 0.05))
        ray.ray.origin.set(point.x, point.y + 1, point.z)
        expect(ray.intersectObjects(surfaces)[0]?.object.name, String(s)).toBe('Radfurt')
        expect(probe(s, sign * (half + 0.05)).name).not.toBe('Radfurt')
      }
    }
  }
  // No dark corner sticking out in front of the Aprather Straße mouth.
  expect(probe(11450.5, 3).name).toBeUndefined()
  expect(probe(11454, 3.5).name).toBe('Asphalt')
  expect(probe(11456.5, 5.3).name).toBe('Asphalt')
  expect(probe(11474, 3.5).name).toBe('Pflaster')
  road.dispose()
}, 15000)
