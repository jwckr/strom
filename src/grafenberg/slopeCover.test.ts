import { Mesh } from 'three'
import { expect, it } from 'vitest'
import { offset } from '../world/path'
import { course, field } from './site.fixture'
import { slopeCover } from './slopeCover'
import { landscape } from './terrain'

it('rejects grey banks on both sides of the route, except for two Fahneburg driveway samples', () => {
  const cover = slopeCover(field)
  const { ground } = field
  const steep: number[][] = []
  let grey = 0
  for (const p of course.sections(4))
    for (const side of [-20, -16, -12, -9, 9, 12, 16, 20]) {
      const q = offset(p, side)
      const x = 2 * Math.round(q.x / 2),
        z = 2 * Math.round(q.z / 2)
      if (cover(x, z) !== 4) continue
      grey++
      // Independent, centred difference over the same four metres as the review.
      const dx = (ground(x + 2, z) - ground(x - 2, z)) / 4
      const dz = (ground(x, z + 2) - ground(x, z - 2)) / 4
      if (Math.hypot(dx, dz) > 0.15) steep.push([x, z])
    }
  expect(steep).toEqual([
    [3966, -2438],
    [4020, -2454],
  ])
  expect(grey).toBeGreaterThan(14000)
})

it('detects a crest between coarse samples even when its centred slope is zero', () => {
  const cover = slopeCover({ ...field, ground: (x) => (x === 3972 ? 0.4 : 0) })
  expect(cover(3972, -1890)).toBe(1)
  expect(cover(3974, -1890)).toBe(1)
  expect(cover(3976, -1890)).toBe(4)
})

it('uses grass on the banks and lawn but leaves adjoining streets and flat paving grey in the mesh', async () => {
  const probes = [
    // Ernst-Poensgen-Allee, Bergische Landstraße, Knittkuhl.
    [4550, 12, 128],
    [11250, -16, 128],
    [11470, 16, 128],
    [12120, 12, 128],
    [12500, -20, 128],
    [13350, 26, 128],
    [14536, -12, 128],
    // Benderstraße, Gerresheim, crossing and parallel carriageway.
    [8450, -9, 0],
    [9300, 9, 0],
    [11460, 12, 0],
    [12120, -9, 0],
  ]
  const expected = new Map<number, number>()
  const key = (x: number, z: number) => x * 65536 + z
  for (const [s, r, value] of probes) {
    const { x, z } = offset(course.at(s), r)
    expected.set(key(2 * Math.round(x / 2), 2 * Math.round(z / 2)), value)
  }
  const land = await landscape(field, async () => {})
  const found = new Set<number>()
  try {
    for (const mesh of land.root.children) {
      if (!(mesh instanceof Mesh)) continue
      const { position, cover } = mesh.geometry.attributes
      if (!cover) continue
      for (let i = 0; i < position.count; i++) {
        const k = key(position.getX(i), position.getZ(i))
        if (!expected.has(k)) continue
        expect(cover.array[i]).toBe(expected.get(k))
        found.add(k)
      }
    }
    expect(found.size).toBe(probes.length)
  } finally {
    land.dispose()
  }
}, 15000)

it('limits the Pillebach bed material to the wet part of the bridge cell', () => {
  const cover = slopeCover(field)
  expect(field.ground(6552, -964)).toBeGreaterThan(30)
  expect(cover(6552, -964)).toBe(6)
  expect(field.ground(6560, -960)).toBeLessThan(27.2)
  expect(cover(6560, -960)).toBe(7)
  expect(cover(6552, -964, 27.2)).toBe(6)
  expect(cover(6560, -964, 27.2)).toBe(7)
})

it('keeps the two forest pond beds below their own water levels', () => {
  const cover = slopeCover(field)
  expect(cover(4854, -4044)).toBe(6)
  expect(cover(4854, -4044, 75)).toBe(6)
  expect(cover(4852, -4046, 75)).toBe(7)
  // The outside of the dam slopes down below the lake on the dry side.
  for (const x of [4850, 4852, 4854]) {
    expect(field.ground(x, -4056)).toBeLessThan(75)
    expect(cover(x, -4056)).toBe(6)
  }
  expect(cover(4272, -4168)).toBe(6)
  expect(cover(4276, -4164)).toBe(7)
})
