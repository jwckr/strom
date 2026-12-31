import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Mesh, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { field } from './site.fixture'
import { zooWall } from './zooWalls'

it('matches only outward faces between both measured ends', () => {
  expect(zooWall(2462.66, -1156.41, 2453.73, -1149.83)?.kind).toBe(32748)
  expect(zooWall(2453.73, -1149.83, 2462.66, -1156.41)).toBeUndefined()
  expect(zooWall(2758.29, -1234.98, 2746.18, -1226.7)?.kind).toBe(32749)
  expect(zooWall(2758.29, -1234.98, 2746.28, -1226.7)).toBeUndefined()
  // No glazing on either return of the oriel.
  expect(zooWall(2756.17, -1233.59, 2755.82, -1233.61)).toBeUndefined()
  expect(zooWall(2753.46, -1231.86, 2753.38, -1231.53)).toBeUndefined()
})

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')
it.skipIf(!existsSync(path))(
  'keeps the frames on the gable, beside the notch and continuous across the nine narrow facets',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    const faces: Triangle[][] = [[], [], []]
    for (const mesh of twin.root.children) {
      if (!(mesh instanceof Mesh)) continue
      const { courses, lightUV } = mesh.geometry.attributes
      if (!courses) continue
      for (let i = 0; i < courses.count; i += 3) {
        const face = faces[courses.getZ(i) - 32748]
        if (!face) continue
        expect(lightUV.getX(i)).toBeLessThan(0.5)
        face.push(new Triangle().setFromAttributeAndIndices(courses, i, i + 1, i + 2))
      }
    }
    twin.dispose()
    expect(faces.map((f) => f.length)).toEqual([10, 8, 36])
    function covered(kind: number, x: number, y: number) {
      const p = new Vector3(x * 128, y * 128, kind)
      return faces[kind - 32748].some((t) => t.containsPoint(p))
    }
    // Outer limits of the four rows, the small attic lights and the ribbons.
    for (const x of [1.95, 9.18]) for (const y of [14.55, 25.1]) expect(covered(32748, x, y)).toBe(true)
    for (const x of [4.72, 9.2]) for (const y of [26.61, 27.23]) expect(covered(32748, x, y)).toBe(true)
    for (const x of [6.92, 14.1]) for (const y of [14.31, 20]) expect(covered(32749, x, y)).toBe(true)
    expect(covered(32749, 4, 15)).toBe(false)
    for (let x = 1; x <= 399; x++)
      for (const y of [13.3, 15.1]) expect(covered(32750, x / 128, y)).toBe(true)
  },
  15000,
)
