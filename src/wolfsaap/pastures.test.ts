import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { cost, course, field } from '../grafenberg/site.fixture'
import { streets } from '../grafenberg/sites.json'
import { trees } from '../grafenberg/wood.json'
import { offset, Path } from '../world/path'
import { strips, wolfsaap } from '.'
import { approachCover, approachTrees } from './pastures'

it('separates the pasture, crop, pens and verge while leaving both entrances open', () => {
  expect(approachCover(6540, -4260, 4)).toBe(0)
  expect(approachCover(6420, -4250, 4)).toBe(0)
  expect(approachCover(6365, -4241, 4)).toBe(3)
  expect(approachCover(6640, -4290, 4)).toBe(2)
  expect(approachCover(6540, -4214, 4)).toBe(1)
  for (const x of [6375, 6456]) expect(approachCover(x, -4212, 4)).toBe(4)
  for (let c = 0; c <= 7; c++) {
    expect(approachCover(6465, -4318, c)).toBe(c)
    expect(approachCover(6858, -4295, c)).toBe(c)
    expect(approachCover(6000, -3960, c)).toBe(c)
  }
  for (const c of [6, 7]) expect(approachCover(6510, -4297, c)).toBe(c)
})

it('removes the false paving on both sides over the whole approach', () => {
  const { x, z, step, cells } = field.grid
  for (const sign of [-1, 1]) {
    let before = 0,
      after = 0
    for (let m = 15240; m <= 15680; m += 2) {
      const p = course.at(m)
      for (let d = 5; d <= 60; d++) {
        const q = offset(p, sign * d)
        const cover = cells[Math.round((q.z - z) / step)][Math.round((q.x - x) / step)] % 10
        const corrected = approachCover(q.x, q.z, cover)
        if (!Number.isInteger(corrected) || corrected < 0 || corrected > 7)
          throw new Error('Invalid palette index')
        if (cover === 4) before++
        if (corrected === 4) after++
      }
    }
    expect(after).toBeLessThan(before / 2)
  }
})

it('keeps the avenue clear of both runways, the riding line and existing trees', () => {
  const plants = approachTrees(field.ground)
  const axes = strips.map(
    ({ x, z, east, south }) =>
      new Path(
        [
          { x, z, y: 0 },
          { x: east, z: south, y: 0 },
        ],
        false,
      ),
  )
  expect(plants).toHaveLength(23)
  for (const p of plants) {
    expect(course.project(p).separation).toBeGreaterThan(5)
    for (const axis of axes) expect(axis.project(p).separation).toBeGreaterThan(25 + p.height)
    expect(trees.some(([x, z]) => (x / 10 - p.x) ** 2 + (z / 10 - p.z) ** 2 < 4 ** 2)).toBe(false)
  }
})

it('keeps the live rails off the road and farm drives in one local draw', () => {
  const scene = wolfsaap(field)
  const fences = scene.root.getObjectByName('Gut Grütersaap · Weidezäune')!
  const p = course.at(15580)
  scene.update(p.x, p.z, 0)
  expect(cost(fences).draws).toBe(1)
  expect(cost(fences).triangles).toBeLessThan(4800)
  const drives = [228, 229].map((i) => {
    const [width, ...line] = streets[i]
    const points = []
    for (let j = 0; j < line.length; j += 2) points.push({ x: line[j] / 10, y: 0, z: line[j + 1] / 10 })
    return { width, path: new Path(points, false) }
  })
  const mesh = fences.children[0] as InstancedMesh,
    matrix = new Matrix4()
  let road = Infinity,
    drive = Infinity
  for (let k = 0; k < mesh.count; k++) {
    mesh.getMatrixAt(k, matrix)
    // Sample the axis of each beam at most 26 cm apart, allowing for
    // half a step plus the diagonal half-width of the post.
    for (let j = 0; j <= 12; j++) {
      const q = new Vector3(0, j / 12 - 0.5, 0).applyMatrix4(matrix)
      road = Math.min(road, course.project(q).separation)
      for (const { path, width } of drives)
        drive = Math.min(drive, path.project(q).separation - width / 2)
    }
  }
  expect(road).toBeGreaterThan(4.22)
  expect(drive).toBeGreaterThan(0.22)
  scene.update(5850, -3880, 0)
  expect(cost(fences).draws).toBe(0)
  scene.dispose()
})
