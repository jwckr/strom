import { racecourseBoards } from './roadsideSites'
import type { InstancedBufferGeometry, Mesh, MeshLambertMaterial } from 'three'
import { expect, it } from 'vitest'
import { distance } from '../paderborn/vegetation/plan'
import { stride } from '../waldgrund/scatter'
import { offset } from '../world/path'
import { course, field } from './site.fixture'
import { scatter, understory } from './understory'
import { patches, room } from './understorySites'

const { index, col, row, key } = patches(course, field)
const patchAt = (x: number, z: number) => index.get(key(col(x), row(z)))

it('keeps the entire wind envelope clear of the course and matches the surveyed cover', () => {
  const gap = distance(course, 16)
  let nearest = Infinity,
    steepest = 0,
    forest = 0,
    bank = 0
  for (const p of index.values()) {
    const data = scatter(p, field)
    for (let n = 0; n < data.length; n += stride) {
      const x = data[n],
        z = data[n + 2],
        h = data[n + 3],
        tile = data[n + 8]
      const radius = Math.hypot(data[n + 4], data[n + 5]) + 0.055 * h
      const slope = Math.hypot(data[n + 6], data[n + 7])
      nearest = Math.min(nearest, gap(x, z) - radius)
      steepest = Math.max(steepest, slope)
      const cover = field.grid.cells[row(z)][col(x)] % 10
      if (cover === 6) forest++
      else if (cover === 1 && slope >= 0.17999 && h <= 0.25 && tile < 4) bank++
      else throw new Error('Unexpected ground cover at ' + [x, z])
      if (!Number.isFinite(data[n + 1])) throw new Error('Invalid root')
    }
  }
  console.info('Grafenberg vegetation survey', { nearest, steepest, forest, bank })
  expect(forest).toBeGreaterThan(50000)
  expect(bank).toBeGreaterThan(100)
  expect(nearest).toBeGreaterThan(3.99)
  expect(steepest).toBeLessThan(0.721)
}, 15000)

it('rejects bridges, signs, obstacles, missing crowns, cliffs and invalid heights', () => {
  for (const { from, to } of course.geography.spans)
    for (const side of [-8, 8]) {
      const { x, z } = offset(course.at((from + to) / 2), side)
      const p = patchAt(x, z)
      expect(p && room(p, x, z, 0.25)).toBeFalsy()
    }
  for (const [s, r] of racecourseBoards) {
    const { x, z } = offset(course.at(s), r)
    const p = patchAt(x, z)
    expect(p && room(p, x, z, 0.25)).toBeFalsy()
  }
  const p = [...index.values()].find((c) => c.forest && scatter(c, field).length > stride * 100)!
  expect(scatter({ ...p, crowns: [] }, field)).toHaveLength(0)
  expect(scatter(p, { ...field, ground: (x) => x })).toHaveLength(0)
  expect(scatter(p, { ...field, ground: () => NaN })).toHaveLength(0)
  const data = scatter(p, field)
  const x = data[0],
    z = data[2]
  const lot = [x - 2, z - 2, x + 2, z - 2, x + 2, z + 2, x - 2, z + 2].map((n) => n * 10)
  expect(room({ ...p, lots: [lot] }, x, z, 0.2)).toBe(0)
  const edge = { x: x + 0.6, z: z - 1, dx: 0, dz: 2, width: 0.4 }
  expect(room({ ...p, reserved: [edge] }, x, z, 0.21)).toBe(0)
  expect(room({ ...p, reserved: [edge] }, x, z, 0.19)).toBeGreaterThan(0)
})

it('keeps four streamed draws within capacity and regenerates the same plants after a jump', () => {
  const stage = understory(course, field)
  const meshes = stage.root.children as Mesh<InstancedBufferGeometry, MeshLambertMaterial>[]
  const move = (s: number) => {
    const { x, z } = course.position(s)
    stage.update(x, z, 24)
    return meshes.map((m) => m.geometry.instanceCount)
  }
  const limits = meshes.map((m) => m.geometry.attributes.origin.count)
  const triangles = (counts: number[]) =>
    counts.reduce((sum, n, i) => sum + (n * meshes[i].geometry.index!.count) / 3, 0)
  const peak = meshes.map(() => 0)
  let cost = 0,
    station = 0
  for (let s = 0; s < course.length; s += 4) {
    const counts = move(s)
    if (triangles(counts) > cost) station = s
    cost = Math.max(cost, triangles(counts))
    counts.forEach((v, i) => (peak[i] = Math.max(peak[i], v)))
  }
  console.info('Grafenberg peak instances and triangles', { peak, cost, station })
  expect(cost).toBeLessThan(30000)
  expect(move(4910)[0]).toBeGreaterThan(0)
  for (const s of [5560, 6250, 6800, 10820, 17900]) expect(move(s).every((n) => n > 0)).toBe(true)
  expect(meshes).toHaveLength(4)
  expect(triangles(limits)).toBeLessThan(40000)
  expect(peak.every((n, i) => n > 0 && n < limits[i])).toBe(true)
  expect(meshes.every((m) => !m.castShadow)).toBe(true)
  const snapshot = () => {
    const [count] = move(5560)
    return meshes[0].geometry.attributes.origin.array.slice(0, count * stride)
  }
  const a = snapshot()
  expect(a.length).toBeGreaterThan(0)
  move(0)
  expect(stage.root.visible).toBe(false)
  expect(snapshot()).toEqual(a)
  let released = 0
  for (const m of meshes) m.geometry.addEventListener('dispose', () => released++)
  meshes[0].material.map!.addEventListener('dispose', () => released++)
  stage.dispose()
  stage.dispose()
  expect(released).toBe(5)
  expect(stage.root.children).toHaveLength(0)
}, 30000)
