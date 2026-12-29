import type { Plant } from '../trees'
import { baseOnly } from '../pack'
import sites from './sites.csv?raw'

type Point = { x: number; y: number; z: number }
export type Options = {
  route: Point[]
  eastBank: Point[]
  westBank: Point[]
  basins: Point[][]
  bridges: { name: string; points: Point[]; pylons: Point[] }[]
  spans: { name: string; from: number; to: number }[]
}
export type Exclusion = { x: number; z: number; radius: number }
type XZ = Pick<Point, 'x' | 'z'>
type Site = Omit<Plant, 'y'>
type Barrier = { a: XZ; b: XZ; radius: number }

const size = 32
const cell = (v: number) => Math.floor(v / size)

function inside({ x, z }: XZ, { a, b, radius }: Barrier) {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
  return (a.x + t * dx - x) ** 2 + (a.z + t * dz - z) ** 2 <= radius ** 2
}

// Project to the horizontal plane even on a grade. This also protects the
// lower road at the two crossings of the airport bridge.
export function clearance(options: Options, exclusions: Exclusion[]) {
  const barriers = new Map<number, Barrier[]>()
  function protect(a: XZ, b: XZ, radius: number) {
    const barrier = { a, b, radius }
    for (let i = cell(Math.min(a.x, b.x) - radius); i <= cell(Math.max(a.x, b.x) + radius); i++) {
      for (let j = cell(Math.min(a.z, b.z) - radius); j <= cell(Math.max(a.z, b.z) + radius); j++) {
        const key = i * 65536 + j
        const local = barriers.get(key)
        if (local) local.push(barrier)
        else barriers.set(key, [barrier])
      }
    }
  }

  const { route, spans, bridges, eastBank, westBank, basins } = options
  let distance = 0
  route.forEach((a, i) => {
    const b = route[(i + 1) % route.length]
    const end = distance + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
    const elevated = spans.some(({ from, to }) => from < end && to > distance)
    protect(a, b, elevated ? 12 : 5.5)
    distance = end
  })
  for (const { name, points, pylons } of bridges) {
    const radius = name === 'Flughafenbrücke' ? 34 : name === 'Drehbrücke' ? 15 : 26
    for (let i = 1; i < points.length; i++) protect(points[i - 1], points[i], radius)
    for (const p of pylons) protect(p, p, 12)
  }
  for (const p of exclusions) protect(p, p, p.radius + 3)

  // Index crossing edges by z-band. Winding and monotonic banks are not required.
  const shores = [[...eastBank, ...westBank.slice().reverse()], ...basins].map((ring) => {
    const strips = new Map<number, [XZ, XZ][]>()
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]
      protect(a, b, 3)
      for (let j = cell(Math.min(a.z, b.z)); j <= cell(Math.max(a.z, b.z)); j++) {
        const edges = strips.get(j)
        if (edges) edges.push([a, b])
        else strips.set(j, [[a, b]])
      }
    })
    return strips
  })

  return (site: XZ) => {
    const { x, z } = site
    const row = cell(z)
    const local = barriers.get(cell(x) * 65536 + row)
    if (local?.some((barrier) => inside(site, barrier))) return false
    for (const strips of shores) {
      let wet = false
      for (const [a, b] of strips.get(row) ?? []) {
        if (z < Math.min(a.z, b.z) || z >= Math.max(a.z, b.z)) continue
        if (x < a.x + ((z - a.z) * (b.x - a.x)) / (b.z - a.z)) wet = !wet
      }
      if (wet) return false
    }
    return true
  }
}

export function readSites(csv: string): Site[] {
  const lines = csv.trim().split(/\r?\n/)
  if (lines[0] !== 'x,z,kind,height_dm') return [] // Vite may serve the SPA shell for missing assets.
  const parsed: Site[] = []
  for (let i = 1; i < lines.length; i++) {
    const [east, south, kind, dm, extra] = lines[i].split(',')
    if (!east || !south || extra !== undefined) return []
    const x = Number(east),
      z = Number(south),
      height = Number(dm) / 10
    if (kind !== 'plane' && kind !== 'poplar' && kind !== 'bush') return []
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) || !(height >= 1 && height <= 30)) return []
    parsed.push({ x, z, kind, height })
  }
  return parsed
}

async function groves() {
  if (baseOnly) return []
  try {
    const response = await fetch('/nordgruen/groves.csv', { signal: AbortSignal.timeout(1200) })
    if (response.ok) return readSites(await response.text())
  } catch {
    // All roadside sites ship locally, including offline rides.
  }
  return []
}

export async function northPlan(
  options: Options,
  ground: (x: number, z: number) => number,
  exclusions: Exclusion[],
) {
  const extra = groves()
  const clear = clearance(options, exclusions)
  const plants: Plant[] = []
  for (const site of readSites(sites).concat(await extra)) {
    if (!clear(site)) continue
    const y = ground(site.x, site.z)
    if (Number.isFinite(y) && y > 0.48)
      plants.push({ ...site, y: y - (site.kind === 'bush' ? 0.13 : 0.28) })
  }
  return plants
}
