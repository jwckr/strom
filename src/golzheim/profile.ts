import { clamp, mix, type XYZ } from '../world/path'

// Cross-section of the Rheinpark promenade in Golzheim. All stations are
// metres left to the end of the lap, because both city laps share this leg.
// Offsets are metres to the right of the riding line, towards the river.
// Measured in DGM1 every ten metres. Sources and tolerances: README.md.

type Knot = readonly [back: number, value: number]

/** River face of the flood wall. It steps sideways at both flights of stairs. */
export const bays: readonly { from: number; to: number; face: readonly Knot[] }[] = [
  {
    from: 1918,
    to: 1824,
    face: [
      [1918, 7.6], [1900, 7.55], [1890, 7.35], [1880, 7.05], [1870, 6.55],
      [1860, 6], [1850, 5.55], [1840, 5.25], [1824, 4.9],
    ],
  },
  {
    from: 1824,
    to: 1592,
    face: [
      [1824, 7.1], [1810, 7.4], [1800, 7.7], [1790, 7.9], [1780, 8.25], [1770, 8.5],
      [1750, 8.6], [1740, 8.4], [1730, 8.1], [1720, 7.8], [1710, 7.6], [1700, 7.4],
      [1690, 7.2], [1680, 7.05], [1670, 6.85], [1660, 6.75], [1630, 6.8], [1592, 6.8],
    ],
  },
  {
    from: 1592,
    to: 1395,
    face: [
      [1592, 9.1], [1580, 8.8], [1570, 8.6], [1560, 8.2], [1550, 7.9], [1530, 7.6],
      [1510, 7.25], [1490, 7.15], [1460, 7.1], [1440, 7.3], [1430, 7.1], [1420, 6.9],
      [1410, 6.4], [1395, 5.7],
    ],
  },
]

/** Where the lower level breaks off into the revetment. */
const brinks: readonly Knot[] = [
  [1920, 16], [1900, 15.9], [1890, 15.4], [1870, 15], [1840, 15], [1830, 15.5],
  [1800, 15.9], [1780, 16.6], [1760, 17.4], [1740, 17], [1700, 16.6], [1670, 16.3],
  [1640, 16.6], [1610, 17.2], [1590, 17.5], [1570, 17], [1550, 16.4], [1510, 15.6],
  [1490, 15.5], [1450, 15.6], [1440, 15.9], [1420, 15.4], [1410, 14.7], [1395, 13.6],
]

/** The surveyed step runs on at both ends. The game returns to its smooth bank over `ease` metres. */
export const reach = { from: 1922, to: 1393, ease: 22 } as const
/** Compacted gravel on the riding line, up to where the lap ramps down to the Tonhallenufer. */
const gravel = { from: 1910, to: 1385, ease: 15 } as const

/** Thickness of the wall and its height above the upper walk. */
export const wall = { depth: 0.48, parapet: 0.8 } as const
/** Outer edge of the lane with its shoulder in road.ts, widest ripple included. */
export const laneEdge = 2.35
/** Sett border beside the lower road, up to the brink. */
export const border = 2.1
/** Lower road in the ground model, m above the river: height at the wall and fall towards the water. */
const lower = { foot: 4.62, fall: 0.027 }
/** Bed of the terrain below the lower road. */
export const bed = 0.12

const smooth = (t: number) => {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

function read(knots: readonly Knot[], back: number) {
  let i = 1
  while (i < knots.length - 1 && knots[i][0] > back) i++
  const [a, v] = knots[i - 1],
    [b, w] = knots[i]
  return mix(v, w, clamp((back - a) / (b - a), 0, 1))
}

export const bayAt = (back: number) => bays.find((b) => back > b.to) ?? bays[bays.length - 1]
export const face = (back: number, bay = bayAt(back)) => read(bay.face, back)
export const brink = (back: number) => read(brinks, back)
export const lowerLevel = (back: number, right: number) =>
  lower.foot - lower.fall * Math.max(0, right - face(back))

/** 1 where the full step stands, 0 where the bank of the ground model is kept. */
export const strength = (back: number) =>
  smooth(Math.min(reach.from - back, back - reach.to) / reach.ease)

/** Share of compacted gravel on the lane. */
export const gravelWeight = (back: number) =>
  smooth(Math.min(gravel.from - back, back - gravel.to) / gravel.ease)

/** Lawn strip between lane and footpath. It narrows where the wall comes close. */
export const pathEdge = (back: number) => clamp(face(back) - 4, 2.6, 3.2)

/** Beyond both ends of the wall the footpath swings back to the lane over this length, metres. */
export const outlet = 12
/** Footpath `past` metres beyond the nearer end of the wall, narrowing to a point beside the lane. */
export function outletPath(back: number) {
  const first = bays[0].from,
    last = bays[bays.length - 1].to
  const end = back > (first + last) / 2 ? first : last
  const t = Math.abs(back - end) / outlet
  return {
    left: mix(pathEdge(end), laneEdge + 0.02, smooth(1.6 * t)),
    right: mix(face(end) - wall.depth + 0.04, laneEdge + 0.1, smooth(t)),
  }
}

/** Lower road from the wall to the sett border. Beyond the step it narrows to the mapped asphalt path. */
export function lowerRoad(back: number) {
  const w = strength(back)
  return { left: mix(11, face(back), w), right: mix(13.4, brink(back) - border, w) }
}

/** Width over which the upper walk rises. Past the stairs it widens gradually, so no kerb crosses the path. */
function crossfall(back: number) {
  const bay = bayAt(back),
    before = bays[bays.indexOf(bay) - 1]
  const f = face(back, bay)
  return before ? mix(face(bay.from, before), f, smooth((bay.from - back) / 12)) : f
}
/** Upper walk relative to the riding line. */
export const walkRise = (back: number, right: number) =>
  mix(-0.035, 0.1, smooth((right - laneEdge) / Math.max(1, crossfall(back) - wall.depth - laneEdge)))

/** Local coordinates along this leg. North to south, z rises with every surveyed point. */
export function promenade(route: readonly XYZ[]) {
  if (route.length < 1000) return
  const ends: number[] = [0]
  for (let i = route.length - 1; i > 0 && ends[ends.length - 1] < reach.from + 30; i--) {
    const a = route[(i + 1) % route.length],
      b = route[i]
    ends.push(ends[ends.length - 1] + Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))
  }
  // points[k] lies ends[k] metres before the finish.
  const points = ends.map((_, k) => route[(route.length - k) % route.length])
  const first = ends.findIndex((s) => s > reach.to - 30)
  if (first < 1) return
  const last = points.length - 1
  // Only the two laps through the Rheinpark pass this spot.
  const middle = points[ends.findIndex((s) => s >= 1700)]
  if (!middle || Math.hypot(middle.x + 178, middle.z + 1367) > 6) return
  const z0 = Math.floor(points[last].z),
    z1 = Math.ceil(points[first].z)
  const near = new Uint16Array(z1 - z0 + 1)
  for (let z = z0, k = last; z <= z1; z++) {
    while (k > first && points[k].z < z) k--
    near[z - z0] = k
  }
  /** Station, signed offset and the vector (u, v) from the line, or nothing away from this leg. */
  function locate(x: number, z: number, limit = 24) {
    // The leg runs 25 to 37 degrees off north. Correct the row for the offset.
    const row = near[clamp(Math.round(z) - z0, 0, z1 - z0)]
    const p = points[row]
    if (Math.abs(x - p.x) > 2.2 * limit) return
    let best = Infinity,
      found: { back: number; right: number; y: number; u: number; v: number } | undefined
    for (let k = Math.max(first + 1, row - 8); k <= Math.min(last, row + 8); k++) {
      // From a, further from the finish, to b.
      const a = points[k],
        b = points[k - 1]
      const dx = b.x - a.x,
        dz = b.z - a.z,
        d = Math.hypot(dx, dz)
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (d * d), 0, 1)
      const u = x - a.x - t * dx,
        v = z - a.z - t * dz
      const d2 = u * u + v * v
      if (d2 >= best) continue
      best = d2
      const side = v * dx - u * dz < 0 ? -1 : 1
      found = { back: mix(ends[k], ends[k - 1], t), right: side * Math.sqrt(d2), y: mix(a.y, b.y, t), u, v }
    }
    return found && Math.abs(found.right) <= limit ? found : undefined
  }
  return { points: points.slice(first), locate }
}
