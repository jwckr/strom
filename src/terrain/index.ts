import { Vector2 } from 'three'
import { groundSampler, loadField } from './field'
import { north, rhine } from './grid'
import { loadDetailImages, makeMaterial } from './material'
import { buildMesh, meshFromRadii, refine } from './mesh'
import { levelPromenade } from './promenade'
import { cutWall } from './wall'
import { cutTerrace, guards, onTerrace } from '../golzheim/terrace'
import { inTurns } from './turns'

type Point = { x: number; y: number; z: number }
type Options = {
  route: Point[]
  lowerQuay?: Point[]
  eastBank: Point[]
  westBank: Point[]
  bridges: { name: string; points: Point[] }[]
}

/**
 * The field is fitted to the course in the offline bake. Both the rider and
 * the scene use the original metre coordinate system, independent of LOD.
 * Reject missing or incompatible local assets so the app can use its fallback.
 *
 * With `step`, the refinement hands the thread back about every 45 ms by
 * awaiting it. Without it, the mesh is built in one go. Both give the same mesh.
 */
export async function createTerrain(options: Options, signal?: AbortSignal, step?: () => Promise<void>) {
  signal?.throwIfAborted()
  // A full Lörick circuit extends beyond the western edge of rhine.bin.
  const grid = options.route.some(p => p.x < rhine.X) ? north : rhine
  const field = loadField(grid, signal)
  // Overlap JPEG requests with the field, but defer canvas and texture
  // ownership until the course has passed all of its checks.
  const images = loadDetailImages()
  const { heights, rgba } = await field
  signal?.throwIfAborted()
  levelPromenade(heights, grid, options.route)
  cutWall(heights, grid, options.lowerQuay ?? [])
  cutTerrace(heights, grid, options.route)
  const relief = groundSampler(heights, grid)
  const ground = onTerrace(relief, options.route)
  const kept = guards(relief, options.route)
  const start = options.route[0]
  if (!start || options.route.some(p =>
    p.x < grid.X + 4 || p.x > grid.X + grid.W - 4 || p.z < grid.Z + 4 || p.z > grid.Z + grid.H - 4 ||
    ground(p.x, p.z) > p.y - .08)) {
    throw new Error('Terrain does not match the current course. Rebuild the offline cache.')
  }
  const focus = new Vector2(start.x, start.z)
  const material = await makeMaterial(rgba, grid, focus, images)
  let mesh: ReturnType<typeof buildMesh> | undefined
  try {
    signal?.throwIfAborted()
    if (step) {
      const radii = await inTurns(refine(heights, grid, options.route, options.lowerQuay, kept), step, signal)
      // Allocating the buffers and the first triangulation share a fresh turn.
      await step()
      signal?.throwIfAborted()
      mesh = meshFromRadii(heights, radii, material, grid)
    } else {
      mesh = buildMesh(heights, material, grid, options.route, options.lowerQuay, kept)
    }
    mesh.update(start.x, start.z)
  } catch (error) {
    mesh?.dispose()
    material.dispose()
    throw error
  }
  return {
    root: mesh.root,
    update(x: number, z: number) {
      if (!mesh) return
      focus.set(x, z)
      mesh.update(x, z)
    },
    ground,
    relief,
    dispose() {
      if (!mesh) return
      mesh.dispose()
      mesh = undefined
      material.dispose()
    },
  }
}

export { quayProfile } from './quay'
