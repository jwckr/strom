import { clamp, mix, Path } from '../world/path'
import { surface } from './groundContact'
import { streets } from './sites.json'
import { columns } from './terraces.json'

// OSM 608149169 + 150386823 share a node. On the Rolandssteig, 150386800
// and 150386804 end on opposite sides of bridge 150386794. Keep both endpoints
// since landscape.py omits bridges. One strip per track avoids open mitres.
const climb = [...streets[836].slice(1, -2), ...streets[470].slice(1)]
const rolandssteig = [...streets[465].slice(1), ...streets[466].slice(1)]
export const bridgeLine = [...streets[465].slice(-2), ...streets[466].slice(1, 3)]
export const trackWidth = 2.2 // estimated from the DOP, including the bridge
export const hillTracks = new Map([
  [836, climb],
  [470, []],
  [465, rolandssteig],
  [466, []],
])

// Geobasis NRW DGM1 2022, 348/5680 + 349/5680. Scene centimetres
// (NHN minus 27.7 m), sampled every 4 m along the quantised axes.
// Distance starts at the western end of each line.
const profiles = [
  {
    line: streets[469].slice(1),
    start: 78,
    cm: [
      1816, 1833, 1848, 1864, 1895, 1928, 1969, 2011, 2053, 2088, 2124, 2156, 2181, 2205, 2228, 2248,
      2270, 2292, 2317, 2320, 2330, 2340, 2355, 2374, 2391, 2414, 2434, 2459, 2484, 2506,
    ],
  },
  {
    line: climb,
    start: 46,
    cm: [
      3726, 3758, 3787, 3816, 3844, 3861, 3874, 3901, 3926, 3934, 3964, 3991, 4019, 4045, 4085, 4124,
      4140, 4181, 4206, 4238, 4269, 4318, 4367, 4415, 4493, 4573, 4648, 4723, 4804, 4891, 4980, 5070,
      5162, 5247,
    ],
  },
  {
    line: rolandssteig,
    start: 94,
    cm: [
      5688, 5695, 5680, 5664, 5651, 5642, 5644, 5639, 5639, 5639, 5636, 5630, 5630, 5634, 5640, 5652,
      5662, 5684, 5725, 5779, 5807, 5822, 5827, 5821, 5818, 5816, 5820, 5831,
    ],
  },
]

const step = 4
const bankRadius = 4.2 // track plus supporting vertices, taper over the last metre
const verge = 4.4 + 2 // leave the gravel verge plus a full grid spacing untouched
const key = (x: number, z: number) => x + z * 16384

/** Grade the shared 2 m terrain vertices, so all path edges, junctions
 * and roots stay on the same triangles. Leave the riding bed alone. */
export function hillPathGround(
  course: Path,
  ground: (x: number, z: number) => number,
  refine: (x: number, z: number) => void,
): typeof ground {
  const heights = new Map<number, number>()
  const cells = new Set<number>()
  function setHeight(x: number, z: number, y: number, extend = false) {
    heights.set(key(x, z), y)
    for (const a of [x - 2, x])
      for (const b of [z - 2, z]) {
        cells.add(key(a, b))
        if (extend) refine(a, b)
      }
  }

  // B7 footway and Wilhelm-Unger-Straße. The fitted DGM1 heights already
  // account for the NW-SE diagonals. Each column runs south in 2 m steps.
  for (const [x, north, ...cm] of columns)
    for (const [i, height] of cm.entries()) setHeight(x, north + 2 * i, height / 100, true)

  const road = new Path(
    course.points.filter((_, i) => course.distances[i] >= 5100 && course.distances[i] <= 6100),
    false,
  )
  for (const { line, start, cm } of profiles) {
    const points = []
    for (let i = 0; i < line.length; i += 2) points.push({ x: line[i] / 10, z: line[i + 1] / 10, y: 0 })
    if (line === rolandssteig) points.reverse()
    const axis = new Path(points, false)
    // The DGM retains a steeper bank below the Rolandssteig.
    const blend = line === rolandssteig ? 1.4 : 3
    const end = start + step * (cm.length - 1)
    // Only the vertices touched by this short part of the track.
    const samples = cm.map((_, i) => axis.position(start + i * step))
    const xs = samples.map((p) => p.x),
      zs = samples.map((p) => p.z)
    const east = Math.max(...xs) + 5,
      south = Math.max(...zs) + 5
    for (let x = Math.floor((Math.min(...xs) - 5) / 2) * 2; x <= east; x += 2)
      for (let z = Math.floor((Math.min(...zs) - 5) / 2) * 2; z <= south; z += 2) {
        const { distance: d, separation: r } = axis.project({ x, z })
        if (d <= start || d >= end || r >= bankRadius) continue
        // Allow for slanted grid edges, then blend back into the bank.
        const weight = clamp(
          Math.min(
            (d - start) / 10,
            (end - d) / 10,
            bankRadius - r,
            (road.project({ x, z }).separation - verge) / blend,
          ),
          0,
          1,
        )
        if (!weight) continue
        const u = (d - start) / step,
          i = Math.floor(u)
        const p = axis.at(d)
        const side = (z - p.z) * p.dx - (x - p.x) * p.dz
        // Estimated 2% fall towards the road across the compacted surface.
        const height = mix(cm[i], cm[i + 1], u - i) / 100 - 0.02 * side
        setHeight(x, z, mix(ground(x, z), height, weight))
      }
  }
  const mesh = surface({ ground: (x, z) => heights.get(key(x, z)) ?? ground(x, z) })
  return (x: number, z: number) => {
    if (x < 3840 || x > 6500 || z < -3820 || z > -1830) return ground(x, z)
    return cells.has(key(2 * Math.floor(x / 2), 2 * Math.floor(z / 2))) ? mesh(x, z).y : ground(x, z)
  }
}
