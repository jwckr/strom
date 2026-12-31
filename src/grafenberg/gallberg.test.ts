import { expect, it } from 'vitest'
import { Path } from '../world/path'
import { gallberg } from './gallberg'
import { surface } from './groundContact'
import { course, field } from './site.fixture'
import { shelters, streets, walks } from './sites.json'
import { widths } from './streets.json'
import { trees } from './wood.json'

const plants = gallberg(field.ground)

it('adds distinct crowns on both sides of the Gallberg stop', () => {
  const crowns = plants.filter((p) => p.kind === 'plane')
  expect(crowns).toHaveLength(17)
  expect(plants.filter((p) => p.kind === 'bush')).toHaveLength(47)
  const existing = trees.filter(([x, z]) => x > 63500 && x < 64800 && z > -20700 && z < -19800)
  for (const p of crowns) {
    for (const [x, z] of existing) expect(Math.hypot(p.x - x / 10, p.z - z / 10)).toBeGreaterThan(4)
    const { distance } = course.project(p)
    expect(distance).toBeGreaterThan(11420)
    expect(distance).toBeLessThan(11515)
  }
})

it('buries the whole stem base in the sloping terrain mesh', () => {
  const land = surface(field)
  for (const { x, y, z, kind, height } of plants) {
    const radius = height * (kind === 'bush' ? 0.12 : 0.05)
    for (let i = 0; i < 16; i++) {
      const angle = (i * Math.PI) / 8
      expect(y).toBeLessThan(land(x + radius * Math.cos(angle), z + radius * Math.sin(angle)).y)
    }
    expect(land(x, z).y - y).toBeLessThan(0.18 * height)
  }
})

it('keeps hedges and trunk feet off the ride, side roads, walking paths and shelter', () => {
  function path(row: number[]) {
    const nodes = []
    for (let i = 0; i < row.length; i += 2) nodes.push({ x: row[i] / 10, y: 0, z: row[i + 1] / 10 })
    return new Path(nodes, false)
  }
  const measured = new Map(widths.map(([i, dm]) => [i, dm / 10]))
  const ways = streets.map(([w, ...row], i) => ({ axis: path(row), margin: (measured.get(i) ?? w) / 2 }))
  for (const row of walks) ways.push({ axis: path(row), margin: 1.05 })
  const [station, side] = shelters.find(([m]) => m === 11486)!
  const shelter = course.at(station)
  for (const p of plants) {
    // Bush including lateral variation and wind, or flared trunk below the fork.
    const r = p.height * (p.kind === 'bush' ? 1.43 : 0.05)
    // Reserve the full photo orbit, lens, foliage allowance and one survey step.
    expect(course.project(p).separation - r).toBeGreaterThan(2.67 + 0.38 + 0.25 + 0.125)
    const u = p.x - shelter.x,
      v = p.z - shelter.z
    const along = Math.abs(u * shelter.dx + v * shelter.dz)
    const across = Math.abs(v * shelter.dx - u * shelter.dz - side / 10)
    expect(Math.hypot(Math.max(0, along - 1.85), Math.max(0, across - 0.86))).toBeGreaterThan(r)
    for (const { axis, margin } of ways) {
      if (axis.project(p).separation < margin + r) throw new Error('Blocked path at ' + [p.x, p.z])
    }
  }
})
