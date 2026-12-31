import { Group, MeshStandardMaterial, Raycaster, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { offset, Path } from '../world/path'
import { surface } from './groundContact'
import { course, field } from './site.fixture'
import { streets } from './sites.json'
import { district } from './town'

// Independent DGM1 probes, metres above the scene datum, between profile samples.
const runs = [
  [
    [3866.8, -2427.1, 19.03],
    [3885.1, -2435, 20.99],
    [3903, -2444, 22.37],
    [3921.1, -2452.3, 23.23],
  ],
  [
    [4199.6, -2537.8, 39.07],
    [4218.4, -2544.5, 40.26],
    [4237.3, -2551.1, 41.92],
    [4255.3, -2559.7, 43.8],
    [4271.5, -2571.3, 47.47],
  ],
  [
    [4540.6, -2763.4, 56.51],
    [4559.1, -2770.9, 56.39],
    [4579, -2773.7, 56.4],
    [4588.8, -2775.1, 56.7],
    [4591.7, -2776.2, 56.91],
    [4594.5, -2777.3, 57.26],
    [4608.4, -2778.3, 58.26],
  ],
]

it('follows the surveyed climbs without tilting the tracks into the banks', () => {
  const mesh = surface(field)
  for (const [x, z, height] of runs.flat()) {
    expect(Math.abs(mesh(x, z).y - height)).toBeLessThan(0.1)
    expect(field.ground(x, z)).toBeCloseTo(mesh(x, z).y, 4)
  }
  for (const probes of runs) {
    const path = new Path(
      probes.map(([x, z]) => ({ x, z, y: 0 })),
      false,
    )
    const sections = path.sections(1)
    const edge = (side: number) =>
      sections.map((p) => {
        const { x, z } = offset(p, side)
        return mesh(x, z).y
      })
    const left = edge(-0.9),
      right = edge(0.9)
    const cross = left.map((y, i) => Math.abs(y - right[i]) / 1.8)
    expect(Math.max(...cross)).toBeLessThan(0.13)
    for (const heights of [left, right]) {
      const kinks = heights.slice(2).map((y, i) => Math.abs(y - 2 * heights[i + 1] + heights[i]))
      expect(Math.max(...kinks)).toBeLessThan(0.15)
    }
  }
})

it('carries the gravel surface across both Rolandssteig bridge joints and up the lower tracks', async () => {
  const road = { root: new Group(), asphalt: new MeshStandardMaterial() }
  const town = await district(field, async () => {}, { buildings: [], streets }, road)
  town.root.add(...road.root.children.slice())
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  const mesh = surface(field)
  const paths = town.root.children.filter((m) => m.name === 'Fußwege')
  try {
    function check(x: number, z: number) {
      ray.ray.origin.set(x, 100, z)
      const hit = ray.intersectObjects(paths, false)[0]
      expect(hit?.point.y, [x, z].join(',')).toBeCloseTo(mesh(x, z).y + 0.054, 3)
    }
    for (const [x, z] of runs.flat()) check(x, z)
    const crossing = new Path(
      [
        { x: 4588.8, z: -2775.1, y: 0 },
        { x: 4594.8, z: -2777.4, y: 0 },
      ],
      false,
    )
    const start = crossing.at(0)
    for (let d = -1; d < crossing.length + 1; d += 0.2)
      for (const side of [-0.7, 0, 0.7]) {
        const { x, z } = offset(start, side, 0, d)
        check(x, z)
        expect(course.project({ x, z }).separation).toBeGreaterThan(8)
      }
  } finally {
    town.dispose()
  }
})

it('keeps the bank below the left gravel verge on all three climbs', () => {
  const mesh = surface(field)
  let gap = Infinity
  for (let s = 5150; s < 6030; s += 0.1) {
    const p = course.at(s)
    const { x, z } = offset(p, -4.4)
    gap = Math.min(gap, p.y - mesh(x, z).y)
  }
  expect(gap).toBeGreaterThan(0.065)
})
