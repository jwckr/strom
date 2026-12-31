import { pitch, straight } from '../rather-waldstadion/footprint'
import { strips } from '../wolfsaap'
import type { Circuit } from '../world/course'
import { clamp, offset } from '../world/path'
import type { Field } from './field'
import { bridgeLine, trackWidth } from './hillPaths'
import { lampSites, racecourseBoards } from './roadsideSites'
import { water } from './ponds.json'
import { profile } from './road'
import { eastSteps } from './stadiumSteps'
import sites from './sites.json'
import { parkingSites } from './parkingSites'
import data from './streets.json'
import { trees } from './wood.json'

export const depth = 14
const canopy = 13
type Point = { x: number; z: number }
type Edge = Point & { dx: number; dz: number; width: number }
export type Patch = Point & {
  forest: boolean
  road: Edge[]
  reserved: Edge[]
  crowns: Point[]
  lots: number[][]
}

function gap2(x: number, z: number, e: Edge) {
  const u = x - e.x,
    v = z - e.z
  const t = clamp((u * e.dx + v * e.dz) / (e.dx ** 2 + e.dz ** 2 || 1), 0, 1)
  return (u - t * e.dx) ** 2 + (v - t * e.dz) ** 2
}

function inside(x: number, z: number, ring: number[]) {
  let hit = false
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const a = ring[i + 1],
      b = ring[j + 1]
    if (z < a !== z < b && x < ring[i] + ((z - a) * (ring[j] - ring[i])) / (b - a)) hit = !hit
  }
  return hit
}

/** Full swept footprint, including wind. A green grid sample alone could be a lawn.
 * Require nearby tall crowns as well, even on the mapped forest floor. */
export function room(p: Patch, x: number, z: number, radius: number) {
  let distance = Infinity
  for (const e of p.road) {
    const d = gap2(x, z, e)
    if (d < (e.width + radius) ** 2) return 0
    distance = Math.min(distance, d)
  }
  if (distance > depth ** 2) return 0
  for (const e of p.reserved) if (gap2(x, z, e) < (e.width + radius) ** 2) return 0
  for (const lot of p.lots) if (inside(10 * x, 10 * z, lot)) return 0
  let count = 0
  for (const c of p.crowns) {
    if ((x - c.x) ** 2 + (z - c.z) ** 2 < canopy ** 2 && ++count >= (p.forest ? 1 : 2))
      return Math.sqrt(distance) - radius
  }
  return 0
}

/** Cells are centred on the same nearest-neighbour samples as terrain.ts.
 * Keep geometry only in wooded or green cells within reach of the road. */
export function patches(course: Circuit, { grid }: Field) {
  const { step, cells } = grid
  const col = (x: number) => Math.round((x - grid.x) / step)
  const row = (z: number) => Math.round((z - grid.z) / step)
  const key = (i: number, j: number) => i + j * 65536
  const index = new Map<number, Patch>()
  function visit(
    x: number,
    z: number,
    u: number,
    v: number,
    margin: number,
    add: (p: Patch) => void,
    create = false,
  ) {
    for (let i = col(Math.min(x, u) - margin); i <= col(Math.max(x, u) + margin); i++)
      for (let j = row(Math.min(z, v) - margin); j <= row(Math.max(z, v) + margin); j++) {
        const k = key(i, j)
        let p = index.get(k)
        if (!p && create) {
          const cover = cells[j][i] % 10
          if (cover !== 1 && cover !== 6) continue
          p = {
            x: grid.x + i * step,
            z: grid.z + j * step,
            forest: cover === 6,
            road: [],
            reserved: [],
            crowns: [],
            lots: [],
          }
          index.set(k, p)
        }
        if (p) add(p)
      }
  }
  for (const [k, a] of course.points.entries()) {
    const b = course.points[(k + 1) % course.points.length]
    const from = course.distances[k],
      to = course.distances[k + 1]
    // Allow for smoothing of the outer pavement over adjacent road panels.
    let width = 4
    for (let s = from - 3; s <= to + 3; s++) {
      const [, left, right, l, r] = profile(s)
      width = Math.max(
        width,
        (left + (l > 0 || left === 20 ? 17 : 5)) / 10 + 0.25,
        (right + (r > 0 || right === 20 ? 17 : 5)) / 10 + 0.25,
      )
      if (l < 0 || r < 0) width = Math.max(width, 4.9)
    }
    if (course.geography.spans.some((span) => from <= span.to + 5 && to >= span.from - 5)) width = depth
    const edge = { x: a.x, z: a.z, dx: b.x - a.x, dz: b.z - a.z, width }
    visit(a.x, a.z, b.x, b.z, depth, (p) => p.road.push(edge), true)
  }
  function block(x: number, z: number, width: number, u = x, v = z) {
    const edge = { x, z, dx: u - x, dz: v - z, width }
    visit(x, z, u, v, width + 1, (p) => p.reserved.push(edge))
  }
  for (const [a, b, h] of trees) {
    const x = a / 10,
      z = b / 10
    if (h >= 80) visit(x, z, x, z, canopy, (p) => p.crowns.push({ x, z }))
    block(x, z, h < 40 ? h * 0.075 : Math.max(0.35, h * 0.004))
  }
  for (const [k, p] of index) if (!p.crowns.length) index.delete(k)

  function path(line: number[], width: number) {
    for (let i = 2; i < line.length; i += 2)
      block(line[i - 2] / 10, line[i - 1] / 10, width, line[i] / 10, line[i + 1] / 10)
  }
  function lot(ring: number[]) {
    let west = Infinity,
      north = Infinity,
      east = -Infinity,
      south = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      west = Math.min(west, ring[i])
      east = Math.max(east, ring[i])
      north = Math.min(north, ring[i + 1])
      south = Math.max(south, ring[i + 1])
    }
    visit(west / 10, north / 10, east / 10, south / 10, 0, (p) => p.lots.push(ring))
    path(ring, 0.3)
    block(ring[0] / 10, ring[1] / 10, 0.3, ring.at(-2)! / 10, ring.at(-1)! / 10)
  }
  for (const row of sites.buildings) lot(row.slice(2))
  for (const row of [...data.garages, ...data.plots]) lot(row.slice(1))
  for (const { rings } of water) lot(rings[0])
  const widths = new Map(data.widths.map(([i, dm]) => [i, dm / 10]))
  sites.streets.forEach(([w, ...line], i) => path(line, (widths.get(i) ?? w) / 2 + 0.35))
  path(bridgeLine, trackWidth / 2 + 0.35)
  // Only the eastern flight lies inside the roadside vegetation band.
  for (let i = 1; i < eastSteps.length; i++) {
    const a = eastSteps[i - 1],
      b = eastSteps[i]
    block(a.x, a.z, 1.35, b.x, b.z)
  }
  for (const [dm, , ...line] of data.links) path(line, dm / 20 + 0.35)
  for (const line of [...data.hedges, ...sites.walks, ...data.walks]) path(line, 1)
  for (const line of data.rails) path(line, 1.9)
  for (const [from, to, side, end] of data.yards) {
    for (let s = from; s < to; s += 3) {
      const a = offset(course.at(s, 3.8), (side * end) / 2),
        b = offset(course.at(s + 3, 3.8), (side * end) / 2)
      block(a.x, a.z, end / 2 + 0.3, b.x, b.z)
    }
  }
  for (const [x, z] of [...sites.stops, ...sites.benches, ...data.waiting]) block(x / 10, z / 10, 1.3)
  for (const [type, x, z] of data.furniture) block(x / 10, z / 10, type === 3 ? 1.4 : 0.6)
  for (const [x, z] of parkingSites) block(x / 10, z / 10, 3)
  function reserve(s: number, r: number, width: number) {
    const { x, z } = offset(course.at(s), r)
    block(x, z, width)
  }
  for (const [s, r] of lampSites) reserve(s, r / 10, 0.45)
  for (const [s, r] of sites.shelters) reserve(s, r / 10, 2.2)
  // The two boards in grafenberger-rennbahn/railings.
  for (const [s, r] of racecourseBoards) reserve(s, r, 2)
  const dx = straight * Math.cos(pitch.angle),
    dz = -straight * Math.sin(pitch.angle)
  block(pitch.x - dx, pitch.z - dz, 54, pitch.x + dx, pitch.z + dz)
  for (const { x, z, east, south } of strips) block(x, z, 26, east, south)
  return { index, col, row, key }
}
