import {
  BufferGeometry,
  Color,
  MeshStandardMaterial,
  Texture,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Raycaster,
  SkinnedMesh,
  Vector3,
} from 'three'
import { expect, it, vi } from 'vitest'
import { sections, spans } from '../havel-course'
import { roadWidth } from '../havelweg/profile'
import { Builder } from '../kaiserswerth/fabric'
import { faceFor } from '../portraits'
import { capacity } from '../promenade-people/batches'
import {
  bone,
  createRig,
  hipX,
  pack,
  phone,
  seat,
  sideOffset,
  soleBack,
  soleFront,
} from '../promenade-people/rig'
import { createMotion } from '../promenade-people/motion'
import { hound } from '../rheinpark/hound'
import { furnish } from '../waldsaum/furniture'
import { places } from '../waldsaum/sites'
import { Tracks } from '../waldsaum/tracks'
import { circuits } from '../world/course'
import { horizontal, mix, Path, type XYZ } from '../world/path'
import { footing } from './footing'
import { createHavelPeople, groundExclusions, planHavelPeople } from './index'
import { overlap, portraitRange, range, walks } from './walks'

const road = circuits.havel
const ground = (x: number, z: number) => 12 + 0.02 * x - 0.03 * z
const { people, dogs } = planHavelPeople(road, ground)

it('keeps the whole cast, including shoes, turns and the hound, off both cycling lanes and asphalt', () => {
  const width = roadWidth(sections, spans)
  // Check every road segment, including the seam and unrelated nearby
  // bends. The boxes only skip chunks already outside the widest corridor.
  const nodes = [...road.points, road.points[0]]
  const chunks = Array.from({ length: Math.ceil(road.points.length / 32) }, (_, block) => {
    const i = block * 32
    const points = nodes.slice(i, i + 33)
    const xs = points.map((p) => p.x),
      zs = points.map((p) => p.z)
    return {
      line: new Path(points, false),
      start: road.distances[i],
      x0: Math.min(...xs) - 8,
      x1: Math.max(...xs) + 8,
      z0: Math.min(...zs) - 8,
      z1: Math.max(...zs) + 8,
    }
  })
  let margin = Infinity
  function check(q: XYZ, radius: number) {
    for (const chunk of chunks) {
      if (q.x < chunk.x0 || q.x > chunk.x1 || q.z < chunk.z0 || q.z > chunk.z1) continue
      const { distance, separation } = chunk.line.project(q)
      if (separation >= 8) continue
      const s = chunk.start + distance
      const p = road.at(s)
      const side = (q.z - p.z) * p.dx - (q.x - p.x) * p.dz
      const limit = side < 0 ? Math.max(3.2, -width(s).left) : 2.65
      margin = Math.min(margin, separation - limit - radius)
    }
  }
  function sweep(a: XYZ, path: XYZ[] = []) {
    check(a, 0.7)
    for (const b of path) {
      const n = Math.ceil(horizontal(a, b) / 0.16)
      for (let j = 1; j <= n; j++) check({ x: mix(a.x, b.x, j / n), y: 0, z: mix(a.z, b.z, j / n) }, 0.7)
      a = b
    }
  }
  for (const p of people) sweep(p, p.path)
  for (const site of dogs) {
    check(site, 0.91)
    sweep(site.guest(0, -0.7, 0), [site, site.guest(0.67, 1.38, 0)])
  }
  // Half a sample spacing is conservative even through a bend.
  expect(margin).toBeGreaterThan(0.08)
  expect(margin).toBeLessThan(1)
})

it('has room in the shared pose texture and the portrait pages even if every walk is at its nearest point', () => {
  const groups = walks(people)
  for (const [i, a] of groups.entries()) {
    function upperBound(r: number) {
      return groups.reduce((sum, b) => sum + (overlap(a, b, r) ? b.actors.length : 0), 0)
    }
    expect(upperBound(portraitRange)).toBeLessThanOrEqual(8)
    expect(upperBound(range)).toBeLessThanOrEqual(capacity)
    for (const b of groups.slice(0, i)) {
      if (!overlap(a, b, portraitRange)) continue
      const neighbours = [...a.actors, ...b.actors]
      expect(new Set(neighbours.map((v) => faceFor(v.look))).size).toBe(neighbours.length)
    }
  }
})

it('forms different walking and running parties with independent strides and stable identities', () => {
  const groups = walks(people)
  const actors = groups.flatMap((g) => g.actors)
  expect(new Set(actors.map((a) => faceFor(a.look))).size).toBe(8)
  expect(new Set(actors.map((a) => a.look.style)).size).toBe(4)
  expect(groups.some((g) => g.actors.length === 3 && g.actors.every((a) => a.look.running))).toBe(true)
  expect(new Set(people.map((p) => p.action))).toEqual(new Set(['sit', 'stand', 'walk', 'run']))
  for (const { actors } of groups) {
    if (actors.length === 1) continue
    expect(new Set(actors.map((a) => faceFor(a.look))).size).toBe(actors.length)
    if (!actors[0].person.path) continue
    expect(new Set(actors.map((a) => a.look.stride)).size).toBe(actors.length)
    let min = Infinity,
      max = 0
    // Include both turnarounds and a seek far enough to expose cumulative drift.
    for (let i = 0; i < 2400; i++) {
      const time = i * 0.125 + (i > 2100 ? 24000 : 0)
      for (const actor of actors) actor.sample(time)
      for (let a = 1; a < actors.length; a++)
        for (let b = 0; b < a; b++) {
          const d = horizontal(actors[a].state, actors[b].state)
          min = Math.min(min, d)
          max = Math.max(max, d)
        }
    }
    expect(min).toBeGreaterThan(0.97)
    expect(max).toBeLessThan(2.84)
  }
})

it('shares the leash anchor with the dog and leaves a gap for paws in the forest floor', () => {
  const site = dogs[0]
  const handlers: (typeof people)[number][] = []
  const coat = new MeshBasicMaterial()
  const { mesh } = hound(site, handlers, coat)
  const planned = people.filter((p) => p.group === 1965)
  for (const [i, p] of handlers.entries()) expect(planned[i]).toMatchObject(p)
  mesh.geometry.dispose()
  mesh.skeleton.dispose()
  coat.dispose()
  const discs = groundExclusions(road)
  for (const q of [site, ...planned]) {
    expect(discs.some((d) => Math.hypot(d.x - q.x, d.z - q.z) + 0.4 < d.radius)).toBe(true)
  }
})

it('seats each visitor on a real slat and plants shoes on the compacted soil below it', () => {
  const seats = new Builder()
  const soil = new Tracks()
  for (const site of places)
    if (people.some((p) => p.bench === site[0])) furnish(seats, soil, ground, site)
  const material = new MeshBasicMaterial()
  const meshes = [new Mesh(seats.build().geometry, material), new Mesh(soil.build(), material)]
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0), 0, 1.5)
  const place = footing(ground)
  const pose = createRig()
  try {
    for (const { look, state } of walks(people)
      .flatMap((g) => g.actors)
      .filter((a) => a.look.sitting)) {
      const { x, y, z, heading } = state
      ray.ray.origin.set(x, y + 0.9, z)
      expect(ray.intersectObjects(meshes)[0]?.point.y).toBeCloseTo(y + seat, 2)
      const joints = pose(look, state, 0)
      place.place(state, look, joints, 0)
      const u = x - 0.53 * Math.sin(heading),
        v = z - 0.53 * Math.cos(heading)
      ray.ray.origin.set(u, y + 0.19, v)
      expect(ray.intersectObjects(meshes)[0]?.point.y).toBeCloseTo(place.floor(u, v), 2)
    }
  } finally {
    for (const mesh of meshes) mesh.geometry.dispose()
    material.dispose()
  }
})

it('fits heels and toes to a bank while preserving the upper body and gear', () => {
  const bank = (x: number, z: number) => 0.125 * x - 0.069 * z
  const place = footing(bank)
  const rig = createRig()
  const actor = walks(people)
    .flatMap((g) => g.actors)
    .find((a) => a.person.role === 'map')!
  const { state, look } = actor
  look.phone = true
  state.y = bank(state.x, state.z)
  let worst = 0
  for (let i = 0; i < 32; i++) {
    state.heading = (i * Math.PI) / 16
    const c = Math.cos(state.heading),
      s = Math.sin(state.heading)
    const joints = rig(look, state, i)
    place.place(state, look, joints, i)
    expect(joints[phone].elements[15]).toBe(1)
    expect(joints[pack].elements[15]).toBe(1)
    for (const side of [0, 1])
      for (const toe of [-soleFront, soleBack]) {
        const q = new Vector3((2 * side - 1) * hipX, -0.95, toe).applyMatrix4(
          joints[bone.foot + side * sideOffset],
        )
        const x = state.x + q.x * look.width * c + q.z * look.height * s
        const z = state.z - q.x * look.width * s + q.z * look.height * c
        worst = Math.max(worst, Math.abs(bank(x, z) - state.y - q.y * look.height))
        expect(place.floor(x, z)).toBeCloseTo(bank(x, z), 5)
      }
  }
  expect(worst).toBeLessThan(0.003)
})

it('keeps planted shoes still through both turns, on soil and on raised paths', () => {
  const rig = createRig()
  const place = footing(ground)
  const cast = walks(people)
    .flatMap((g) => g.actors)
    .filter((a) => a.person.path)
  let raised = 0,
    contacts = 0,
    jump = 0,
    slip = 0
  for (const { person, look } of cast) {
    const sample = createMotion(person, look.speed)
    const { duration } = sample(0).trip!
    const scale = new Vector3(look.width, look.height, look.height)
    // Heel and toe of both shoes in the world, and their height over the path.
    const soles = (t: number) => {
      const state = sample(t)
      const joints = rig(look, state, t)
      place.place(state, look, joints, t)
      return [0, 1].flatMap((side) =>
        [-soleFront, soleBack].map((toe) => {
          const at = new Vector3((2 * side - 1) * hipX, -0.95, toe)
            .applyMatrix4(joints[bone.foot + side * sideOffset])
            .multiply(scale)
            .applyAxisAngle(new Vector3(0, 1, 0), state.heading)
            .add(state)
          return { at, down: at.y - place.floor(at.x, at.z) < 0.0005 }
        }),
      )
    }
    const move = (a: ReturnType<typeof soles>, b: typeof a) =>
      a.map((q, i) => (q.down && b[i].down ? q.at.distanceTo(b[i].at) : 0))
    const { x, y, z } = sample(duration)
    if (y - ground(x, z) > 0.17) raised++
    for (const start of [duration, 2 * duration + 1.14]) {
      // The switch between walking and turning takes no time, so it may not move a shoe.
      for (const t of [start, start + 1.14]) {
        const a = soles(t - 1e-5),
          b = soles(t + 1e-5)
        a.forEach((q, i) => (jump = Math.max(jump, q.at.distanceTo(b[i].at))))
      }
      let last = soles(start)
      for (let i = 1; i <= 68; i++) {
        const next = soles(start + (i * 1.14) / 68)
        slip = Math.max(slip, ...move(last, next))
        contacts += next.filter((q) => q.down).length
        last = next
      }
    }
  }
  expect(raised).toBeGreaterThan(10)
  expect(contacts).toBeGreaterThan(100 * cast.length)
  expect(jump).toBeLessThan(0.0005)
  expect(slip).toBeLessThan(0.001)
})

it('registers the actual face, clothing and contact passes before the first encounter', () => {
  const faces = Array.from({ length: 8 }, () => ({
    map: new Texture<ImageBitmap>(),
    geometry: new BufferGeometry(),
    reference: new Color(),
  }))
  const stage = createHavelPeople(road, ground, faces)
  try {
    stage.update(-20000, 20000, 3)
    const draws = stage.warmup?.() ?? []
    const people = stage.root.children.filter(
      (m): m is InstancedMesh<BufferGeometry, MeshStandardMaterial> => m instanceof InstancedMesh,
    )
    expect(people.length).toBeGreaterThan(8)
    expect(draws).toEqual([
      ...people,
      stage.root.children.find((m) => m.name === 'Havelrunde · Bodenkontakt'),
    ])
    expect(
      people.filter((m) => m.material.map && faces.some((page) => page.map === m.material.map)),
    ).toHaveLength(8)
    expect(people.every((m) => !m.visible && !m.count && m.customDepthMaterial)).toBe(true)
    expect(stage.root.visible).toBe(false)
  } finally {
    stage.dispose()
  }
})

it('seeks without walking through skipped frames and releases the shared batches and skeleton once', () => {
  const parent = new Group()
  const stage = createHavelPeople(road, ground, [])
  parent.add(stage.root)
  const bodies = stage.root.children.filter((m): m is InstancedMesh => m instanceof InstancedMesh)
  const dog = stage.root.children.find((m): m is SkinnedMesh => m instanceof SkinnedMesh)!
  const freed = vi.fn()
  const meshes = stage.root.children.filter((m): m is Mesh => m instanceof Mesh)
  for (const m of meshes) m.geometry.addEventListener('dispose', freed)
  const skeleton = vi.spyOn(dog.skeleton, 'dispose')
  const { x, z } = dogs[0]
  function frame(t: number) {
    stage.update(x, z, t)
    return bodies.flatMap((b) => Array.from(b.instanceMatrix.array.slice(0, b.count * 16)))
  }
  const first = frame(18.5)
  expect(first.length).toBeGreaterThanOrEqual(32)
  expect(dog.visible).toBe(true)
  const nose = dog.skeleton.bones.find((b) => b.name === 'Nose')!
  const pose = nose.quaternion.clone()
  frame(427)
  expect(nose.quaternion.equals(pose)).toBe(false)
  stage.update(-20000, 20000, 3)
  expect(stage.root.visible).toBe(false)
  expect(frame(18.5)).toEqual(first)
  expect(nose.quaternion.equals(pose)).toBe(true)
  stage.dispose()
  stage.dispose()
  stage.update(x, z, 0)
  expect(freed).toHaveBeenCalledTimes(meshes.length)
  expect(skeleton).toHaveBeenCalledOnce()
  expect(parent.children).toHaveLength(0)
  expect(stage.root.children).toHaveLength(0)
}, 20000)
