import { Euler, PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { RideEngine } from '../ride'
import { bendAt, orientRider } from './cornering'
import { circuits, type Circuit } from './course'
import { offset } from './path'
import { rideCamera, type CameraView } from './rideCamera'
import { TrackingShot } from './trackingShot'

const { city, north, long, havel } = circuits
const degrees = 180 / Math.PI
const between = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))
type Frame = { s: number; v: number; dt: number }

function steady(from: number, to: number, kmh: number, hz: number) {
  const v = kmh / 3.6
  const n = Math.ceil(((to - from) * hz) / v)
  return Array.from({ length: n }, (_, i): Frame => ({ s: from + (i * v) / hz, v, dt: 1 / hz }))
}

/** Freewheel from 30 km/h with the ride's own physics, then stand for half a second. */
function coast(course: Circuit, from: number, hz: number) {
  const engine = new RideEngine({ weightKg: 75, bikeKg: 8.5, ftp: 220 }, (d) => course.grade(from + d))
  while (engine.frame.speedMps < 30 / 3.6) engine.advance(1 / hz, { powerW: 600 })
  const frames: Frame[] = []
  for (let i = 0; i < 90 * hz && engine.frame.speedMps > 0; i++) {
    const { distanceM, speedMps } = engine.advance(1 / hz, { powerW: 0 })
    frames.push({ s: from + distanceM, v: speedMps, dt: 1 / hz })
  }
  const rest = frames[frames.length - 1]
  for (let i = 0; i < hz / 2; i++) frames.push({ ...rest, v: 0 })
  return frames
}

/** Peak to peak of everything shorter than a few metres of road: value minus its mean over ±2 m. */
function shake(at: number[], values: number[]) {
  const step = 0.1,
    half = 2 / step
  const even: number[] = []
  let s = at[0]
  for (let i = 1; i < at.length; i++)
    for (; at[i] > at[i - 1] && s <= at[i]; s += step)
      even.push(values[i - 1] + ((values[i] - values[i - 1]) * (s - at[i - 1])) / (at[i] - at[i - 1]))
  let low = Infinity,
    high = -Infinity
  for (let i = half; i + half < even.length; i++) {
    let sum = 0
    for (let k = -half; k <= half; k++) sum += even[i + k]
    const rest = even[i] - sum / (2 * half + 1)
    low = Math.min(low, rest)
    high = Math.max(high, rest)
  }
  return high - low
}

/** The same steps as draw() in renderer.ts, at 1920 × 1080. */
function film(course: Circuit, view: CameraView, frames: Frame[]) {
  const shot = new TrackingShot()
  const lens = new PerspectiveCamera(50, 16 / 9, 0.12, 4250)
  const rotation = new Euler(),
    point = new Vector3(),
    look = new Vector3()
  const at: number[] = [],
    across: number[] = [],
    turn: number[] = []
  let slip = 0,
    last: { x: number; z: number; yaw: number } | undefined
  for (const [i, { s, v, dt }] of frames.entries()) {
    const p = course.ride(s, 3.8)
    const grade = course.grade(s)
    orientRider(rotation, p, grade, v > 0 ? bendAt(course, s) : 0, v)
    const { eye, target, fov } = rideCamera(course, s, view, false, p)
    shot.move(eye, target, p, dt, !i, false)
    lens.position.copy(shot.position)
    lens.fov = view === 'cockpit' ? fov : shot.ridingFov(fov, p, grade, lens.aspect)
    lens.updateProjectionMatrix()
    lens.lookAt(shot.aim)
    lens.updateMatrixWorld()
    point
      .set(0, 0.94, 0)
      .applyEuler(rotation)
      .add(new Vector3(p.x, p.y, p.z))
      .project(lens)
    lens.getWorldDirection(look)
    const heading = Math.atan2(look.x, look.z) * degrees
    const before = turn[turn.length - 1] ?? heading
    at.push(s)
    across.push(point.x * 960)
    turn.push(before + between(before / degrees, heading / degrees) * degrees)
    // The way the wheels really went against the way the bike points.
    const yaw = Math.atan2(p.dx, p.dz)
    if (last && Math.hypot(p.x - last.x, p.z - last.z) > 0.004) {
      const way = Math.atan2(p.x - last.x, p.z - last.z)
      slip = Math.max(slip, Math.abs(between(last.yaw + between(last.yaw, yaw) / 2, way)) * degrees)
    }
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.004) last = { x: p.x, z: p.z, yaw }
  }
  return { slip, bike: shake(at, across), view: shake(at, turn) }
}

// Metres from Burgplatz over consecutive laps of the Rheinrunde.
const reported = [
  ['below the Rheinturm', 1750, 1850],
  ['around the marina on the second lap', 10660, 10780],
  ['up to the Rheinkniebrücke on the second lap', 11330, 11455],
] as const

describe('bike and camera through bends', () => {
  it.each(reported)('rolls straight and stays put on screen %s', (_, from, to) => {
    for (const [kmh, hz] of [
      [30, 60],
      [30, 30],
      [8, 60],
      [3, 30],
    ]) {
      const { slip, bike, view } = film(city, 'chase', steady(from, to, kmh, hz))
      const label = kmh + ' km/h at ' + hz + ' Hz'
      // On the bare chords: up to 2.8°, 11 px and 0.36°.
      expect(slip, label).toBeLessThan(0.35)
      expect(bike, label).toBeLessThan(1)
      expect(view, label).toBeLessThan(0.14)
    }
  })

  it.each([60, 30])('freewheels from 30 km/h to a stop without a wobble at %i Hz', (hz) => {
    for (const from of [1560, 10660, 11330]) {
      const frames = coast(city, from, hz)
      expect(frames[frames.length - 1].v).toBe(0)
      const { slip, bike } = film(city, 'chase', frames)
      expect(slip).toBeLessThan(0.35)
      expect(bike).toBeLessThan(1.1)
    }
  })

  it('holds in the other cameras and in the tightest bends of both city laps', () => {
    for (const [course, from, to] of [
      [city, 1510, 1630],
      [city, 2180, 2305],
      [city, 2370, 2460],
      [north, 7830, 7940],
      [north, 9690, 9760],
    ] as const) {
      for (const camera of ['chase', 'wide', 'side'] as const) {
        const { slip, bike, view } = film(course, camera, steady(from, to, 30, 60))
        const label = course.id + ' ' + from + ' ' + camera
        expect(slip, label).toBeLessThan(0.35)
        expect(bike, label).toBeLessThan(1)
        expect(view, label).toBeLessThan(0.25)
      }
      expect(film(course, 'cockpit', steady(from, to, 30, 60)).view).toBeLessThan(0.25)
    }
  })
})

// The tightest bends of the two longer rides, down to 23 m radius on the Havel.
const distant = [
  ['long', 4890, 4940],
  ['long', 17770, 17830],
  ['long', 25600, 25680],
  ['long', 28610, 28820],
  ['havel', 6600, 6690],
  ['havel', 16090, 16170],
  ['havel', 17150, 17270],
  ['havel', 20740, 20810],
] as const

describe('bike and camera on the Rheinschleife and beside the Havel', () => {
  it.each(distant)('rolls straight and stays put on screen: %s from %i m', (id, from, to) => {
    const course = circuits[id],
      tight = id === 'havel'
    for (const [camera, kmh, hz] of [
      ['chase', 30, 60],
      ['chase', 30, 30],
      ['chase', 8, 60],
      ['wide', 30, 60],
      ['side', 30, 60],
    ] as const) {
      const { slip, bike, view } = film(course, camera, steady(from, to, kmh, hz))
      const label = camera + ' ' + kmh + ' km/h at ' + hz + ' Hz'
      // On the bare chords: up to 4.4°, 14 px and 0.85°.
      expect(slip, label).toBeLessThan(tight ? 0.6 : 0.4)
      expect(bike, label).toBeLessThan(tight ? 2.8 : 1.1)
      expect(view, label).toBeLessThan(0.25)
    }
    expect(film(course, 'cockpit', steady(from, to, 30, 60)).view).toBeLessThan(0.25)
  })
})

describe('the riding line', () => {
  it.each([city, north, long, havel])('keeps stations, height and lap of $title', (course) => {
    let furthest = 0
    for (let i = 0; i < course.points.length; i++) {
      const s = course.distances[i]
      const node = course.ride(s),
        built = course.position(s)
      expect(Math.hypot(node.x - built.x, node.z - built.z)).toBeLessThan(1e-6)
      const half = (s + course.distances[i + 1]) / 2
      const p = course.ride(half),
        chord = course.position(half)
      expect(p.y).toBe(chord.y)
      furthest = Math.max(furthest, Math.hypot(p.x - chord.x, p.z - chord.z))
    }
    // Well inside the margins of the clearance survey.
    expect(furthest).toBeLessThan(0.08)
    const lap = course.ride(3.1, 3.8),
      next = course.ride(course.length + 3.1, 3.8)
    for (const axis of ['x', 'y', 'z', 'dx', 'dz'] as const) expect(next[axis]).toBeCloseTo(lap[axis], 8)
    const a = course.ride(-0.001),
      b = course.ride(0.001)
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(0.002, 5)
    expect(offset(a, 1).x).toBeCloseTo(offset(b, 1).x, 2)
  })
})
