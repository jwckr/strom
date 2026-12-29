import { Group, Mesh } from 'three'
import { baseOnly } from '../pack'
import { readTiles } from '../nordstadt/tiles'
import { exclusions as fischereiamt } from '../schilf/site'
import { assembly } from '../world/assembly'
import type { Circuit } from '../world/course'
import type { Stage } from '../world/renderer'
import { clearance, type Section, type Exclusion } from './clearance'
import { materials } from './material'
import { lite } from './lite'

type Ground = (x: number, z: number) => number

async function load(ground: Ground, allowed: ReturnType<typeof clearance>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (baseOnly) return lite(allowed, ground)
  const step = assembly(signal)
  let data: ReturnType<typeof readTiles>
  try {
    const response = await fetch('/havelstadt/stadt.bin', { mode: 'same-origin', signal })
    if (!response.ok || !response.body) throw new Error('Missing Berlin LoD2')
    const bytes = await new Response(
      response.body.pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer()
    await step()
    // Berlin has a constant NHN datum, so all stored y values are absolute.
    data = readTiles(bytes, () => 0, allowed)
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof Error && error.name === 'AbortError') throw error
    return lite(allowed, ground)
  }
  // Extend only the buried points of the plinth. Moving the whole solid
  // would break the surveyed ridges at shared walls and railway cuttings.
  for (const [tile, { geometry }] of data.tiles.entries()) {
    if (tile % 48 === 0) await step()
    const xyz = geometry.getAttribute('position')
    const surfaces = geometry.getAttribute('northFace')
    let changed = false
    for (let i = 0; i < xyz.count; i++) {
      if (surfaces.getX(i) < 128) continue
      const lower = ground(xyz.getX(i), xyz.getZ(i)) - 0.5
      if (lower < xyz.getY(i)) {
        xyz.setY(i, lower)
        changed = true
      }
    }
    if (changed) {
      geometry.computeBoundingBox()
      geometry.computeBoundingSphere()
    }
  }
  return data
}

export async function createHavelstadt(
  course: Circuit,
  sections: readonly Section[],
  ground: Ground,
  exclusions: readonly Exclusion[],
  signal?: AbortSignal,
): Promise<Stage> {
  signal?.throwIfAborted()
  const data = await load(ground, clearance(course, sections, [...exclusions, ...fischereiamt]), signal)
  signal?.throwIfAborted()
  const root = new Group()
  root.name = 'Berlin · Westend, Grunewald und Eichkamp'
  const surfaces = materials(data)
  const cells = data.tiles.map(({ geometry, counts }, i) => {
    const mesh = new Mesh(geometry, surfaces.material)
    mesh.matrixAutoUpdate = false
    mesh.name = 'Havelstadt ' + i
    root.add(mesh)
    return { mesh, box: geometry.boundingBox!, counts }
  })
  function update(x: number, z: number) {
    for (const { mesh, box, counts } of cells) {
      const dx = Math.max(0, box.min.x - x, x - box.max.x)
      const dz = Math.max(0, box.min.z - z, z - box.max.z)
      const d2 = dx * dx + dz * dz
      const n =
        d2 > 1010 ** 2 ? 0 : counts[d2 > 580 ** 2 ? 0 : d2 > 285 ** 2 ? 1 : d2 > 115 ** 2 ? 2 : 3]
      mesh.visible = n > 0
      mesh.receiveShadow = mesh.castShadow = mesh.visible && d2 < 78 ** 2
      mesh.geometry.setDrawRange(0, n)
    }
  }
  update(course.points[0].x, course.points[0].z)
  let disposed = false
  return {
    root,
    update,
    setDusk(enabled) {
      surfaces.dusk.value = enabled
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const { mesh } of cells) mesh.geometry.dispose()
      cells.length = 0
      root.removeFromParent()
      root.clear()
      surfaces.dispose()
    },
  }
}
