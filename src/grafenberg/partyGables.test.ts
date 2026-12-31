import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Mesh, Raycaster, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { cornerDormer } from './cornerDormers'
import { field } from './site.fixture'

it('matches only the exposed side of each party wall', () => {
  expect(cornerDormer(5402.55, -1008.53, 5398.19, -998.09)?.kind).toBe(32752)
  expect(cornerDormer(5398.19, -998.09, 5402.55, -1008.53)).toBeUndefined()
  expect(cornerDormer(6300.77, -763.64, 6300.86, -758.55)?.kind).toBe(32753)
  expect(cornerDormer(6300.86, -758.55, 6300.94, -753.45)?.offset).toBe(5.093)
  expect(cornerDormer(6300.77, -763.64, 6300.94, -753.45)).toBeUndefined()
})

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')
it.skipIf(!existsSync(path))(
  'keeps the sloping panels and both attic sills above the adjoining roofs',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    try {
      const faces: { grid: Triangle; wall: Triangle }[] = []
      const meshes = twin.root.children.filter(
        (m): m is Mesh => m instanceof Mesh && !!m.geometry.attributes.courses,
      )
      for (const mesh of meshes) {
        const { courses, position } = mesh.geometry.attributes
        for (let i = 0; i < courses.count; i += 3) {
          const kind = courses.getZ(i)
          if (kind !== 32752 && kind !== 32753) continue
          const grid = new Triangle().setFromAttributeAndIndices(courses, i, i + 1, i + 2)
          const wall = new Triangle().setFromAttributeAndIndices(position, i, i + 1, i + 2)
          faces.push({ grid, wall })
        }
      }
      // The unindexed model includes one skirt triangle per wall triangle here.
      expect(faces.filter(({ grid }) => grid.a.z === 32752)).toHaveLength(12)
      expect(faces.filter(({ grid }) => grid.a.z === 32753)).toHaveLength(8)
      function check(kind: number, x: number, y: number) {
        const p = new Vector3(x * 128, y * 128, kind)
        const face = faces.find(({ grid }) => grid.a.z === kind && grid.containsPoint(p))
        expect(face).toBeDefined()
        const { grid, wall } = face!
        const pt = grid.getInterpolation(p, wall.a, wall.b, wall.c, new Vector3())!
        expect(pt.y).toBeCloseTo(y + (kind === 32752 ? 56.72 : 39.45), 2)
        // Sample on the low side, clear of the coincident vertical faces.
        pt.addScaledVector(wall.getNormal(new Vector3()), 0.2)
        const ray = new Raycaster(new Vector3(pt.x, 70, pt.z), new Vector3(0, -1, 0))
        const hit = ray.intersectObjects(meshes, false)[0]
        expect(hit.point.y).toBeGreaterThan(kind === 32752 ? 53 : 35)
        expect(pt.y - hit.point.y).toBeGreaterThan(kind === 32752 ? 0.8 : 1.4)
      }
      for (const x of [1.45, 3.1, 4.75]) check(32752, x, -0.7 + 0.82 * (x - 1.45))
      for (const x of [6.9, 8.57, 10.24]) check(32752, x, -0.9 + 0.85 * (10.24 - x))
      // The lower edge of the sill falls 0.87 m below the window centre.
      for (const x of [4.16, 6.28]) for (const dx of [-0.42, -0.2, 0, 0.42]) check(32753, x + dx, 0.73)
    } finally {
      twin.dispose()
    }
  },
  15000,
)
