import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMotion } from '../promenade-people/motion'
import {
  ankle,
  bone,
  createRig,
  hipX,
  leg,
  seat,
  sideOffset,
  soleBack,
  soleFront,
} from '../promenade-people/rig'
import { dress } from '../promenade-people/wardrobe'
import { circuits } from '../world/course'
import { createQuay } from '../world/quay'
import type { XYZ } from '../world/path'
import { gaugePoint, quayRange } from './sections'
import { berth } from './landungsbruecke'
import { siteOf, stations } from './profile'

// The artwork is checked in the browser. Keep the actual scene graph, materials,
// instance matrices and pedestrian poses in these headless geometry tests.
beforeEach(() => {
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation((_url, done) => {
    const map = new THREE.Texture<HTMLImageElement>()
    done?.(map)
    return map
  })
  const context = new Proxy({}, { get: () => () => {} })
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function below(meshes: THREE.Object3D[], p: XYZ) {
  const ray = new THREE.Raycaster(
    new THREE.Vector3(p.x, p.y + 0.065, p.z),
    new THREE.Vector3(0, -1, 0),
    0,
    0.14,
  )
  return ray.intersectObjects(meshes, false)[0]?.point.y
}

describe('Burgplatz and Kasematten', () => {
  // Only the two inner-city courses visit Burgplatz. The long circuit
  // starts north of this promenade and has its own dike road.
  for (const course of [circuits.city, circuits.north]) {
    it('prepares the permanent quay surfaces before entering view on ' + course.id, () => {
      const quay = createQuay(course)
      try {
        quay.update(1e5, 1e5)
        expect(quay.root.visible).toBe(false)
        const surfaces = quay.warmup()
        const bank = quay.root.getObjectByName('Wellenpflaster')!.parent!
        expect(surfaces).toHaveLength(bank.children.length)
        for (const mesh of bank.children) {
          expect(surfaces).toContain(mesh)
          expect(mesh.parent).toBe(bank)
        }
        expect(surfaces.map((mesh) => mesh.name)).toEqual(
          expect.arrayContaining([
            'Wellenpflaster',
            'Kaikante',
            'Unteres Rheinwerft',
            'Kaiabdeckung',
            'Hochwassermauer',
          ]),
        )
        expect(quay.root.visible).toBe(false)
      } finally {
        quay.dispose()
      }
    })

    it('supports every seat and both soles on ' + course.id, () => {
      const quay = createQuay(course)
      const { people, root } = quay
      root.updateMatrixWorld()
      const pose = createRig()
      const floor = root.getObjectByName('Unteres Rheinwerft')!
      const normals = (floor as THREE.Mesh).geometry.getAttribute('normal')
      let up = 1
      for (let i = 0; i < normals.count; i++) up = Math.min(up, normals.getY(i))
      expect(up).toBeGreaterThan(0.99)
      const steps = root.getObjectByName('Hochwassermauer')!
      const chairs = root.getObjectByName('Rheinwerft · bistro')!
      const upper = root.getObjectByName('Wellenpflaster')!
      let onSteps = 0,
        atCafe = 0
      for (const [index, person] of people.entries()) {
        if (person.action !== 'sit') {
          for (const pt of [person, ...(person.path ?? [])]) {
            // Guests on the bastion and the double stair stand on masonry.
            expect(
              below([floor, upper], pt) ?? below([steps], pt),
              'standing or walking at ' + pt.z,
            ).toBeCloseTo(pt.y, 2)
          }
          continue
        }
        const { x, y, z, heading } = person
        quay.update(x, z)
        const stair = z < 330
        if (stair) onSteps++
        else atCafe++
        expect(below([stair ? steps : chairs], { x, y: y + seat, z }), 'seat at ' + z).toBeCloseTo(
          y + seat,
          2,
        )
        const outfit = dress(person, index)
        const joints = pose(outfit, createMotion(person, 1)(0), 0)
        const world = new THREE.Matrix4().makeRotationY(heading)
        world.scale(new THREE.Vector3(outfit.width, outfit.height, outfit.height)).setPosition(x, y, z)
        for (const side of [0, 1])
          for (const end of [-soleFront, soleBack]) {
            const foot = new THREE.Vector3((side * 2 - 1) * hipX, -2 * leg - ankle, end)
              .applyMatrix4(joints[bone.foot + sideOffset * side])
              .applyMatrix4(world)
            expect(below(stair ? [steps] : [floor, chairs], foot), 'shoe at ' + z).toBeCloseTo(foot.y, 2)
          }
      }
      expect(onSteps).toBeGreaterThanOrEqual(10)
      expect(atCafe).toBeGreaterThan(60)
      quay.dispose()
    })
  }
  it('lays horizontal stone courses on both sloping walls, including the lap seam', () => {
    const quay = createQuay(circuits.city)
    for (const name of ['Kaikante', 'Hochwassermauer']) {
      const { geometry } = quay.root.getObjectByName(name) as THREE.Mesh
      const xyz = geometry.getAttribute('position')
      const uv = geometry.getAttribute('uv')
      let panels = 0
      let maxDrift = 0
      for (let i = 0; i < xyz.count; i += 4) {
        // The tall, four-metre bays, excluding the arches and the staircases.
        if (Math.abs(xyz.getY(i + 1) - xyz.getY(i)) < 1.8) continue
        if (Math.hypot(xyz.getX(i + 1) - xyz.getX(i), xyz.getZ(i + 1) - xyz.getZ(i)) > 0.01) continue
        const width = Math.hypot(xyz.getX(i + 2) - xyz.getX(i + 1), xyz.getZ(i + 2) - xyz.getZ(i + 1))
        if (width < 3.4 || width > 4.6) continue
        panels++
        for (let j = i; j < i + 4; j++)
          maxDrift = Math.max(maxDrift, Math.abs(uv.getY(j) * 4 - xyz.getY(j)))
        expect(uv.getX(i)).toBe(uv.getX(i + 1))
        expect(uv.getX(i + 2) - uv.getX(i + 1)).toBeGreaterThan(0.75)
      }
      expect(panels).toBeGreaterThan(130)
      expect(maxDrift).toBeLessThan(0.00001)
    }
    quay.dispose()
  })

  it('terminates the quay rail on either side of the gated landing stage', () => {
    const course = circuits.city
    const quay = createQuay(course)
    const { survey } = siteOf(stations(course).at, 'rheinort')
    const rails: THREE.Object3D[] = []
    quay.root.updateMatrixWorld()
    quay.root.traverse((node) => {
      if (node.name === 'Ufer · Stab') rails.push(node)
    })
    const crossesRail = (s: number) => {
      const y = survey.frame(s, 0, 0).y + 0.99
      const start = survey.river(s, -0.6, y)
      const end = survey.river(s, -0.05, y)
      const ray = new THREE.Raycaster(
        new THREE.Vector3().copy(start),
        new THREE.Vector3().subVectors(end, start).normalize(),
        0,
        0.55,
      )
      return ray.intersectObjects(rails, false).length > 0
    }
    const { from, to } = berth.platform
    expect([from - 0.5, from + 0.3, (from + to) / 2, to - 0.3, to + 0.5].map(crossesRail)).toEqual([
      true,
      false,
      false,
      false,
      true,
    ])
    quay.dispose()
  })

  it('keeps walkers and runners along the promenade outside the four-metre cycle lane', () => {
    const quay = createQuay(circuits.city)
    for (const person of quay.people) {
      const points = [person, ...(person.path ?? [])]
      for (const [i, p] of points.entries()) {
        const next = points[i + 1] ?? p
        for (const t of [0, 0.5]) {
          const here = new THREE.Vector3().copy(p).lerp(next, t)
          expect(circuits.city.project(here).separation).toBeGreaterThan(2.55)
        }
      }
    }
    quay.dispose()
  })
  it('eases the bank into view before the terrain limit, in either direction', () => {
    const quay = createQuay(circuits.city)
    const centre = gaugePoint(circuits.city)
    const surfaces: THREE.MeshStandardMaterial[] = []
    const at = (metres: number) => quay.update(centre.x + metres, centre.z)
    try {
      at(quayRange - 1)
      quay.root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) surfaces.push(node.material)
      })
      // Only the two walks, their walls, ceramic and kerbs reach the far bank.
      expect(surfaces).toHaveLength(7)
      const versions = surfaces.map((mat) => mat.version)
      const profile = Array.from({ length: 166 }, (_, i) => quayRange + 3 - i)
      for (const [direction, steps] of [
        [1, profile],
        [-1, [...profile].reverse()],
      ] as const) {
        let last = direction > 0 ? 0 : 1
        for (const distance of steps) {
          at(distance)
          const alpha = quay.root.visible ? surfaces[0].opacity : 0
          expect(quay.root.visible).toBe(distance < quayRange)
          expect((alpha - last) * direction).toBeGreaterThanOrEqual(0)
          expect(Math.abs(alpha - last)).toBeLessThan(0.015)
          expect(surfaces.every((m) => m.opacity === alpha)).toBe(true)
          if (alpha > 0 && alpha < 1)
            expect(surfaces.every((m) => m.transparent && m.forceSinglePass)).toBe(true)
          last = alpha
        }
        expect(last).toBe(direction > 0 ? 1 : 0)
      }
      at(0)
      expect(surfaces.every((m) => m.opacity === 1 && !m.transparent && m.depthWrite)).toBe(true)
      expect(surfaces.map((mat) => mat.version)).toEqual(versions)
    } finally {
      quay.dispose()
    }
  })
  it('limits visible detail, reuses unchanged batches and releases shared resources once', () => {
    const quay = createQuay(circuits.city)
    const p = circuits.city.at(146)
    quay.update(p.x, p.z)
    const chairs = quay.root.getObjectByName('Rheinwerft · bistro') as THREE.InstancedMesh
    const version = chairs.instanceMatrix.version
    expect(chairs.count).toBeGreaterThan(10)
    quay.update(p.x + 0.5, p.z)
    expect(chairs.instanceMatrix.version).toBe(version)
    quay.update(-4000, 3000)
    expect(quay.root.visible).toBe(false)
    expect(chairs.visible).toBe(false)
    expect(chairs.count).toBe(0)
    quay.update(p.x, p.z)
    expect(chairs.instanceMatrix.version).toBeGreaterThan(version)

    const dispose = new Set<
      THREE.BufferGeometry | THREE.Material | THREE.InstancedMesh | THREE.Texture
    >()
    quay.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      if (obj instanceof THREE.InstancedMesh) dispose.add(obj)
      dispose.add(obj.geometry)
      dispose.add(obj.material)
      for (const item of Object.values(obj.material))
        if (item instanceof THREE.Texture) dispose.add(item)
    })
    const spies = [...dispose].map((resource) => vi.spyOn(resource, 'dispose'))
    quay.dispose()
    expect(quay.root.children).toHaveLength(0)
    for (const fn of spies) expect(fn).toHaveBeenCalledTimes(1)
  })
})
