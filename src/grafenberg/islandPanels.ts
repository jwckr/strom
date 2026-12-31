import type { Mesh } from 'three'
import type { Circuit } from '../world/course'
import type { Surface } from '../world/geometry'
import { clamp, mix, offset, type Section, type XYZ } from '../world/path'

// At the ends of the islands the smoothed line crosses the kerbs
// obliquely. Use the tyre change at the centre, then meet the OSM
// outlines on each side. Each row gives the route node and the estimated
// longitudinal shift in metres at the left and right edges.
const avenue = [
  [886, -1.7, -6.8],
  [887, 4.9, -1.65],
  [888, 4.85, -1.8],
  [889, 4.2, -1.4],
]
const platform = [[1010, 2.4, -1.8]]
const refuge = [
  [1015, 0.2, 5.6],
  [1017, -3.65, 0],
  [1019, -0.8, 0.6],
]

type Edge = { r: number; edge: XYZ }
function between(p: XYZ, q: XYZ, f: number) {
  return { x: mix(p.x, q.x, f), y: mix(p.y, q.y, f), z: mix(p.z, q.z, f) }
}

export function islandPanels(
  course: Circuit,
  a: Section,
  b: Section,
  u: Edge,
  v: Edge,
  road: Surface,
  stones: Surface,
) {
  const s = (a.distance + b.distance) / 2
  const seams =
    s >= 3357 && s < 3384
      ? avenue
      : a.distance >= 3825 && s < 3842
        ? platform
        : s >= 3854 && s < 3875
          ? refuge
          : undefined
  if (!seams) return false
  const sign = Math.sign(u.r)
  // Normalised cross section. The 24 cm wheel strip, both lane edges
  // and the outer vertices stay on their original chords.
  const wheel = 0.12
  const width = 3.75
  const shifts = seams.map(([index, l, r]) => ({
    at: course.distances[index],
    shift: sign < 0 ? l : r,
    start: wheel,
  }))
  // The island at the end of the platform flares from the existing
  // two metre half-width. Only its shoulders change on the approach.
  if (seams === platform) shifts.unshift({ at: 3825, shift: sign < 0 ? 6.8 : 5.2, start: 2 })
  const cuts = [0, wheel, 2, width]
  // Split at every intersection of a kerb with either end of this panel.
  // Otherwise clamping to the panel can leave disconnected pieces.
  for (const { at, shift, start } of shifts)
    if (shift)
      for (const end of [a.distance, b.distance]) {
        const f = (end - at) / shift
        if (f > 0 && f < 1) cuts.push(mix(start, width, f))
      }
  cuts.sort((l, r) => l - r)
  function row(x: number) {
    const stations = [
      a.distance,
      ...shifts.map(({ at, shift, start }) =>
        clamp(at + shift * Math.max(0, (x - start) / (width - start)), a.distance, b.distance),
      ),
      b.distance,
    ]
    function point(p: Section, edge: Edge) {
      if (x <= 2) return offset(p, sign * x)
      return between(offset(p, edge.r), edge.edge, (x - 2) / (width - 2))
    }
    const start = point(a, u),
      end = point(b, v)
    return stations.map((station) => ({
      station,
      p: between(start, end, (station - a.distance) / (b.distance - a.distance)),
    }))
  }
  let prev = row(0)
  const surfaces = seams === avenue ? [stones, road] : [road, stones]
  for (let i = 1; i < cuts.length; i++) {
    const next = row(cuts[i])
    for (let j = 0; j <= shifts.length; j++) {
      const l = prev[j],
        r = next[j],
        p = next[j + 1],
        q = prev[j + 1]
      if (l.station === q.station && r.station === p.station) continue
      const surface = surfaces[j % 2]
      surface.quad(
        l.p,
        r.p,
        p.p,
        q.p,
        sign * cuts[i - 1],
        a.distance,
        sign * (cuts[i] - cuts[i - 1]),
        b.distance - a.distance,
      )
      if (i === cuts.length - 1 && r.station < p.station)
        surface.vertical(
          r.p,
          { ...r.p, y: r.p.y - 0.1 },
          { ...p.p, y: p.p.y - 0.1 },
          p.p,
          r.station,
          p.station,
          0.6,
        )
    }
    prev = next
  }
  return true
}

// Match the adjacent PathSurface grain across the diagonals. A rectangular
// UV on a clipped panel would stretch a complete row of setts into its tip.
export function crossingGrain(mesh: Mesh | undefined, repeat: number) {
  if (!mesh) return
  const { position, uv, color } = mesh.geometry.attributes
  for (let i = 0; i < position.count; i += 4) {
    const s = uv.getY(i) * repeat
    if (
      (s < 3336 || s > 3386) &&
      (s < 3823 || s > 3876) &&
      (s < 2652 || s > 2685) &&
      (s < 20433 || s > 20464.5)
    )
      continue
    if (color.getX(i) < 0.7) continue
    for (let k = i; k < i + 4; k++) uv.setXY(k, position.getX(k) / repeat, position.getZ(k) / repeat)
  }
}
