import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Mesh, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { cornerDormer } from './cornerDormers'
import { field } from './site.fixture'

it('requires both survey points in outward order even on the short strip of cladding', () => {
  expect(cornerDormer(6374.95, -955.28, 6374.88, -955.61)?.kind).toBe(32757)
  expect(cornerDormer(6374.95, -955.28, 6374.88, -955.51)).toBeUndefined()
  expect(cornerDormer(6374.88, -955.61, 6374.95, -955.28)).toBeUndefined()
})

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')
it.skipIf(!existsSync(path))(
  'keeps the window rows on the notched walls and the dormer cheeks blind',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    const faces = new Map<number, Triangle[]>()
    const farm: Triangle[] = []
    let cheeks = 0
    for (const mesh of twin.root.children) {
      if (!(mesh instanceof Mesh)) continue
      const { courses, position, lightUV } = mesh.geometry.attributes
      if (!courses) continue
      for (let i = 0; i < courses.count; i += 3) {
        const kind = courses.getZ(i)
        const x = position.getX(i),
          z = position.getZ(i)
        if (x > 5366 && x < 5368 && z > -3892 && z < -3889 && kind >= 32766) {
          expect(lightUV.getX(i)).toBeLessThan(0.5)
          if (kind === 32767) cheeks++
          else farm.push(new Triangle().setFromAttributeAndIndices(courses, i, i + 1, i + 2))
        }
        const roof = kind >= 32766 && x > 6041 && x < 6044 && z > -789 && z < -771
        if (!roof && (kind < 32754 || kind > 32757)) continue
        expect(lightUV.getX(i)).toBeLessThan(0.5)
        const triangles = faces.get(kind) ?? []
        triangles.push(new Triangle().setFromAttributeAndIndices(courses, i, i + 1, i + 2))
        faces.set(kind, triangles)
      }
    }
    twin.dispose()
    // Wolfsaap. Both rounded shoulders of the right-hand dormer
    // are shorter than the margin used for the ordinary window grid.
    expect(cheeks).toBe(2)
    expect(farm).toHaveLength(14)
    for (const x of [0.11, 0.89])
      for (const y of [0.11, 0.89])
        expect(farm.some((t) => t.containsPoint(new Vector3(x * 128, y * 128, 32766)))).toBe(true)
    expect(faces.get(32766)).toHaveLength(10)
    expect(faces.get(32767)).toHaveLength(10)
    expect(faces.get(32756)).toHaveLength(11)
    expect(faces.get(32757)).toHaveLength(4)
    function onWall(kind: number, x: number, y: number) {
      const p = new Vector3(x * 128, y * 128, kind)
      return faces.get(kind)?.some((t) => t.containsPoint(p))
    }
    // Outer corners of the first and last rows including the sills.
    for (const x of [2.81, 5.38, 8.04, 15.29]) {
      const reach = x === 5.38 ? 0.34 : 0.63
      for (const side of [-reach, reach]) {
        for (const y of [5.36, 12.71])
          expect(onWall(32754, x + side, x < 5.91 ? y : y - 0.75)).toBe(true)
      }
    }
    for (const x of [11.57, 18.82]) expect(onWall(32754, x, 6)).toBe(false)
    for (const x of [1.12, 4.43]) for (const y of [0.03, 0.77]) expect(onWall(32755, x, y)).toBe(true)
  },
  15000,
)
