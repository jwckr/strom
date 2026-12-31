import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { course, field, visit } from '../grafenberg/site.fixture'
import { streets } from '../grafenberg/sites.json'
import { furniture } from '../grafenberg/streets.json'
import { Path } from '../world/path'
import { railings, stands, tribune } from '.'

it('keeps both covered stands on their measured sites beyond the woodland', () => {
  for (const [i, stand] of stands.entries()) {
    const { separation, distance } = course.project(stand)
    expect(separation).toBeGreaterThan(210)
    const box = visit(tribune(i), distance, 1300, 4)
    expect(box.max.y).toBeCloseTo(stand.y + stand.top, 0)
  }
})

it('keeps the track and Wildpark boards on the approach side of each entrance', () => {
  const stage = railings(course, field)
  const boards = stage.root.children.filter((c) => c.type === 'Mesh' && c.position.y > 0)
  expect(boards).toHaveLength(2)
  for (const [i, board] of boards.entries()) {
    const { distance, separation } = course.project(board.position)
    expect(distance).toBeCloseTo(i ? 6949 : 6500, 0)
    expect(separation).toBeGreaterThan(7)
  }
  visit(stage, 6500, 31500, 4)
})

it('keeps both Wildpark posts clear of the bollard and the full entrance path', () => {
  const stage = railings(course, field)
  const [width, ...points] = streets[1054]
  const nodes = []
  for (let i = 0; i < points.length; i += 2)
    nodes.push({ x: points[i] / 10, y: 0, z: points[i + 1] / 10 })
  const entrance = new Path(nodes, false)
  const bollard = nodes[2]
  expect(
    furniture.some(([type, x, z]) => type === 0 && x / 10 === bollard.x && z / 10 === bollard.z),
  ).toBe(true)
  let posts = 0
  const matrix = new Matrix4()
  for (const mesh of stage.root.children) {
    if (!(mesh instanceof InstancedMesh) || mesh.geometry.type !== 'BoxGeometry') continue
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix)
      const size = new Vector3().setFromMatrixScale(matrix)
      const p = new Vector3().setFromMatrixPosition(matrix)
      const distance = Math.hypot(p.x - bollard.x, p.z - bollard.z)
      if (size.y < 3 || distance > 8) continue
      posts++
      const radius = Math.hypot(size.x, size.z) / 2
      expect(distance - radius - 0.065).toBeGreaterThan(2)
      expect(entrance.project(p).separation - width / 2 - radius).toBeGreaterThan(0.75)
    }
  }
  expect(posts).toBe(2)
  stage.dispose()
})
