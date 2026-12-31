import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Mesh, Triangle, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { buildingGround } from '../../src/grafenberg/buildingGround'
import { course, field } from '../../src/grafenberg/site.fixture'
import { streetFacades } from '../../src/margareta/streets'
import { loadTwin } from '../../src/twin'

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')

it.skipIf(!existsSync(path))(
  'grounds residential thresholds across the complete TWN1 model',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    const ground = buildingGround(field)
    const grid = new Triangle(),
      face = new Triangle(),
      sample = new Vector3(),
      p = new Vector3()
    const stations = new Set<number>()
    let min = Infinity,
      max = -Infinity
    for (const mesh of twin.root.children) {
      if (!(mesh instanceof Mesh)) continue
      const { position, normal, courses, lightUV } = mesh.geometry.attributes
      if (!courses) continue
      for (let i = 0; i < position.count; i += 3) {
        const code = -courses.getZ(i)
        if (code < 8) continue
        expect(lightUV.getX(i)).toBeLessThan(0.5)
        grid.setFromAttributeAndIndices(courses, i, i + 1, i + 2)
        face.setFromAttributeAndIndices(position, i, i + 1, i + 2)
        // Interpolate the actual quantised threshold on each wall and skirt
        // triangle. The wider of the two openings spans .504 of a bay.
        const centre = (Math.floor(code / 8) % 16) + 0.5
        for (let j = -16; j <= 16; j++) {
          sample.set(128 * (centre + j * 0.016), (Math.floor(code / 128) - 192) / 2, -code)
          if (!grid.containsPoint(sample)) continue
          grid.getInterpolation(sample, face.a, face.b, face.c, p)
          if (!j) stations.add(Math.round(course.project(p).distance * 10))
          for (let k = 0; k <= 20; k++) {
            const x = p.x + (normal.getX(i) * k) / 20,
              z = p.z + (normal.getZ(i) * k) / 20
            for (const y of [ground(x, z), field.ground(x, z)]) {
              min = Math.min(min, p.y - y)
              max = Math.max(max, p.y - y)
            }
          }
        }
      }
    }
    twin.dispose()
    const counts = [
      [400, 650],
      [770, 1050],
      [1740, 2000],
    ].map(([from, to]) => [...stations].filter((s) => s >= 10 * from && s <= 10 * to).length)
    console.info('TWN1 entrances, sections, threshold range (m)', stations.size, counts, min, max)
    expect(stations.size).toBeGreaterThan(120)
    expect(Math.min(...counts)).toBeGreaterThan(2)
    expect(min).toBeGreaterThan(0)
    expect(max).toBeLessThan(0.18)
  },
  15000,
)
