import { PerspectiveCamera, Raycaster, SkinnedMesh, Vector3 } from 'three'
import { expect, it } from 'vitest'
import { RideEngine } from '../ride'
import { defaults } from '../training/profile'
import { limitFrom } from '../world/course'
import { offset, Path } from '../world/path'
import { rideCamera } from '../world/rideCamera'
import { course, field } from './site.fixture'
import { tram } from './tram'
import { tramClock } from './tramMotion'
import { mapSound } from '../ambience/places'
import { lampSites } from './roadsideSites'
import { benches, buildings, shelters, stops } from './sites.json'
import { parkingSites } from './parkingSites'
import { furniture, garages, hedges, rails, waiting } from './streets.json'
import { trees } from './wood.json'

function run() {
  const stage = tram(course, field)
  const mesh = stage.root.children[0] as SkinnedMesh
  function at(metres: number, seconds: number) {
    const p = course.ride(metres)
    stage.update(p.x, p.z, seconds, metres)
    return mesh.position.clone()
  }
  return { stage, mesh, at }
}

it('keeps the swept car including both overhangs clear of the whole loop and street objects', () => {
  const { stage, mesh, at } = run()
  const line = rails.find((r) => r[0] === 39003 && r[1] === -12172)!
  const points = []
  for (let i = 0; i < line.length; i += 2) points.push({ x: line[i] / 10, y: 0, z: line[i + 1] / 10 })
  const axis = new Path(points, false)
  const track = new Path(
    [...points.filter((_, i) => axis.distances[i] < 334), axis.position(334)],
    false,
  )
  mesh.geometry.computeBoundingBox()
  const box = mesh.geometry.boundingBox!
  expect(box.max.x).toBeCloseTo(15)
  expect(Math.max(-box.min.z, box.max.z)).toBeLessThan(1.25)
  // Check all five rigid sections, including both ends at every joint.
  // The wheel contact is measured on the actual skinned tread vertices.
  const heads = [-0.745, 0.745].map(
    (r) =>
      new Path(
        axis.sections(1.8, 1).map((p) => {
          const { x, z } = offset(p, r)
          return { x, z, y: field.ground(x, z) + 0.066 }
        }),
        false,
      ),
  )
  const { position, skinIndex } = mesh.geometry.attributes
  const treads = new Map<number, number[]>()
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getY(i)) > 0.0001) continue
    const id = 2 * skinIndex.getX(i) + Number(position.getZ(i) > 0)
    if (!treads.has(id)) treads.set(id, [])
    treads.get(id)!.push(i)
  }
  expect(treads.size).toBe(16)
  let swept = 0,
    step = 0,
    gap = 0,
    lateral = 0
  let before = at(3400, 0)
  const p = new Vector3(),
    vertex = new Vector3()
  for (let frame = 0; frame <= 45 * 30; frame++) {
    const current = at(3400, frame / 30)
    step = Math.max(step, current.distanceTo(before))
    before = current
    stage.root.updateMatrixWorld(true)
    for (const bone of mesh.skeleton.bones.slice(0, 5)) {
      for (let i = -6; i <= 6; i++) {
        p.set(i / 2, 0, 0).applyMatrix4(bone.matrixWorld)
        swept = Math.max(swept, track.project(p).separation)
      }
    }
    for (const [id, indices] of treads) {
      p.setScalar(0)
      for (const i of indices) p.add(mesh.getVertexPosition(i, vertex))
      p.divideScalar(indices.length).applyMatrix4(mesh.matrixWorld)
      const rail = heads[id % 2]
      const { distance, separation } = rail.project(p)
      lateral = Math.max(lateral, separation)
      gap = Math.max(gap, Math.abs(rail.position(distance).y - p.y))
    }
  }
  console.info('Grafenberg wheel contact', { gap, lateral })
  expect(gap).toBeLessThan(0.003)
  expect(lateral).toBeLessThan(0.005)
  expect(step).toBeLessThan(0.31)
  // 1.25 m body allowance, half a 50 cm sample, half a frame's travel
  // and a little extra for the pitch of the roof and the swing in curves.
  const radius = swept + 1.25 + 0.25 + 0.16 + 0.1
  let nearest = Infinity
  for (const p of track.sections(0.25)) {
    nearest = Math.min(nearest, course.project(p).separation)
  }
  // The mapped lane here is 2 m on either side. Both rail heads stay
  // at the side-street level after streetLife's 1.8 m transition.
  expect(nearest - 0.125 - 0.8).toBeGreaterThan(2 + 0.65 + 1.8)
  expect(nearest - radius - 0.125).toBeGreaterThan(2.4)
  // Bound each footprint by its circumradius. Include the shelters and
  // lamp arms displaced from their mapped stations by the road builder.
  let room = Infinity
  function check(x: number, z: number, r: number) {
    room = Math.min(room, track.project({ x, z }).separation - r)
  }
  // Even the widest modeled trunk base (plane, 64 cm at 15 m height).
  for (const [x, z, h] of trees) check(x / 10, z / 10, Math.max(0.6, ((h / 10) * 1.16 * 0.64) / 15))
  for (const [x, z] of parkingSites) check(x / 10, z / 10, 2.7)
  for (const [, x, z] of furniture) check(x / 10, z / 10, 2)
  for (const [x, z] of [...benches, ...stops, ...waiting]) check(x / 10, z / 10, 1.1)
  for (const [s, r] of [...shelters, ...lampSites]) {
    const p = offset(course.at(s), r / 10)
    check(p.x, p.z, 2.1)
  }
  function edges(flat: number[], first: number) {
    for (let i = first, j = flat.length - 2; i < flat.length; j = i, i += 2) {
      const dx = flat[i] - flat[j],
        dz = flat[i + 1] - flat[j + 1]
      const n = Math.ceil(Math.hypot(dx, dz) / 10)
      for (let k = 0; k < n; k++)
        check((flat[j] + (dx * k) / n) / 10, (flat[j + 1] + (dz * k) / n) / 10, 0.6)
    }
  }
  for (const ring of buildings) edges(ring, 2)
  for (const ring of garages) edges(ring, 1)
  for (const line of hedges) edges(line, 0)
  console.info('Grafenberg tram clearance', { swept, step, radius, nearest, room })
  expect(room).toBeGreaterThan(radius)
  stage.dispose()
})

it('passes in front of the chase camera on the 177 W ride with the lap.mjs power fluctuations', () => {
  const { stage, mesh, at } = run()
  const engine = new RideEngine(defaults, (d) => course.grade(d), limitFrom(course, 0))
  const camera = new PerspectiveCamera(50, 16 / 9, 0.12, 4250)
  const sound = mapSound(course)
  let peak = 0,
    loudest = 0
  let frames = 0,
    closest = Infinity,
    when = 0,
    where = 0
  while (engine.frame.distanceM < 3750 && engine.frame.seconds < 600) {
    const t = engine.frame.seconds
    const f = engine.advance(0.25, {
      powerW: 177 + Math.round(13 * Math.sin(t * 0.21)),
      cadenceRpm: 83 + 5 * Math.sin(t * 0.18),
    })
    const s = f.distanceM
    const p = at(s, f.seconds)
    const train = sound(s, f.speedMps, f.seconds).tram
    if (train && train.level > peak) {
      peak = train.level
      loudest = s
      if (peak > 0.3) expect(train.side).toBeLessThan(-0.2)
    }
    if (!stage.root.visible) continue
    const { eye, target, fov } = rideCamera(course, s, 'chase')
    camera.position.copy(eye)
    camera.lookAt(new Vector3().copy(target))
    camera.fov = fov
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    const distance = camera.position.distanceTo(p)
    if (distance < closest) {
      closest = distance
      where = s
      when = f.seconds
    }
    const screen = p.add(new Vector3(0, 1.8, 0)).project(camera)
    if (
      distance < 100 &&
      Math.abs(screen.x) < 0.95 &&
      Math.abs(screen.y) < 0.95 &&
      Math.abs(screen.z) < 1
    ) {
      frames++
      expect(mesh.geometry.drawRange.count / 3).toBeLessThan(4000)
    }
  }
  console.info('Grafenberg chase camera at 177 W', { frames, closest, where, when, peak, loudest })
  expect(peak).toBeGreaterThan(0.5)
  expect(Math.abs(loudest - where)).toBeLessThan(5)
  expect(frames).toBeGreaterThan(12)
  expect(closest).toBeLessThan(16)
  expect(where).toBeGreaterThan(3550)
  expect(where).toBeLessThan(3590)
  stage.dispose()
})

it('uses elapsed time after departure, waits at the crossing and resets out of view', () => {
  const { stage, mesh, at } = run()
  const initial = at(3380, 700)
  expect(at(3400, 730)).toEqual(initial)
  const a = at(3410, 740)
  expect(at(3500, 740)).toEqual(a)
  expect(at(3500, 741).distanceTo(a)).toBeCloseTo(9, 1)
  expect(at(3500, 780)).toEqual(at(3500, 980))
  expect(stage.root.visible).toBe(true)
  const day = mesh.material
  stage.setDusk!(true)
  expect(mesh.material).not.toBe(day)
  stage.setDusk!(false)
  expect(mesh.material).toBe(day)
  at(6000, 1300)
  expect(stage.root.visible).toBe(false)
  expect(at(course.length + 3400, 3000)).toEqual(initial)
  stage.dispose()
  expect(stage.root.children).toHaveLength(0)
})

it('shows a dark windscreen and lit lenses from both riding cameras without a polished glare', () => {
  const { stage, mesh, at } = run()
  at(3550, 0)
  stage.root.updateMatrixWorld(true)
  const { position, color, uv1 } = mesh.geometry.attributes
  stage.setDusk!(true)
  const { uv2 } = mesh.geometry.attributes
  for (const view of ['chase', 'cockpit'] as const) {
    const { eye, target, fov } = rideCamera(course, 3550, view)
    const camera = new PerspectiveCamera(fov, 16 / 9, 0.12, 4250)
    camera.position.copy(eye)
    camera.lookAt(new Vector3().copy(target))
    camera.updateMatrixWorld()
    const cab = mesh.skeleton.bones[4]
    for (const [y, z] of [
      [1.95, -0.35],
      [1.01, -0.8],
    ]) {
      const point = new Vector3(2.7, y, z).applyMatrix4(cab.matrixWorld)
      const screen = point.clone().project(camera)
      expect(Math.abs(screen.x)).toBeLessThan(0.95)
      expect(Math.abs(screen.y)).toBeLessThan(0.95)
      const ray = new Raycaster(camera.position, point.sub(camera.position).normalize())
      const hit = ray.intersectObject(mesh, false)[0]
      const i = hit.face!.a
      expect(position.getX(i)).toBeGreaterThan(14.6)
      if (y > 1.5) {
        expect(color.getZ(i)).toBeGreaterThan(color.getX(i))
        expect(color.getZ(i)).toBeLessThan(0.12)
        expect(uv1.getX(i)).toBeLessThan(0.15)
        expect(uv2.getY(i)).toBe(0)
      } else expect(uv2.getY(i)).toBeGreaterThan(0)
    }
  }
  stage.dispose()
})

it('shows the lit saloon through the side windows at oblique riding angles', () => {
  const { stage, mesh, at } = run()
  stage.setDusk!(true)
  const { uv2 } = mesh.geometry.attributes
  for (const metres of [3550, 3560]) {
    at(metres, (metres - 3400) / 9)
    stage.root.updateMatrixWorld(true)
    for (const view of ['chase', 'cockpit'] as const) {
      const eye = new Vector3().copy(rideCamera(course, metres, view).eye)
      // Sample all three panes in each middle section. A pole can cross a sightline.
      let lit = 0
      for (const bone of mesh.skeleton.bones.slice(1, 4)) {
        for (const x of [-1.87, 0, 1.87]) {
          const point = new Vector3(x, 1.9, -1.2).applyMatrix4(bone.matrixWorld)
          const ray = new Raycaster(eye, point.sub(eye).normalize())
          const hit = ray.intersectObject(mesh, false)[0]
          if (uv2.getY(hit.face!.a) > 0) lit++
        }
      }
      expect(lit).toBeGreaterThanOrEqual(7)
    }
  }
  stage.dispose()
})

it('interpolates the same departure for different update rates, then follows the clock alone', () => {
  const audio = tramClock(course.length),
    scene = tramClock(course.length)
  audio(3398, 10)
  scene(3399.9, 10.38)
  audio(3400.5, 10.5)
  scene(3400.1, 10.42)
  for (let t = 0.25; t < 45; t += 0.25) {
    const a = audio(3450, 10.4 + t),
      b = scene(3450, 10.4 + t)
    expect(a.observed && b.observed).toBe(true)
    expect(a.station).toBeCloseTo(b.station, 7)
    expect(a.speed).toBeCloseTo(b.speed, 7)
    expect(a.speed).toBeLessThanOrEqual(9)
  }
  expect(audio(3450, 80).speed).toBe(0)
  expect(audio(3450, 12).observed).toBe(false)
})
