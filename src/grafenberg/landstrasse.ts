import type { Surface } from '../world/geometry'
import { clamp, mix, offset, type Section } from '../world/path'
import { b7Openings } from './b7Crossings'
import { sections } from './streets.json'

// Geobasis NRW RGB/CIR, tiles 350/5679, 350/5680, 351/5680. The left
// entrance probe repeatedly hits the B7 itself. Only accesses continuing
// across the path on the right need a dropped kerb.
const drives = sections.flatMap(([from, , , , right], i) =>
  right < 0 && from >= 10720 && from < 13333 ? [[from, sections[i + 1][0]]] : [],
)
drives.push([12016, 12020]) // three-metre access in sites.streets, absent from the profile

// Station, reach into the parallel road and width of grass between kerbs.
// Allow for the wider riding strip. The reach includes a small lap onto the
// OSM asphalt, especially in the bends and at changes in lane count.
const widths = [
  [10720, 2.5, 0],
  [10727, 4.65, 0],
  [11148, 4.65, 0],
  [11166, 5.2, 0],
  [11275, 5.2, 0],
  [11286, 5.6, 0],
  [11404, 5.6, 0],
  [11428, 4.65, 0],
  [11442, 4.65, 0],
  [11461, 6.6, 0],
  [11497, 6.6, 0],
  [11514, 4.65, 0],
  [12299, 4.65, 0],
  [12318, 6.7, 0],
  [12328, 8.3, 1.7],
  [12363, 8.3, 1.7],
  [12370, 8.3, 0],
  [12383, 8.3, 0],
  [12390, 7, 1.6],
  [12404, 5.9, 1.6],
  [12586, 5.9, 1.6],
  [12624, 6.6, 1.8],
  [12634, 6.6, 1.8],
  [12657, 5.2, 1.5],
  [12709, 5.2, 1.5],
  [12715, 5.8, 0],
  [12724, 8.5, 0],
  [12735, 8.5, 2],
  [12776, 8.5, 2],
  [12799, 5.9, 1.7],
  [12845, 5.9, 1.7],
  [12872, 7.1, 1.7],
  [12883, 6, 1.7],
  [12912, 6, 1.7],
  [12917, 6, 0],
  [12924, 6, 0],
  [12929, 6, 1.75],
  [13090, 6, 1.75],
  [13152, 6.6, 2.1],
  [13220, 6.6, 2.1],
  [13225, 6.6, 0],
  [13245, 6.6, 0],
  [13251, 6, 1.9],
  [13301, 6, 1.9],
  [13314, 4.65, 0],
]

// The dashed margins run along the path. Only three of the five
// mapped crossings show red surfacing in the orthophoto.
export const cycleCrossings = [
  // Centre the two narrow red strips on the smoothed wheel path.
  { from: 11268, to: 11277, left: -0.85, right: 0.85, red: true },
  { from: 11450, to: 11460, left: -0.755, right: 0.755, red: true },
  { from: 12370, to: 12381, left: -1.6, right: 0.9, red: false },
  { from: 13225, to: 13233.5, left: -1.7, right: 0.5, red: true },
  { from: 13238, to: 13245, left: -1.7, right: 0.5, red: false },
]
function crossingGap(s: number) {
  let gap = Infinity
  for (const { from, to } of cycleCrossings) gap = Math.min(gap, Math.max(from - s, s - to))
  return gap
}

// Fade the lighter asphalt before the panels split at a paving seam.
// Across Aprather Straße the red paint sits on the darker carriageway.
export function pathTint(s: number, from: number, to: number) {
  const gap = Math.min(s - 10720, 13332 - s, s - from - 2, to - s - 2, crossingGap(s))
  return 1 + 0.6 * clamp(gap / 7, 0, 1)
}

function edge(p: Section, ground: (x: number, z: number) => number) {
  const s = p.distance
  let i = 1
  while (i < widths.length - 1 && s > widths[i][0]) i++
  const a = widths[i - 1],
    b = widths[i]
  const f = clamp((s - a[0]) / (b[0] - a[0]), 0, 1)
  const outer = mix(a[1], b[1], f)
  const grass = mix(a[2], b[2], f)
  let rise = 1
  for (const [from, to] of drives) rise = Math.min(rise, clamp(Math.max(from - s, s - to) / 2, 0, 1))

  // At side streets the entire kerb disappears into the crossing. At the
  // bus stop the surveyed Knittkuhl asphalt comes up to the edge of the path.
  let lip = clamp(crossingGap(s) / 2, 0, 1)
  for (const { from, to } of b7Openings) lip = Math.min(lip, clamp(Math.max(from - s, s - to) / 2, 0, 1))
  const start = clamp((s - 10720) / 7, 0, 1)
  const rim = Math.min(0.12, grass / 3)
  const kerb = (r: number, h: number) => offset(p, -2 - r, mix((-0.059 * r) / 0.5, h, start))
  // Lower just the top at the bus bay, keeping the gutter below the
  // junction surface so it cannot reappear across the end of the kerb.
  const bay = clamp(Math.min((s - 13302) / 10, (13332 - s) / 2), 0, 1)
  const top = mix(-0.008, 0, rise) + 0.03 * bay
  const join = offset(p, -outer)
  join.y = mix(p.y - 0.059, ground(join.x, join.z) + 0.065, start)
  return {
    path: offset(p, -2),
    top: kerb(0.16, top * lip),
    lawn: kerb(0.16 + grass - rim, top * lip),
    rim: kerb(0.16 + grass, top * lip),
    foot: kerb(0.18 + grass, mix(-0.008, -0.035, rise) * lip),
    gutter: kerb(grass + 0.42, mix(-0.01, -0.03, rise) * lip),
    grass,
    outer,
    join,
    skirt: offset(p, -outer - 0.2, -0.23),
  }
}

/** Left of the four-metre path, keep one shared section through driveways,
 * parking, bus bays and the grassy separator. */
export function bergischeLandstrasse(
  a: Section,
  b: Section,
  road: Surface,
  paving: Surface,
  curbs: Surface,
  divider: Surface,
  paint: Surface,
  ground: (x: number, z: number) => number,
) {
  const s = a.distance,
    length = b.distance - s
  const mid = s + length / 2
  if (b.distance <= 10720 || mid >= 13333) return false
  const u = edge(a, ground)
  const v = edge(b, ground)
  const opening = b7Openings.find(({ from, to }) => mid > from && mid < to)
  if (opening) {
    paving.quad(u.path, u.gutter, v.gutter, v.path, -2, s, -0.42 - u.grass, length)
    // Keep the dashes on the apron, ending before the drop to the
    // terrain-projected lanes. The opening edges are exact panel seams.
    for (const station of [opening.from, opening.to]) {
      if (station !== s && station !== b.distance) continue
      const t = station === s ? 0.15 / length : 1 - 0.15 / length
      const width = u.outer - 2.42 - u.grass
      const point = (along: number, d: number) => {
        const across = d / width
        const at = (e: typeof u) => ({
          x: mix(e.gutter.x, e.join.x, across),
          y: mix(e.gutter.y, e.join.y, across),
          z: mix(e.gutter.z, e.join.z, across),
        })
        const p = at(u),
          q = at(v)
        return { x: mix(p.x, q.x, along), y: mix(p.y, q.y, along) + 0.009, z: mix(p.z, q.z, along) }
      }
      const start = station === s ? 0 : t,
        end = station === s ? t : 1
      for (let d = 0.15; d + 0.3 < width; d += 1.2) {
        const e = Math.min(d + 0.6, width - 0.08)
        paint.quad(point(start, d), point(start, e), point(end, e), point(end, d), 0, s, e - d, 0.15)
      }
    }
  } else if (crossingGap(mid) < 0) {
    road.quad(u.path, u.gutter, v.gutter, v.path, -2, s, -0.42, length)
  } else {
    curbs.quad(u.path, u.top, v.top, v.path, 0, s, 0.16, length)
    if (u.grass || v.grass) {
      divider.quad(u.top, u.lawn, v.lawn, v.top, 0, s, (u.grass + v.grass) / 2, length)
      curbs.quad(u.lawn, u.rim, v.rim, v.lawn, 0, s, 0.12, length)
    }
    curbs.quad(u.rim, u.foot, v.foot, v.rim, 0, s, 0.04, length, 0.42)
    curbs.quad(u.foot, u.gutter, v.gutter, v.foot, 0, s, 0.24, length, 0.64)
  }
  const r = 2.42 + u.grass
  road.quad(u.gutter, u.join, v.join, v.gutter, -r, s, r - u.outer, length)
  // The side face is visible across the bend at the signal crossing.
  if (opening?.asphaltSkirt) road.quad(u.join, u.skirt, v.skirt, v.join, 0, s, 0.2, length, 0.6)
  else curbs.quad(u.join, u.skirt, v.skirt, v.join, 0, s, 0.2, length, 0.14)
  // The parallel parking bays break at the driveway mouths. Follow
  // the camber of the apron instead of painting on the path plane.
  const parking = (mid >= 11170 && mid < 11202) || (mid >= 11286 && mid < 11400)
  if (parking && !drives.some(([from, to]) => mid >= from && mid < to)) {
    const bound = (p: Section, e: ReturnType<typeof edge>, r: number) => {
      const q = offset(p, -r)
      q.y = mix(e.gutter.y, e.join.y, (r - 2.42) / (e.outer - 2.42)) + 0.009
      return q
    }
    paint.quad(
      bound(a, u, 4.22),
      bound(a, u, 4.32),
      bound(b, v, 4.32),
      bound(b, v, 4.22),
      0,
      s,
      0.1,
      length,
    )
  }
  return true
}
