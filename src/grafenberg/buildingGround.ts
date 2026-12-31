import { mix } from '../world/path'
import type { Field } from './field'

/** Buildings meet the near triangles in terrain.ts. In the 8 and 16 m cells
 * the diagonal can differ substantially from the bilinear field. Cache only
 * the grid vertices reached while building the district. */
export function buildingGround({ grid: { x: west, z: north, step }, subdivisions, ground }: Field) {
  const heights = new Map<number, number>()
  function vertex(x: number, z: number) {
    const key = x + z * 16384
    let y = heights.get(key)
    if (y === undefined) {
      y = ground(x, z)
      heights.set(key, y)
    }
    return y
  }

  return (x: number, z: number) => {
    const i = Math.floor((x - west) / step),
      j = Math.floor((z - north) / step)
    const n = subdivisions(i, j),
      size = step / n
    const left = west + i * step,
      top = north + j * step
    const x0 = left + Math.floor((x - left) / size) * size
    const z0 = top + Math.floor((z - top) / size) * size
    const x1 = x0 + size,
      z1 = z0 + size
    const u = (x - x0) / size,
      v = (z - z0) / size
    const westEdge = x0 === left && subdivisions(i - 1, j) > n
    const eastEdge = x1 === left + step && subdivisions(i + 1, j) > n
    const northEdge = z0 === top && subdivisions(i, j - 1) > n
    const southEdge = z1 === top + step && subdivisions(i, j + 1) > n
    if (!westEdge && !eastEdge && !northEdge && !southEdge) {
      const middle = u < v ? vertex(x0, z1) : vertex(x1, z0)
      return (
        (1 - Math.max(u, v)) * vertex(x0, z0) +
        Math.abs(u - v) * middle +
        Math.min(u, v) * vertex(x1, z1)
      )
    }

    // At a change of resolution the mesh fans out from the cell centre.
    // Interpolate on the nearest rim edge, then towards the centre.
    const d = Math.min(u, v, 1 - u, 1 - v)
    const centre = vertex(x0 + size / 2, z0 + size / 2)
    if (d === 0.5) return centre
    const vertical = d === u || d === 1 - u
    const t = ((vertical ? v : u) - d) / (1 - 2 * d)
    const edgeX = vertical && u > 0.5 ? x1 : x0
    const edgeZ = !vertical && v > 0.5 ? z1 : z0
    const split = vertical ? (u < 0.5 ? westEdge : eastEdge) : v < 0.5 ? northEdge : southEdge
    const span = split ? size / 2 : size
    const a = split && t > 0.5 ? span : 0
    const edge = (s: number) => (vertical ? vertex(edgeX, edgeZ + s) : vertex(edgeX + s, edgeZ))
    return mix(mix(edge(a), edge(a + span), (t * size - a) / span), centre, 2 * d)
  }
}
