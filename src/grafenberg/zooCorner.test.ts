import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Mesh, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { field } from './site.fixture'
import { zooCorner } from './zooCorner'

it('matches only consecutive outward edges of the round front', () => {
  const first = zooCorner(2623.81, -1555.82, 2622.9, -1555.47)!
  const next = zooCorner(2622.9, -1555.47, 2621.25, -1554.43)!
  expect(first.offset + first.columns).toBeCloseTo(next.offset, 5)
  expect(zooCorner(2622.9, -1555.47, 2623.81, -1555.82)).toBeUndefined()
  expect(zooCorner(2623.81, -1555.82, 2621.25, -1554.43)).toBeUndefined()
  expect(zooCorner(2619.34, -1545.57, 2620.48, -1544.02)).toBeUndefined()
})

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')
it.skipIf(!existsSync(path))(
  'carries the same six window axes across all eight short photo islands at the Zoopark',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    const faces: Triangle[] = []
    const joints = new Map<string, number>()
    for (const mesh of twin.root.children) {
      if (!(mesh instanceof Mesh)) continue
      const { courses, position, lightUV } = mesh.geometry.attributes
      if (!courses) continue
      for (let i = 0; i < courses.count; i += 3) {
        if (courses.getZ(i) !== 32747) continue
        faces.push(new Triangle().setFromAttributeAndIndices(courses, i, i + 1, i + 2))
        for (let j = i; j < i + 3; j++) {
          expect(lightUV.getX(j)).toBeLessThan(0.5)
          const key = [position.getX(j), position.getZ(j)].join(',')
          const x = courses.getX(j)
          expect(joints.get(key) ?? x).toBe(x)
          joints.set(key, x)
          const y = (position.getY(j) - 13.52) / 2.98
          expect(courses.getY(j) / 128).toBeCloseTo(y, 2)
        }
      }
    }
    twin.dispose()
    expect(faces).toHaveLength(8 * 4) // two triangles and two below the foot per facet
    expect(joints.size).toBe(10) // nine corners, last jamb leans back at the foot
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 6; col++) {
        if (row === 0 && (col === 2 || col === 3)) continue
        for (const x of [col + 0.06, col + 0.94])
          for (const y of [row + 0.15, row + 0.85]) {
            const point = new Vector3(x * 128, y * 128, 32747)
            expect(faces.some((face) => face.containsPoint(point))).toBe(true)
          }
      }
  },
  15000,
)
