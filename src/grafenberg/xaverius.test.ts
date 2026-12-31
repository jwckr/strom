import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Group, Mesh, MeshStandardMaterial, Raycaster, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { cost, course, field } from './site.fixture'
import { buildings } from './sites.json'
import { district } from './town'

const atlas = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')

for (const packed of [false, true]) {
  it.skipIf(packed && !existsSync(atlas))(
    'keeps one brick shell and the arched openings ' + (packed ? 'with the street atlas' : 'offline'),
    async () => {
      vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
      vi.stubGlobal('fetch', async () => new Response(readFileSync(atlas)))
      const twin = packed ? await loadTwin('/grafenberg/', undefined, streetFacades(field)) : undefined
      const road = { root: new Group(), asphalt: new MeshStandardMaterial() }
      const rows = buildings.filter((r) => r[2] === 23010 && r[3] === -23269)
      const town = await district(field, async () => {}, { buildings: rows, streets: [] }, road, twin)
      const church = town.root.getObjectByName('St. Franziskus Xaverius')!
      expect(town.root.getObjectByName('Fassaden')).toBeUndefined()
      const at = (d: number) => {
        const { x, z } = course.at(d)
        town.update(x, z)
        return cost(church)
      }
      const far = at(21321)
      const near = at(21620)
      expect(far.triangles).toBeGreaterThan(0)
      expect(far.triangles).toBeLessThan(near.triangles)
      expect(near.triangles).toBeLessThan(2500)
      expect(near.draws).toBeLessThanOrEqual(packed ? 4 : 5)
      town.root.updateMatrixWorld()
      const ray = new Raycaster()
      // Cast from outside, normal to the street side. Check glazing,
      // an undisturbed stretch of shaft and the measured wall behind each.
      for (const [x, y, z, opening] of [
        [-1.26, 37.25, 6.55, true],
        [-1.88, 27, 6.55, false],
        [8.84, 10.15, 2.19, true],
        [14.4, 4.1, 6.1, true],
      ] as const) {
        const origin = church.localToWorld(new Vector3(x, y, z + 2))
        ray.set(
          origin,
          church
            .localToWorld(new Vector3(x, y, z))
            .sub(origin)
            .normalize(),
        )
        ray.far = 2.05
        const hits = ray.intersectObjects(twin ? [church, twin.root] : [church])
        expect(hits[0].distance).toBeCloseTo(opening ? 1.92 : 2, 1)
        const shell = hits.filter((hit) => hit.distance > 1.96)
        expect(shell).toHaveLength(1)
        if (twin) {
          const { object, face } = shell[0]
          expect((object as Mesh).geometry.getAttribute('courses').getZ(face!.a)).toBe(0)
        }
      }
      town.dispose()
      twin?.dispose()
      road.asphalt.dispose()
    },
  )
}
