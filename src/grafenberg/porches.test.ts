import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BufferGeometry, Float32BufferAttribute, Mesh, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { courses } from './elevations'
import { field } from './site.fixture'

function projection(shift = 0, relief = false) {
  const vertices = [
    [6370.96, 33.44, -1044.16],
    [6371.62 + shift, 33.44, -1042.02],
    [6371.62 + shift, 36.69, -1042.02],
    [6371.29 + shift / 2, 37.12, -1043.09],
    [6370.96, 36.69, -1044.16],
  ]
  const points = [0, 1, 2, 0, 2, 4, 4, 2, 3].map((i) => vertices[i])
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  g.setAttribute(
    'uv',
    new Float32BufferAttribute(
      points.flatMap(([, y, z]) => [(z + 1045) / 4, (40 - y) / 8]),
      2,
    ),
  )
  if (relief) g.setAttribute('lightUV', new Float32BufferAttribute(new Float32Array(18).fill(0.7), 2))
  g.computeVertexNormals()
  courses(g)
  const grid = g.attributes.courses
  g.dispose()
  return grid
}

it('follows the measured gable across the diagonal without treating the projection as a dormer or entrance', () => {
  const grid = projection()
  for (let i = 0; i < grid.count; i++) expect(grid.getZ(i)).toBe(32764)
  expect(grid.getX(0)).toBe(0)
  expect(grid.getX(1)).toBe(128)
  expect(grid.getX(8)).toBe(64)
  expect(grid.getY(2)).toBe(0)
  expect(grid.getY(8)).toBe(55)
  expect(projection(0.1).getZ(0)).toBe(0)
  expect(projection(0, true).getZ(0)).toBe(0)
})

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')
it.skipIf(!existsSync(path))(
  'fits the six projections and places each ground-floor pane beside its roof notch',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    const grid = new Triangle()
    const counts = new Map<number, number>()
    const corners = [0, 0, 0, 0]
    for (const mesh of twin.root.children) {
      if (!(mesh instanceof Mesh)) continue
      const { courses, lightUV } = mesh.geometry.attributes
      if (!courses) continue
      for (let i = 0; i < courses.count; i += 3) {
        const kind = courses.getZ(i)
        if (kind < 32758 || kind > 32765) continue
        expect(lightUV.getX(i)).toBeLessThan(0.5)
        expect(courses.getZ(i + 1)).toBe(kind)
        expect(courses.getZ(i + 2)).toBe(kind)
        counts.set(kind, (counts.get(kind) ?? 0) + 1)
        if (kind !== 32761 && kind !== 32762) continue
        grid.setFromAttributeAndIndices(courses, i, i + 1, i + 2)
        const centre = kind === 32761 ? 0.41 : 1.59
        for (let j = 0; j < corners.length; j++) {
          const x = centre + (j % 2 ? 0.338 : -0.338)
          const y = 0.65 + (j < 2 ? -0.23 : 0.23)
          if (grid.containsPoint(new Vector3(x * 128, y * 128, kind))) corners[j]++
        }
      }
    }
    twin.dispose()
    expect(corners).toEqual([6, 6, 6, 6])
    // Four gable triangles and four skirt triangles each. The fifth gable is obscured.
    expect(counts.get(32764)).toBe(5 * 8)
    expect(counts.get(32765)).toBe(8)
    expect(counts.get(32763)).toBe(12 * 4 + 2)
    expect(counts.get(32758)).toBe(10)
    expect(counts.get(32759)).toBe(8)
    expect(counts.get(32760)).toBe(4)
  },
  15000,
)
