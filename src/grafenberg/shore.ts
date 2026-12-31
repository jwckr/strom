import { clamp, mix } from '../world/path'
import type { Grid } from './field'

export type Lake = { level: number; rings: number[][] }
type Edge = { x: number; z: number; dx: number; dz: number; length2: number }
type Bank = { y: number; crossing: Edge[]; near: Edge[] }
const margin = 9
const cell = (i: number, j: number) => i + j * 1024

/** The same rings drive the water mesh and the cut in DGM1. A row needs
 * only the edges that a ray from that row can hit, including island shores. */
export function shoreline(grid: Grid, lakes: Lake[]) {
  const cells = new Map<number, Bank[]>()
  const coast = new Set<number>()
  const col = (x: number) => Math.floor((x - grid.x) / grid.step)
  const row = (z: number) => Math.floor((z - grid.z) / grid.step)
  for (const { level, rings } of lakes) {
    const edges: Edge[] = []
    for (const coords of rings) {
      for (let k = 0; k < coords.length; k += 2) {
        const x = coords[k] / 10,
          z = coords[k + 1] / 10
        const n = (k + 2) % coords.length
        const dx = coords[n] / 10 - x,
          dz = coords[n + 1] / 10 - z
        if (dx || dz) edges.push({ x, z, dx, dz, length2: dx * dx + dz * dz })
      }
    }
    const west = col(Math.min(...edges.map((e) => e.x)) - margin)
    const east = col(Math.max(...edges.map((e) => e.x)) + margin)
    const north = row(Math.min(...edges.map((e) => e.z)) - margin)
    const south = row(Math.max(...edges.map((e) => e.z)) + margin)
    for (let j = north; j <= south; j++) {
      const strip = edges.filter(
        ({ z, dz }) => row(Math.min(z, z + dz) - margin) <= j && row(Math.max(z, z + dz) + margin) >= j,
      )
      for (let i = west; i <= east; i++) {
        const crossing = strip.filter(({ x, dx }) => col(Math.max(x, x + dx) + margin) >= i)
        if (!crossing.length) continue
        const near = crossing.filter(({ x, dx }) => col(Math.min(x, x + dx) - margin) <= i)
        const key = cell(i, j)
        if (near.length) coast.add(key)
        const list = cells.get(key) ?? []
        list.push({ y: level / 10, crossing, near })
        cells.set(key, list)
      }
    }
  }

  function locate(bank: Bank, x: number, z: number) {
    let inside = false
    for (const e of bank.crossing) {
      if (z < e.z !== z < e.z + e.dz && x < e.x + ((z - e.z) * e.dx) / e.dz) inside = !inside
    }
    let distance = margin * margin
    for (const e of bank.near) {
      const u = x - e.x,
        v = z - e.z
      const t = clamp((u * e.dx + v * e.dz) / e.length2, 0, 1)
      distance = Math.min(distance, (u - t * e.dx) ** 2 + (v - t * e.dz) ** 2)
    }
    return { inside, distance }
  }

  function bed(x: number, z: number, ground: number) {
    const banks = cells.get(cell(col(x), row(z)))
    if (!banks) return ground
    let best = margin * margin,
      y = ground
    for (const bank of banks) {
      const { inside, distance } = locate(bank, x, z)
      const d = Math.sqrt(distance)
      if (inside) return bank.y - 0.12 - Math.min(0.9, d * 0.36)
      if (distance < best) {
        best = distance
        const t = d / margin
        y = mix(bank.y - 0.12 + 0.21 * d, ground, t * t * (3 - 2 * t))
      }
    }
    return y
  }
  // The outside of a retaining bank can be dry below pond level.
  // Interpolation already spreads the material to adjacent vertices.
  function dryBank(x: number, z: number, y: number) {
    const banks = cells.get(cell(col(x), row(z)))
    return (
      !!banks &&
      banks.every((bank) => {
        if (y > bank.y) return true
        const { inside, distance } = locate(bank, x, z)
        return !inside && distance > 0
      })
    )
  }

  return { bed, dryBank, detailed: (i: number, j: number) => coast.has(cell(i, j)) }
}
