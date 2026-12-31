import { BufferGeometry, Float32BufferAttribute } from 'three'
import { expect, it } from 'vitest'
import { courses } from './elevations'

// A separate photo for every surface. The two gable dormers seen from
// 5,491 m have a level sill split in the middle and a 70 cm rise to the ridge.
function dormer(width = 2.87, height = 1.46, rise = 0.7, support = true) {
  const points = [
    [0, 0, 0],
    [width / 2, 0, 0],
    [width, 0, 0],
    [0, height, 0],
    [width, height, 0],
    [width / 2, height + rise, 0],
    [0, height, -1.4],
    [width, height, -1.4],
    [width / 2, height + rise, -1.4],
    [0, -1, 1],
    [width, -1, 1],
    [-1, 0, 0],
    [width + 1, 0, 0],
  ]
  const front = [0, 1, 3, 1, 2, 4, 1, 4, 5, 1, 5, 3]
  const faces = [front, [3, 5, 8, 3, 8, 6, 5, 4, 7, 5, 7, 8], [0, 3, 6], [4, 2, 7]]
  if (support) faces.push([1, 0, 9, 2, 1, 10, 10, 1, 9], [0, 6, 11], [7, 2, 12])
  const g = new BufferGeometry()
  g.setAttribute(
    'position',
    new Float32BufferAttribute(
      faces.flat().flatMap((i) => points[i]),
      3,
    ),
  )
  g.setAttribute(
    'uv',
    new Float32BufferAttribute(
      faces.flatMap((face, k) =>
        face.flatMap((i) => [k * 0.2 + points[i][0] * 0.02, 0.1 + points[i][1] * 0.1]),
      ),
      2,
    ),
  )
  g.computeVertexNormals()
  return g
}

it('fits one broad opening below each Fahneburgstraße dormer gable and leaves the cheeks blind', () => {
  for (const [width, height] of [
    [2.87, 1.46],
    [2.91, 1.48],
  ]) {
    const g = dormer(width, height)
    courses(g)
    const rows = g.attributes.courses
    for (let i = 0; i < 12; i++) expect(rows.getZ(i)).toBe(32766)
    expect(rows.getX(0)).toBe(0)
    expect(rows.getX(1)).toBe(64)
    expect(rows.getX(4)).toBe(128)
    expect(rows.getY(2)).toBe(128)
    expect(rows.getY(8)).toBeGreaterThan(128)
    for (let i = 12; i < rows.count; i++) expect(rows.getZ(i)).toBe(i >= 24 && i < 30 ? 32767 : 0)
    g.dispose()
  }
})

it('leaves a low gable without a supporting roof blind', () => {
  const g = dormer(2.87, 1.46, 0.7, false)
  courses(g)
  expect(g.attributes.courses.getZ(0)).toBe(0)
  g.dispose()
})

it('preserves surveyed glazing across all the triangles of a dormer', () => {
  const g = dormer()
  const light = new Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)
  light.setX(4, 0.65)
  g.setAttribute('lightUV', light)
  courses(g)
  expect(g.attributes.courses.getZ(0)).toBe(0)
  expect(g.attributes.courses.getZ(24)).toBe(0)
  g.dispose()
})

it('uses the roof intersection where a blank atlas patch extends down the facade at 6,151 m', () => {
  // The last 1.81 m of the front continue down to grade. Only its
  // left jamb meets a cheek. All vertices share a single blank texel.
  const points = [
    [0, 0, 0],
    [4.54, 0, 0],
    [4.54, -9.21, 0],
    [6.35, -9.21, 0],
    [6.35, 2.06, 0],
    [0, 2.06, 0],
    [0, 2.06, -2.22],
    [-1, 0, 0],
  ]
  const indices = [0, 1, 5, 1, 4, 5, 1, 2, 4, 2, 3, 4, 0, 5, 6, 0, 6, 7, 6, 5, 4]
  const g = new BufferGeometry()
  g.setAttribute(
    'position',
    new Float32BufferAttribute(
      indices.flatMap((i) => points[i]),
      3,
    ),
  )
  g.setAttribute('uv', new Float32BufferAttribute(new Float32Array(indices.length * 2), 2))
  g.computeVertexNormals()
  courses(g)
  const rows = g.attributes.courses
  expect(rows.getZ(0)).toBe(32766)
  expect(rows.getX(4)).toBe(3 * 128)
  expect(rows.getY(2)).toBe(128)
  expect(rows.getY(0)).toBe(0)
  expect(rows.getY(7)).toBeLessThan(0)
  g.dispose()
})

it('uses only dark cladding for the 68 cm strip by the racecourse', () => {
  const g = dormer(5.05, 0.68, 0)
  courses(g)
  expect(g.attributes.courses.getZ(0)).toBe(32767)
  g.dispose()
})
