// Camera, exposure and pedalling of the eight opening shots as plain functions of the shot time.
// The numbers are those of the renderer that made the film in the asset pack. See Aufnahme.md.
import { circuits, type RouteId } from '../../src/world/course'
import { offset, type XYZ } from '../../src/world/path'
import type { Motion } from '../../src/world/renderer'
import type { RiderStyle } from '../../src/rider'
import type { LightMode } from '../../src/world/sky'

/** Metres ahead of the rider along the course, to the right of it and above the asphalt. */
type Spot = readonly [ahead: number, right: number, up: number]
export interface Key {
  t: number
  eye: Spot
  look: Spot
  /** Vertical, in degrees. */
  fov: number
}
export interface Shot {
  id: string
  route: RouteId
  light: LightMode
  /** Start in course metres. */
  from: number
  seconds: number
  /** Metres per second. */
  speed: number
  rider: Partial<RiderStyle>
  /** Renders per picture. */
  samples: number
  /** Sway of the hand-held camera in metres. */
  shake: number
  keys: Key[]
  /** Radius of the lens in metres. Without it everything stays sharp. */
  aperture?: number
  focus?: 'rider'
}
export interface Lens {
  eye: XYZ
  target: XYZ
  fov: number
  /** Offset of the picture in pixels, to the right and down. */
  shift: readonly [number, number]
}

export const fps = 30
/** Share of a frame interval during which the film is exposed. */
export const shutter = 0.55
/** The camera follows a chord of this many metres to either side instead of every kink. */
const span = 9
const cadenceRpm = 100
/** Clock of river, traffic and passers-by at the first picture, in seconds. */
const worldStart = 24

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const frac = (x: number) => x - Math.floor(x)

export const frames = ({ seconds }: Pick<Shot, 'seconds'>) => Math.round(seconds * fps)

/** Time of one of the exposures that add up to a picture, in seconds from the start of the shot. */
export const exposedAt = (index: number, sample: number, samples: number) =>
  (index + (shutter * (sample + 0.5)) / samples) / fps

/** Pedals, wheels and water depend on nothing but the shot time, so every take matches. */
export function motionAt(shot: Shot, t: number): Motion {
  const seconds = worldStart + t
  return {
    distanceM: shot.from + shot.speed * t,
    speedMps: shot.speed,
    cadenceRpm,
    effort: 0.55,
    moving: true,
    worldSeconds: seconds,
    playback: {
      seconds,
      along: 7 + shot.speed * t,
      phase: 0.6 + (cadenceRpm / 60) * t * Math.PI * 2,
      cut: 0,
      // The exposures blur the chain. Each of them is a still picture.
      crankStep: 0,
    },
  }
}

export function lensAt(shot: Shot, t: number): Lens {
  const course = circuits[shot.route]
  const s = shot.from + shot.speed * t
  const [a, b] = shot.keys
  const w = (t - a.t) / (b.t - a.t)
  const place = (key: 'eye' | 'look') => {
    const [ahead, right, up] = a[key].map((v, axis) => lerp(v, b[key][axis], w))
    return offset(course.at(s + ahead, span), right, up)
  }
  const eye = place('eye'),
    target = place('look')
  const k = shot.shake
  const wave = (a: number, b: number, c: number) =>
    Math.sin(t * a + 1.3) * 0.5 + Math.sin(t * b + 4.1) * 0.33 + Math.sin(t * c + 2.2) * 0.17
  eye.x += k * wave(1.9, 3.7, 7.1)
  eye.y += k * 0.8 * wave(2.3, 4.3, 8.3)
  eye.z += k * wave(1.7, 3.1, 6.7)
  target.x += k * 0.5 * wave(2.1, 4.9, 9.1)
  target.y += k * 0.6 * wave(1.6, 5.3, 8.9)
  return { eye, target, fov: lerp(a.fov, b.fov, w), shift: [0, 0] }
}

/** The camera of a single exposure: a point on the lens and an offset within the pixel. */
export function expose(shot: Shot, index: number, sample: number, height: number) {
  const { samples, aperture = 0 } = shot
  const t = exposedAt(index, sample, samples)
  const { eye, target, fov } = lensAt(shot, t)
  const n = sample + 1 + index * 7
  let x = frac(n * 0.7548776662) - 0.5,
    y = frac(n * 0.5698402909) - 0.5
  if (aperture > 0) {
    // Vogel disc, visited in a stride that decorrelates it from time.
    const j = (sample * 7 + index) % samples
    const r = aperture * Math.sqrt((j + 0.5) / samples),
      angle = j * 2.399963 + index * 1.1
    const dx = r * Math.cos(angle),
      dy = r * Math.sin(angle)
    const fx = target.x - eye.x,
      fy = target.y - eye.y,
      fz = target.z - eye.z
    const reach = Math.hypot(fx, fy, fz),
      flat = Math.hypot(fx, fz)
    let focus = reach
    if (shot.focus === 'rider') {
      const p = offset(circuits[shot.route].at(shot.from + shot.speed * t, 4), 0, 1)
      focus = ((p.x - eye.x) * fx + (p.y - eye.y) * fy + (p.z - eye.z) * fz) / reach
    }
    // Eye and target move alike. The shift of the picture holds the plane of focus still.
    for (const point of [eye, target]) {
      point.x += (-fz / flat) * dx + ((-fx * fy) / (flat * reach)) * dy
      point.y += (flat / reach) * dy
      point.z += (fx / flat) * dx + ((-fz * fy) / (flat * reach)) * dy
    }
    const k = height / 2 / Math.tan((fov * Math.PI) / 360) / focus
    x -= dx * k
    y += dy * k
  }
  const lens: Lens = { eye, target, fov, shift: [x, y] }
  return { t, lens }
}
