import { Path, bendSteps, clamp, horizontal, mix, offset, type Section, type XYZ } from '../world/path'

export type Geography = Pick<
  typeof import('../long-course'),
  'route' | 'shared' | 'sharedAxis' | 'spans'
>
export type Ground = (x: number, z: number) => number

/** A section is ordered left to right. The first and last points are also
 * the start of the shoulder. The inner points are actual riding lines. */
export type Row = {
  points: XYZ[]
  s: number
  width: number
  dx: number
  dz: number
  grade: number
  urban: number
  divider: number
  /** 1 on a bridge. Bends divide the approach edge, so it passes values between. */
  bridge: number
  median?: XYZ
}

const single = 1.6
/** Twice the gap of the other roads. The dike has 37 km of modelled shoulders to
 * divide as well, and has to stay within its 8 MiB. */
export const LANE_SAG = 0.01
const paired = 2.7
const ramp = (t: number) => clamp(t, 0, 1)
const blend = (a: XYZ, b: XYZ, t: number): XYZ => ({
  x: mix(a.x, b.x, t),
  y: mix(a.y, b.y, t),
  z: mix(a.z, b.z, t),
})

// Distances on the long course. Flush gravel on the dikes, cut stone on
// the Golzheim/Messe promenade, in the harbour and along the historic quay.
function edging(s: number) {
  function zone(from: number, to: number) {
    return ramp(Math.min(s - from, to - s) / 18)
  }
  return Math.max(zone(-900, 2160), zone(13850, 19380), zone(27180, 28660))
}

function along(p: Section, q: XYZ) {
  return (q.x - p.x) * p.dx + (q.z - p.z) * p.dz
}

/** Where an edge of a single lane lies from the riding line, in the frame of its row. */
function beside({ points, dx, dz }: Row, k: 0 | 2) {
  const x = points[k].x - points[1].x,
    z = points[k].z - points[1].z
  return { right: z * dx - x * dz, forward: x * dx + z * dz }
}

/** Divide the edges of a single lane in bends and carry them along the riding line.
 * The median stays on its chord. Both arms of a fork share it. */
function follow(path: Path, rows: Row[]) {
  return rows.flatMap((b, i) => {
    const a = rows[i - 1]
    if (!a) return [b]
    const steps = bendSteps(
      { dx: a.dx, dz: a.dz, distance: a.s },
      { dx: b.dx, dz: b.dz, distance: b.s },
      LANE_SAG,
    )
    return Array.from({ length: steps }, (_, n): Row => {
      const u = (n + 1) / steps
      if (u === 1) return b
      const s = mix(a.s, b.s, u)
      const p = path.ride(s)
      // The shared corners of a fork lie up to a metre ahead or behind, not square to the lane.
      const edge = (k: 0 | 2) => {
        const from = beside(a, k),
          to = beside(b, k)
        return {
          ...offset(p, mix(from.right, to.right, u), 0, mix(from.forward, to.forward, u)),
          y: mix(a.points[k].y, b.points[k].y, u),
        }
      }
      return {
        points: [edge(0), p, edge(2)],
        s,
        dx: p.dx,
        dz: p.dz,
        width: mix(a.width, b.width, u),
        grade: path.grade(s) / 100,
        urban: edging(s),
        divider: 0,
        bridge: mix(a.bridge, b.bridge, u),
        median: a.median && b.median && blend(a.median, b.median, u),
      }
    })
  })
}

/** Merge two samplings into a single sweep. Map the homebound knots to
 * fractional outbound indices using the planes of the cross sections.
 * Splitting BOTH polylines preserves their original heights and corners. */
function common(geo: Geography, path: Path, north: number, south: number) {
  const end = geo.sharedAxis.length - 1
  const outbound = Array.from({ length: end + 1 }, (_, i) => path.at(path.distances[i]))
  const homebound = (k: number) => path.distances[south - k]
  const inbound = geo.route.slice(north, south + 1).reverse()
  const at = [0]
  let i = 0
  for (const p of inbound.slice(1, -1)) {
    while (i + 1 < end && along(outbound[i + 1], p) > 0) i++
    const a = along(outbound[i], p)
    const u = a / (a - along(outbound[i + 1], p))
    // Coalesce slivers below 2 mm before converting to float32.
    at.push(i + (u < 0.0005 ? 0 : u > 0.9995 ? 1 : u))
  }
  at.push(end)

  const rows: Row[] = []
  function section(t: number) {
    const k = Math.min(end - 1, Math.floor(t)),
      f = t - k
    const a = outbound[k],
      b = outbound[k + 1]
    return {
      k,
      f,
      distance: mix(a.distance, b.distance, f),
      dx: mix(a.dx, b.dx, f),
      dz: mix(a.dz, b.dz, f),
    }
  }
  let j = 0
  const knots = [...new Set([...outbound.keys(), ...at])].sort((a, b) => a - b)
  const all = knots.flatMap((t, i) => {
    if (!i) return [t]
    const from = knots[i - 1]
    const steps = bendSteps(section(from), section(t), LANE_SAG)
    return Array.from({ length: steps }, (_, n) => (n + 1 === steps ? t : mix(from, t, (n + 1) / steps)))
  })
  for (const t of all) {
    while (at[j + 1] < t) j++
    const { k, f, dx, dz, distance: s } = section(t)
    const right = path.ride(s)
    const left = path.ride(mix(homebound(j), homebound(j + 1), (t - at[j]) / (at[j + 1] - at[j])))
    // The axis keeps its distance from the outbound lane between two stations as well.
    const axis = blend(geo.sharedAxis[k], geo.sharedAxis[k + 1], f)
    const chord = path.position(s)
    axis.x += right.x - chord.x
    axis.z += right.z - chord.z
    const frame = { ...axis, dx, dz, distance: s }
    // The lines already fan out in the last metres before each fork.
    // Balance the remaining margin around the two riders without widening
    // the 5.4 m cross section or moving either wheel path.
    const taper = ramp(1 - Math.min(s, geo.shared[0].to - s) / 16)
    const centre = blend(left, right, 0.5)
    const shift = taper * ((centre.z - axis.z) * dx - (centre.x - axis.x) * dz)
    const outerLeft = offset(frame, shift - paired)
    outerLeft.y = left.y
    rows.push({
      points: [outerLeft, left, blend(axis, centre, taper), right, offset(frame, shift + paired)],
      s,
      dx,
      dz,
      width: paired,
      grade: path.grade(s) / 100,
      urban: edging(s),
      divider: ramp((geo.shared[0].to - s - 5) / 12),
      bridge: 0,
    })
  }
  return rows
}

/** Continue the common pavement into the closing bend until both 3.2 m
 * strips fit side by side. Give the point of each fork one shared vertex. */
export function profiles(geo: Geography) {
  const path = new Path(geo.route)
  const north = path.distances.indexOf(geo.shared[1].from)
  const south = path.distances.indexOf(geo.shared[1].to)
  const rows = common(geo, path, north, south)
  const n = geo.route.length
  // Both lanes k stations before the timing line, also between two stations.
  const pair = (k: number) => {
    const i = Math.floor(k),
      j = Math.ceil(k)
    return {
      a: path.ride(mix(path.distances[n - i], path.distances[n - j], k - i) - path.length),
      b: path.ride(mix(path.distances[south + i], path.distances[south + j], k - i)),
    }
  }
  const apart = ({ a, b }: ReturnType<typeof pair>) =>
    ((b.x - a.x) * (a.dz - b.dz) - (b.z - a.z) * (a.dx - b.dx)) / 2
  function close(k: number) {
    const both = pair(k),
      gap = apart(both)
    const { a, b } = both,
      s = a.distance
    const width = mix(paired, 2 * single, ramp(-s / 20) ** 1.5)
    const margin = width - gap / 2
    rows.unshift({
      points: [offset(b, margin), b, blend(a, b, 0.5), a, offset(a, margin)],
      s,
      dx: a.dx,
      dz: a.dz,
      width,
      grade: path.grade(s) / 100,
      urban: edging(s),
      divider: ramp(1 + s / 10),
      bridge: 0,
    })
  }
  let extra = 0
  for (let k = 1; k < n - south; k++) {
    const last = pair(k - 1),
      next = pair(k)
    if (apart(next) >= 2 * single) break
    const steps = Math.max(bendSteps(next.a, last.a, LANE_SAG), bendSteps(last.b, next.b, LANE_SAG))
    for (let i = 1; i <= steps; i++) close(k - 1 + i / steps)
    extra = k
  }

  function loop(first: number, last: number, fork: Row, turn: boolean) {
    const result: Row[] = []
    const station = (i: number) => path.distances[i] - (turn ? path.length : 0)
    for (let i = first; i <= last; i++) {
      const s = station(i)
      const p = path.at(s)
      const right = offset(p, single)
      const left = offset(p, -single)
      const span = geo.spans.find(({ from, to }) => from <= s && s <= to)
      const row: Row = {
        points: [left, p, right],
        s,
        width: single,
        dx: p.dx,
        dz: p.dz,
        grade: path.grade(s) / 100,
        urban: edging(s),
        divider: 0,
        bridge: +!!span,
      }
      const k = Math.min(i - first, last - i)
      const entering = i - first < last - i
      const forward = turn ? !entering : entering
      if (!k) {
        row.points = forward ? fork.points.slice(2) : fork.points.slice(0, 3).reverse()
        row.dx = forward ? fork.dx : -fork.dx
        row.dz = forward ? fork.dz : -fork.dz
        row.urban = fork.urban
      } else if (k < 5) {
        const margin = forward
          ? horizontal(fork.points[3], fork.points[4])
          : horizontal(fork.points[1], fork.points[0])
        row.points[2] = offset(p, mix(margin, single, k / 5))
      }
      result.push(row)
    }
    // A continuous gravel wedge between the diverging arms until both
    // shoulders fit. The median descends into the surrounding terrain.
    for (let k = 0; k < result.length / 2; k++) {
      const a = result[k],
        b = result[result.length - 1 - k]
      const x = a.points[0],
        y = b.points[0]
      const halfGap = ((y.x - x.x) * (a.dz - b.dz) - (y.z - x.z) * (a.dx - b.dx)) / 4
      if (halfGap > 0.85) break
      const centre = blend(x, y, 0.5)
      centre.y -= Math.min(0.042, 0.42 * halfGap) + 0.21 * ramp((halfGap - 0.4) / 0.2)
      a.median = b.median = centre
    }
    return follow(path, result)
  }

  return [
    rows,
    loop(geo.sharedAxis.length - 1, north, rows[rows.length - 1], false),
    loop(south + extra, n - extra, rows[0], true),
  ]
}
