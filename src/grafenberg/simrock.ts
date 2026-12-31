import { offset, Path, tangent, type XYZ } from '../world/path'
import type { Field } from './field'
import type { PathSurface, terrainProjector } from './paths'

// OSM 162356865 → 375678191 and 409554552 → 162601365 (both read southwards).
// Keep the two 38 m clip points in streets.json. Extending an existing Path
// would redistribute all its 1.8 m chords, including those under the rider.
const point = (x: number, z: number) => ({ x, z, y: 0 })
function axis(line: number[]) {
  const nodes = []
  for (let i = 0; i < line.length; i += 2) nodes.push(point(line[i] / 10, line[i + 1] / 10))
  return new Path(nodes, false)
}
export const simrockTracks = [
  [
    35958, -9238, 35950, -8961, 35947, -8789, 35944, -8738, 35940, -8683, 35918, -8523, 35906, -8452,
    35867, -8287, 35852, -8223, 35835, -8160, 35820, -8103, 35795, -8040, 35765, -7977, 35740, -7937,
    35396, -7392, 35342, -7304,
  ],
  [
    35993, -9209, 35987, -8961, 35983, -8785, 35978, -8716, 35975, -8682, 35951, -8510, 35946, -8479,
    35931, -8390, 35904, -8245, 35890, -8178, 35881, -8146, 35869, -8110, 35853, -8072, 35791, -7963,
    35765, -7921, 35705, -7827, 35357, -7271,
  ],
].map(axis)

// West and east edges of the ballast and the paved crossing. Geobasis NRW,
// DOP 347/5678, EPSG:25832. The two sides enter the avenue at different points.
const edges = [
  [3596.1, -958, 3603.1, -957.2],
  [3594.7, -948, 3601.9, -947.3],
  [3594.1, -932, 3601.4, -931.6],
  [3593.1, -896, 3600.5, -895.7],
  [3592.6, -877.45, 3599.8, -877.07],
  [3591.8, -868.62, 3598.8, -868.13],
  [3589.95, -852.76, 3597.35, -856.08],
  [3584.9, -829.2, 3593.2, -828.6],
  [3580.2, -810.8, 3588.7, -810.3],
  [3574.8, -798.6, 3580.7, -795.3],
  [3530.7, -726.7, 3536.4, -723.1],
]
const sleeperSpacing = 0.65

// Last approach vertices before the cut, in the same orientation as the
// extensions. The east track in streets.json runs the other way.
const approaches = [
  [point(3598.1, -959.7), point(3596.7, -948), point(3596, -932)],
  [point(3601.3, -958.4), point(3600.2, -946.9)],
]

type Project = ReturnType<typeof terrainProjector>
type Surface = (lift: number, color: number) => Pick<PathSurface, 'add'>

export function simrock(ground: Field['ground'], project: Project, surface: Surface) {
  const ballast = surface(0.032, 0x766c62)
  const paved = surface(0.038, 0x686668)

  for (let i = 1; i < edges.length; i++) {
    const [a, b, c, d] = edges[i - 1],
      [e, f, g, h] = edges[i]
    project([point(a, b), point(e, f), point(g, h), point(c, d)], i === 5 || i >= 7 ? paved : ballast)
  }

  for (const [i, track] of simrockTracks.entries()) {
    const lead = approaches[i]
    // The terrain coarsens to 16 m here. Project each strip onto its actual
    // triangles so the heads stay above the bed even over a diagonal ridge.
    const rows = track.distances.map((s) => track.at(s, 1))
    const start = { ...rows[0], ...tangent(lead.at(-1)!, rows[0]) }
    rows[0] = start
    // The last section in streetLife uses the bilinear field. Carry
    // its exact edge over to the first projected panel.
    function atJoin(p: XYZ) {
      const along = (p.x - start.x) * start.dx + (p.z - start.z) * start.dz
      return Math.abs(along) < 1e-6 ? { ...p, y: ground(p.x, p.z) } : p
    }
    function strip(inner: number, outer: number, color: number) {
      const head = surface(0.066, color)
      const joint = { add: (face: XYZ[]) => head.add(face.map(atJoin)) }
      for (let k = 1; k < rows.length; k++) {
        const a = rows[k - 1],
          b = rows[k]
        for (const [left, right] of [
          [inner, outer],
          [-outer, -inner],
        ])
          project(
            [offset(a, right), offset(b, right), offset(b, left), offset(a, left)],
            k === 1 ? joint : head,
          )
      }
    }
    strip(0.6755, 0.7175, 0x242524)
    strip(0.7175, 0.7725, 0x737777)
    strip(0.7725, 0.7975, 0x373734)
  }
}

export function simrockSleepers(project: Project, surface: Surface) {
  const sleeper = surface(0.043, 0xa69e90)
  for (const [i, track] of simrockTracks.entries()) {
    const lead = approaches[i]
    const path = new Path([...lead, ...track.points], false)
    for (let s = 2.2; s < path.length; s += sleeperSpacing) {
      const p = path.at(s, 1)
      if (p.z > (i === 0 ? -853.2 : -856.5)) break
      if (p.z > -877.7 && p.z < -867.9) continue
      project(
        [
          offset(p, 1.25, 0, -0.12),
          offset(p, 1.25, 0, 0.12),
          offset(p, -1.25, 0, 0.12),
          offset(p, -1.25, 0, -0.12),
        ],
        sleeper,
      )
    }
  }
}
