import * as THREE from 'three'
import { expect, it } from 'vitest'
import { warmDraw } from './warmup'

it('prepares hidden instances without changing live visibility, bounds or buffers', () => {
  const parent = new THREE.Group()
  const crowd = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial(), 8)
  const contact = new THREE.Mesh()
  parent.add(crowd, contact)
  parent.visible = crowd.visible = contact.visible = false
  crowd.count = 0
  contact.frustumCulled = false
  const matrices = crowd.instanceMatrix
  const renderer = {
    getRenderTarget: () => ({}),
    getScissorTest: () => false,
    compile: () => {},
    render: (pass: THREE.Scene) => {
      expect(pass.children).toEqual([crowd, contact])
      expect(parent.visible).toBe(false)
      expect(crowd.visible && contact.visible).toBe(true)
      expect(crowd.frustumCulled).toBe(false)
      expect(crowd.instanceMatrix).toBe(matrices)
      expect(crowd.parent).toBe(parent)
      throw Error('cancelled')
    },
  } as unknown as THREE.WebGLRenderer
  expect(() =>
    warmDraw(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), [crowd, contact]),
  ).toThrow('cancelled')
  expect(crowd.count).toBe(0)
  expect(crowd.visible || contact.visible).toBe(false)
  expect(crowd.frustumCulled).toBe(true)
  expect(contact.frustumCulled).toBe(false)
  expect(matrices.version).toBe(0)
  expect(parent.children).toEqual([crowd, contact])
})

it.each([true, false])(
  'borrows the existing lights and restores the target after a failed warmup (HDR %s)',
  (hdr) => {
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera()
    const light = new THREE.DirectionalLight()
    const rider = new THREE.Group()
    const bike = new THREE.Mesh()
    scene.fog = new THREE.FogExp2(0xcedade)
    scene.environment = new THREE.Texture()
    const landscape = new THREE.Group()
    scene.add(light, rider, landscape)
    rider.add(bike)
    const clip = new THREE.Vector4(1, 2, 3, 4)
    const original = clip.clone()
    let scissor = false
    const calls: string[] = []
    let work: THREE.Scene | undefined
    const renderer = {
      getRenderTarget: () => (hdr ? {} : null),
      getScissor: (rect: THREE.Vector4) => rect.copy(clip),
      getScissorTest: () => scissor,
      setScissor: (r: THREE.Vector4 | number, y: number, w: number, h: number) =>
        typeof r === 'number' ? clip.set(r, y, w, h) : clip.copy(r),
      setScissorTest: (enabled: boolean) => {
        scissor = enabled
      },
      compile: (s: THREE.Scene, c: THREE.Camera) => {
        calls.push('compile')
        expect(c).toBe(camera)
        expect(s.environment).toBe(scene.environment)
        expect(s.fog).toBe(scene.fog)
        expect(s.children).toEqual([light, bike])
        work = s
      },
      render: (s: THREE.Scene, c: THREE.Camera) => {
        calls.push('render')
        expect(c).toBe(camera)
        expect(s).toBe(work)
        expect(light.parent).toBe(scene)
        expect(bike.parent).toBe(rider)
        expect(scissor).toBe(!hdr)
        expect(clip).toEqual(hdr ? original : new THREE.Vector4(0, 0, 0, 0))
        throw Error('cancelled')
      },
    } as unknown as THREE.WebGLRenderer
    warmDraw(renderer, scene, camera, [])
    expect(calls).toEqual([])
    expect(() => warmDraw(renderer, scene, camera, [bike])).toThrow('cancelled')
    expect(calls).toEqual(['compile', 'render'])
    expect(work?.children).toHaveLength(0)
    expect(scissor).toBe(false)
    expect(clip).toEqual(original)
    expect(scene.children).toEqual([light, rider, landscape])
    expect(rider.children).toEqual([bike])
  },
)
