import { Mesh, Triangle, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { lawns } from '../grafenberg/pathsLawns'
import { water } from '../grafenberg/ponds.json'
import { shoreline } from '../grafenberg/shore'
import { course, field } from '../grafenberg/site.fixture'
import { streetLife } from '../grafenberg/streetLife'
import { kind } from '../paderborn/life/kit'
import { offset, type XYZ } from '../world/path'

// The rendered roadside is a two-metre grid split on the NW–SE diagonal.
// The continuous ground function alone misses creases between its vertices.
function roadside() {
  const heights = new Map<number, number>()
  function vertex(x: number, z: number) {
    const key = x * 65536 + z
    if (!heights.has(key)) heights.set(key, field.ground(x, z))
    return heights.get(key)!
  }
  return ({ x, z }: XYZ) => {
    const a = 2 * Math.floor(x / 2),
      b = 2 * Math.floor(z / 2)
    const u = (x - a) / 2,
      v = (z - b) / 2
    const corner = u > v ? vertex(a + 2, b) : vertex(a, b + 2)
    return (
      vertex(a, b) * (1 - Math.max(u, v)) +
      vertex(a + 2, b + 2) * Math.min(u, v) +
      corner * Math.abs(u - v)
    )
  }
}

it('keeps the channel open beside the supported road along the Nördliche Düssel', () => {
  const surface = roadside()
  const banks = shoreline(field.grid, water)
  const level = 10
  let narrowest = Infinity,
    gap = 0
  for (let s = 2596; s <= 3155; s += 0.5) {
    const p = course.at(s, 3.8)
    gap = Math.max(gap, p.y - surface(offset(p, 3.95)))
    let run = 0,
      width = 0
    for (let side = 4; side < 45; side += 0.25) {
      const q = offset(p, side)
      // Demand water inside the survey ring, excluding the submerged lip outside it.
      if (surface(q) < level && banks.bed(q.x, q.z, p.y) <= level - 0.12) run += 0.25
      else run = 0
      width = Math.max(width, run)
    }
    narrowest = Math.min(narrowest, width)
  }
  expect(narrowest).toBeGreaterThanOrEqual(1.5)
  expect(gap).toBeLessThan(0.2)
})

const bridge = course.geography.spans[0]

it('supports all four deck corners without ridges on the outside of the bend', () => {
  const surface = roadside()
  for (const s of [bridge.from, bridge.to])
    for (const side of [-3.8, 3.8]) {
      const p = offset(course.at(s, 3.8), side)
      expect(p.y - surface(p)).toBeLessThan(0.18)
    }
  for (let s = bridge.from + 3.2; s <= bridge.to - 3.2; s += 0.1)
    for (const side of [-3, 0, 3]) {
      const p = offset(course.at(s, 3.8), side)
      expect(p.y - field.ground(p.x, p.z)).toBeGreaterThan(0.4)
    }
})

it('drapes the park lawns above the banks and below the paths', () => {
  const surface = roadside()
  const mid = course.at((bridge.from + bridge.to) / 2)
  const stage = streetLife(course, field)
  const face = new Triangle(),
    p = new Vector3()
  let area = 0,
    count = 0,
    error = 0
  for (const mesh of stage.root.children) {
    if (!(mesh instanceof Mesh)) continue
    const { index, attributes } = mesh.geometry
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i)
      if (attributes.surface.getZ(a) !== kind.lawn) continue
      face.setFromAttributeAndIndices(attributes.position, a, index.getX(i + 1), index.getX(i + 2))
      face.getMidpoint(p)
      if (Math.hypot(p.x - mid.x, p.z - mid.z) > 19) continue
      error = Math.max(error, Math.abs(p.y - surface(p) - 0.024))
      area += face.getArea()
      count++
    }
  }
  stage.dispose()
  // No residual copy of the old, coarser turf may lift the path a second time.
  const overlays = lawns(field.ground)
  let duplicates = 0
  overlays(mid.x - 19, mid.x + 19, mid.z - 19, mid.z + 19, ([a, b, c]) => {
    const x = (a.x + b.x + c.x) / 3,
      z = (a.z + b.z + c.z) / 3
    if (Math.hypot(x - mid.x, z - mid.z) < 19) duplicates++
  })
  expect(duplicates).toBe(0)
  expect(area).toBeGreaterThan(500)
  expect(count).toBeLessThan(1200)
  expect(error).toBeLessThan(0.001)
})
