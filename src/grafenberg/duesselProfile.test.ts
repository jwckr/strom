import { expect, it } from 'vitest'
import { buildingGround } from './buildingGround'
import { water } from './ponds.json'
import { shoreline } from './shore'
import { field } from './site.fixture'
import { slopeCover } from './slopeCover'

it('keeps the far bank at the Graf-Recke-Straße culvert continuous across both shallow shelves', () => {
  const surface = buildingGround(field)
  const banks = shoreline(field.grid, water)
  const level = 10
  // First 37.85 m contour from the channel outwards, every four metres
  // from 8 to 64 m. DGM1 before smoothing along the river.
  const contour = [
    -0.75, -0.65, -1.75, -0.1, 0.05, 0.7, 0.5, -0.25, 0.2, 0.1, 0.95, 1.75, 1.5, 1.2, 0.45,
  ]
  let last = 0
  for (let s = 8; s <= 64; s += 0.25) {
    let edge = Infinity
    for (let i = -50; i <= 200; i++) {
      const across = i / 20
      const x = 3111.1 + (s - across) * Math.SQRT1_2
      const z = -1427 + (s + across) * Math.SQRT1_2
      // The cut is at least 12 cm deep inside the mapped ring. The
      // shallower lip outside the ring has no water triangles above it.
      if (surface(x, z) >= level || banks.bed(x, z, 11) > level - 0.12) edge = Math.min(edge, across)
      else if (across > edge) throw new Error('Second water crossing at ' + [s, across])
    }
    if (s > 8) expect(Math.abs(edge - last)).toBeLessThan(0.2)
    if (s % 4 === 0) expect(Math.abs(edge - contour[(s - 8) / 4])).toBeLessThan(0.8)
    last = edge
  }
})

it('keeps the exposed shelves out of the riverbed material', () => {
  const cover = slopeCover(field)
  for (const [x, z] of [
    [3128, -1406],
    [3144, -1388],
    [3292, -1288],
    [3534, -1062],
  ]) {
    expect(field.ground(x, z)).toBeGreaterThan(10)
    expect(cover(x, z)).toBe(6)
  }
  // At water level, only samples on or inside the ring
  // should retain the bed. The inland shelves remain dry.
  expect(cover(3128, -1406, 10)).toBe(7)
  expect(cover(3144, -1388, 10)).toBe(7)
  expect(cover(3292, -1288, 10)).toBe(6)
  expect(cover(3534, -1062, 10)).toBe(6)
  expect(cover(3290, -1286)).toBe(7)
  expect(cover(3534, -1058)).toBe(6)
  expect(cover(3532, -1058)).toBe(7)
})
