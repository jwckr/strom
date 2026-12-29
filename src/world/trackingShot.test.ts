import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { circuits, wittlaer759, havelViews, type Circuit } from './course'
import { offset } from './path'
import { rideCamera, type CameraView } from './rideCamera'
import { TrackingShot } from './trackingShot'

function inspect(
  course: Circuit,
  view: CameraView,
  center: number,
  ds: number,
  dt: number,
  aspect = 1.6,
) {
  const frame = new TrackingShot()
  const camera = new PerspectiveCamera(50, aspect, 0.12, 4250)
  const point = new Vector3()
  let nearestSide = 1,
    underneath = 1,
    miss = 0,
    riderX = 0
  const steps = Math.ceil(27 / ds)
  for (let i = -steps; i <= steps; i++) {
    const s = center + ds * i
    const p = course.ride(s, 3.8)
    const { eye, target, fov } = rideCamera(course, s, view, false, p)
    frame.move(eye, target, p, dt, i === -steps, false)
    camera.position.copy(frame.position)
    camera.fov = frame.ridingFov(fov, p, course.grade(s), camera.aspect)
    camera.updateProjectionMatrix()
    camera.lookAt(frame.aim)
    camera.updateMatrixWorld()
    miss = Math.max(miss, camera.position.distanceTo(eye))
    const grade = course.grade(s) / 100
    for (const [along, y] of [
      [-0.502, 0],
      [0.502, 0],
      [-0.842, 0.34],
      [0.842, 0.34],
      [0.42, 1.61],
      [0, 0.94],
    ]) {
      point.copy(offset(p, 0, y + grade * along, along)).project(camera)
      if (!i && along === 0) riderX = point.x
      nearestSide = Math.min(nearestSide, (1 - Math.abs(point.x)) / 2)
      underneath = Math.min(underneath, (1 + point.y) / 2)
    }
  }
  return { nearestSide, underneath, miss, riderX }
}

describe('moving shots in the saddle and in replay', () => {
  it('keeps the stadium composition at 32 km/h, 4x playback and a frame-by-frame route sweep', () => {
    const still = inspect(circuits.long, 'chase', 1885, 0.01, 1 / 60)
    for (const [meters, seconds] of [
      [0.15, 1 / 60],
      [0.6, 1 / 60],
      [2.25, 1 / 60],
      [3.25, 1 / 30],
    ]) {
      const pan = inspect(circuits.long, 'chase', 1885, meters, seconds)
      expect(pan.miss).toBeLessThan(0.09)
      expect(pan.nearestSide).toBeGreaterThan(0.31)
      expect(Math.abs(pan.riderX - still.riderX)).toBeLessThan(0.01)
    }
  })
  it('gives both wheels room above the controls while passing the landmarks', () => {
    for (const [course, metres] of [
      [circuits.long, 1885],
      [circuits.long, wittlaer759],
      [circuits.long, 33410],
      [circuits.north, 1544],
      [circuits.city, 1640],
      ...Object.values(havelViews).map((s) => [circuits.havel, s] as const),
    ] as const) {
      const { underneath } = inspect(course, 'chase', metres, 0.15, 1 / 60)
      expect(underneath, course.id + ' at ' + metres).toBeGreaterThan(0.145)
    }
  })
  it('keeps the wheels above the scrubber on short laptop windows at the Havel truss', () => {
    for (const [aspect, clearance] of [
      [1.6, 0.145],
      [2.25, 0.164],
      [2.6, 0.18],
    ]) {
      const pan = inspect(circuits.havel, 'chase', havelViews.truss, 0.6, 1 / 60, aspect)
      expect(pan.underneath).toBeGreaterThan(clearance)
    }
  })
  it('keeps an already open lens and rejects degenerate directions', () => {
    const p = circuits.long.at(1885)
    const shot = new TrackingShot()
    const { eye, target } = rideCamera(circuits.long, 1885, 'wide')
    shot.move(eye, target, p, 0, true, false)
    expect(shot.ridingFov(75, p, 0, 1.6)).toBe(75)
    shot.move(p, p, p, 0, true, false)
    expect(shot.ridingFov(45, p, 0, 1.6)).toBe(45)
  })
  it('applies the same displacement to camera and aim, including when rolling to a stop', () => {
    const rig = new TrackingShot(),
      rider = new Vector3(80, 10, 120)
    const eye = new Vector3(-2, 1.2, 4),
      target = new Vector3(0.1, 1.1, -0.4)
    for (const [i, d] of [0, 0.5, 1.3, 1, 0.65, 0.25, 0.125, 0, 0].entries()) {
      rider.x += d
      rider.y += d * 0.04
      rig.move(eye.clone().add(rider), target.clone().add(rider), rider, 1 / 60, !i, false)
      expect(rig.position.clone().sub(rider).distanceTo(eye)).toBeLessThan(1e-8)
      expect(rig.aim.clone().sub(rider).distanceTo(target)).toBeLessThan(1e-8)
    }
  })
  it('damps real changes in angle, centres the free camera, and resets at cuts', () => {
    const rig = new TrackingShot(),
      anchor = new Vector3(0, 0, 0)
    const front = new Vector3(0, 0, 4)
    rig.move(front, anchor, anchor, 0, true, false)
    const side = new Vector3(2, 0, 4)
    rig.move(side, anchor, anchor, 1 / 60, false, false)
    expect(rig.position.x).toBeCloseTo(2 * (1 - Math.exp(-0.25)))
    const look = new Vector3(0, 2, 0)
    rig.move(side, look, anchor, 1 / 60, false, true)
    expect(rig.aim).toEqual(look)
    const far = new Vector3(130, 20, 280)
    rig.move(far, look, far, 0, true, false)
    expect(rig.position).toEqual(far)
    expect(rig.aim).toEqual(look)
  })
})
