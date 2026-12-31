import { Raycaster } from 'three'
import { expect, it, vi } from 'vitest'
import { surfaceAt } from '../grafenberg-course'
import { mix, offset } from '../world/path'
import { buildingGround } from './buildingGround'
import { crossingIsland } from './islandCrossings'
import { createHillRoad } from './road'
import { course, field } from './site.fixture'
import { plots } from './streets.json'
import { trackBed } from './trackBed'

vi.mock('../pack', () => ({ baseOnly: true }))

it('joins the seven refuges to the crossings and leaves the planted medians open', () => {
  // Nine clipped pieces of seven OSM outlines used to have high kerbs.
  expect(plots.filter(([type, ...points]) => type === 1 && crossingIsland(points))).toHaveLength(9)
  const road = createHillRoad(course, undefined, field.ground)
  const update = trackBed(course, field, road)!
  const stone = 'Düsseltal · Inseln und Gehwege'
  const asphalt = 'Düsseltal · Querfahrbahnen'
  const fill = road.root.children.filter((m) => m.name === stone || m.name === asphalt)
  const surfaces = road.root.children.filter(
    (m) => fill.includes(m) || m.name === 'Asphalt' || m.name === 'Pflaster',
  )
  const ray = new Raycaster()
  ray.ray.direction.set(0, -1, 0)
  const ground = buildingGround(field)
  function sample(x: number, z: number) {
    ray.ray.origin.set(x, 130, z)
    return ray.intersectObjects(surfaces)[0]
  }
  // Check across the clipped edges, including both ends of each island
  // on Grafenberger Allee and the two separate platforms at Staufenplatz.
  for (const [x, z, u, v] of [
    [3171.5, -1409.71, 3177.39, -1406.28],
    [3189.26, -1406.83, 3191.86, -1403.41],
    [3653.56, -947.5, 3652.41, -935.86],
    [3663.38, -953.39, 3664.27, -946.82],
    [3683.62, -954.3, 3677.73, -944.02],
    [3973.45, -1291.27, 3977.93, -1295.01],
    [3980.14, -1291.07, 3986.95, -1290.57],
    [3984.2, -1316.1, 3990.11, -1315.38],
  ]) {
    update(x, z)
    const n = Math.ceil(Math.hypot(u - x, v - z) * 10)
    for (let i = 0; i <= n; i++) {
      const a = mix(x, u, i / n),
        b = mix(z, v, i / n)
      const hit = sample(a, b)
      expect([stone, 'Pflaster'], [a, b].join()).toContain(hit?.object.name)
      if (hit.object.name === stone) expect(hit.point.y - ground(a, b)).toBeCloseTo(0.058, 3)
    }
  }
  // Former holes beside the riding strip and between the two track axes.
  for (const [x, z] of [
    [3184.74, -1395.12],
    [3186.12, -1394.2],
    [3999.1, -1317.4],
    [3987.37, -1296.79],
    [3996.98, -1302.68],
  ]) {
    update(x, z)
    const hit = sample(x, z)
    expect(hit?.object.name, [x, z].join()).toBe(asphalt)
    expect(hit.point.y - ground(x, z)).toBeCloseTo(0.038, 3)
  }
  expect(sample(3988.97, -1303.34)).toBeUndefined()
  expect(sample(3995.99, -1295.64)).toBeUndefined()
  for (const [from, to] of [
    [3356, 3385],
    [3824, 3843],
    [3853, 3876],
  ]) {
    for (let i = from * 10; i <= to * 10; i++) {
      const s = i / 10
      const p = offset(course.ride(s, 3.8), 0.05)
      const hit = sample(p.x, p.z)
      expect(hit?.object.name, String(s)).toBe(surfaceAt(s) === 'paving' ? 'Pflaster' : 'Asphalt')
      expect(hit.point.y).toBeCloseTo(p.y, 2)
    }
  }
  update(-2000, -5000)
  expect(fill.every((m) => !m.visible)).toBe(true)
  road.dispose()
}, 30000)
