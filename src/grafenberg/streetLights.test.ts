import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Raycaster, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'
import { streetFacades } from '../margareta/streets'
import { loadTwin } from '../twin'
import { horizontal, offset } from '../world/path'
import { lamps } from './lights.json'
import { streetLights } from './road'
import { course, field } from './site.fixture'
import { buildings, shelters } from './sites.json'
import { district } from './town'
import { clearOfTracks } from './trackClearance'

// Read the uprights from the actual instance buffer, excluding arms and bridge rails.
function posts() {
  const stage = streetLights(course, field.ground)
  const poles: Vector3[] = []
  const matrix = new Matrix4()
  for (const mesh of stage.root.children) {
    if (!(mesh instanceof InstancedMesh)) continue
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix)
      if (matrix.elements[5] > 5) poles.push(new Vector3().setFromMatrixPosition(matrix))
    }
  }
  stage.dispose()
  const at = (s: number) => {
    const axis = course.at(s)
    return poles.find((p) => horizontal(axis, p) < 10)!
  }
  return { poles, at, lights: stage.lamps }
}

it('moves only three uprights and keeps their dusk lights under the arms', () => {
  const { poles, lights } = posts()
  const sites = lamps.filter(([s, r]) => clearOfTracks(offset(course.at(s), r / 10), 0.07))
  expect(poles).toHaveLength(257)
  expect(lights).toHaveLength(sites.length)
  const moved = sites.filter(([s, r], i) => horizontal(poles[i], offset(course.at(s), r / 10)) > 0.001)
  expect(moved).toEqual([
    [2295, 55],
    [8406, 51],
    [8714, 51],
  ])
  for (const [s, r] of [
    [2294.5, 7.3],
    [8406, 4],
    [8716, 4],
  ]) {
    const axis = course.at(s)
    const foot = offset(axis, r)
    const index = poles.findIndex((p) => horizontal(p, foot) < 0.001)
    expect(index).toBeGreaterThanOrEqual(0)
    expect(lights[index]).toEqual(offset(axis, r - 1.39, 5.72))
  }
})

it('leaves the back of the Fritz-Wüst-Straße roof clear', () => {
  const [s, r] = shelters.find(([s]) => s === 2296)!
  const a = course.at(s)
  const p = posts().at(s)
  const side = (p.z - a.z) * a.dx - (p.x - a.x) * a.dz
  expect(side - r / 10 - 0.83 - 0.064).toBeGreaterThan(0.5)
})

it('keeps the approaches to both simple Benderstraße doors free', async () => {
  const { at } = posts()
  const road = { root: new Group(), asphalt: new MeshStandardMaterial() }
  const town = await district(
    field,
    async () => {},
    { buildings: [buildings[214], buildings[286]], streets: [] },
    road,
  )
  let doors = 0
  for (const mesh of town.root.children) {
    if (!(mesh instanceof Mesh) || mesh.name !== 'Fassaden') continue
    const { position, uv } = mesh.geometry.attributes
    for (let i = 0; i < position.count; i += 6) {
      if (uv.getY(i) !== 0) continue
      const a = new Vector3().fromBufferAttribute(position, i)
      const along = new Vector3()
        .fromBufferAttribute(position, i + 5)
        .sub(a)
        .normalize()
      const p = at(course.project(a).distance)
      const gap = (p.z - a.z) * along.x - (p.x - a.x) * along.z
      expect(gap - 0.064).toBeGreaterThan(1.45)
      doors++
    }
  }
  town.dispose()
  road.asphalt.dispose()
  expect(doors).toBe(2)
})

const path = join(process.env.STROM_ASSETS ?? 'public', 'grafenberg/ufer.bin')
it.skipIf(!existsSync(path))(
  'keeps the mast outside the packed shop canopy',
  async () => {
    vi.stubGlobal('fetch', async () => new Response(Uint8Array.from(readFileSync(path))))
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4096, height: 4096, close() {} }))
    const twin = await loadTwin('/grafenberg/', undefined, streetFacades(field))
    const axis = course.at(8406)
    // The projecting cap spans 49.17–49.30 m in the scene.
    const ray = new Raycaster(new Vector3(axis.x, 49.23, axis.z), new Vector3(-axis.dz, 0, axis.dx))
    const hit = ray.intersectObject(twin.root)[0]
    twin.dispose()
    expect(hit.distance).toBeCloseTo(4.73, 1)
    expect(hit.distance - horizontal(axis, posts().at(8406)) - 0.064).toBeGreaterThan(0.6)
  },
  15000,
)
