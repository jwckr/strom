import { expect, it } from 'vitest'
import { offset } from '../world/path'
import { course, field } from './site.fixture'
import { fahneburgBanks } from './fahneburgBanks'

// Read the actual 2 m vertex planes, independently of off-grid ground queries.
function mesh(x: number, z: number) {
  const u = 2 * Math.floor(x / 2),
    v = 2 * Math.floor(z / 2)
  const a = (x - u) / 2,
    b = (z - v) / 2
  const nw = field.ground(u, v),
    se = field.ground(u + 2, v + 2)
  if (a > b) return nw + a * (field.ground(u + 2, v) - nw) + b * (se - field.ground(u + 2, v))
  return nw + b * (field.ground(u, v + 2) - nw) + a * (se - field.ground(u, v + 2))
}

it('keeps the measured plateau at 5220 m, including the neighbours lost to 4 m sampling', () => {
  // DGM1 348/5680, scene metres. Cross centred on the old pointed corner.
  const peak = field.ground(3908, -2412)
  const neighbours = [
    field.ground(3906, -2412),
    field.ground(3910, -2412),
    field.ground(3908, -2414),
    field.ground(3908, -2410),
  ]
  expect(peak).toBeCloseTo(23.47, 2)
  expect(peak - neighbours.reduce((a, b) => a + b) / 4).toBeCloseTo(0.081, 2)
})

it('matches cross sections on both banks and keeps off-grid queries on the mesh', () => {
  // Independent DGM1 samples at course.at(s) normal offsets, cm above the road.
  const offsets = [-18, -14, -10, -8, 10, 12, 14, 16, 18, 20]
  const profiles = [
    [5150, 18, 33, 45, 30, 61, 64, 59, 58, 73, 72],
    [5180, 24, 12, 31, 11, 16, 12, 8, 8, 6, 16],
    [5200, 380, 252, 105, 94, 23, 26, 32, 44, 53, 94],
    [5218, 325, 199, 157, 141, 24, 21, 6, 85, 276, 262],
    [5220, 305, 182, 155, 149, 58, 80, 100, 211, 299, 294],
    [5224, 272, 166, 157, 143, 64, 66, 93, 214, 284, 282],
    [5230, 237, 156, 154, 137, 14, 7, -1, 29, 237, 246],
    [5240, 199, 157, -26, 51, 17, 34, 49, 57, 64, 67],
    [5250, 131, 130, 69, -4, 131, 141, 149, 136, 111, 108],
    [5260, 127, 106, 151, 139, 75, 92, 98, 110, 148, 156],
    [5290, 98, 81, 138, 127, 60, 60, 59, -2, 28, 61],
    [5330, 16, 23, 99, 98, 66, 76, 70, 76, 87, 95],
    [5350, 29, 37, 66, 83, 3, -13, -39, 13, 115, 139],
  ]
  for (const sign of [-1, 1]) {
    let error = 0,
      count = 0
    for (const [s, ...rise] of profiles) {
      const p = course.at(s)
      offsets.forEach((side, i) => {
        if (sign * side < 0) return
        const { x, z } = offset(p, side)
        const height = mesh(x, z)
        error += Math.abs(height - p.y - rise[i] / 100)
        count++
        expect(Math.abs(height - field.ground(x, z))).toBeLessThan(0.05)
      })
    }
    expect(error / count).toBeLessThan(0.14)
  }
})

it('leaves the road bed and the district beyond the blend unchanged and clears the verge', () => {
  const local = fahneburgBanks(course, () => -1)
  let verge = -Infinity
  for (let s = 5138; s <= 5362; s += 0.25) {
    const p = course.at(s)
    for (const d of [-25, -4.9, 0, 4.9, 25]) {
      const { x, z } = offset(p, d)
      expect(local(x, z)).toBe(-1)
    }
    const { x, z } = offset(p, -4.4)
    verge = Math.max(verge, mesh(x, z) - p.y)
  }
  expect(verge).toBeLessThan(-0.065)
  for (const s of [5138, 5362])
    for (const side of [-16, 16]) {
      const { x, z } = offset(course.at(s), side)
      expect(local(x, z)).toBe(-1)
    }
})

it('keeps the parking strip above the terrain between the three-metre paving joints', () => {
  let gap = Infinity
  for (const side of [5.1, 6.45, 7.8]) {
    const edge = (s: number) => {
      const { x, z } = offset(course.at(s, 3.8), side)
      return { x, z, y: field.ground(x, z) + 0.029 }
    }
    for (let s = 5148; s < 5358; s += 3) {
      const a = edge(s),
        b = edge(s + 3)
      for (let i = 0; i <= 24; i++) {
        const t = i / 24
        const height = mesh(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)
        gap = Math.min(gap, a.y + (b.y - a.y) * t - height)
      }
    }
  }
  expect(gap).toBeGreaterThan(0.004)
})
