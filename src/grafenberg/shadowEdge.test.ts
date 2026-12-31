import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { materials } from '../grunewald/material'
import { circuits } from '../world/course'
import { lamplight } from '../world/lamplight'
import { rideCamera } from '../world/rideCamera'
import { createSky } from '../world/sky'
import { fadeShadowEdge, fullShadowRadius } from './shadowEdge'

vi.mock('../pack', () => ({ baseOnly: true }))

it('fades shared receivers once and preserves the forest LOD, depth pass and road lighting', () => {
  const root = new T.Group()
  const road = new T.MeshStandardMaterial()
  road.userData.roadLight = true
  const { surface, depth } = materials(new T.Texture(), true)
  const originalDepth = depth.onBeforeCompile
  const originalKey = road.customProgramCacheKey()
  for (const material of [road, road, surface]) {
    const mesh = new T.Mesh(new T.BufferGeometry(), material)
    mesh.receiveShadow = true
    if (material === surface) mesh.customDepthMaterial = depth
    root.add(mesh)
  }
  const stage = fadeShadowEdge({ root })
  const lamps = lamplight([stage], new T.Group())
  try {
    expect(new T.MeshStandardMaterial().customProgramCacheKey()).toBe(originalKey)
    expect(T.ShaderChunk.lights_fragment_begin).not.toContain('length(vDirectionalShadowCoord')
    expect(depth.onBeforeCompile).toBe(originalDepth)
    for (const material of [road, surface]) {
      const lib = material === road ? T.ShaderLib.standard : T.ShaderLib.lambert
      const program = { ...lib, uniforms: {} }
      material.onBeforeCompile(
        program as never,
        { getRenderTarget: () => ({ samples: 4 }) } as T.WebGLRenderer,
      )
      expect(material.customProgramCacheKey().match(/grafenberg-shadow-edge/g)).toHaveLength(1)
      expect(program.fragmentShader).toContain(
        `directionalLightShadow.shadowIntensity * (1.0 - smoothstep(${fullShadowRadius}, 0.5, length(vDirectionalShadowCoord[ i ].xy - 0.5)))`,
      )
      if (material === road) expect(program.fragmentShader).toContain('lightOnPath(cameraPosition')
      else expect(program.vertexShader).toContain('#ifdef SOLID_WOOD')
    }
  } finally {
    lamps.dispose()
  }
})

// The first point outside the sun map used to go from full shade to full
// sunlight in a single pixel just above the helmet in both chase shots.
it.each([
  [17218.23, 345],
  [17269.36, 348],
])('softens the crossing at %f m over the approach', (s, row) => {
  const course = circuits.grafenberg
  const scene = new T.Scene()
  const sky = createSky(scene, {} as T.WebGLRenderer, 'day')
  const sun = scene.children.find((child) => child instanceof T.DirectionalLight)!
  const { eye, target, fov } = rideCamera(course, s, 'chase')
  const camera = new T.PerspectiveCamera(fov, 16 / 9)
  camera.position.copy(eye)
  camera.lookAt(new T.Vector3().copy(target))
  camera.updateMatrixWorld()
  const front = course.at(s + 4, 4)
  sky.update(front.x, front.y, front.z)
  scene.updateMatrixWorld()
  sun.shadow.updateMatrices(sun)
  try {
    let last = 1
    for (let m = 0; m <= 40; m++) {
      const point = new T.Vector3().copy(course.at(s + m, 3.8))
      const uv = point.clone().applyMatrix4(sun.shadow.matrix)
      const radius = Math.hypot(uv.x - 0.5, uv.y - 0.5)
      const weight = 1 - T.MathUtils.smoothstep(radius, fullShadowRadius, 0.5)
      if (m <= 15) expect(weight).toBe(1)
      expect(Math.abs(weight - last)).toBeLessThan(0.1)
      last = weight
      if (uv.x <= 0) {
        expect(weight).toBe(0)
        expect(Math.abs(360 * (1 - point.project(camera).y) - row)).toBeLessThan(2)
        return
      }
    }
    throw new Error('Expected to cross the left edge of the sun map')
  } finally {
    sky.dispose()
  }
})
