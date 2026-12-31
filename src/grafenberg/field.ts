import { bridgeGrade, riverPaddingAt } from '../zoopark/banks'
import { stadiumGround } from '../rather-waldstadion/footprint'
import type { Circuit } from '../world/course'
import { clamp, mix } from '../world/path'
import { duesselProfile } from './duesselProfile'
import { fahneburgBanks } from './fahneburgBanks'
import { hillPathGround } from './hillPaths'
import grid from './relief.json'
import { detail } from './shoulders.json'
import { water } from './ponds.json'
import { shoreline } from './shore'

export type Grid = typeof grid
const blend = (x: number) => x * x * (3 - 2 * x)
const shoulder = 4.9
const padding = 15

// The DGM follows the covered Düssel under Graf-Recke-Straße (OSM 158164542).
// DOM1 347/5679 puts the asphalt at about 39.48 m NHN. Restore its bed
// before blending into the riding shoulder so paths and paint stay flush.
function grafReckeGround(x: number, z: number, bed: number) {
  if (x < 3064 || x > 3136 || z < -1472 || z > -1432) return bed
  // The footway follows the north portal. The south portal is beyond
  // the riding shoulder, where the normal bank profile resumes.
  const inside = 0.495 * (x - 3098.4) + 0.869 * (z + 1467.8)
  const weight = clamp(
    Math.min((inside + 1.45) / 0.1, (x - 3064) / 10, (3136 - x) / 16, (-1432 - z) / 4, (z + 1472) / 8),
    0,
    1,
  )
  // Ease down to the lower, smoothed cycle path over the full junction.
  const t = clamp((-z - 1439 + 0.07 * (x - 3096)) / 19, 0, 1)
  return mix(bed, mix(11.25, 11.74, t), blend(weight))
}

/** A 16 m cell owns its north and west edges, including each 4 m insert.
 * Samples outside the detailed band fall back to the coarse bilinear surface. */
export function createField(course: Circuit) {
  const { x: west, z: north, cells, step } = grid
  const width = cells[0].length - 1
  const depth = cells.length - 1
  const key = (i: number, j: number) => j * (width + 1) + i
  const patches = new Map(detail.map((row) => [row[0], row]))
  const height = (i: number, j: number) => Math.floor(cells[j][i] / 10) / 10
  const ponds = shoreline(grid, water)
  const edges = new Map<number, number[]>()
  function sample(u: number, v: number) {
    const i = Math.min(width - 1, Math.floor(u))
    const j = Math.min(depth - 1, Math.floor(v))
    const extra = patches.get(key(i, j))
    const a = u - i,
      b = v - j
    if (extra) {
      const index = b * 16 + a * 4
      return height(i, j) + (index ? extra[index] / 10 : 0)
    }
    const top = mix(height(i, j), height(i + 1, j), a)
    const bottom = mix(height(i, j + 1), height(i + 1, j + 1), a)
    return mix(top, bottom, b)
  }

  // Index complete edges, including the last few metres before the start.
  const path = course.points
  const zoo = course.geography.spans[0]
  const decks = path.map((_, i) => course.viaduct((course.distances[i] + course.distances[i + 1]) / 2))
  for (let k = 0; k < path.length; k++) {
    const a = path[k],
      b = path[(k + 1) % path.length]
    const x0 = Math.floor((Math.min(a.x, b.x) - padding - west) / step)
    const x1 = Math.floor((Math.max(a.x, b.x) + padding - west) / step)
    const z0 = Math.floor((Math.min(a.z, b.z) - padding - north) / step)
    const z1 = Math.floor((Math.max(a.z, b.z) + padding - north) / step)
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const cell = key(i, j)
        const list = edges.get(cell)
        if (list) list.push(k)
        else edges.set(cell, [k])
      }
  }
  function ground(x: number, z: number) {
    const u = clamp((x - west) / step, 0, width)
    const v = clamp((z - north) / step, 0, depth)
    const i = Math.min(width - 1, Math.floor(u)),
      j = Math.min(depth - 1, Math.floor(v))
    const k = key(i, j)
    const fine =
      patches.has(k) || patches.has(k + 1) || patches.has(k + width + 1) || patches.has(k + width + 2)
    const d = fine ? 0.25 : 1
    const a = Math.min(width - d, Math.floor(u / d) * d)
    const b = Math.min(depth - d, Math.floor(v / d) * d)
    const top = mix(sample(a, b), sample(a + d, b), (u - a) / d)
    const bottom = mix(sample(a, b + d), sample(a + d, b + d), (u - a) / d)
    const terrain = stadiumGround(x, z, mix(top, bottom, (v - b) / d))
    const bank = duesselProfile(x, z, ponds.bed(x, z, terrain))
    const bed = grafReckeGround(x, z, bank)
    const list = edges.get(k)
    if (!list) return bed
    let best = padding * padding,
      level = bed,
      nearest = -1,
      fraction = 0
    for (const index of list) {
      const p = path[index],
        q = path[(index + 1) % path.length]
      const dx = q.x - p.x,
        dz = q.z - p.z
      const t = clamp(((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz), 0, 1)
      const gap = (x - p.x - t * dx) ** 2 + (z - p.z - t * dz) ** 2
      if (gap < best) {
        best = gap
        level = mix(p.y, q.y, t) - 0.09
        nearest = index
        fraction = t
      }
    }
    if (nearest < 0) return bed
    let extent = padding
    const station = mix(course.distances[nearest], course.distances[nearest + 1], fraction)
    if (decks[nearest]) {
      const under = Math.min(level - 0.37, bed)
      if (station >= zoo.from && station <= zoo.to) level = bridgeGrade(station, zoo, level, under)
      else if (fraction > 0 && fraction < 1) level = under
    } else if (bed < level && best > shoulder * shoulder) {
      const p = path[nearest],
        q = path[(nearest + 1) % path.length]
      if ((q.x - p.x) * (z - p.z) > (q.z - p.z) * (x - p.x)) extent = riverPaddingAt(station, padding)
    }
    return mix(level, bed, blend(clamp((Math.sqrt(best) - shoulder) / (extent - shoulder), 0, 1)))
  }

  // Keep the 2 m mesh to either side of the road. Further rings transition
  // through 4 and 8 m before reaching the unrefined 16 m horizon.
  const density = new Uint8Array((width + 1) * (depth + 1)).fill(1)
  for (let j = 0; j < depth; j++)
    for (let i = 0; i < width; i++) {
      const k = key(i, j)
      if (edges.has(k) || ponds.detailed(i, j)) density[k] = 8
      else if (patches.has(k)) density[k] = 4
    }
  // One-metre grid at the north portal: only 1.5 m from the mapped
  // footway to the water. Keep the pavement above the steep lip.
  density[key((3072 - west) / step, (-1472 - north) / step)] = 16
  // Continue the roadside mesh across the terrace of Wilhelm-Unger-Straße.
  const graded = hillPathGround(course, fahneburgBanks(course, ground), (x, z) => {
    const k = key(Math.floor((x - west) / step), Math.floor((z - north) / step))
    density[k] = Math.max(density[k], 8)
  })
  for (const n of [16, 8, 4]) {
    for (let j = 1; j < depth - 1; j++)
      for (let i = 1; i < width - 1; i++) {
        const k = key(i, j)
        if (density[k] !== n) continue
        for (const at of [k - 1, k + 1, k - width - 1, k + width + 1])
          density[at] = Math.max(density[at], n / 2)
      }
  }
  const subdivisions = (i: number, j: number) => density[key(i, j)] ?? 1
  return {
    grid,
    width,
    depth,
    dryBank: ponds.dryBank,
    ground: graded,
    subdivisions,
  }
}
export type Field = ReturnType<typeof createField>
