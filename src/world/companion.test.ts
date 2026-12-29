import {
  Group,
  Mesh,
  MeshBasicMaterial,
  Scene,
  Vector3,
  type Material,
  type SkinnedMesh,
  type MeshPhysicalMaterial,
} from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import type { CompanionStyle } from '../ausfahrt'
import { Follow } from '../ausfahrt/follow'
import { courseLength, encode, parse } from '../ausfahrt/protocol'
import { createRider, startRider } from '../rider'
import { STRIDE_M, TOUCHDOWN } from '../rider/halt'
import { CompanionPedals, createCompanion } from './companion'
import { circuits } from './course'
import { bankAngle, bendAt } from './cornering'
import { lamplight } from './lamplight'
import { partnerLane, preparePartnerLane } from './partnerLane'
import { offset } from './path'
import { rideCamera } from './rideCamera'

const style: CompanionStyle = {
  jersey: '#147884',
  bike: '#fcab42',
  helmet: '#ecedf3',
  skin: '#bd7855',
  build: 'slim',
  wheels: 'classic',
  athlete: 'woman',
  kit: 'club',
  trimColor: '#eaa44d',
}
const jersey = (root: Group) =>
  root.getObjectByName('Jersey, pockets and binding') as Mesh<Mesh['geometry'], MeshPhysicalMaterial>
const course = circuits.city
const at = (distanceM: number, speedMps = 8) => ({
  distanceM,
  speedMps,
  moving: speedMps > 0,
  style,
  opacity: 1,
})

it('keeps the wheels turning across the seam even in freewheel, then plants the foot and pushes off', () => {
  const pedals = new CompanionPedals()
  const lap = course.length
  for (let i = 0; i <= 60; i++) pedals.step((i * 1000) / 60, at(lap - 4 + (i * 8) / 60), 0)
  expect(pedals.cadence).toBeGreaterThan(80)
  for (let i = 1; i <= 60; i++) pedals.step(1000 + (i * 1000) / 60, at(lap + 4 + (i * 10) / 60, 10), -4)
  expect(pedals.halt.metres).toBeCloseTo(10 / 60)
  expect(pedals.cadence).toBe(0)
  expect(pedals.halt.grounded).toBe(0)
  const pause = { ...at(lap + 14), moving: false }
  pedals.step(2100, pause, 0)
  pedals.step(2900, pause, 0)
  expect(pedals.halt.metres).toBe(0)
  expect(pedals.halt.grounded).toBeGreaterThan(0)
  expect(pedals.halt.grounded).toBeLessThan(1)
  pedals.step(4200, { ...at(lap + 14, 0), moving: true }, 0)
  expect(pedals.halt.grounded).toBe(1)
  pedals.step(4300, at(lap + 14.1, 2), 0)
  expect(pedals.halt.grounded).toBeLessThan(1)
  pedals.step(6000, at(lap + 23), 0)
  expect(pedals.halt.grounded).toBe(0)
  expect(pedals.cadence).toBeGreaterThan(70)
  const waiting = new CompanionPedals()
  waiting.step(0, at(10, 0), -2)
  expect(waiting.halt.grounded).toBe(1)
})

it('keeps the planted shoe in place as the player approaches and passes a stopped partner', () => {
  const scene = new Scene()
  const contact = new Mesh(undefined, new MeshBasicMaterial())
  const lamps = lamplight([], new Group())
  const other = createCompanion(course, style, scene, lamps, contact)
  const stopped = at(300, 0)
  function draw(ms: number, ownM: number) {
    const p = course.ride(ownM, 3.8)
    other.update(ms, stopped, p, rideCamera(course, ownM, 'chase', false, p).eye, 720)
  }
  try {
    for (let i = 0; i < 120; i++) draw((i * 1000) / 60, 276)
    const bike = scene.getObjectByName('Begleitrad')!
    const shadow = bike.children[0] as Mesh<Mesh['geometry'], MeshBasicMaterial>
    const shoe = bike.getObjectByName('Left shoe')!
    const planted = shoe.getWorldPosition(new Vector3())
    const foot = new Vector3()
    let slide = 0
    for (let i = 0; i <= 180; i++) {
      draw(2000 + (i * 1000) / 60, 276 + i / 6)
      expect(bike.parent).toBe(scene)
      expect(shadow.material.opacity).toBe(1)
      slide = Math.max(slide, shoe.getWorldPosition(foot).distanceTo(planted))
    }
    expect(slide).toBeLessThan(0.001)
    draw(6000, 0)
    expect(bike.parent).toBeNull()
    draw(60_000, 300)
    expect(bike.parent).toBe(scene)
    expect(shoe.getWorldPosition(foot).distanceTo(planted)).toBeLessThan(0.001)
  } finally {
    other.dispose()
    lamps.dispose()
    contact.geometry.dispose()
    contact.material.dispose()
  }
}, 30_000)

it.each([
  ['city', 1600, 60],
  ['city', 300, 120],
  ['havel', 10685, 120],
] as const)(
  'keeps the standing leg intact after a delayed start on %s at %i m (%i Hz)',
  (id, m, hz) => {
    const course = circuits[id]
    const scene = new Scene()
    const lamps = lamplight([], new Group())
    const contact = new Mesh(undefined, new MeshBasicMaterial())
    const other = createCompanion(course, style, scene, lamps, contact)
    const p = course.ride(m - 4, 3.8)
    const { eye } = rideCamera(course, m - 4, 'cockpit', false, p)
    const follow = new Follow()
    const fix = {
      type: 'position',
      v: 1,
      from: 'aabbccdd',
      seq: 1,
      leg: 1,
      route: id,
      courseM: courseLength(id),
      distanceM: m,
      speedMps: 0,
      phase: 'paused',
    } as const
    const draw = (t: number) => other.update(t, { ...follow.figure(t), style }, p, eye, 720)
    try {
      for (let i = 0; i <= 300; i++) {
        if (i <= 180 && i % 60 === 0) follow.place({ ...fix, seq: i / 60 + 1 }, (i * 1000) / 60)
        draw((i * 1000) / 60)
      }
      const bike = scene.getObjectByName('Begleitrad')!
      const shoe = bike.getObjectByName('Left shoe')!
      const shin = (bike.getObjectByName('Left leg') as SkinnedMesh).skeleton.bones[2]
      // 4.75 s of slow riding arrive in one batch. The wheel speed needed to
      // catch up can exceed 10 m/s; the rider has only just pushed off.
      for (let i = 0; i <= 19; i++)
        follow.place({ ...fix, seq: i + 5, phase: 'riding', distanceM: m + i / 4, speedMps: 1 }, 5001)
      const v = new Vector3()
      let lowest = Infinity
      let gap = 0
      for (let i = 1; i <= hz * 0.4; i++) {
        draw(5000 + (i * 1000) / hz)
        expect(bike.parent).toBe(scene)
        bike.updateMatrixWorld(true)
        const normal = new Vector3(0, 1, 0).applyEuler(
          bike.rotation.clone().set(bike.rotation.x, bike.rotation.y, 0, 'YXZ'),
        )
        const ankle = shoe.localToWorld(new Vector3(0, 0.099, 0.116))
        gap = Math.max(gap, ankle.distanceTo(shin.localToWorld(v.set(0, -0.433, 0))))
        for (const mesh of shoe.children as Mesh[]) {
          const points = mesh.geometry.attributes.position
          for (let j = 0; j < points.count; j++)
            lowest = Math.min(
              lowest,
              v
                .fromBufferAttribute(points, j)
                .applyMatrix4(mesh.matrixWorld)
                .sub(bike.position)
                .dot(normal),
            )
        }
      }
      expect(lowest).toBeGreaterThan(-0.002)
      expect(gap).toBeLessThan(0.01)
    } finally {
      other.dispose()
      lamps.dispose()
      contact.geometry.dispose()
      contact.material.dispose()
    }
  },
  30_000,
)

it.each([30, 60, 120])('releases the foot within one stride on delayed starts at %i Hz', (hz) => {
  // Eight buffered quarter-second updates and the initial moving fix arrive
  // together. The display has to catch up by 2 m on top of the reported 1 m/s.
  const follow = new Follow()
  const pedals = new CompanionPedals()
  const start = 300
  const fix = {
    type: 'position',
    v: 1,
    from: 'aabbccdd',
    seq: 1,
    leg: 1,
    route: 'city',
    courseM: courseLength('city'),
    distanceM: start,
    speedMps: 0,
    phase: 'paused',
  } as const
  follow.place(fix, 1000)
  pedals.step(5000, { ...follow.figure(5000), style }, 0)
  expect(pedals.halt.grounded).toBe(1)
  for (let i = 0; i <= 8; i++) {
    follow.place({ ...fix, seq: i + 2, phase: 'riding', distanceM: start + i / 4, speedMps: 1 }, 5001)
  }
  for (let i = 1; i <= hz; i++) {
    const ms = 5000 + (i * 1000) / hz
    const motion = follow.figure(ms)
    expect(pedals.step(ms, { ...motion, style }, 0)).toBe(1)
    if (motion.distanceM - start > STRIDE_M) expect(pedals.halt.grounded).toBeLessThan(TOUCHDOWN)
    expect(pedals.cadence).toBeLessThan(24)
  }
})

it('freewheels through a delayed pause until the displayed position has settled', () => {
  const follow = new Follow()
  function arrive(i: number) {
    const message = parse(
      encode({
        type: 'position',
        v: 1,
        from: 'aabbccdd',
        seq: i + 1,
        leg: 1,
        route: 'city',
        courseM: courseLength('city'),
        distanceM: 300 + 2.5 * i,
        speedMps: 10,
        phase: i === 12 ? 'paused' : 'riding',
      }),
    )
    if (message?.type !== 'position') throw Error('Invalid position')
    follow.place(message, i ? 3000 : 0)
  }
  const pedals = new CompanionPedals()
  function draw(ms: number) {
    const motion = follow.figure(ms)
    pedals.step(ms, { ...motion, style }, 0)
    return motion.distanceM
  }
  arrive(0)
  for (let i = 0; i < 180; i++) draw((i * 1000) / 60)
  for (let i = 1; i <= 12; i++) arrive(i)
  const from = draw(3000)
  let rolled = 0
  for (let i = 1; i <= 120; i++) {
    const distance = draw(3000 + (i * 1000) / 60)
    rolled += pedals.halt.metres
    expect(rolled).toBeCloseTo(distance - from, 6)
    expect(pedals.halt.grounded).toBeLessThan(TOUCHDOWN)
    expect(pedals.cadence).toBe(0)
  }
  expect(rolled).toBeGreaterThan(9)
  draw(7500)
  expect(pedals.halt.grounded).toBe(1)
  for (const [ms, distance] of [
    [8000, 400],
    [8500, 300],
  ]) {
    pedals.step(ms, at(distance, 0), 0)
    expect(pedals.halt.metres).toBe(0)
    expect(pedals.halt.grounded).toBe(1)
  }
})

function shader(material: Material) {
  const program = {
    fragmentShader: '#include <alphatest_fragment>\n#include <opaque_fragment>',
    uniforms: {} as Record<string, { value: unknown }>,
  }
  material.onBeforeCompile(program as Parameters<Material['onBeforeCompile']>[0], {} as never)
  return program.uniforms
}

afterEach(() => vi.unstubAllGlobals())

it('uses the actual eye, surveyed lane, private materials and independent dusk lights', () => {
  const scene = new Scene()
  const player = createRider(style)
  const contact = new Mesh(undefined, new MeshBasicMaterial({ opacity: 0.8 }))
  const lamps = lamplight([], player.root)
  lamps.setDusk(true)
  const companion = createCompanion(
    course,
    { ...style, callsign: 'PRIVATE', raceNumber: '043' } as CompanionStyle,
    scene,
    lamps,
    contact,
  )
  const p = course.ride(1500, 3.8)
  const { eye } = rideCamera(course, p.distance, 'chase')
  const motion = { ...at(p.distance + course.length), opacity: 0.7 }
  for (let i = 0; i < 75; i++) companion.update(i * 20, motion, p, eye, 720)
  const bike = scene.getObjectByName('Begleitrad') as Group
  expect(bike.parent).toBe(scene)
  const lane = partnerLane(course, p.distance, motion.distanceM)
  const point = offset(p, lane.right)
  expect(bike.position.distanceTo(point)).toBeLessThan(1e-6)
  expect(bike.rotation.z).toBeCloseTo(bankAngle(bendAt(course, motion.distanceM), motion.speedMps))
  const other = jersey(bike)
  const own = jersey(player.root)
  // Matching the plain club atlas proves no name/number made it into the print.
  expect(other.material.map).toBe(own.material.map)
  expect(other.material).not.toBe(own.material)
  const kit = shader(other.material),
    local = shader(own.material)
  expect(kit.lampRider).not.toBe(local.lampRider)
  expect(kit.lampCells).toBe(local.lampCells)
  expect(local.companionOpacity).toBeUndefined()
  expect(kit.companionOpacity.value).toBeCloseTo(0.7)
  expect(shader(other.customDepthMaterial!).companionOpacity).toBe(kit.companionOpacity)
  expect((bike.children[0] as Mesh<Mesh['geometry'], MeshBasicMaterial>).material.opacity).toBeCloseTo(
    0.56,
  )
  expect(contact.material.opacity).toBe(0.8)
  expect(scene.children).toHaveLength(2)
  expect(scene.children[1].visible).toBe(true)
  companion.update(1500, motion, p, bike.position, 720)
  expect(scene.children).toHaveLength(0)
  const { clear } = preparePartnerLane(course)
  const s = (clear.findIndex((c) => c === 0) * course.length) / clear.length
  companion.update(1530, at(s), course.ride(s, 3.8), rideCamera(course, s, 'chase').eye, 720)
  expect(scene.children).toHaveLength(0)
  lamps.setDusk(false)
  companion.update(1600, motion, p, eye, 720)
  expect(scene.children[1].visible).toBe(false)
  const shared = vi.fn(),
    release = vi.fn()
  own.material.map!.addEventListener('dispose', shared)
  other.material.addEventListener('dispose', release)
  other.customDepthMaterial!.addEventListener('dispose', release)
  companion.dispose()
  expect(scene.children).toHaveLength(0)
  expect(release).toHaveBeenCalledTimes(2)
  expect(shared).not.toHaveBeenCalled()
  player.dispose()
  expect(shared).toHaveBeenCalledOnce()
  lamps.dispose()
  contact.geometry.dispose()
  contact.material.dispose()
}, 30000)

it('cancels the worker and ignores late replies while a distant companion costs no model', () => {
  let reply: () => void
  const terminate = vi.fn(),
    message = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: unknown) => void
      terminate = terminate
      postMessage(data: unknown) {
        message(data)
        reply = () => this.onmessage?.({ data: {} })
      }
    },
  )
  const scene = new Scene()
  const lamps = lamplight([], new Group())
  const contact = new Mesh(undefined, new MeshBasicMaterial())
  const companion = createCompanion(course, style, scene, lamps, contact)
  const p = course.at(300)
  expect(companion.matches({ ...style })).toBe(true)
  expect(companion.matches({ ...style, wheels: 'aero' })).toBe(false)
  companion.update(0, at(4400), p, p, 720)
  expect(message).not.toHaveBeenCalled()
  companion.update(100, at(300), p, p, 720)
  expect(message).toHaveBeenCalledOnce()
  companion.dispose()
  reply!()
  expect(terminate).toHaveBeenCalledOnce()
  expect(scene.children).toHaveLength(0)
  lamps.dispose()
  contact.geometry.dispose()
  contact.material.dispose()
})

it('releases the atlas when an interrupted assembly has already dressed the torso', () => {
  const player = createRider(style)
  const release = vi.fn()
  jersey(player.root).material.map!.addEventListener('dispose', release)
  const build = startRider(style)
  for (let i = 0; i < 10; i++) expect(build.step()).toBeUndefined()
  player.dispose()
  expect(release).not.toHaveBeenCalled()
  build.dispose()
  expect(release).toHaveBeenCalledOnce()
}, 30000)
