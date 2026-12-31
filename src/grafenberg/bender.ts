import type { Surface } from '../world/geometry'
import { mix, offset, type Section, type XYZ } from '../world/path'
import { surface } from './groundContact'

// At these two exits the cycle path joins the tramway diagonally. Its
// outer edge stays paved through the width change up to the first kerb.
export function benderExit(s: number) {
  return (s >= 8077 && s < 8094) || (s >= 8736 && s < 8759)
}

// Start of the lowered OSM section and lateral position just inside the
// mapped footway. Through streets at 8732 and 8983 keep their asphalt.
export function benderDrive(start: number, sign: number) {
  if (sign > 0) {
    if (start === 8265) return 7.8
    if (start === 8911) return 7.3
  } else if (start === 8926) return -8.7
  return 0
}

type DriveEdge = { outer: number; edge: XYZ; driveEnd: boolean }

// Continue the lowered paving to the footway. The access road still
// passes under it and emerges behind it at the entrance to the yard.
export function paveDrive(
  stones: Surface,
  ground: (x: number, z: number) => number,
  a: Section,
  b: Section,
  u: DriveEdge,
  v: DriveEdge,
  end: number,
) {
  // The wide chord from the kerb to the path cuts across several
  // terrain triangles. Sample their visible surface, as the slabs do.
  const height = surface({ ground })
  const width = end - u.outer
  const steps = Math.ceil(Math.abs(width) / 0.75)
  const offsets = Array.from({ length: steps + 1 }, (_, i) => mix(u.outer, end, i / steps))
  offsets.push(end + Math.sign(end) * 0.15)
  // Slope the skirts into the 29 mm slabs beside the drive and into
  // the 54 mm footway at its back. No vertical faces across either.
  function row(p: Section, edge: XYZ, along = 0) {
    const points = offsets.map((r, i) => {
      if (!along && !i) return edge
      const q = offset(p, r, 0, along)
      const lift = along ? 0.023 : i > steps ? 0.046 : 0.06
      q.y = height(q.x, q.z).y + lift
      return q
    })
    return { points, s: p.distance + along }
  }
  const rows = [row(a, u.edge), row(b, v.edge)]
  if (u.driveEnd) rows.unshift(row(a, u.edge, -0.5))
  if (v.driveEnd) rows.push(row(b, v.edge, 0.5))
  for (let j = 1; j < rows.length; j++) {
    const from = rows[j - 1],
      to = rows[j]
    for (let i = 0; i <= steps; i++) {
      const skirt = from.s < a.distance || to.s > b.distance || i === steps
      stones.quad(
        from.points[i],
        from.points[i + 1],
        to.points[i + 1],
        to.points[i],
        offsets[i],
        from.s,
        offsets[i + 1] - offsets[i],
        to.s - from.s,
        skirt ? 0.6 : 0.87,
      )
    }
  }
}

// DOP 349/5678 and 350/5678. Façade probes miss the open corners and
// driveways. Keep the slabs under the crossing streets, using the mapped
// footways and adjacent façades to estimate their depth in the shadows.
// [from, to, side, depth at start, depth at end], metres.
export const benderFrontages = [
  [8082, 8097, 1, 5, 8],
  [8097, 8115, 1, 8, 10],
  [8085, 8100, -1, 12, 9],
  [8100, 8115, -1, 9, 9],
  [8265, 8268, 1, 10, 10],
  [8724, 8736, 1, 5, 11],
  [8724, 8748, -1, 16, 14],
  [8904, 8916, 1, 11, 11],
  [8976, 8991, -1, 11, 11],
  [8979, 8994, 1, 12, 10],
]
