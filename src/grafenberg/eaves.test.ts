import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BufferGeometry, Float32BufferAttribute, Mesh, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { timber } from './eaves'
import { courses } from './elevations'
import { field } from './site.fixture'

function surface(points: number[][], relief = false) {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(points.flat(), 3))
  g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1], 2))
  if (relief) g.setAttribute('lightUV', new Float32BufferAttribute([0, 0, 0.7, 0, 0, 0], 2))
  g.computeVertexNormals()
  courses(g)
  const grid = g.attributes.courses
  g.dispose()
  return grid
}

it('requires the surveyed triangle, even when a neighbouring roof shares its hip', () => {
  const hip = [
    [2155.25, 31.02, -2363.27],
    [2156.5, 27.6, -2362.06],
  ]
  const front = [hip[0], [2137.23, 27.6, -2356.22], hip[1]]
  expect(surface(front).getZ(0)).toBe(32743)
  expect(surface([[2159.79, 27.6, -2370.19], ...hip]).getZ(0)).toBe(32744)
  expect(surface([[2137.23, 27.7, -2356.22], ...hip]).getZ(0)).toBe(0)
  expect(surface([[2137.44, 34.67, -2363.77], ...hip]).getZ(0)).toBe(0)
  expect(surface(front, true).getZ(0)).toBe(0)
})

it('joins the two photo islands at one post and leaves the opposite end alone', () => {
  const left = timber(6231.23, -1895.8, 6232.71, -1892.96)!
  const right = timber(6232.71, -1892.96, 6234.19, -1890.11)!
  expect(left.offset + left.columns).toBe(right.offset)
  expect(left.base).toBe(right.base)
  expect(timber(6232.71, -1892.96, 6231.23, -1895.8)).toBeUndefined()
  expect(timber(6243.11, -1901.98, 6231.23, -1895.7)).toBeUndefined()
})

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')
it.skipIf(!existsSync(path))(
  'keeps the braces and attic lights continuous across the TWN1 seams',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    const faces = new Map<number, Triangle[]>()
    for (const mesh of twin.root.children) {
      if (!(mesh instanceof Mesh)) continue
      const { position, courses: grid, lightUV } = mesh.geometry.attributes
      if (!grid) continue
      for (let i = 0; i < grid.count; i += 3) {
        const kind = grid.getZ(i)
        if (kind < 32743 || kind > 32746) continue
        const triangles = faces.get(kind) ?? []
        for (let j = i; j < i + 3; j++) {
          expect(grid.getZ(j)).toBe(kind)
          expect(lightUV.getX(j)).toBeLessThan(0.5)
          expect(grid.getY(j) / 128).toBeCloseTo(position.getY(j) - (kind < 32745 ? 27.6 : 49.1), 2)
        }
        triangles.push(new Triangle().setFromAttributeAndIndices(grid, i, i + 1, i + 2))
        faces.set(kind, triangles)
      }
    }
    twin.dispose()
    function covered(kind: number, x: number, y: number) {
      const p = new Vector3(x * 128, y * 128, kind)
      return faces.get(kind)?.some((t) => t.containsPoint(p))
    }
    for (const kind of [32743, 32744, 32745, 32746])
      expect(faces.get(kind)).toHaveLength(kind === 32746 ? 8 : 4)
    for (const y of [3.41, 3.44, 5.25]) {
      expect(covered(32743, 10.06, y)).toBe(true)
      expect(covered(32744, 6.3, y)).toBe(true)
    }
    expect(covered(32743, 10.06, 6.27)).toBe(true)
    expect(covered(32743, 3.28, 5.92)).toBe(true)
    expect(covered(32744, 6.78, 5.94)).toBe(true)
    expect(covered(32743, 0.1, 4)).toBe(false)
    expect(covered(32745, 10.3, 2.9)).toBe(true)
    for (const x of [3.2, 3.206, 3.22]) expect(covered(32746, x, 5.2)).toBe(true)
    expect(covered(32746, 0.3, 5.2)).toBe(false)
  },
  30000,
)
