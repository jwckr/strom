import {
  BufferGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Texture,
  Vector3,
} from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createPeople, type Pedestrian } from './index'
import { createMotion, groupSpeeds } from './motion'
import { tailor } from './model'
import { bone, createRig, hipX, leg, sideOffset } from './rig'
import { dress } from './wardrobe'

function person(action: Pedestrian['action'], x = 0, z = 0): Pedestrian {
  return { action, x, y: 0, z, heading: 0 }
}

describe('Rheinwerft routes', () => {
  it('uses the supplied origin, climbs segments, turns in place and retraces the path', () => {
    const sample = createMotion(
      {
        ...person('walk', 5, 6),
        path: [
          { x: 5, y: 0, z: 6 },
          { x: 5, y: 1, z: 2 },
          { x: 1, y: 1, z: 2 },
        ],
      },
      1,
    )
    expect(sample(0)).toMatchObject({ x: 5, y: 0, z: 6, speedFraction: 0 })
    expect(sample(2.4).heading).toBeCloseTo(0)
    expect(sample(2.4).y).toBeCloseTo(0.5)
    expect(sample(6.4).heading).toBeCloseTo(Math.PI / 2)
    expect(sample(6.4).x).toBeCloseTo(3)
    const turn = 8.8
    expect(sample(turn)).toMatchObject({ x: 1, y: 1, z: 2, speedFraction: 0 })
    expect(sample(turn + 0.57).heading).toBeCloseTo(Math.PI)
    expect(sample(turn + 1.14).heading).toBeCloseTo(1.5 * Math.PI)
    expect(sample(turn + 1.14 + 2.4).x).toBeCloseTo(3)
    expect(sample(2 * (turn + 1.14)).z).toBeCloseTo(6)
    // A timeline seek must not depend on having rendered the earlier frames.
    expect(sample(2.4).z).toBeCloseTo(4)
  })

  it('keeps companions together only on neighbouring copies of the same route', () => {
    const route = (x: number, z = -10): Pedestrian => ({
      ...person('walk', x),
      path: [
        { x, y: 0, z },
        { x: x + 1, y: 0, z: z - 2 },
      ],
    })
    const group = [
      route(0),
      route(0.86),
      route(3.2),
      route(1.1, -8),
      { ...route(-0.9), action: 'run' as const },
    ]
    const speeds = groupSpeeds(group, [1.32, 1.42, 1.4, 1.3, 2.98])
    expect(speeds).toEqual([1.32, 1.32, 1.4, 1.3, 2.98])
    const a = createMotion(group[0], speeds[0])
    const b = createMotion(group[1], speeds[1])
    for (const t of [0.2, 4, 12, 1000]) expect(b(t).x - a(t).x).toBeCloseTo(0.86)
  })

  it('alternates pivot feet without skating at either end of the route', () => {
    const p = { ...person('walk'), path: [{ x: 0, y: 0, z: -5 }] }
    const pose = createRig()
    const sample = createMotion(p, 1)
    const outfit = dress(p, 11)
    const axis = new Vector3(0, 1, 0)
    for (const start of [5.8, 12.74]) {
      const previous = [new Vector3(), new Vector3()]
      let contacts = 0
      for (let i = 0; i <= 100; i++) {
        const time = start + (i * 1.14) / 100
        const state = sample(time)
        const joints = pose(outfit, state, time)
        for (const side of [0, 1]) {
          const sole = new Vector3((2 * side - 1) * hipX, -0.95, 0)
            .applyMatrix4(joints[bone.foot + side * sideOffset])
            .applyAxisAngle(axis, state.heading)
          if (i > 0 && sole.y < 1e-5 && previous[side].y < 1e-5) {
            expect(sole.distanceTo(previous[side])).toBeLessThan(0.001)
            contacts++
          }
          previous[side].copy(sole)
        }
      }
      expect(contacts).toBeGreaterThan(90)
    }
  })

  it('keeps stationary people at their reserved positions', () => {
    for (const action of ['stand', 'sit', 'walk', 'run'] as const) {
      const sample = createMotion({ ...person(action, 2, 4), heading: 1.6 }, 2)
      expect(sample(1000)).toMatchObject({ x: 2, z: 4, heading: 1.6, speedFraction: 0 })
    }
  })
})

describe('tailoring and gait', () => {
  it('varies scale, pigments and silhouettes deterministically', () => {
    const visitors = Array.from({ length: 100 }, (_, i) => dress(person('sit', i), i))
    expect(new Set(visitors.map((v) => v.style)).size).toBe(4)
    expect(new Set(visitors.map((v) => v.palette.join())).size).toBeGreaterThan(70)
    expect(visitors.some((v) => v.cup && v.glasses)).toBe(true)
    expect(visitors[6]).toEqual(dress(person('sit', 6), 6))
    for (const style of [0, 1, 2, 3]) {
      const g = tailor(2, style)
      g.computeBoundingBox()
      expect(g.boundingBox!.getSize(new Vector3()).y).toBeGreaterThan(1.69)
      expect(g.boundingBox!.getSize(new Vector3()).x).toBeLessThan(0.56)
      expect([...g.getAttribute('normal').array].every(Number.isFinite)).toBe(true)
      g.dispose()
    }
  })

  it.each(['walk', 'run'] as const)('plants both shoes during the %s cycle', (action) => {
    const pose = createRig()
    const outfit = { ...dress(person(action), 2), phase: 0 }
    const model = tailor(2, outfit.style)
    const vertices = model.getAttribute('position')
    const binding = model.getAttribute('figureJoints')
    const shoes = [0, sideOffset].map((offset) => {
      const points: Vector3[] = []
      for (let i = 0; i < vertices.count; i++) {
        if (binding.getX(i) === bone.foot + offset)
          points.push(new Vector3().fromBufferAttribute(vertices, i))
      }
      return points
    })
    let clearance = 0
    const support = action === 'run' ? 0.32 : 0.61
    const planted: number[][] = [[], []]
    for (let i = 0; i < 100; i++) {
      const distance = (i * outfit.stride) / 100
      const state = { ...person(action), speedFraction: 1, slope: 0, turn: 0, distance }
      const joints = pose(outfit, state, distance / outfit.speed)
      for (const side of [0, 1]) {
        const phase = ((i + 50 * side) % 100) / 100
        const joint = joints[bone.foot + side * sideOffset]
        const hip = new Vector3((2 * side - 1) * hipX, 0, 0).applyMatrix4(joints[bone.pelvis])
        const ankle = new Vector3((2 * side - 1) * hipX, -2 * leg, 0).applyMatrix4(joint)
        expect(ankle.distanceTo(hip)).toBeLessThan(2 * leg - 0.001)
        const sole = Math.min(...shoes[side].map((v) => v.clone().applyMatrix4(joint).y))
        expect(sole).toBeGreaterThan(-0.002)
        if (phase <= support) expect(sole).toBeLessThan(0.002)
        clearance = Math.max(clearance, sole)
        if (phase > 0.115 && phase < (action === 'run' ? 0.14 : 0.4)) {
          planted[side].push(-ankle.z + (phase * outfit.stride) / outfit.height)
        }
      }
    }
    for (const stand of planted) {
      expect(stand.length).toBeGreaterThan(1)
      for (const d of stand) expect(d).toBeCloseTo(planted[0][0], 4)
    }
    expect(clearance).toBeGreaterThan(action === 'run' ? 0.12 : 0.03)
    model.dispose()
  })

  it.each(['walk', 'run'] as const)(
    'pushes off without a jerk of the %s knee at any grade',
    (action) => {
      const rate = 240
      const pose = createRig()
      const span = action === 'run' ? 18 : 10
      for (const slope of [-0.08, -0.036, 0, 0.036, 0.08])
        for (const index of [2, 3, 7]) {
          const p = { ...person(action), path: [{ x: 0, y: span * slope, z: -span }] }
          const outfit = dress(p, index)
          const sample = createMotion(p, outfit.speed)
          const { duration } = sample(0).trip!
          const scale = new Vector3(outfit.width, outfit.height, outfit.height)
          for (const side of [0, 1]) {
            const track: Vector3[] = []
            for (let t = 0; t < duration; t += 1 / rate) {
              const state = sample(t)
              const thigh = pose(outfit, state, t)[bone.thigh + side * sideOffset]
              const knee = new Vector3((2 * side - 1) * hipX, -leg, 0).applyMatrix4(thigh)
              track.push(knee.multiply(scale).add(state))
            }
            const speed = track.slice(1).map((q, i) => q.clone().sub(track[i]).multiplyScalar(rate))
            expect(speed.length).toBeGreaterThan(rate)
            // Two frames, 8 ms, from the first step to the last. A shoe that leaves
            // the ground at full speed reaches more than 4 m/s here.
            for (let i = 2; i < speed.length; i++)
              expect(speed[i].distanceTo(speed[i - 2]), `${slope} ${index} ${i}`).toBeLessThan(1.8)
          }
        }
    },
  )

  it('swings a turning shoe out to the side before lowering it on the spot', () => {
    const p = { ...person('run'), path: [{ x: 0, y: 0, z: -8 }] }
    const pose = createRig()
    const outfit = dress(p, 3)
    const sample = createMotion(p, outfit.speed)
    const { duration } = sample(0).trip!
    const axis = new Vector3(0, 1, 0)
    const prev = [new Vector3(), new Vector3()]
    let lowering = 0,
      highest = 0
    for (let t = duration; t < duration + 1.14; t += 1 / 240) {
      const state = sample(t)
      const joints = pose(outfit, state, t)
      for (const side of [0, 1]) {
        const sole = new Vector3((2 * side - 1) * hipX, -0.95, 0)
          .applyMatrix4(joints[bone.foot + side * sideOffset])
          .multiply(new Vector3(outfit.width, outfit.height, outfit.height))
          .applyAxisAngle(axis, state.heading)
        const old = prev[side]
        if (t > duration && sole.y < old.y - 1e-5) {
          // The last sliver of the swing can share a frame with the first descent.
          expect(Math.hypot(sole.x - old.x, sole.z - old.z)).toBeLessThan(3e-4)
          lowering++
        }
        highest = Math.max(highest, sole.y)
        old.copy(sole)
      }
    }
    expect(lowering).toBeGreaterThan(20)
    expect(highest).toBeGreaterThan(0.03)
  })

  it('places seated hips 46 cm above the ground at different body scales', () => {
    const pose = createRig()
    const o = dress(person('sit'), 0)
    const state = createMotion(person('sit'), 1)(0)
    for (const height of [0.908, 0.98, 1.068]) {
      const j = pose({ ...o, height }, state, 34)
      expect(new Vector3(0, -0.102, 0).applyMatrix4(j[bone.pelvis]).y * height).toBeCloseTo(0.46)
      for (const sign of [-1, 1]) {
        const shoe = j[bone.foot + (sign === 1 ? sideOffset : 0)]
        const point = new Vector3(sign * hipX, -0.95, 0).applyMatrix4(shoe)
        expect(Math.abs(point.y)).toBeLessThan(0.002)
        expect(point.z).toBeLessThan(-0.35)
      }
    }
  })
})

describe('instanced crowd', () => {
  it('prepares the promenade faces and ground contacts without placing a pedestrian', () => {
    const faces = Array.from({ length: 8 }, () => ({
      map: new Texture<ImageBitmap>(),
      geometry: new BufferGeometry(),
      reference: new Color(),
    }))
    const cast = createPeople([person('walk')], faces)
    try {
      cast.update(-20000, 20000, 3)
      const draws = cast.warmup()
      expect(draws).toEqual(cast.root.children)
      expect(draws.at(-1)?.name).toBe('Rheinwerft · Bodenkontakt')
      const batches = draws.filter(
        (draw): draw is InstancedMesh<BufferGeometry, MeshStandardMaterial> =>
          draw instanceof InstancedMesh,
      )
      expect(batches.filter((m) => faces.some((page) => page.map === m.material.map))).toHaveLength(8)
      expect(batches.every((m) => !m.visible && !m.count)).toBe(true)
    } finally {
      cast.dispose()
    }
  })

  it('moves live instances along their route while the chair contact stays at world scale', () => {
    const crowd = createPeople([
      { ...person('walk'), path: [{ x: 0, y: 1, z: -16 }] },
      { ...person('sit', 2), y: 1.75 },
    ])
    const m = new Matrix4()
    for (const time of [0, 3.2, 8]) {
      crowd.update(0, 0, time)
      let actors = 0
      for (const mesh of crowd.root.children) {
        if (!(mesh instanceof InstancedMesh)) continue
        const info = mesh.geometry.getAttribute('personInfo')
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, m)
          const position = new Vector3().setFromMatrixPosition(m)
          if (position.x === 2) {
            expect(info.getY(i) * m.elements[5] + position.y).toBeCloseTo(2.21)
          } else {
            expect(info.getY(i)).toBe(0)
            expect(position.z).toBeCloseTo(-16 * position.y)
            if (time > 0) expect(position.z).toBeLessThan(-2)
          }
          actors++
        }
      }
      expect(actors).toBe(2)
    }
    crowd.dispose()
  })

  it('can enter a distant path at its bend after skipping several minutes of motion', () => {
    const walker: Pedestrian = {
      ...person('walk', -390, -380),
      path: [
        { x: 0, y: 1.5, z: 0 },
        { x: 320, y: 0.2, z: -410 },
      ],
    }
    const crowd = createPeople([walker])
    const sample = createMotion(walker, dress(walker, 0).speed)
    const t = Math.hypot(390, 380) / dress(walker, 0).speed
    const expected = sample(t)
    crowd.update(1500, 1400, t - 5)
    expect(crowd.root.children.every((o) => !o.visible)).toBe(true)
    crowd.update(0, 0, t)
    const mesh = crowd.root.children.find((o) => o.visible && o.castShadow) as InstancedMesh
    const matrix = new Matrix4()
    mesh.getMatrixAt(0, matrix)
    expect(
      new Vector3()
        .setFromMatrixPosition(matrix)
        .distanceTo(new Vector3(expected.x, expected.y, expected.z)),
    ).toBeLessThan(1e-4)
    crowd.dispose()
  })

  it('respects world yaw, horizontal culling and the 40 m shadow boundary', () => {
    const people = createPeople([
      { ...person('stand', 0, 40), y: 130, heading: Math.PI / 2 },
      person('stand', 40.1),
      person('stand', 160),
      person('stand', 161),
    ])
    people.update(0, 0, 2)
    const batches = people.root.children.filter((o) => o.visible) as InstancedMesh[]
    const near = batches.find((o) => o.castShadow)!
    const far = batches.find((o) => !o.castShadow)!
    expect(near.count).toBe(1)
    expect(far.count).toBe(2)
    const m = new Matrix4()
    near.getMatrixAt(0, m)
    expect(new Vector3().setFromMatrixPosition(m).toArray()).toEqual([0, 130, 40])
    expect(new Vector3(0, 0, -1).transformDirection(m).x).toBeCloseTo(-1)
    people.update(1000, 1000, 3)
    expect(people.root.children.every((o) => !o.visible)).toBe(true)
    const disposed = vi.fn()
    near.geometry.addEventListener('dispose', disposed)
    people.dispose()
    expect(disposed).toHaveBeenCalledOnce()
    expect(people.root.children).toHaveLength(0)
  })

  it('keeps the nearest 60 within the triangle and draw-call budgets', () => {
    const crowd = createPeople(Array.from({ length: 260 }, (_, i) => person('stand', i * 0.75)))
    crowd.update(0, 0, 0)
    const batches = crowd.root.children.filter((o) => o.visible) as Mesh[]
    let count = 0
    let calls = 0
    let triangles = 0
    for (const mesh of batches) {
      calls += mesh.castShadow ? 2 : 1
      if (!(mesh instanceof InstancedMesh)) {
        triangles += mesh.geometry.drawRange.count / 3
        continue
      }
      count += mesh.count
      triangles += (mesh.count * mesh.geometry.index!.count) / 3
    }
    const costs = (crowd.root.children as InstancedMesh[]).map((o) => o.geometry.index!.count / 3)
    const worstCase = 8 * Math.max(...costs.slice(0, 4)) + 15 * costs[4] + 37 * costs[5] + 4 * 60
    expect(worstCase).toBeLessThan(100000)
    expect(count).toBe(60)
    expect(calls).toBeLessThan(15)
    expect(triangles).toBeLessThan(100000)
    crowd.dispose()
  })
})
