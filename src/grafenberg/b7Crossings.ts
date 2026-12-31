import type { Surface } from '../world/geometry'
import { mix, offset, tangent, type Path, type Section, type XYZ } from '../world/path'
import type { pathProjector, PathSurface } from './paths'

// OSM 1570061426 runs from the field towards the paved corner.
const fieldSide = { x: 7389.2, z: -4235.1, y: 0 }
const corner = { x: 7380.2, z: -4231.6, y: 0 }
const knittkuhlApron = 7.6
const knittkuhl = {
  line: [fieldSide.x, fieldSide.z, corner.x, corner.z],
  approach: [1.83, 7.8],
  lanes: [],
  apron: [knittkuhlApron, knittkuhlApron],
  half: 2.375,
}

// Metres along the original OSM ways, starting at their first segment
// in sites.streets. A crossing node can lie in the middle of the asphalt.
const sites = [
  knittkuhl,
  // OSM 1130876929, between the two shared paths on the bend.
  {
    line: [6300, -2075.6, 6309.5, -2083.3],
    approach: [3.65, 9.6],
    lanes: [],
    // First apron dash on each margin, projected onto the way around the bend.
    apron: [9.25, 9.15],
    half: 2.75,
  },
  // OSM 312987418. Unmarked access to the opposite path only.
  { line: [6507.8, -2650.7, 6484.4, -2675.2], lanes: [[0, 3.2]], paint: [], half: 0 },
  // OSM 1364726587 and 1130877016, on either side of Blanckertzstraße.
  { line: [6614.6, -2767.6, 6625, -2757], lanes: [[4.6, Infinity]], paint: [[4.8, 8]], half: 1.65 },
  { line: [6649.1, -2779.8, 6638.1, -2790.4], lanes: [[0, 11.25]], paint: [[6.4, 11]], half: 1.65 },
  // OSM 1130876923. Paved cut through the median at Schellbergweg.
  {
    line: [6950.2, -2965.3, 6954.4, -2948.7],
    lanes: [
      [3.5, 7.15],
      [10.5, Infinity],
    ],
    paint: [
      [3.7, 6.9],
      [10.7, 12],
    ],
    half: 1.55,
  },
]

// Stations at the edge of the four-metre path, adjusted for the bend
// and skew where the cambered apron joins the terrain-projected lanes.
export const b7Openings = [
  { from: 11584.85, to: 11590.04, asphaltSkirt: true },
  { from: 12358.95, to: 12361.8 },
  { from: 12393.05, to: 12396.15 },
  { from: 12748, to: 12751.15 },
]

export function b7Crossing(axis: Path, project: ReturnType<typeof pathProjector>) {
  const [p, q] = axis.points
  const site = sites.find(({ line: [x, z, u, v] }) => p.x === x && p.z === z && q.x === u && q.z === v)
  if (!site) return
  return (a: Section, b: Section, paths: PathSurface, roads: PathSurface, dividers: PathSurface) => {
    function strip(surface: PathSurface, from: number, to: number, left = -1, right = 1) {
      const start = Math.max(a.distance, from),
        end = Math.min(b.distance, to)
      if (start < end)
        project(
          surface,
          start === a.distance ? a : axis.at(start),
          end === b.distance ? b : axis.at(end),
          left,
          right,
        )
    }
    let previous = 0
    for (const [from, to] of site.lanes) {
      strip(paths, previous, from)
      strip(roads, from, to)
      previous = to
    }
    // The parallel street already supplies the middle of these two
    // crossings. Span only the landing and the last part under the apron.
    if ('approach' in site) {
      const [kerb, join] = site.approach
      strip(paths, 0, kerb, -site.half, site.half)
      strip(roads, join, axis.length)
      // Work back from the apron in full steps so no dash is cut at the seam.
      for (const [i, r] of [-site.half, site.half - 0.15].entries())
        for (let d = site.apron[i] - 1.2; d >= kerb; d -= 1.2) strip(dividers, d, d + 0.6, r, r + 0.15)
      return
    }
    strip(paths, previous, axis.length)
    for (const [from, to] of site.paint)
      for (let d = from; d + 0.2 < to; d += 1.2)
        for (const r of [-site.half, site.half - 0.15])
          strip(dividers, d, Math.min(d + 0.6, to), r, r + 0.15)
  }
}

const crossing = { ...fieldSide, ...tangent(fieldSide, corner), distance: 0 }
type Edge = { outer: number; edge: XYZ }

// Continue the same two lines on the higher apron. The oblique crossing
// reaches the paved corner one dash earlier on its northern side.
export function knittkuhlDashes(paint: Surface, a: Section, b: Section, start: Edge, end: Edge) {
  const along = (p: Section, q: XYZ) => (q.x - p.x) * p.dx + (q.z - p.z) * p.dz
  const height = (p: Section, { outer, edge }: Edge, q: XYZ) => {
    const r = (q.z - p.z) * p.dx - (q.x - p.x) * p.dz
    return mix(p.y, edge.y, (r - 2) / (outer - 2))
  }
  for (const side of [-1, 1]) {
    const r = side * (knittkuhl.half - 0.075)
    for (let i = 0; i < (side < 0 ? 3 : 2); i++) {
      const d = knittkuhlApron + i * 1.2
      const centre = offset(crossing, r, 0, d + 0.3)
      if (along(a, centre) < 0 || along(b, centre) >= 0) continue
      const point = (forward: number, across: number) => {
        const q = offset(crossing, r + across, 0, d + forward)
        const t = along(a, q) / (along(a, q) - along(b, q))
        q.y = mix(height(a, start, q), height(b, end, q), t) + 0.009
        return q
      }
      const left = -0.075,
        right = 0.075
      paint.quad(point(0, left), point(0, right), point(0.6, right), point(0.6, left), 0, 0, 0.15, 0.6)
    }
  }
}
