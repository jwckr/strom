import { surfaceAt as hillSurface } from '../grafenberg-course'
import { overpasses as lakeBridges } from '../paderborn/lake-crossings.json' with { type: 'json' }
import { surfaceAt as lakeSurface } from '../paderborn-course/seentour'
import { bogies, citybound, cruise as tramCruise, tramClock } from '../grafenberg/tramMotion'
import { overpasses } from '../paderborn-course'
import { car, carAt, track, tramAt, tramSpeed } from '../bridges/tramMotion'
import { createService, cruise } from '../havelverkehr/line218'
import { lanes } from '../havelwind/layout'
import { passage } from '../havelwind/navigation'
import { sections as havelSections, underpasses as cuts } from '../havel-course'
import { lateral, length as freeway, median, outside, station } from '../avus/alignment'
import { fairway, ferryCycle, ferryDwell } from '../riverlife/navigation'
import type { Circuit } from '../world/course'
import { Path, clamp, offset, wrap, type Section, type XYZ } from '../world/path'

function fade(x: number) {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}

function pan(p: Section, source: Pick<XYZ, 'x' | 'z'>, depth: number) {
  const dx = source.x - p.x
  const dz = source.z - p.z
  return (p.dx * dz - p.dz * dx) / Math.hypot(dx, dz, depth)
}

function nearest(lines: Path[], rider: Section) {
  let gap = Infinity
  let station = 0
  let line = lines[0]
  for (const candidate of lines) {
    const { distance, separation } = candidate.project(rider)
    if (separation >= gap) continue
    line = candidate
    gap = separation
    station = distance
  }
  return { gap, station, point: line.position(station) }
}

/** The Oberkasseler Brücke uses distance in plan for its timetable. Keep
 * the elevations of the deck for attenuation under the approach spans. */
function tramSound(axis: Path) {
  const plan = new Path(
    axis.points.map(({ x, z }) => ({ x, y: 0, z })),
    false,
  )
  const span = plan.length
  return (p: Section, mps: number, seconds: number) => {
    const trip = tramAt(span, seconds)
    let power = 0,
      stereo = 0,
      pitch = 0
    for (let i = 0; i < trip.cars; i++) {
      const vehicle = carAt(span, trip, i)
      if (!vehicle) continue
      // The bogies remain audible in sequence when passing overhead.
      for (const bogie of [-car.pivot, 0, car.pivot]) {
        const station = vehicle.station + bogie * vehicle.scale
        const tangent = plan.at(station)
        const source = offset(tangent, trip.direction * track)
        const dx = source.x - p.x,
          dz = source.z - p.z
        const height = axis.position((station / span) * axis.length).y + 0.4 - (p.y + 1.5)
        const range = Math.hypot(dx, dz, height, 4)
        if (range >= 150) continue
        const level = (vehicle.scale * fade((150 - range) / 95)) / (1 + (range / 30) ** 2)
        const listener = (mps * (p.dx * dx + p.dz * dz)) / range
        const train = (trip.direction * tramSpeed * (tangent.dx * dx + tangent.dz * dz)) / range
        power += level * level
        stereo += level * level * pan(p, source, 15)
        pitch += (level * level * (343 + listener)) / (343 + train)
      }
    }
    if (!power) return
    return { level: Math.sqrt(power / 6), side: stereo / power, rate: pitch / power }
  }
}

// Four bogies on the citybound track. Both sides of the street are at
// street level, so no terrain grid or bridge deck is needed for the sound.
function streetTram(
  track: Path,
  trip: ReturnType<ReturnType<typeof tramClock>>,
  p: Section,
  mps: number,
) {
  if (!trip.observed || !trip.speed) return
  let power = 0,
    stereo = 0,
    pitch = 0
  for (const x of bogies) {
    const source = track.at(trip.station + x)
    const dx = source.x - p.x,
      dz = source.z - p.z
    const range = Math.hypot(dx, dz, 4)
    if (range >= 150) continue
    const level = fade((150 - range) / 95) / (1 + (range / 30) ** 2)
    const listener = (mps * (p.dx * dx + p.dz * dz)) / range
    const train = (trip.speed * (source.dx * dx + source.dz * dz)) / range
    power += level * level
    stereo += level * level * pan(p, source, 8)
    pitch += (level * level * (343 + listener)) / (343 + train)
  }
  if (!power) return
  const speed = trip.speed / tramCruise
  return {
    level: speed * Math.sqrt(power / 6),
    side: stereo / power,
    rate: ((0.6 + 0.4 * speed) * pitch) / power,
  }
}

// Tank field, loading cranes and mills from krefeld/{industry,terminal,mills}.
// The gantries and the mills are on opposite sides of the swing bridge.
const yards = [
  { x: -5422, z: -11461 },
  { x: -6442, z: -12047 },
  { x: -7115, z: -12280 },
  { x: -7379, z: -12827 },
  { x: -7566, z: -12556 },
  { x: -7825, z: -13012 },
]

/** Same fairways, headways and ferry windows as riverlife. Workout time
 * remains available in 2D and after recovery, unlike the renderer's clock. */
function shipping(course: Circuit, upstream: boolean) {
  const lane = fairway(course.geography, upstream)
  const long = course.id === 'long'
  const nominal = upstream ? 3.45 : -5.36
  const count = long ? Math.round(lane.length / (Math.abs(nominal) * ferryCycle)) : 6
  const spacing = lane.length / count
  const speed = long ? (Math.sign(nominal) * spacing) / ferryCycle : nominal
  const passage = ferryDwell / 2 + (upstream ? 0 : ferryCycle / 2)
  const offset = long ? -speed * passage : upstream ? 485 : 113

  return (p: Section, mps: number, seconds: number) => {
    const phase = wrap(lane.start + offset + seconds * speed, spacing)
    let level = 0,
      side = 0,
      rate = 1
    for (let i = 0; i < count; i++) {
      const boat = lane.pose(phase + i * spacing, 90)
      const dx = boat.x - p.x,
        dz = boat.z - p.z
      const range = Math.hypot(dx, dz, p.y + 8)
      if (range >= 245) continue
      const gain = fade(1 - range / 245)
      if (gain <= level) continue
      const listener = (mps * (p.dx * dx + p.dz * dz)) / range
      const source = (Math.abs(speed) * (Math.sin(boat.yaw) * dx + Math.cos(boat.yaw) * dz)) / range
      rate = (343 + listener) / (343 + source)
      side = pan(p, boat, 32)
      level = gain
    }
    return { level, side, rate }
  }
}

/** Engine behind the rear axle, compressed air at the front folding door.
 * Both remain on the far side of the road, including while pulling away. */
function coachSound(trip: ReturnType<ReturnType<typeof createService>>, mps: number) {
  if (!trip) return
  const { gap, lateral, speed, open, elapsed } = trip
  const along = gap + 3.1
  const range = Math.hypot(lateral, along)
  if (range >= 92) return
  const motion = along / range
  const doppler = (343 + mps * motion) / (343 - speed * motion)
  const moving = speed / cruise
  const level = fade((92 - range) / 55) / (1 + (range / 15) ** 2)
  const valve = open * (1 - open) * 4
  const doorGap = gap + trip.frontDoor - trip.station
  return {
    level: level * (0.59 + 0.24 * moving + (elapsed > 0 ? 0.16 : 0) * Math.sin(moving * Math.PI)),
    side: lateral / Math.hypot(8, lateral, along * 0.49),
    rate: doppler * (1 + 0.66 * moving),
    hiss: valve / (1 + (Math.hypot(lateral, doorGap) / 11) ** 2),
  }
}

/** The little ferry and excursion boats use the same positions and clock
 * as the scene. The rowing and sailing boats have no engine sound. */
function havelSound(course: Circuit, banks: Path[]) {
  const line218 = createService(course.length)
  const vessels = lanes.filter(([kind]) => kind === 'salon' || kind === 'ferry').map(passage)
  const forest = havelSections.find((s) => s.kind === 'krone')!
  const road = havelSections.find((s) => s.kind === 'chaussee')!
  return (distance: number, mps: number, seconds: number) => {
    const d = wrap(distance, course.length)
    const p = course.at(d)
    const zone = (from: number, to: number, edge = 54) => fade(1 + Math.min(d - from, to - d) / edge)
    const shore = nearest(banks, p)
    // Let the ridge muffle vessels and lapping waves on the high road.
    const attenuation = 1 - 0.91 * fade((p.y - 6) / 21)
    const water = fade((173 - shore.gap) / 160) * attenuation
    const bank = pan(p, shore.point, 7)
    const ship = { level: 0, side: 0, rate: 1 }
    for (const boat of vessels) {
      const pos = boat.at(seconds)
      const dx = pos.x - p.x,
        dz = pos.z - p.z,
        range = Math.hypot(dx, dz, p.y + 4)
      if (range > 290) continue
      const next = boat.at(seconds + 0.35)
      const radial = ((next.x - pos.x) * dx + (next.z - pos.z) * dz) / (0.35 * range)
      const approaching = (mps * (p.dx * dx + p.dz * dz)) / range
      const level = (boat.kind === 'ferry' ? 0.39 : 0.67) * attenuation * fade(1 - range / 290)
      if (level <= ship.level) continue
      ship.level = level
      ship.side = pan(p, pos, 16)
      ship.rate = (343 + approaching) / (343 + radial)
    }
    const under = Math.max(...cuts.map(({ from, to }) => zone(from, to, 15)))
    const span = course.geography.spans.find((s) => d >= s.from && d <= s.to)
    const deck = span ? zone(span.from + 5, span.to - 5, 6) : 0
    const dike = zone(forest.from + 80, road.to - 80, 175)
    const avenue = zone(road.from + 12, road.to - 15, 110)
    // The Krone runs parallel to the AVUS. Account for the wooded strip
    // between them, including the actual bend away at Hüttenweg.
    const u = clamp(station(p.x, p.z), 0, freeway)
    const strip = lateral(p.x, p.z) - median(u) - outside(u)
    const motorway = zone(forest.from, forest.to, 70) * fade((64 - strip) / 57)
    const traffic = Math.max(
      0.31 * (1 - dike),
      0.24 * motorway,
      0.14 * avenue,
      0.65 * under,
      0.33 * deck,
      0.43 * zone(17100, 19220, 175),
      0.44 * zone(19600, 20400, 118),
    )
    return {
      water,
      bank,
      ship,
      coach: coachSound(line218(d, seconds), mps),
      tram: undefined,
      under,
      deck,
      dike,
      traffic,
      bridge: !!span,
      joint: span && deck > 0.98 ? Math.floor((d - span.from) / 28) : null,
      roadSide: -0.62 + 0.9 * zone(19620, 20700, 120),
      cafe: Math.max(0.26 * zone(11186, 11347, 84), 0.21 * zone(13500, 13660, 56)),
      port: 0,
      yardSide: 0,
      paving: Math.max(0.12 * avenue, 0.17 * zone(19230, 19275, 16)),
    }
  }
}

export function mapSound(course: Circuit, departure?: ReturnType<typeof tramClock>) {
  const { eastBank, westBank, basins, bridges } = course.geography
  const ponds = basins.map((b) => new Path(b))
  if (course.id === 'grafenberg') {
    const track = new Path(citybound(), false)
    const clock = departure ?? tramClock(course.length)
    // The Düssel, Pillebach and park ponds have their own shores. On the ridge
    // use woodland ambience, with tyre noise matched to the actual road mesh.
    return (distance: number, mps: number, seconds: number) => {
      const d = wrap(distance, course.length)
      const zone = (a: number, b: number, edge = 85) => fade(1 + Math.min(d - a, b - d) / edge)
      const p = course.at(d)
      const bank = nearest(ponds, p)
      const nature = Math.max(zone(1280, 1800), zone(5080, 7800), zone(15180, 20300))
      const bridge = course.viaduct(d)
      const surface = hillSurface(d)
      return {
        water: fade(1 - bank.gap / 42) * 0.35,
        bank: pan(p, bank.point, 7),
        cafe: 0.46 * zone(9200, 9490),
        dike: nature,
        traffic: 0.25 * (1 - nature) + 0.15 * zone(10710, 13400),
        paving: surface === 'paving' ? 0.65 : surface === 'gravel' ? 0.28 : 0,
        port: 0,
        yardSide: 0,
        roadSide: -0.5,
        bridge,
        under: 0,
        deck: bridge ? 1 : 0,
        joint: null,
        ship: { level: 0, rate: 1, side: 0 },
        tram: streetTram(track, clock(distance, seconds), p, mps),
        coach: undefined,
      }
    }
  }
  const banks = [
    ...[eastBank, westBank].filter((b) => b.length > 1).map((b) => new Path(b, false)),
    ...ponds,
  ]
  if (course.region === 'paderborn') {
    const lakes = course.id === 'seentour'
    // Church square, open fields and the wooded valley, without Rhine shipping.
    return (distance: number) => {
      const d = wrap(distance, course.length)
      const zone = (a: number, b: number, edge = 80) => fade(1 + Math.min(d - a, b - d) / edge)
      const p = course.at(d)
      const bank = nearest(banks, p)
      const fields = lakes
        ? Math.max(zone(2550, 9650), zone(11030, 12330), zone(14500, 20900), zone(22090, 24950))
        : Math.max(zone(3390, 8050), zone(9200, 13500), zone(15300, 17500))
      const under = lakes
        ? Math.max(...lakeBridges.map(({ at, width }) => zone(at - width / 2, at + width / 2, 9)))
        : Math.max(...overpasses.map(({ at }) => zone(at - 18, at + 18, 12)))
      const bridge = course.viaduct(d)
      return {
        water: fade(1 - bank.gap / 70) * 0.42,
        bank: pan(p, bank.point, 7),
        cafe: lakes
          ? Math.max(zone(2810, 3010), zone(21550, 21900)) * 0.32
          : Math.max(zone(450, 820), zone(8520, 8850), zone(14400, 14600)) * 0.42,
        dike: fields,
        traffic: Math.max(0.23 * (1 - fields), 0.58 * under),
        paving: lakes
          ? lakeSurface(d) === 'paving'
            ? 0.7
            : 0
          : Math.max(zone(195, 780), zone(8550, 8840), zone(23150, 23400)) * 0.7,
        port: 0,
        yardSide: 0,
        roadSide: -0.5,
        bridge,
        under,
        deck: bridge ? 1 : 0,
        joint: null,
        ship: { level: 0, rate: 1, side: 0 },
        tram: undefined,
        coach: undefined,
      }
    }
  }
  if (course.id === 'havel') return havelSound(course, banks)
  const axes = bridges.map((b) => new Path(b.points, false))
  const trackIndex = bridges.findIndex((b) => b.pylons.length === 1)
  const tram = trackIndex >= 0 ? tramSound(axes[trackIndex]) : undefined
  const upstream = shipping(course, true)
  const downstream = shipping(course, false)
  const long = course.id === 'long'
  const length = course.length

  return (distance: number, mps: number, seconds: number) => {
    const d = wrap(distance, length)
    const p = course.at(d)
    const shore = nearest(banks, p)
    const road = nearest(axes, p)
    const bridge = course.viaduct(d)
    const under = road.point.y - p.y > 4 ? fade((33 - road.gap) / 21) : 0
    const deck = bridge && road.point.y - p.y < 4 ? fade((45 - road.gap) / 25) : 0
    const water = fade(1 - shore.gap / 165) * (bridge ? 0.18 : 1)
    // Signed metres keep the quay and the common dike continuous across lap zero.
    const zone = (from: number, to: number, edge = 50) => {
      const s = from < 0 && d > length / 2 ? d - length : d
      return fade(1 + Math.min(s - from, to - s) / edge)
    }
    // Four-metre terrace bays 12–48 and 58–85, with an opening at the Pegeluhr.
    const cafe = long
      ? 0.44 * zone(27815, 28290, 90)
      : Math.max(0.61 * zone(-35, 38), zone(48, 192, 34), zone(232, 340, 34))
    let port = long ? 0 : 0.46 * zone(1470, 1740, 140)
    let yardSide = -0.5
    if (long) {
      let sum = 0,
        moment = 0
      for (const yard of yards) {
        const gain = fade(1 - Math.hypot(yard.x - p.x, yard.z - p.z) / 610)
        port = Math.max(port, gain)
        sum += gain * gain
        moment += gain * gain * pan(p, yard, 38)
      }
      yardSide = moment / (sum || 1)
    }
    const dike = long
      ? Math.max(
          zone(2220, 4550, 185),
          zone(7040, 13560, 220),
          zone(19800, 27100, 240),
          zone(28930, 33770, 260),
        )
      : Math.max(zone(3640, length - 3640, 100), zone(length - 2230, length - 1300, 125))
    // Grittier patches on the old approaches, keeping the centre of the Werft smooth.
    const paving = long
      ? Math.max(zone(27530, 27990, 12), zone(16880, 16965, 12))
      : Math.max(zone(1050, 1135, 12), zone(2060, 2190, 12), 0.33 * zone(178, 229, 8))
    const city = long
      ? Math.max(zone(-2900, 2200, 420), zone(16740, 19610, 350), 0.55 * zone(27600, 28550, 120))
      : Math.max(zone(-1100, 2340, 290), 0.5 * zone(3500, 4260, 180))
    const traffic = Math.max(0.24 * city, 0.65 * fade((200 - road.gap) / 188), deck)
    const up = upstream(p, mps, seconds)
    const down = downstream(p, mps, seconds)

    return {
      water,
      bank: pan(p, shore.point, 7),
      cafe,
      port,
      yardSide,
      dike,
      paving,
      bridge,
      under,
      deck,
      traffic,
      roadSide: pan(p, road.point, 8),
      // Deck joints in bridge-axis metres, including the westbound crossing.
      joint: deck > 0.98 ? Math.floor(road.station / 72) : null,
      ship: up.level > down.level ? up : down,
      coach: undefined,
      tram: tram && road.gap < 160 ? tram(p, mps, seconds) : undefined,
    }
  }
}
