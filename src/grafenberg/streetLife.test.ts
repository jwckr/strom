import { InstancedMesh, Mesh, type Object3D } from 'three'
import { expect, it } from 'vitest'
import { course, field } from './site.fixture'
import { streetLife } from './streetLife'
import { parking } from './parking'
import { profile } from './road'
import { parkingSites } from './parkingSites'
import data from './streets.json'
import { streets } from './sites.json'

it('keeps the riding strip and respects the direction of the mapped cross sections', () => {
  let end = -1
  for (const [s, left, right] of data.sections) {
    expect(s).toBeGreaterThan(end)
    expect(Math.min(left, right)).toBeGreaterThanOrEqual(20)
    end = s
  }
  expect(profile(3710).slice(1, 3)).toEqual([20, 20])
  expect(profile(5170).slice(1)).toEqual([39, 24, 0, 17, 1])
  // DOP 349/5678: one driveway to the south, a continuous opposite pavement.
  expect(profile(8350).slice(1)).toEqual([39, 36, 17, -1, 0])
  for (const s of [8340, 8367]) expect(profile(s).slice(1)).toEqual([39, 36, 17, 17, 0])
  // Right-hand rail through the two changes of width on Benderstraße.
  for (const s of [8376, 8480, 8484]) expect(profile(s)[4]).toBe(-1)
  expect(profile(8495)[4]).toBe(17)
  expect(
    profile(21000)
      .slice(1, 3)
      .reduce((a, b) => a + b),
  ).toBe(45)
  expect(data.widths.every(([i]) => streets[i]?.[0] > 2)).toBe(true)
  expect(data.crossings).toContainEqual([7033, 1])
})

it('leaves room for the largest vehicle and for other parked cars', () => {
  let nearest = Infinity,
    gap = Infinity
  const boxes = parkingSites.map(([a, b, yaw]) => {
    const x = a / 10,
      z = b / 10
    const u = [Math.cos(yaw), -Math.sin(yaw)],
      v = [Math.sin(yaw), Math.cos(yaw)]
    const corners = [-1.1, 1.1].flatMap((r) =>
      [-2.45, 2.45].map((d) => [x + u[0] * r + v[0] * d, z + u[1] * r + v[1] * d]),
    )
    for (const [x, z] of corners) nearest = Math.min(nearest, course.project({ x, z }).separation)
    return { corners, u, v }
  })
  for (const [i, a] of boxes.entries())
    for (const b of boxes.slice(i + 1)) {
      let separation = -Infinity
      for (const [x, z] of [a.u, a.v, b.u, b.v]) {
        const project = ([u, v]: number[]) => u * x + v * z
        const l = a.corners.map(project),
          r = b.corners.map(project)
        separation = Math.max(
          separation,
          Math.min(...l) - Math.max(...r),
          Math.min(...r) - Math.max(...l),
        )
      }
      gap = Math.min(gap, separation)
    }
  console.info('Grafenberg', boxes.length, 'cars, minimum corner distance and car gap', nearest, gap)
  expect(boxes.length).toBeGreaterThan(55)
  expect(nearest).toBeGreaterThan(4.8)
  expect(gap).toBeGreaterThan(0.2)
})

function count(root: Object3D) {
  let triangles = 0,
    draws = 0
  root.traverseVisible((mesh) => {
    if (!(mesh instanceof Mesh)) return
    const n = mesh instanceof InstancedMesh ? mesh.count : 1
    if (!n) return
    const g = mesh.geometry
    triangles += (n * Math.min(g.drawRange.count, g.index.count)) / 3
    draws++
  })
  return { triangles, draws }
}

it('bounds active street and car buffers along the loop, also with plain buildings', () => {
  const streets = streetLife(course, field),
    cars = parking(field.ground)
  const initial = cars.root.children.reduce(
    (sum, m) => sum + (m instanceof InstancedMesh ? m.count : 0),
    0,
  )
  expect(initial).toBe(2 * parkingSites.length)
  let triangles = 0,
    draws = 0,
    station = 0
  for (const p of course.sections(6)) {
    streets.update(p.x, p.z, p.distance / 9, p.distance)
    cars.update(p.x, p.z)
    const a = count(streets.root),
      b = count(cars.root)
    if (a.triangles + b.triangles > triangles) station = p.distance
    triangles = Math.max(triangles, a.triangles + b.triangles)
    draws = Math.max(draws, a.draws + b.draws)
  }
  console.info('Grafenberg street and parking peak before frustum and shadows', {
    triangles,
    draws,
    station,
  })
  for (const stage of [streets, cars]) {
    stage.update(-2000, -5000)
    expect(count(stage.root).draws).toBe(0)
    stage.dispose()
    expect(stage.root.children).toHaveLength(0)
  }
  expect(draws).toBeLessThanOrEqual(20)
  expect(triangles).toBeLessThan(80000)
}, 30000)
