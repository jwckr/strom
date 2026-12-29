import { type BufferGeometry, Group, type Mesh, type MeshLambertMaterial } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { circuits } from '../world/course'
import { relief } from '../world/fallback/relief'
import { beacon, density, measured, rows, stations } from './groyne'
import { createHafenmund } from './index'
import { banks, beach as shore, section, shape, type Ground, type Station } from './profile'

const course = circuits.city
const [lausward, spedition] = banks

/** Height by the distance behind the nearest edge of a bank. Deep water in front of it. */
function terrain(list: { bank: Station[]; land: (behind: number) => number }[]): Ground {
  const stations = list.flatMap(({ bank, land }) => bank.map((p) => ({ p, land })))
  return (x, z) => {
    let near = stations[0]
    let best = Infinity
    for (const s of stations) {
      const d = (s.p.x - x) ** 2 + (s.p.z - z) ** 2
      if (d < best) [near, best] = [s, d]
    }
    const { p, land } = near
    const behind = (p.x - x) * p.nx + (p.z - z) * p.nz
    return behind > 0 ? land(behind) : -2
  }
}
const plateau = () => 3.9
const beach = (behind: number) => Math.min(1.15, 0.09 + 0.24 * behind)
/** The Lausward as surveyed, and as the former rule for quays raised it. */
const natural = terrain([
  { bank: shore, land: beach },
  { bank: spedition, land: plateau },
])
const raised = terrain([
  { bank: lausward, land: plateau },
  { bank: spedition, land: plateau },
])
const only = (root: object) => (root as Group).children[0] as Mesh<BufferGeometry, MeshLambertMaterial>

describe('Hafenmund', () => {
  it.each([
    { name: 'natural', ground: natural, budget: 4600 },
    { name: 'raised', ground: raised, budget: 5600 },
  ])('is a single static mesh within its budget and bounds: $name', ({ ground, budget }) => {
    const stage = createHafenmund(course, ground)
    expect(stage.root.children).toHaveLength(1)
    const [prepared] = stage.warmup?.() ?? []
    expect(prepared).toBe(only(stage.root))
    expect(prepared.parent).toBe(stage.root)
    const { geometry } = only(stage.root)
    expect(geometry.index!.count / 3).toBeLessThan(budget)
    for (const { array } of Object.values(geometry.attributes))
      expect(array.every(Number.isFinite)).toBe(true)
    geometry.computeBoundingBox()
    const { min, max } = geometry.boundingBox!
    expect(min.x).toBeGreaterThan(-1430)
    expect(max.x).toBeLessThan(-870)
    expect(min.z).toBeGreaterThan(1005)
    expect(max.z).toBeLessThan(1645)
    expect(min.y).toBeLessThan(-1)
    expect(max.y).toBeLessThan(7)
    const range = geometry.drawRange.count
    for (let s = 0; s < course.length; s += 500) stage.update(course.at(s).x, course.at(s).z, s)
    expect(geometry.drawRange.count).toBe(range)
    stage.dispose()
  })

  it('shapes each bank by its own terrain', () => {
    expect([shape(lausward, natural), shape(spedition, natural)]).toEqual(['shelf', 'wall'])
    expect([shape(lausward, raised), shape(spedition, raised)]).toEqual(['wall', 'wall'])
    const flood: Ground = () => -2
    const alone = (bank: Station[], land: (behind: number) => number) =>
      only(createHafenmund(course, terrain([{ bank, land }])).root).geometry
    const both = only(createHafenmund(course, natural).root).geometry
    // The other bank is far away here, so its stations see no edge of their own.
    const [low, high] = [alone(shore, beach), alone(spedition, plateau)]
    expect(createHafenmund(course, flood).root.children).toHaveLength(0)
    for (const name of ['position', 'color', 'uv'])
      expect([...low.attributes[name].array, ...high.attributes[name].array]).toEqual([
        ...both.attributes[name].array,
      ])
  })

  it('keeps the beach low and saves the stones for the mole', () => {
    const rows = shore.map((_, i) => section(shore, i, natural, 'shelf'))
    for (const row of rows) {
      expect(Math.max(...row.map((p) => p.y))).toBeLessThan(1.5)
      // From the toe inland without a fold.
      for (let k = 1; k < row.length; k++) expect(row[k].out).toBeLessThan(row[k - 1].out)
    }
    const tip = lausward.findIndex((p) => p.x === Math.max(...lausward.map((q) => q.x)))
    expect(lausward.slice(0, tip - 12).every((p) => p.stone === 0)).toBe(true)
    expect(lausward.slice(tip).every((p) => p.stone >= 2.5)).toBe(true)
  })

  it('keeps the measured line of the groyne and joins it to the beach', () => {
    const all = rows(natural)
    const middle = (all[0].length - 1) / 2
    all.forEach((row, i) => {
      const station = Math.min(i * density.along, stations.length - 1)
      for (const p of row) {
        if (natural(p.x, p.z) > -1 || Math.abs(p.out) === 2 * middle) continue
        // Single blocks rise above the averaged survey, nothing sinks below it.
        const above = p.y - Math.max(measured(station, p.out), -1.1)
        if (i < all.length - 1 && p !== row[0] && p !== row[row.length - 1])
          expect(above).toBeGreaterThan(-0.001)
        expect(above).toBeLessThan(0.15)
      }
      expect(row[0].y).toBeLessThan(natural(row[0].x, row[0].z) + (i ? 1 : 0))
    })
    // The finest density still follows the same survey.
    const dense = rows(natural, { along: 1, across: 1 })
    expect(dense).toHaveLength(stations.length)
    expect(dense[0]).toHaveLength(stations[0].heights.length)
    expect(beacon.top).toBeGreaterThan(6)
  })

  it('turns the sandy beach into loose stones and keeps sand away from the mole', () => {
    const tone = (p: Station) => {
      const [, , , , inner] = section(shore, shore.indexOf(p), natural, 'shelf')
      return inner.rgb[2] / inner.rgb[0]
    }
    const near = (x: number) =>
      shore.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) && b.z < 1255 ? b : a))
    expect(near(-1300).sand).toBe(1)
    expect(near(-1170).sand).toBe(0)
    expect(near(-1085).sand).toBe(1)
    expect(tone(near(-1300))).toBeLessThan(tone(near(-1170)))
    expect(shore.filter((p) => p.x > -1040).every((p) => p.sand === 0)).toBe(true)
    expect(spedition.every((p) => p.sand === 0)).toBe(true)
  })

  it.each(['city', 'north'] as const)('uses the surveyed harbour in %s only with land', (id) => {
    const route = circuits[id]
    const shore = createHafenmund(route, natural)
    expect(shore.root.children).toHaveLength(1)
    shore.dispose()
    expect(createHafenmund(route, relief(route).ground).root.children).toHaveLength(0)
    expect(createHafenmund(route, () => 0).root.children).toHaveLength(0)
    expect(createHafenmund(route, () => NaN).root.children).toHaveLength(0)
  })

  it('omits the harbour outside the downtown Rhine area', () => {
    for (const id of ['long', 'havel'] as const)
      expect(createHafenmund(circuits[id], natural).root.children).toHaveLength(0)
  })

  it.each([natural, raised])('faces up and out', (ground) => {
    const stage = createHafenmund(course, ground)
    const { position, normal } = only(stage.root).geometry.attributes
    let away = 0
    for (let i = 0; i < position.count; i++) if (normal.getY(i) < 0) away++
    // The narrow mole folds a few seams below the crest where both banks meet.
    expect(away / position.count).toBeLessThan(0.01)
    stage.dispose()
  })

  it('traces both banks in even steps, with room for every cross-section', () => {
    expect(banks).toHaveLength(2)
    for (const bank of [...banks, shore])
      bank.forEach((p, i) => {
        expect(Math.hypot(p.nx, p.nz)).toBeCloseTo(1)
        expect(p.water).toBeGreaterThan(1.3)
        expect(p.water).toBeLessThan(9.1)
        // Wider steps on the beach, more than 200 m from the route, and again west of it.
        const beach = p.x < -1009 && p.z < 1255
        const step = beach ? (p.x < -1220 ? 12.3 : 6.3) : 3.3
        if (i) expect(Math.hypot(p.x - bank[i - 1].x, p.z - bank[i - 1].z)).toBeLessThan(step)
      })
  })

  it('is reproducible and disposes its buffers once', () => {
    const [stage, again] = [createHafenmund(course, natural), createHafenmund(course, natural)]
    const [a, b] = [stage, again].map(({ root }) => only(root))
    expect(a.geometry.attributes.position.array).toEqual(b.geometry.attributes.position.array)
    expect(a.geometry.attributes.color.array).toEqual(b.geometry.attributes.color.array)
    const parent = new Group().add(stage.root)
    const dispose = vi.fn()
    a.geometry.addEventListener('dispose', dispose)
    a.material.addEventListener('dispose', dispose)
    a.material.map!.addEventListener('dispose', dispose)
    stage.dispose()
    stage.dispose()
    expect(dispose).toHaveBeenCalledTimes(3)
    expect(parent.children).toHaveLength(0)
    again.dispose()
  })
})
