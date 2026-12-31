import type { Batch, P } from '../messe/geometry'
import { kind } from '../paderborn/life/kit'
import type { XYZ } from '../world/path'
import type { terrainProjector } from './paths'
import { plotLift, plotTriangles } from './pathsLawns'

// OSM 1274402666 and 1128426316, checked against NRW DOP RGB and CIR.
// The smoothed route cuts through the western ends. Stop the kerbs at
// the riding shoulder and keep the surveyed noses alongside the rails.
// Clockwise pairs of outer and inner kerb corners, estimated 15 cm rim.
const stop = [
  [3987.37, -1303.19, 3987.48, -1303.08],
  [3992.26, -1306.63, 3992.32, -1306.49],
  [3992.96, -1306.76, 3992.95, -1306.6],
  [3993.66, -1306.58, 3993.59, -1306.44],
  [3994.07, -1306.19, 3993.94, -1306.11],
  [3994.29, -1305.49, 3994.14, -1305.49],
  [3994.12, -1304.79, 3993.98, -1304.86],
  [3993.63, -1304.27, 3993.54, -1304.39],
  [3988.53, -1301.12, 3988.47, -1301.26],
  [3988.04, -1301.01, 3988.05, -1301.16],
  [3987.63, -1301.19, 3987.74, -1301.31],
  [3987.1, -1302.18, 3987.25, -1302.22],
  [3987.22, -1302.74, 3987.36, -1302.69],
]
const fork = [
  [5097.44, -1222.71, 5097.52, -1222.57],
  [5100.32, -1223.2, 5100.32, -1223.04],
  [5100.73, -1223.11, 5100.65, -1222.97],
  [5101.03, -1222.82, 5100.89, -1222.75],
  [5101.04, -1222.52, 5100.89, -1222.57],
  [5100.85, -1222.31, 5100.78, -1222.45],
  [5097.97, -1221.83, 5097.97, -1221.98],
  [5097.57, -1221.91, 5097.65, -1222.05],
  [5097.36, -1222.21, 5097.49, -1222.28],
  [5097.25, -1222.51, 5097.42, -1222.47],
]

export function tramIsland(
  points: number[],
  batch: Batch,
  project: ReturnType<typeof terrainProjector>,
) {
  // Replace only the two clipped lawns in streets.json.
  const ring =
    points[0] === 39940 && points[1] === -13047
      ? stop
      : points[0] === 51011 && points[1] === -12226
        ? fork
        : undefined
  if (!ring) return false
  const top = ({ x, y, z }: XYZ): P => [x, y + plotLift[1], z]
  const grass = ring.flatMap(([, , x, z]) => [10 * x, 10 * z])
  for (const triangle of plotTriangles(grass))
    project(triangle, {
      add(face) {
        for (let i = 2; i < face.length; i++)
          batch.face(top(face[0]), top(face[i - 1]), top(face[i]), null, 0x82904e, kind.lawn)
      },
    })
  const corners = ring.map(([x, z, u, v]) => [
    { x, z, y: 0 },
    { x: u, z: v, y: 0 },
  ])
  for (const [i, [a, b]] of corners.entries()) {
    const [d, c] = corners[(i + 1) % corners.length]
    // Use the clipped boundary itself for the upright face so that even
    // the long kerbs meet the top exactly across terrain diagonals.
    const outside = (p: XYZ) => Math.abs((p.x - a.x) * (d.z - a.z) - (p.z - a.z) * (d.x - a.x)) < 1e-7
    project([a, b, c, d], {
      add(face) {
        for (let j = 2; j < face.length; j++)
          batch.face(top(face[0]), top(face[j - 1]), top(face[j]), null, 0xb5b0a2)
        for (const [j, p] of face.entries()) {
          const q = face[(j + 1) % face.length]
          if (outside(p) && outside(q))
            batch.face(top(q), top(p), [p.x, p.y, p.z], [q.x, q.y, q.z], 0x8e887b)
        }
      },
    })
  }
  return true
}
