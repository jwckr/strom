import { Mesh, Uniform, type BufferGeometry, type MeshLambertMaterial, type Texture } from 'three'
import type { Front } from './lightmap'
import { academy, offices } from './burgplatz'
import { facadeMaterial } from './material'
import { promenade } from './promenade'
import { Masonry, roofTiles, survey, type Edge, type Wall } from './relief'

type TwinMesh = Mesh<BufferGeometry, MeshLambertMaterial>

// Endpoints on the municipal building footprints, in scene metres. The pairs
// identify walls in either atlas packing without relying on GLB feature order.
const burgplatz: Edge[] = [
  [100.9, 362.6, 80.51, 372.36],
  [80.51, 372.36, 78.4, 374.86],
  [78.4, 374.86, 69.23, 409.63],
]
const rathaus: Edge[] = [
  [67.93, 409.28, 66.64, 413.93],
  [66.37, 413.86, 65.56, 416.79],
  [65.83, 416.86, 64.52, 421.63],
  [64.25, 421.55, 63.44, 424.48],
  [63.71, 424.56, 62.38, 429.37],
  [62.11, 429.3, 61.3, 432.23],
  [61.57, 432.3, 60.27, 437.03],
  [60, 436.96, 59.19, 439.89],
  [59.46, 439.96, 58.13, 444.79],
  [57.86, 444.72, 57.05, 447.65],
  [57.32, 447.72, 56.01, 452.45],
  [55.74, 452.38, 54.93, 455.31],
  [55.2, 455.38, 53.88, 460.18],
  [53.61, 460.11, 52.8, 463.04],
  [53.07, 463.11, 51.76, 467.86],
  [51.49, 467.78, 50.68, 470.71],
  [50.95, 470.79, 50.14, 473.72],
]

export type Street = {
  reveal?: number
  compactNormals?: boolean
  displayShader?: string
  finish?: (meshes: TwinMesh[], material: MeshLambertMaterial, dusk: Uniform<boolean>) => void
  name: string
  walls: readonly { edge: Edge; tile?: number; decorate: (wall: Wall) => void }[]
}

export function facades(
  meshes: TwinMesh[],
  atlas: Texture,
  byteBudget: number,
  dusk = new Uniform(false),
  lights: Front[] = [],
  street?: Street,
) {
  const tiles = new Map<number, Masonry>()
  const lit: Front[] = []
  for (const { geometry } of meshes) {
    const { min, max } = geometry.boundingBox!
    if (street) {
      if (
        !street.walls.some(
          ({ edge: [x, z] }) =>
            x >= min.x - 0.1 && x <= max.x + 0.1 && z >= min.z - 0.1 && z <= max.z + 0.1,
        )
      )
        continue
    } else if (max.z < 350 || min.z > 850 || max.x < -110) continue
    const find = survey(geometry)
    const fronts = new Map<Edge, Masonry>()
    function add(
      edge: Edge,
      decorate: (w: Wall) => void,
      tile = Math.max(0, Math.floor((edge[1] - 360) / 120)),
    ) {
      const batch = tiles.get(tile) ?? new Masonry(street?.reveal)
      const wall = find(batch, edge)
      if (!wall) return
      decorate(wall)
      // The procedural finish also needs to identify surveyed blind walls.
      if (wall.openings.length || street?.finish)
        lit.push({ edge, openings: wall.openings, relief: true })
      fronts.set(edge, batch)
      tiles.set(tile, batch)
    }
    if (street) {
      for (const { edge, decorate, tile } of street.walls) add(edge, decorate, tile ?? 0)
      continue
    }
    for (const edge of burgplatz) add(edge, academy)
    promenade(add)
    rathaus.forEach((edge, i) => add(edge, (w) => offices(w, i % 2 === 1)))
    if (fronts.size) roofTiles(geometry, fronts)
  }
  if (!tiles.size) return []
  const parts = Array.from(tiles, ([id, batch]) => ({
    id,
    geometry: batch.finish(street?.compactNormals),
  }))
  if (reliefBytes(parts) > byteBudget) {
    for (const { geometry } of parts) geometry.dispose()
    return []
  }
  lights.push(...lit)
  const material = facadeMaterial(atlas, dusk, street?.displayShader)
  return parts.map(({ id, geometry }) => {
    const mesh = new Mesh(geometry, material)
    mesh.name = street?.name ?? 'Rathausufer · ' + id
    return mesh
  })
}

export function reliefBytes(parts: { geometry: BufferGeometry }[]) {
  let bytes = 0
  for (const { geometry } of parts) {
    for (const attr of Object.values(geometry.attributes)) bytes += attr.array.byteLength
    bytes += geometry.index!.array.byteLength
  }
  return bytes
}
