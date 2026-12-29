import {
  Box3,
  type BufferGeometry,
  Color,
  DataTexture,
  Group,
  Mesh,
  MeshStandardMaterial,
  type MeshPhysicalMaterial,
  SkinnedMesh,
  Vector3,
} from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createJerseyPreview, createRider } from './index'
import type { RiderStyle } from './index'
import { printUV } from './print'
import { crankLength, hood, pedalWidth, tireRadius } from './bicycle'

const style: RiderStyle = {
  jersey: '#ff4523',
  bike: '#f5efdf',
  skin: '#bd7855',
  helmet: '#1c2028',
  build: 'regular',
  wheels: 'aero',
}

describe('createRider', () => {
  // Her braid costs about 6,000 triangles, and the club print adds a few more.
  it.each([
    ['man', 'aero'],
    ['man', 'classic'],
    ['woman', 'aero'],
    ['woman', 'classic'],
  ] as const)('draws the %s on %s wheels twice within the budget', (athlete, wheels) => {
    const rider = createRider({ ...style, athlete, wheels, kit: 'club' })
    let triangles = 0
    rider.root.traverse((node) => {
      if (node instanceof Mesh) triangles += node.geometry.index!.count / 3
    })
    rider.dispose()
    expect(2 * triangles).toBeLessThan(200000)
  })

  it.each(['aero', 'classic'] as const)(
    'grounds both %s wheels and stays within the render budget',
    (wheels) => {
      const rider = createRider({ ...style, wheels })
      let triangles = 0,
        calls = 0
      rider.root.traverse((node) => {
        if (!(node instanceof Mesh)) return
        const geometry: BufferGeometry = node.geometry
        triangles += geometry.index!.count / 3
        calls += 1
        expect(node.castShadow && node.receiveShadow).toBe(true)
        for (const attr of ['position', 'normal', 'color']) {
          expect(geometry.attributes[attr].array.every(Number.isFinite)).toBe(true)
        }
        for (const poses of Object.values(geometry.morphAttributes)) {
          for (const attr of poses ?? []) {
            expect(attr.count).toBe(geometry.attributes.position.count)
            expect(attr.array.every(Number.isFinite)).toBe(true)
          }
        }
        if (node.material.map) {
          expect(geometry.attributes.uv.count).toBe(geometry.attributes.position.count)
          expect(geometry.attributes.uv.array.every(Number.isFinite)).toBe(true)
        }
        if (node instanceof SkinnedMesh) {
          expect(geometry.attributes.skinWeight.count).toBe(geometry.attributes.position.count)
          const limit = node.skeleton.bones.length
          expect(geometry.attributes.skinIndex.array.every((i: number) => i < limit)).toBe(true)
          expect(geometry.attributes.skinWeight.array.every((w: number) => w >= 0 && w <= 1)).toBe(true)
        }
      })
      // Include a full second pass for the directional light's shadow map.
      expect(2 * triangles).toBeLessThan(200000)
      expect(2 * calls).toBeLessThanOrEqual(72)
      const front = new Box3().setFromObject(rider.root.getObjectByName('Front wheel')!, true)
      const rear = new Box3().setFromObject(rider.root.getObjectByName('Rear wheel')!, true)
      expect(front.min.y).toBeCloseTo(0, 6)
      expect(rear.min.y).toBeCloseTo(0, 6)
      expect(front.min.z).toBeCloseTo(-rear.max.z, 6)
      expect(front.max.z).toBeLessThan(0)
      rider.dispose()
    },
  )

  it.each(['aero', 'classic'] as const)(
    'keeps the loaded %s tread on the ground through full seated and sprint cycles',
    (wheels) => {
      const rider = createRider({ ...style, wheels })
      const tires = rider.root.getObjectsByProperty('name', 'Tyre and sidewalls') as Mesh[]
      expect(tires).toHaveLength(2)
      expect(tireRadius).toBe(0.34)
      const point = new Vector3()
      for (const effort of [0, 1]) {
        let maxGap = 0,
          penetration = 0
        for (let frame = 0; frame < 180; frame++) {
          rider.update(1 / 270, 10.6, 90, effort)
          rider.root.updateMatrixWorld()
          for (const tire of tires) {
            const position = tire.geometry.getAttribute('position')
            let min = Infinity
            for (let i = 0; i < position.count; i++) {
              point.fromBufferAttribute(position, i).applyMatrix4(tire.matrixWorld)
              min = Math.min(min, point.y)
            }
            maxGap = Math.max(maxGap, min)
            penetration = Math.max(penetration, -min)
          }
        }
        expect(maxGap).toBeLessThan(1e-6)
        expect(penetration).toBeLessThan(1e-6)
      }
      rider.dispose()
    },
  )

  it('shares each skeleton across the skin and fabric and frees the swatches exactly once', () => {
    const rider = createRider(style)
    const mesh = (name: string) =>
      rider.root.getObjectByName(name) as Mesh<BufferGeometry, MeshStandardMaterial>
    const skin = mesh('Face and ears').material
    const knit = mesh('Right leg').material
    const carbon = mesh('Carbon rim and spokes').material
    for (const limb of ['Right leg', 'Left leg', 'Right arm', 'Left arm']) {
      const cloth = mesh(limb)
      const body = mesh(limb + ' skin')
      if (!(cloth instanceof SkinnedMesh && body instanceof SkinnedMesh)) throw new Error(limb)
      expect(body.material === skin).toBe(true)
      expect(body.material === cloth.material).toBe(false)
      expect(body.skeleton === cloth.skeleton).toBe(true)
      const joint = body.skeleton.bones[3]
      for (let i = 0; i < 8; i++) {
        rider.update(1 / 12, 9.5, 90, 1)
        const [, a, b] = body.skeleton.bones
        expect(joint.position.distanceTo(b.position)).toBeLessThan(1e-8)
        expect(joint.quaternion.angleTo(a.quaternion)).toBeCloseTo(
          a.quaternion.angleTo(b.quaternion) / 2,
          6,
        )
      }
    }
    const finish = mesh('Aero frame and fork').material as MeshPhysicalMaterial
    expect(finish.clearcoat).toBeGreaterThan(0.5)
    expect(mesh('Carbon outsole').material === carbon).toBe(true)
    const frees = [skin, knit, carbon].map((material) => {
      expect(material.map).toBeInstanceOf(DataTexture)
      expect(material.map?.generateMipmaps).toBe(true)
      return vi.spyOn(material.map!, 'dispose')
    })
    rider.dispose()
    for (const free of frees) expect(free).toHaveBeenCalledOnce()
  })

  it.each(['slim', 'regular', 'strong'] as const)(
    'keeps the %s build attached during a sprint',
    (build) => {
      const rider = createRider({ ...style, build })
      const { root } = rider
      root.position.set(1, 2, -3)
      root.rotation.y = 0.8
      for (let frame = 0; frame <= 32; frame++) {
        if (frame) rider.update(1 / 48, 12, 90, 1)
        root.updateMatrixWorld()
        const crank = root.getObjectByName('Crank')!
        for (const side of [-1, 1]) {
          const name = side > 0 ? 'Right' : 'Left'
          const shoe = root.getObjectByName(name + ' shoe')!
          const spindle = crank.localToWorld(new Vector3(side * pedalWidth, 0, -side * crankLength))
          expect(spindle.distanceTo(shoe.getWorldPosition(new Vector3()))).toBeLessThan(1e-6)
          const leg = root.getObjectByName(name + ' leg') as SkinnedMesh
          const ankle = shoe.localToWorld(new Vector3(0, 0.099, 0.116))
          const shinEnd = leg.skeleton.bones[2].localToWorld(new Vector3(0, -0.433, 0))
          expect(shinEnd.distanceTo(ankle)).toBeLessThan(0.0001)
          const arm = root.getObjectByName(name + ' arm') as SkinnedMesh
          const hand = arm.parent!.localToWorld(hood(side).add(new Vector3(0, 0.022, 0.083)))
          const wrist = arm.skeleton.bones[2].localToWorld(new Vector3(0, -0.262, 0))
          expect(wrist.distanceTo(hand)).toBeLessThan(0.0001)
        }
      }
      rider.dispose()
    },
  )

  it.each(['slim', 'regular', 'strong'] as const)(
    'keeps the %s sleeve edges on the jersey in motion',
    (build) => {
      const rider = createRider({ ...style, build, kit: 'rhein' })
      const shirt = garment(rider.root)
      const body = shirt.geometry.getAttribute('position')
      const uv = shirt.geometry.getAttribute('uv')
      const points = Array.from({ length: body.count }, (_, i) =>
        new Vector3().fromBufferAttribute(body, i),
      ).filter((_, i) => uv.getX(i) > 0)
      // Only the first sleeve ring has full weight on the torso bone.
      for (const [effort, drink] of [
        [0, 0],
        [0.5, 0],
        [1, 0],
        [0.5, 0.15],
        [1, 0.32],
        [1, 0.5],
      ]) {
        rider.update(0.181, 12, 93, effort, drink)
        rider.root.updateMatrixWorld()
        for (const name of ['Left arm', 'Right arm']) {
          const arm = rider.root.getObjectByName(name) as SkinnedMesh
          const local = shirt.matrixWorld.clone().invert().multiply(arm.matrixWorld)
          const indices = arm.geometry.getAttribute('skinIndex')
          const weights = arm.geometry.getAttribute('skinWeight')
          let samples = 0
          for (let i = 0; i < weights.count; i++) {
            if (indices.getX(i) !== 0 || weights.getX(i) !== 1) continue
            const p = arm.getVertexPosition(i, new Vector3()).applyMatrix4(local)
            expect(points.some((q) => q.distanceToSquared(p) < 1e-12)).toBe(true)
            samples++
          }
          expect(samples).toBeGreaterThanOrEqual(24)
        }
      }
      rider.dispose()
    },
  )

  it('applies each optional dye to its own surfaces and preserves the original enamel', () => {
    const custom = {
      bib: '#662255',
      socks: '#a21135',
      shoes: '#21daf1',
      gloves: '#aae32c',
      tape: '#ffa823',
      bottle: '#6f5434',
    }
    const rider = createRider({ ...style, ...custom })
    const original = createRider(style)
    function swatches(root: Group, name: string) {
      const meshes = root.getObjectsByProperty('name', name) as Mesh[]
      return meshes.map((mesh) => {
        const attr = mesh.geometry.getAttribute('color')
        const found = new Set<number>()
        for (let i = 0; i < attr.count; i++) {
          found.add(new Color(attr.getX(i), attr.getY(i), attr.getZ(i)).getHex())
        }
        return found
      })
    }
    function check(name: string, count: number, defaults: number[], dyes: string[]) {
      const stock = swatches(original.root, name),
        changed = swatches(rider.root, name)
      expect(changed).toHaveLength(count)
      for (const set of stock) for (const color of defaults) expect(set.has(color)).toBe(true)
      for (const set of changed)
        for (const dye of dyes) expect(set.has(new Color(dye).getHex())).toBe(true)
    }
    check('Left leg', 1, [0x292d39, 0xf2f1e9], [custom.bib, custom.socks])
    check('Right leg', 1, [0x292d39, 0xf2f1e9], [custom.bib, custom.socks])
    check('Shoes and cleats', 2, [0xf2f1e9], [custom.shoes])
    check('Glove and fingers', 2, [0x20232e], [custom.gloves])
    check('Contact points and cages', 1, [0x23252b, 0x505560], [custom.tape, custom.bottle])
    check('Down tube bottle', 1, [0xe7e6df], [custom.bottle])
    const frame = 'Aero frame and fork'
    expect(swatches(rider.root, frame)).toEqual(swatches(original.root, frame))
    rider.dispose()
    original.dispose()
  })

  it('integrates motion consistently across frame rates', () => {
    const low = createRider(style),
      high = createRider(style)
    for (let i = 0; i < 30; i++) low.update(1 / 30, 8.5, 83, 0.92)
    for (let i = 0; i < 120; i++) high.update(1 / 120, 8.5, 83, 0.92)
    low.root.updateMatrixWorld()
    high.root.updateMatrixWorld()
    for (const name of ['Front wheel', 'Crank', 'Right shoe', 'Left shoe', 'Jersey', 'Head']) {
      const first = low.root.getObjectByName(name)!.matrixWorld.elements
      const second = high.root.getObjectByName(name)!.matrixWorld.elements
      first.forEach((value, i) => expect(value).toBeCloseTo(second[i], 8))
    }
    low.dispose()
    high.dispose()
  })

  it('steers around the front axle and follows the bend with the gaze while coasting', () => {
    const rider = createRider(style)
    const front = rider.root.getObjectByName('Front wheel')!
    const rear = rider.root.getObjectByName('Rear wheel')!
    const head = rider.root.getObjectByName('Head')!
    for (const curve of [-0.025, 0.025, 0]) {
      rider.update(0, 9.5, 0, 0, 0, curve)
      expect(front.rotation.y).toBeCloseTo(Math.atan(1.004 * curve), 7)
      expect(rear.rotation.y).toBe(0)
      expect(head.rotation.y).toBeCloseTo(3.6 * curve)
    }
    rider.update(0, 0, 0, 0, 0, 0.025)
    expect(front.rotation.y).toBe(0)
    expect(head.rotation.y).toBe(0)
    rider.dispose()
  })

  it('coasts independently of the crank and releases GPU resources', () => {
    const rider = createRider(style)
    const parent = new Group()
    parent.add(rider.root)
    rider.update(0.25, tireRadius * 4, 0, 0)
    expect(rider.root.getObjectByName('Rear wheel')!.rotation.x).toBeCloseTo(-1)
    expect(rider.root.getObjectByName('Crank')!.rotation.x).toBeCloseTo(0)
    const leg = rider.root.getObjectByName('Left leg') as SkinnedMesh
    const release = vi.spyOn(leg.skeleton, 'dispose')
    const geometry = vi.spyOn(leg.geometry, 'dispose')
    rider.dispose()
    expect(release).toHaveBeenCalledOnce()
    expect(geometry).toHaveBeenCalledOnce()
    expect(parent.children).toHaveLength(0)
  })

  it('can seek an old pose without advancing the live wheel or crank clocks', () => {
    const rider = createRider(style)
    const front = rider.root.getObjectByName('Front wheel')!
    const crank = rider.root.getObjectByName('Crank')!
    const head = rider.root.getObjectByName('Head')!
    rider.update(0.25, tireRadius * 4, 60, 0.4)
    const recorded = [front.rotation.x, crank.rotation.x, ...head.quaternion.toArray()]
    const at = { seconds: 6.24, along: 45.3, phase: 2.45 }
    rider.seek(at, 8, 92, 0.6, 0.02, 0.13)
    expect(crank.rotation.x).toBeCloseTo(-at.phase)
    expect(front.rotation.x).toBeCloseTo(-((at.along / tireRadius) % (2 * Math.PI)))
    const pose = head.quaternion.toArray()
    rider.seek({ seconds: 0, along: 0, phase: 0 }, 0, 0, 0, 0, 0)
    rider.seek(at, 8, 92, 0.6, 0.02, 0.13)
    expect(head.quaternion.toArray()).toEqual(pose)
    rider.update(0, tireRadius * 4, 60, 0.4)
    expect([front.rotation.x, crank.rotation.x, ...head.quaternion.toArray()]).toEqual(recorded)
    rider.dispose()
  })
})

function garment(root: Group) {
  return root.getObjectByName('Jersey, pockets and binding') as Mesh<
    BufferGeometry,
    MeshStandardMaterial
  >
}

describe('createJerseyPreview', () => {
  it.each(['slim', 'regular', 'strong'] as const)(
    'centres the %s shirt upright with no body or bike',
    (build) => {
      const card = createJerseyPreview({ ...style, build })
      const shirt = garment(card.root)
      const meshes: Mesh[] = []
      card.root.traverse((node) => {
        if (node instanceof Mesh) meshes.push(node)
      })
      expect(meshes).toHaveLength(1)
      expect(meshes[0]).toBe(shirt)
      expect(shirt).not.toBeInstanceOf(SkinnedMesh)
      expect(shirt.geometry.index!.count / 3).toBeLessThan(10000)
      const bounds = new Box3().setFromObject(card.root, true)
      expect(bounds.getCenter(new Vector3()).length()).toBeLessThan(1e-6)
      const size = bounds.getSize(new Vector3())
      expect(size.x).toBeGreaterThan(0.61)
      expect(size.y).toBeCloseTo(0.53, 2)
      expect(size.z).toBeLessThan(0.3)
      const points = shirt.geometry.getAttribute('position')
      const uv = shirt.geometry.getAttribute('uv')
      let pockets = 0,
        collar = 0
      for (let i = 0; i < points.count; i++) {
        const point = new Vector3().fromBufferAttribute(points, i).applyMatrix4(shirt.matrixWorld)
        if (point.y > 0.245 && Math.abs(point.x) < 0.09 && uv.getX(i) > 0) collar++
        if (point.z > 0.07 && point.y < -0.055 && uv.getX(i) > 0.1 && uv.getX(i) < 0.28) pockets++
      }
      expect(collar).toBeGreaterThan(20)
      expect(pockets).toBeGreaterThan(100)
      card.dispose()
      expect(card.root.children).toHaveLength(0)
    },
  )

  it.each(['solid', 'rhein', 'leader', 'tide', 'alpine', 'violet', 'club'] as const)(
    'shares the %s print with the riding pose and releases it only after the last user',
    (kit) => {
      const card = createJerseyPreview({ ...style, kit })
      const rider = createRider({ ...style, kit })
      const shirt = garment(card.root)
      const torso = garment(rider.root)
      const { map, normalMap } = shirt.material
      expect(map).toBeInstanceOf(DataTexture)
      expect(normalMap).toBeInstanceOf(DataTexture)
      expect(map === torso.material.map).toBe(true)
      expect(normalMap === torso.material.normalMap).toBe(true)
      const image = (map as DataTexture).image
      expect(image.width * image.height * 4).toBeLessThanOrEqual(8 * 1024 * 1024)
      expect(map!.generateMipmaps && normalMap!.generateMipmaps).toBe(true)
      const arms = ['Left arm', 'Right arm'].map(
        (name) => rider.root.getObjectByName(name) as SkinnedMesh<BufferGeometry, MeshStandardMaterial>,
      )
      for (const mesh of [shirt, torso, ...arms]) {
        const { geometry } = mesh
        const uv = geometry.getAttribute('uv')
        expect(uv.count).toBe(geometry.getAttribute('position').count)
        expect(uv.array.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)).toBe(true)
        expect(mesh.material.map === map).toBe(true)
      }
      const release = vi.spyOn(map!, 'dispose')
      const releaseKnit = vi.spyOn(normalMap!, 'dispose')
      const releaseMaterial = vi.spyOn(torso.material, 'dispose')
      card.dispose()
      expect(release).not.toHaveBeenCalled()
      expect(releaseKnit).not.toHaveBeenCalled()
      rider.update(0.25, 8, 90, 1)
      rider.dispose()
      expect(release).toHaveBeenCalledOnce()
      expect(releaseKnit).toHaveBeenCalledOnce()
      expect(releaseMaterial).toHaveBeenCalledOnce()
    },
  )

  it('keeps the custom colour independent from other live cards and the five fixed designs', () => {
    const dyes = new Set<string>()
    const card = createJerseyPreview(style)
    const atlas = garment(card.root).material.map!
    const same = createJerseyPreview({ ...style, kit: 'solid' })
    expect(garment(same.root).material.map === atlas).toBe(true)
    same.dispose()
    for (const kit of ['solid', 'rhein', 'leader', 'tide', 'alpine', 'violet'] as const) {
      const other = createJerseyPreview({ ...style, jersey: '#2a7f55', kit })
      const map = garment(other.root).material.map as DataTexture
      expect(map === atlas).toBe(false)
      const [u, v] = printUV(0, 594, 'back')
      const { data, width, height } = map.image
      const start = 4 * (Math.floor(v * height) * width + Math.floor(u * width))
      const rgb = Array.from(data!.slice(start, start + 3))
      if (kit === 'solid') expect(rgb).toEqual([0x2a, 0x7f, 0x55])
      dyes.add(rgb.join(','))
      other.dispose()
    }
    expect(dyes.size).toBe(6)
    card.dispose()
  })
})
