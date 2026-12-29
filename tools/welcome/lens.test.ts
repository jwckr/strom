import { expect, it } from 'vitest'
import { PerspectiveCamera, Vector3 } from 'three'
import { circuits } from '../../src/world/course'
import { offset, type XYZ } from '../../src/world/path'
import { expose, exposedAt, fps, frames, lensAt, motionAt, shutter, type Lens, type Shot } from './lens'
import { shots } from './shots.mjs'

const each = shots.map((shot) => [shot.id, shot] as const)

function project({ eye, target, fov, shift }: Lens, p: XYZ, width: number, height: number) {
  const camera = new PerspectiveCamera(fov, width / height)
  camera.position.set(eye.x, eye.y, eye.z)
  camera.setViewOffset(width, height, ...shift, width, height)
  camera.lookAt(target.x, target.y, target.z)
  camera.updateMatrixWorld()
  const v = new Vector3(p.x, p.y, p.z).project(camera)
  return [((v.x + 1) * width) / 2, ((1 - v.y) * height) / 2]
}

/** Where a tyre touches the road, `ahead` metres in front of the middle of the bike. */
function tyre(shot: Shot, t: number, ahead: number) {
  const course = circuits[shot.route]
  const s = motionAt(shot, t).distanceM
  return offset(course.at(s, 3.8), 0, (ahead * course.grade(s)) / 100, ahead)
}

// Read off scenes/auftakt.mp4 at 1920 × 1080: picture of the shot, wheel, pixels from the left and top.
// Picture 21 is the first one after the dissolve. In Kaiserswerth that film
// started twelve metres earlier, and a roof still hides the rider at picture 21.
const rear = -0.502,
  front = 0.49
const seen: Record<string, [picture: number, wheel: number, x: number, y: number]> = {
  altstadt: [21, rear, 867, 1035],
  hafen: [21, front, 1385, 1017],
  heuss: [21, front, 1341, 734],
  kaiserswerth: [60, rear, 1268, 930],
  grunewald: [21, rear, 1276, 1069],
  grunewaldturm: [21, rear, 1268, 1071],
  steinlanke: [21, front, 1373, 757],
  heerstrasse: [21, rear, 1261, 1077],
}
it.each(each)('%s: frames the rider like the film in the asset pack', (id, now) => {
  const shot = id === 'kaiserswerth' ? { ...now, from: 28116 } : now
  const [picture, wheel, x, y] = seen[id]
  const t = exposedAt(picture, (shot.samples - 1) / 2, shot.samples)
  const [px, py] = project(lensAt(shot, t), tyre(shot, t, wheel), 1920, 1080)
  expect(Math.hypot(px - x, py - y)).toBeLessThan(10)
})

it.each(each)('%s: exposes 156 pictures in order, each within its own thirtieth', (_, shot) => {
  expect(frames(shot)).toBe(156)
  let last = 0
  for (let i = 0; i < frames(shot); i++)
    for (let k = 0; k < shot.samples; k++) {
      const t = exposedAt(i, k, shot.samples)
      expect(t).toBeGreaterThan(last)
      expect(t).toBeGreaterThan(i / fps)
      expect(t).toBeLessThan((i + shutter) / fps)
      last = t
    }
  expect(last).toBeLessThan(shot.seconds)
})

it.each(each)('%s: rides at 7.5 m/s from the metre in the list', (_, shot) => {
  expect(motionAt(shot, 0).distanceM).toBe(shot.from)
  expect(motionAt(shot, shot.seconds).distanceM - shot.from).toBeCloseTo(39, 8)
  const { playback, worldSeconds } = motionAt(shot, 2)
  expect(playback!.along - motionAt(shot, 0).playback!.along).toBeCloseTo(15, 8)
  expect(worldSeconds! - motionAt(shot, 0).worldSeconds!).toBeCloseTo(2, 8)
})

it.each(each)('%s: the lens blurs the distance and holds the rider still', (_, shot) => {
  for (const picture of [0, 77, 155])
    for (let k = 0; k < shot.samples; k++) {
      const { t, lens } = expose(shot, picture, k, 1440)
      const chest = offset(circuits[shot.route].at(motionAt(shot, t).distanceM, 4), 0, 1)
      const [x, y] = project(lens, chest, 2560, 1440)
      const [cx, cy] = project(lensAt(shot, t), chest, 2560, 1440)
      // Nothing but the offset within the pixel is left, plus rounding.
      expect(Math.abs(x - cx)).toBeLessThan(0.51)
      expect(Math.abs(y - cy)).toBeLessThan(0.51)
    }
})
