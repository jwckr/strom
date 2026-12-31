import { DoubleSide, Group, MeshStandardMaterial, Raycaster } from 'three'
import { expect, it } from 'vitest'
import { disposeGroup } from '../world/geometry'
import { offset, Path } from '../world/path'
import { gardenPaths, gardenPlants, gardens } from './allotments'
import { buildingGround } from './buildingGround'
import { pathProjector } from './paths'
import { cost, course, field } from './site.fixture'
import { streets } from './sites.json'
import { trees } from './wood.json'

const ground = buildingGround(field)
const plants = gardenPlants(field)
function way(index: number) {
  const [, ...coords] = streets[index]
  const points = []
  for (let i = 0; i < coords.length; i += 2)
    points.push({ x: coords[i] / 10, z: coords[i + 1] / 10, y: 0 })
  return new Path(points, false)
}

function heights(root: Group) {
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  return (x: number, z: number) => {
    ray.ray.origin.set(x, 100, z)
    const hit = ray.intersectObject(root)[0]
    return hit ? hit.point.y - ground(x, z) : -Infinity
  }
}

it('keeps new crowns distinct and roots buried on the garden side of the Boskampweg', () => {
  const existing = trees.filter(([x, z]) => x > 37500 && x < 38300 && z > -28000 && z < -25500)
  const paths = [506, 508, 511, 1516, 1517].map(way)
  expect(plants.filter((p) => p.kind === 'plane')).toHaveLength(26)
  expect(plants.filter((p) => p.kind === 'bush')).toHaveLength(35)
  for (const p of plants) {
    const tree = p.kind === 'plane'
    if (tree)
      for (const [x, z] of existing) expect(Math.hypot(p.x - x / 10, p.z - z / 10)).toBeGreaterThan(4)
    const { distance, separation } = course.project(p)
    const road = course.at(distance)
    expect((p.z - road.z) * road.dx - (p.x - road.x) * road.dz).toBeGreaterThan(0)
    const r = p.height * (tree ? 0.05 : 1.43)
    // Photo orbit, lens clearance, wind and one survey step.
    expect(separation - r).toBeGreaterThan(2.67 + 0.38 + 0.25 + 0.125)
    for (const path of paths) expect(path.project(p).separation - r).toBeGreaterThan(1.5)
    const base = p.height * (tree ? 0.05 : 0.12)
    for (let i = 0; i < 16; i++) {
      const angle = (Math.PI * i) / 8
      expect(ground(p.x + base * Math.cos(angle), p.z + base * Math.sin(angle))).toBeGreaterThan(p.y)
    }
  }
})

it('shows low roofs and clipped hedges in one draw and leaves the gate open', () => {
  const root = new Group()
  const update = gardens(root, ground)
  const p = course.at(19912)
  update(p.x, p.z)
  const height = heights(root)
  for (const [x, z, ridge] of [
    [3800.9, -2747.6, 3.2],
    [3800.5, -2732.5, 3],
    [3796.9, -2704.3, 2.7],
    [3797.6, -2674.6, 3.1],
    [3793.3, -2644.7, 2.9],
  ])
    expect(height(x, z)).toBeCloseTo(ridge, 2)
  expect(height(3785, -2718.6)).toBeCloseTo(1.15, 1)
  expect(height(3800.8, -2714)).toBe(-Infinity)
  for (const plant of plants) expect(height(plant.x, plant.z)).toBeLessThan(2)
  // Check the whole approaches, including the private side of the gate.
  for (const i of [506, 508, 511, 1516, 1517])
    for (const p of way(i).sections(0.5)) {
      if (p.z < -2800 || p.z > -2550) continue
      for (const side of [-1.5, 0, 1.5]) {
        const { x, z } = offset(p, side)
        expect(height(x, z)).toBe(-Infinity)
      }
    }
  console.info('Boskampweg gardens', cost(root))
  expect(cost(root).draws).toBe(1)
  expect(cost(root).triangles).toBeLessThan(1700)
  update(0, 0)
  expect(cost(root).draws).toBe(0)
  disposeGroup(root)
})

it('paves both mapped arms continuously from the gate onto the riding strip', () => {
  const root = new Group()
  const paving = new MeshStandardMaterial({ side: DoubleSide })
  const update = gardenPaths(root, paving, streets, pathProjector(field))!
  const p = course.at(19912)
  update(p.x, p.z)
  const height = heights(root)
  for (const i of [511, 1516, 1517]) {
    const axis = way(i)
    for (const { x, z, distance } of axis.sections(0.1)) {
      if (distance < 0.05 || axis.length - distance < 0.05) continue
      const lift = height(x, z)
      expect(lift).toBeGreaterThan(0.005)
      expect(lift).toBeLessThan(0.052)
    }
    if (i !== 511) expect(course.project(axis.position(axis.length)).separation).toBeLessThan(1)
  }
  // The inside bend must keep paving under the shoulder, and leave the
  // tree between the two branches clear of the projected triangles.
  for (const station of [19919, 19965]) {
    const { x, z } = offset(course.at(station), 2.5)
    expect(height(x, z)).toBeGreaterThan(0.005)
  }
  expect(height(3808.8, -2717.2)).toBe(-Infinity)
  console.info('Boskampweg paving', cost(root))
  expect(cost(root).draws).toBe(1)
  expect(cost(root).triangles).toBeLessThan(850)
  update(0, 0)
  expect(cost(root).draws).toBe(0)
  disposeGroup(root)
})
