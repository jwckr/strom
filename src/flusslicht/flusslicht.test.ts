import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { createHafenmund } from '../hafenmund'
import { banks } from '../hafenmund/profile'
import { circuits } from '../world/course'
import { relief } from '../world/fallback/relief'
import { createWater } from '../world/water'
import { reflection } from './reflection'
import { waveSlopes } from './spectrum'
import { waterVisibility } from './visibility'

const daylight = () => new THREE.Vector3(-0.88, 0.62, 0.59).normalize()

function setup() {
  const sun = daylight()
  const mirror = reflection(sun)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(51, 16 / 9, 0.12, 4250)
  camera.position.set(17, 6.6, 392)
  camera.lookAt(-90, 0, 410)
  const render = vi.fn((_scene: THREE.Scene, _camera: THREE.Camera) => {})
  const mock = {
    xr: { enabled: true },
    state: { buffers: { depth: { setMask: vi.fn() } } },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearAlpha: () => 0.9,
    getClearColor: (color: THREE.Color) => color.set(0x443322),
    setRenderTarget: vi.fn(),
    setClearColor: vi.fn(),
    autoClear: false,
    clear: vi.fn(),
    render,
  }
  function frame(t: number, rate = 3, visible = true) {
    camera.updateMatrixWorld()
    scene.updateMatrixWorld()
    mirror.update(mock as unknown as THREE.WebGLRenderer, scene, camera, t, rate, visible)
  }
  return { sun, mirror, scene, camera, render, mock, frame }
}

describe('Rhein', () => {
  it('mirrors only the active lamps, follows a hull and recaptures even at rest', () => {
    const { mirror, frame, render } = setup()
    const ship = new Float32Array([3, 5, 6, 0.1, 0.3, 0.2])
    mirror.setLights([
      { lamps: [{ x: 1, y: 12, z: 8 }], lampPositions: [{ x: -7, y: 17, z: 2 }] },
      { pendants: [{ x: 1, y: 8, z: 1 }] },
      { reflectionLights: ship },
    ])
    frame(0)
    const scene = render.mock.calls[0][0]
    const batch = scene.getObjectByName('Rhein · Spiegelung der Lichter') as THREE.Points
    expect(batch.visible).toBe(false)
    mirror.setDusk(true)
    frame(0)
    expect(render).toHaveBeenCalledTimes(2)
    expect(batch.visible).toBe(true)
    const p = batch.geometry.getAttribute('position')
    const rgb = batch.geometry.getAttribute('radiance')
    expect(p.count).toBe(4)
    expect([p.getX(0), p.getX(1), p.getX(2), p.getX(3)]).toEqual([1, -7, 1, 3])
    expect(rgb.getY(3)).toBeCloseTo(0.3)
    ship[0] = 3.2
    ship[4] = 0.6
    frame(1, 1)
    expect(p.getX(3)).toBeCloseTo(3.2)
    expect(rgb.getY(3)).toBeCloseTo(0.6)
    expect(p.getX(0)).toBe(1)
    mirror.setDusk(false)
    frame(1, 1)
    expect(batch.visible).toBe(false)
    const released = vi.fn()
    batch.geometry.addEventListener('dispose', released)
    mirror.setLights([])
    expect(released).toHaveBeenCalledOnce()
    expect(batch.parent).toBeNull()
    mirror.dispose()
    expect(released).toHaveBeenCalledOnce()
  })

  it('recaptures a changed lamp with a paused clock and a resting camera, then rests again', () => {
    const { mirror, frame, render } = setup()
    const tower = { reflectionLights: new Float32Array([3, 5, 6, 0, 0, 0]), reflectionRevision: 0 }
    mirror.setLights([{ lamps: [{ x: 1, y: 12, z: 8 }] }, tower])
    mirror.setDusk(true)
    for (let i = 0; i < 9; i++) frame(7)
    expect(render).toHaveBeenCalledTimes(1)
    const batch = render.mock.calls[0][0].getObjectByName('Rhein · Spiegelung der Lichter') as THREE.Points
    tower.reflectionLights[3] = 1.4
    tower.reflectionRevision++
    frame(7, 3, false)
    expect(render).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 9; i++) frame(7)
    expect(render).toHaveBeenCalledTimes(2)
    expect(batch.geometry.getAttribute('radiance').getX(1)).toBeCloseTo(1.4)
    mirror.dispose()
  })

  it('covers both courses and their far planes with a level opaque surface', () => {
    const sun = daylight()
    const { root, update, dispose } = createWater(sun)
    const scene = new THREE.Scene()
    scene.add(root)
    const box = new THREE.Box3().setFromObject(root)
    expect(box.min.y).toBe(0)
    expect(box.max.y).toBe(0)
    expect(box.min.x).toBeLessThan(-12000 - 4250)
    expect(box.min.z).toBeLessThan(-21000 - 4250)
    expect(box.max.z).toBeGreaterThan(2400 + 4250)
    expect(root.material.transparent).toBe(false)
    expect(root.material.depthWrite).toBe(true)
    const { uniforms } = root.material
    expect(uniforms.sunlight.value).toBe(sun)
    update(123.4, 5)
    expect(uniforms.seconds.value).toBe(123.4)
    const released = vi.fn()
    for (const resource of [
      root.geometry,
      root.material,
      uniforms.slopes.value,
      uniforms.mirrorColor.value.renderTarget,
    ]) {
      resource.addEventListener('dispose', released)
    }
    dispose()
    expect(root.parent).toBeNull()
    expect(released).toHaveBeenCalledTimes(4)
  })

  it('builds two repeatable, centred, non-degenerate slope fields without a DOM', () => {
    const a = waveSlopes(),
      b = waveSlopes()
    const pixels = a.image.data as Uint8Array
    expect(pixels.byteLength).toBe(256 * 256 * 4)
    expect(pixels.every((x, i) => x === b.image.data![i])).toBe(true)
    expect(a.generateMipmaps).toBe(true)
    expect(a.wrapS).toBe(THREE.RepeatWrapping)
    expect(a.wrapT).toBe(THREE.RepeatWrapping)
    for (let k = 0; k < 4; k++) {
      let sum = 0,
        square = 0
      for (let i = k; i < pixels.length; i += 4) {
        const d = pixels[i] - 127.5
        sum += d
        square += d * d
      }
      expect(Math.abs((sum * 4) / pixels.length)).toBeLessThan(0.25)
      expect(Math.sqrt((square * 4) / pixels.length)).toBeGreaterThan(16)
    }
    a.dispose()
    b.dispose()
  })

  it.each([
    [1, 640],
    [3, 512],
    [5, 352],
  ])('spaces out captures at interval %d', (rate, width) => {
    const { mirror, camera, frame, render } = setup()
    for (let i = 0; i < 11; i++) {
      camera.position.z += 0.32
      frame(i / 30, rate)
    }
    expect(render).toHaveBeenCalledTimes(1 + Math.floor(10 / rate))
    expect(mirror.uniforms.mirrorColor.value.width).toBe(width)
    mirror.dispose()
  })

  it('keeps the previous projection and compensates translation by reciprocal depth', () => {
    const { mirror, camera, frame, render, scene } = setup()
    frame(0)
    const [layer, virtual] = render.mock.calls[0]
    expect(layer).not.toBe(scene)
    expect(virtual.position.toArray()).toEqual([17, -6.6, 392])
    const target = new THREE.Vector3(-103, 17, 444)
    const projected = target.clone().project(virtual)
    camera.position.add(new THREE.Vector3(0.26, 0.06, 0.29))
    camera.rotateY(0.01)
    frame(0.016)
    expect(render).toHaveBeenCalledTimes(1)
    const { mirrorProjection, mirrorShift, inverseRange } = mirror.uniforms
    const direction = target.clone().sub(camera.position.clone().multiply(new THREE.Vector3(1, -1, 1)))
    const ray = new THREE.Vector4(...direction.toArray(), 0).applyMatrix4(mirrorProjection.value)
    const shift = mirrorShift.value
    const { x: near, y: far } = inverseRange.value
    const invZ = THREE.MathUtils.lerp(near, far, projected.z * 0.5 + 0.5)
    for (const axis of ['x', 'y'] as const) {
      const ndc = ray[axis] / ray.w
      expect(ndc + (shift[axis] - ndc * shift.w) * invZ).toBeCloseTo(projected[axis], 9)
    }
    mirror.dispose()
  })

  it('reuses paused or hidden captures but handles jumps, light and FOV changes immediately', () => {
    const { mirror, camera, frame, render, sun } = setup()
    for (let i = 0; i < 20; i++) frame(1)
    frame(3, 3, false)
    expect(render).toHaveBeenCalledTimes(1)
    camera.position.x -= 1000
    frame(3)
    sun.set(-0.72, 0.109, 0.78).normalize()
    frame(3)
    camera.fov = 65
    camera.updateProjectionMatrix()
    frame(3)
    frame(0)
    expect(render).toHaveBeenCalledTimes(5)
    mirror.dispose()
  })

  it('accepts route-specific bank pairs and closed harbour rings without mutating their points', () => {
    const { scene, mirror, frame, render } = setup()
    const westBank = [
      { x: -9000, z: -12000 },
      { x: -8940, z: -11500 },
    ]
    const eastBank = westBank.map((p) => ({ ...p, x: p.x + 300 }))
    const basin = [...westBank, { x: -9100, z: -11700 }]
    scene.userData.riverBanks = { eastBank, westBank, basins: [basin] }
    frame(0)
    const bank = render.mock.calls[0][0].children[0] as THREE.Mesh
    expect(bank.geometry.attributes.position.count).toBe(14)
    expect(bank.geometry.index?.count).toBe(30)
    expect(basin).toHaveLength(3)
    mirror.dispose()
  })

  it('opens the harbour entrance and mirrors its low shore only from nearby', () => {
    const { scene, mirror, camera, frame, render } = setup()
    const { geography } = circuits.city
    // Low land behind the nearest station, deep water in front of it.
    const stations = banks.flatMap((bank, k) => bank.map((p) => ({ ...p, land: k ? 3.9 : 1.1 })))
    const ground = (x: number, z: number) => {
      const away = (p: (typeof stations)[number]) => (p.x - x) ** 2 + (p.z - z) ** 2
      const p = stations.reduce((a, b) => (away(b) < away(a) ? b : a))
      return (p.x - x) * p.nx + (p.z - z) * p.nz > 0 ? p.land : -2
    }
    const stage = createHafenmund(circuits.city, ground)
    const source = stage.root.children[0] as THREE.Mesh
    const original = Float32Array.from(source.geometry.attributes.color.array)
    scene.userData.riverBanks = geography
    scene.add(stage.root)
    camera.position.set(-683, 10.3, 1278)
    camera.lookAt(-1000, 0, 1310)
    frame(0)
    const layer = render.mock.calls[0][0]
    const [bank, shore] = layer.children as THREE.Mesh<THREE.BufferGeometry>[]
    expect(layer.children).toHaveLength(2)

    // No wall between the last quay and the mole.
    const p = bank.geometry.attributes.position
    const index = bank.geometry.index!
    for (let i = 0; i < index.count; i += 3) {
      const x = [0, 1, 2].map((k) => p.getX(index.getX(i + k)))
      const z = [0, 1, 2].map((k) => p.getZ(index.getX(i + k)))
      if (Math.min(...z) < 1200) continue
      expect(Math.max(...x) < -930 || Math.min(...x) > -800).toBe(true)
    }

    // One shared material keeps every light. Borrowed vertices, no triangle under water.
    expect(shore.visible).toBe(true)
    expect(shore.material).toBe(bank.material)
    const { position, color } = shore.geometry.attributes
    expect(position).toBe(source.geometry.attributes.position)
    expect(shore.geometry.index!.count).toBeLessThan(source.geometry.index!.count)
    expect(color.getX(9)).toBeCloseTo(original[27] * 0.43)
    expect(source.geometry.attributes.color.array).toEqual(original)

    camera.position.set(17, 6.6, 392)
    camera.lookAt(-1000, 0, 1310)
    frame(1)
    expect(shore.visible).toBe(false)
    const released = vi.fn()
    shore.geometry.addEventListener('dispose', released)
    mirror.dispose()
    expect(released).toHaveBeenCalledOnce()
    expect(source.geometry.attributes.position).toBe(position)
    stage.dispose()
  })

  it.each([
    { name: 'flat ground', ground: () => 0 },
    { name: 'no elevation data', ground: relief(circuits.city).ground },
  ])('keeps the plain bank line where the harbour shore is not built: $name', ({ ground }) => {
    const { scene, mirror, frame, render } = setup()
    const { geography } = circuits.city
    scene.userData.riverBanks = geography
    scene.add(createHafenmund(circuits.city, ground).root)
    frame(0)
    const bank = render.mock.calls[0][0].children[0] as THREE.Mesh
    const { eastBank, westBank } = geography
    const { position } = bank.geometry.attributes
    expect(position.count).toBe(2 * (eastBank.length + westBank.length))
    // One wall without an opening on each bank, 4.8 m high along the whole east bank.
    expect(bank.geometry.index!.count).toBe(6 * (eastBank.length + westBank.length - 2))
    eastBank.forEach((_, i) => expect(position.getY(2 * i + 1)).toBeCloseTo(4.8))
    mirror.dispose()
  })

  it('uses the live nearest wake transform even on a skipped mirror frame', () => {
    const { mirror, scene, frame, render } = setup()
    const foam = new THREE.Mesh(
      new THREE.PlaneGeometry(),
      new THREE.ShaderMaterial({
        transparent: true,
        uniforms: { hullLength: { value: 68 } },
      }),
    )
    foam.name = 'Fahrwasser'
    foam.position.set(6, 0, 320)
    scene.add(foam)
    frame(0)
    foam.position.z += 0.12
    frame(0.02)
    expect(render).toHaveBeenCalledTimes(1)
    expect(mirror.uniforms.wake.value.toArray()).toEqual([6, 320.12, 0, 1])
    expect(mirror.uniforms.hullLength.value).toEqual(68)
    expect(foam.parent).toBe(scene)
    foam.geometry.dispose()
    foam.material.dispose()
    mirror.dispose()
  })

  it('restores renderer state even if the capture fails', () => {
    const { mock, mirror, frame } = setup()
    mock.render.mockImplementationOnce(() => {
      throw new Error('test')
    })
    expect(() => frame(0)).toThrow('test')
    expect(mock.xr.enabled).toBe(true)
    expect(mock.setRenderTarget).toHaveBeenLastCalledWith(null, 0, 0)
    expect(mock.setClearColor).toHaveBeenLastCalledWith(new THREE.Color(0x443322), 0.9)
    mirror.dispose()
  })

  it('does not read an unfinished WebGL query or leave it active', () => {
    const visibility = waterVisibility()
    const query = {}
    const gl = {
      createQuery: () => query,
      beginQuery: vi.fn(),
      endQuery: vi.fn(),
      deleteQuery: vi.fn(),
      QUERY_RESULT_AVAILABLE: 1,
      QUERY_RESULT: 2,
      ANY_SAMPLES_PASSED: 3,
      getQueryParameter: vi
        .fn()
        .mockReturnValueOnce(false)
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false),
    }
    const visible = () => visibility.visible(gl as unknown as WebGL2RenderingContext)
    expect(visible()).toBe(true)
    visibility.begin()
    visibility.end()
    expect(visible()).toBe(true)
    expect(gl.getQueryParameter).toHaveBeenCalledTimes(1)
    visibility.begin()
    visibility.end()
    expect(gl.beginQuery).toHaveBeenCalledTimes(1)
    expect(gl.endQuery).toHaveBeenCalledTimes(1)
    expect(visible()).toBe(false)
    visibility.dispose()
    expect(gl.deleteQuery).toHaveBeenCalledWith(query)
  })
})
