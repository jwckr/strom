import type { Circuit } from '../world/course'
import { bankAngle, bendAt } from '../world/cornering'
import { clamp, horizontal, offset, wrap, type Section, type XYZ } from '../world/path'

export type Style = 'market' | 'commuter' | 'courier' | 'gravel' | 'road'
export type Ground = (x: number, z: number) => number
type Meeting = [start: number, style: Style | 'pair', speed: number]

// Start of a clear approach, in route metres. Leave the bridge decks, ramps,
// tight bends, stadium forecourt and the fork below the A44 to the player.
// Couriers take over two regular slots per lap, only on paved city sections.
function schedule(course: Circuit): Meeting[] {
  if (course.id === 'seentour')
    return [
      [0, 'road', 6.4],
      [570, 'market', 4.1],
      [1140, 'courier', 5.3],
      [1870, 'commuter', 5.6],
      [2630, 'road', 7.8],
      [3400, 'pair', 8.2],
      [4210, 'commuter', 6.1],
      [4990, 'road', 7.2],
      [5720, 'gravel', 6.8],
      [6560, 'gravel', 5.8],
      [7380, 'pair', 7.4],
      [8130, 'gravel', 6.6],
      [8830, 'commuter', 5.8],
      [9550, 'gravel', 5.5],
      [10250, 'market', 4.3],
      [11150, 'road', 7.3],
      [11920, 'pair', 7.6],
      [12690, 'road', 7.1],
      [13460, 'market', 4.6],
      [14220, 'commuter', 5.2],
      [15010, 'gravel', 7.3],
      [16100, 'pair', 8.2],
      [16850, 'commuter', 5.5],
      [17640, 'gravel', 6.5],
      [18490, 'road', 7.5],
      [19300, 'pair', 7.8],
      [20260, 'gravel', 6.5],
      [21010, 'commuter', 5.3],
      [21380, 'market', 4.5],
      [22560, 'gravel', 6.2],
      [23620, 'commuter', 5],
      [24470, 'road', 7.2],
      [25390, 'courier', 5.1],
    ]
  if (course.id === 'haxterberg')
    return [
      [0, 'road', 6.4],
      [470, 'market', 4.1],
      [1030, 'courier', 5.3],
      [1740, 'commuter', 5.6],
      [2510, 'road', 8.5],
      [3430, 'pair', 8.2],
      [4160, 'road', 9.5],
      [4850, 'gravel', 6.7],
      [5560, 'road', 7.3],
      [6170, 'road', 5.2],
      [7190, 'pair', 8.4],
      [7830, 'gravel', 6.6],
      [8470, 'commuter', 5.8],
      [9430, 'road', 6.8],
      [10140, 'gravel', 6.6],
      [10820, 'road', 7.3],
      [11760, 'pair', 7.6],
      [12620, 'gravel', 6.5],
      [13330, 'road', 7.1],
      [14120, 'market', 4.6],
      [14920, 'commuter', 5.2],
      [15640, 'gravel', 7.3],
      [16340, 'pair', 8.2],
      [17280, 'commuter', 5.5],
      [18060, 'market', 4.6],
      [18780, 'road', 7.5],
      [19510, 'pair', 7.8],
      [20360, 'gravel', 6.5],
      [21050, 'commuter', 5.3],
      [21790, 'road', 7],
      [22540, 'courier', 5.1],
      [23280, 'commuter', 5],
      [24050, 'market', 4.2],
    ]
  if (course.id === 'grafenberg')
    return [
      [0, 'commuter', 5.2],
      [810, 'market', 4.3],
      [1990, 'courier', 5.3], // Graf-Recke-Straße
      [2830, 'pair', 7.3],
      [3520, 'market', 4.6],
      [4040, 'commuter', 5.1],
      [4670, 'road', 7.4],
      [5260, 'pair', 8.6],
      [5860, 'road', 8],
      [6400, 'gravel', 6.8],
      [7060, 'road', 6.4],
      [7620, 'commuter', 5.3],
      [8160, 'market', 4.4],
      [8880, 'courier', 5.1], // Benderstraße
      [10220, 'commuter', 5.3],
      [10790, 'road', 8.1],
      [11400, 'pair', 8.5],
      [11960, 'road', 7.7],
      [12520, 'road', 7.5],
      [13130, 'commuter', 5.4],
      [13740, 'gravel', 6.7],
      [14280, 'road', 7.6],
      [14860, 'commuter', 5.4],
      [15400, 'gravel', 6.6],
      [16060, 'pair', 7.6],
      [16620, 'gravel', 6.3],
      [17200, 'road', 6.2],
      [18030, 'gravel', 5.2],
      [18980, 'gravel', 6.4],
      [19490, 'commuter', 5.8],
      [19990, 'road', 7.4],
      [20700, 'pair', 7.1],
      [21450, 'market', 4.5],
    ]
  if (course.id === 'havel')
    return [
      [0, 'commuter', 5.3],
      [525, 'road', 7.4],
      [1130, 'pair', 8.4],
      [1810, 'commuter', 6.2],
      [2390, 'gravel', 7.2],
      [3160, 'road', 8.1],
      [3750, 'pair', 8.6],
      [4330, 'market', 4.7],
      [4930, 'commuter', 6],
      [5520, 'road', 8],
      [6120, 'gravel', 6.3],
      // East bank, the approach to Willi and the descent. Leave the openings
      // in the forest and the view of the tower clear for the rider.
      [6850, 'pair', 7.9],
      [7610, 'road', 8.4],
      [8310, 'gravel', 6.9],
      [9020, 'road', 7.7],
      [9830, 'commuter', 5.2],
      [10520, 'pair', 10.4],
      [11545, 'road', 6.8],
      [12420, 'gravel', 6.1],
      [13040, 'commuter', 5.4],
      [13845, 'road', 7.5],
      [14440, 'pair', 8.2],
      [15140, 'gravel', 6.9],
      [15815, 'road', 7.7],
      [16470, 'market', 4.7],
      [17200, 'courier', 5.4], // Heerstraße
      [17930, 'road', 6.8],
      [18580, 'market', 4.7],
      [19440, 'commuter', 5.5],
      [20110, 'market', 4],
      [20950, 'courier', 5.4], // Eichkampstraße
      [21610, 'gravel', 6.4],
    ]
  if (course.id === 'long')
    return [
      [0, 'commuter', 5.7],
      [410, 'market', 4.1],
      [1040, 'gravel', 6.4],
      [1460, 'courier', 5.1], // Messe
      [2050, 'pair', 8.3],
      [2670, 'market', 4.6],
      [3250, 'road', 7.6],
      [3950, 'gravel', 7.1],
      // Meerbusch, Nierst and the docks
      [7060, 'commuter', 5.9],
      [7580, 'gravel', 6.8],
      [8560, 'market', 4.5],
      [9370, 'pair', 7.9],
      [10010, 'commuter', 5.1],
      [10850, 'road', 7.2],
      [11660, 'gravel', 6.5],
      [12460, 'market', 4.2],
      [13200, 'road', 8.2],
      [13850, 'commuter', 5.8],
      [14600, 'gravel', 6.2],
      [15200, 'commuter', 5],
      [16050, 'road', 7.2],
      [16970, 'commuter', 5.4],
      // Serm, Wittlaer and Kaiserswerth
      [19230, 'gravel', 7.4],
      [19860, 'market', 4.7],
      [20620, 'road', 7.8],
      [21460, 'commuter', 5.2],
      [22260, 'pair', 8.1],
      [23110, 'market', 4.3],
      [23920, 'gravel', 6.3],
      [24440, 'commuter', 5.8],
      [25210, 'road', 7.5],
      [26100, 'gravel', 6.6],
      [26800, 'commuter', 5],
      [27400, 'market', 4.4],
      [27850, 'courier', 6], // Kaiserswerth
      [28350, 'market', 4.1],
      [29260, 'commuter', 5.5],
      [30100, 'pair', 7.9],
      [30950, 'gravel', 6.9],
      // Southbound on the common pavement
      [31660, 'road', 7.3],
      [32340, 'commuter', 5.4],
      [33080, 'market', 4.7],
      [33760, 'gravel', 6.1],
      [34560, 'road', 7.4],
      [35170, 'market', 4.3],
      [35720, 'commuter', 5.2],
    ]
  const west: Meeting[] =
    course.id === 'north'
      ? [
          [4900, 'gravel', 7.2],
          [5520, 'market', 4.5],
          [6140, 'pair', 7.9],
          [6660, 'commuter', 5.4],
          [7350, 'road', 7.6],
          [8200, 'market', 4.1],
          [9040, 'gravel', 6.6],
        ]
      : [
          [4680, 'market', 4.3],
          [5350, 'road', 7.7],
        ]
  const end = course.length
  return [
    [0, course.id === 'city' ? 'market' : 'commuter', 4.6],
    [395, 'gravel', 6.6],
    [815, 'courier', 5.2], // Rheinuferpromenade
    [1150, 'market', 4.2],
    [1670, 'road', 7.3],
    [3670, 'commuter', 5.5],
    [4120, 'pair', 7.8],
    ...west,
    [end - 2110, 'gravel', 6.8],
    [end - 1560, 'market', 4.4],
    [end - 1050, 'courier', 5], // Tonhallenufer
    [end - 660, 'road', 7],
    [end - 310, 'market', 4.2],
  ]
}

export type Cyclist = XYZ & {
  style: Style
  station: number
  /** Signed longitudinal distance on the adjacent lane of the same path. */
  adjacentGap?: number
  yaw: number
  pitch: number
  roll: number
  travel: number
  seed: number
  greeting: number
}

// The renderer supplies the player's exact x/z. Track locally across crossings.
// Only a seek (or the first frame) needs the full polyline search.
function locate(course: Circuit) {
  let last: Section | undefined
  return (x: number, z: number) => {
    if (last) {
      const along = (x - last.x) * last.dx + (z - last.z) * last.dz
      const next = course.at(wrap(last.distance + along, course.length))
      if ((x - next.x) ** 2 + (z - next.z) ** 2 < 0.04) {
        last = next
        return next.distance
      }
    }
    const here = course.project({ x, z })
    last = here.separation < 0.5 ? course.at(here.distance) : undefined
    return last?.distance ?? -1
  }
}

/** On the two-way dike project onto the OTHER pass, including its own
 * vertical profile. Arc lengths differ slightly even on parallel bends. */
function lane(course: Circuit, station: number, stagger: number) {
  const geo = course.geography
  const p = course.at(station)
  if ('shared' in geo) {
    const i = station < 0 ? 0 : geo.shared.findIndex((r) => r.from <= station && station <= r.to)
    if (i >= 0) {
      const a = geo.shared[i],
        b = geo.shared[1 - i]
      const guess = b.to - ((station - a.from) * (b.to - b.from)) / (a.to - a.from)
      const q = course.at(guess)
      const s = guess + (p.x - q.x) * q.dx + (p.z - q.z) * q.dz
      const line = course.at(s)
      // The side camera sits 2.8 m left, exactly over the opposite riding
      // line. Use its outer half, with ~0.68 m remaining to the edge.
      return { line, sign: 1, point: offset(line, 0.62 + stagger) }
    }
  }
  const avenue =
    'sections' in geo &&
    geo.sections.some((r) => r.kind === 'chaussee' && station > r.from && station < r.to)
  let left = avenue ? 3.47 : course.id === 'long' ? 1.12 : 1.36
  // The first meeting straddles the bend at Maspernplatz. Keep an
  // extra six centimetres clear while the two riders lean into it.
  if (course.id === 'haxterberg') left = station < 150 ? 1.51 : 1.45
  // Keep handlebars apart on the bend into Brehmstraße by the start arch.
  if (course.id === 'grafenberg') left = 1.46
  if (course.id === 'seentour') left = 1.52
  return { line: p, sign: -1, point: offset(p, -left - stagger) }
}

export function createTraffic(course: Circuit, ground: Ground) {
  const locatePlayer = locate(course)
  const meetings = schedule(course).filter(([start]) => {
    // Reject the entire approach if a changed course or terrain obstructs it.
    for (let d = 0; d <= 136; d += 4) {
      const s = start + d
      if (course.viaduct(s)) return false
      const { point: p } = lane(course, s, 0)
      if (ground(p.x, p.z) > p.y + 0.025) return false
    }
    return true
  })
  let active: Meeting | undefined
  let started = 0
  const riders: Cyclist[] = []

  return (x: number, z: number, time: number, distanceM?: number) => {
    riders.length = 0
    const here = distanceM === undefined ? locatePlayer(x, z) : wrap(distanceM, course.length)
    if (active && (here < active[0] - 0.25 || here > active[0] + 156 || time < started))
      active = undefined
    if (!active) {
      active = meetings.find(([start]) => here >= start && here <= start + 38)
      started = time
    }
    if (!active) return riders
    const [start, kind, speed] = active
    const travel = (time - started) * speed
    const lead = start + (start === 0 ? 98 : 126) - travel
    for (let i = 0; i < (kind === 'pair' ? 2 : 1); i++) {
      const station = lead + i * 5.7
      if (station < here - 16) continue
      const style = kind === 'pair' ? (i ? 'gravel' : 'road') : kind
      const seed = start * 0.41 + i * 2.7
      // PB 1 already uses the outer edge of the oncoming lane.
      const outward = course.id === 'seentour' ? 0 : 0.056
      const stagger =
        (kind === 'pair' ? (i ? -0.066 : outward) : 0) + 0.018 * Math.sin(seed + travel * 0.22)
      const { line, point, sign } = lane(course, station, stagger)
      const s = line.distance
      const a = course.position(s - 0.53),
        b = course.position(s + 0.53)
      const curvature = sign * bendAt(course, s)
      // The leader briefly lifts a hand while there is still room to pass.
      const gap = station - here
      const t = kind === 'pair' && !i ? clamp(Math.min(17 - gap, gap + 2) / 8, 0, 1) : 0
      riders.push({
        greeting: t * t * (3 - 2 * t),
        ...point,
        style,
        seed,
        station,
        adjacentGap: sign === -1 && horizontal(point, line) < 3.15 ? gap : undefined,
        travel,
        yaw: Math.atan2(-sign * line.dx, -sign * line.dz),
        pitch: sign * Math.atan2(b.y - a.y, horizontal(a, b)),
        roll: bankAngle(curvature, speed, 0.085),
      })
    }
    return riders
  }
}
