import { afterEach, describe, expect, it, vi } from 'vitest'
import * as T from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { createSky, type LightMode } from './sky'

function fixture(light: LightMode = 'day', extensions = ['EXT_color_buffer_float']) {
  const calls: {
    path: string
    atlas: T.DataTexture
    finish: () => void
    fail: () => void
    released: ReturnType<typeof vi.fn>
  }[] = []
  vi.spyOn(HDRLoader.prototype, 'load').mockImplementation((path, onLoad, _, onError) => {
    const atlas = new T.DataTexture()
    const released = vi.fn()
    atlas.addEventListener('dispose', released)
    calls.push({
      path,
      atlas,
      finish: () => onLoad?.(atlas, {}),
      fail: () => onError?.(new Error('Missing optional file')),
      released,
    })
    return atlas
  })
  const scene = new T.Scene()
  const renderer = {
    toneMappingExposure: 1,
    extensions: { has: (name: string) => extensions.includes(name) },
  } as T.WebGLRenderer
  const sky = createSky(scene, renderer, light)
  const uniforms = (scene.getObjectByName('Himmel') as T.Mesh<T.SphereGeometry, T.ShaderMaterial>)
    .material.uniforms
  return { scene, sky, uniforms, calls, renderer }
}
afterEach(() => vi.restoreAllMocks())

describe('light changes on a moving route', () => {
  it('holds a stationary point to the same shadow texels through a moving bend and lighting changes', () => {
    const { scene, sky } = fixture()
    const sun = scene.children.find((child) => child instanceof T.DirectionalLight) as T.DirectionalLight
    const base = new T.Vector3(-7524, 5.25, -12862)
    const { mapSize } = sun.shadow
    const fixed = new T.Vector3()
    const current = new T.Vector3()
    try {
      for (const light of ['day', 'sunset', 'dusk', 'day'] as const) {
        sky.change(light)
        let worst = 0
        for (let i = 0; i < 241; i++) {
          const t = i / 60
          const x = base.x + 11 * Math.sin(0.65 * t)
          const y = base.y + t * 0.43
          const z = base.z + t * 6.8 - 11
          sky.update(x, y, z)
          scene.updateMatrixWorld()
          sun.shadow.updateMatrices(sun)
          current.copy(base).applyMatrix4(sun.shadow.matrix)
          current.x *= mapSize.x
          current.y *= mapSize.y
          if (i === 0) fixed.copy(current)
          for (const d of [current.x - fixed.x, current.y - fixed.y]) {
            worst = Math.max(worst, Math.abs(d - Math.round(d)))
          }
          // The shadow camera must still follow the bike, within one texel.
          expect(sun.target.position.distanceTo(new T.Vector3(x, y, z))).toBeLessThan(56 / mapSize.x)
        }
        expect(worst, light).toBeLessThan(1e-6)
      }
    } finally {
      sky.dispose()
    }
  })
  it.each([false, true])('keeps the panorama with half-float attachments available: %s', (half) => {
    const { sky, calls, scene, uniforms } = fixture('day', half ? ['EXT_color_buffer_half_float'] : [])
    calls[0].finish()
    expect(uniforms.cloudAtlas.value).toBe(calls[0].atlas)
    expect(scene.environment).toBe(half ? calls[0].atlas : null)
    sky.dispose()
    expect(calls[0].released).toHaveBeenCalledOnce()
  })
  it('reuses sunset clouds but changes the light direction, exposure and sky at dusk', () => {
    const { calls, renderer, sky, scene, uniforms } = fixture('sunset')
    const exposure = renderer.toneMappingExposure
    const direction = sky.direction.clone()
    sky.change('dusk')
    expect(calls.map((c) => c.path)).toEqual(['/materials/sunset.hdr'])
    expect(uniforms.dusk.value).toBe(true)
    expect(sky.direction.equals(direction)).toBe(false)
    expect(sky.direction.length()).toBeCloseTo(1)
    expect(renderer.toneMappingExposure).not.toBe(exposure)
    calls[0].finish()
    expect(scene.environment).toBe(calls[0].atlas)
    expect(uniforms.hasAtlas.value).toBe(true)
    sky.change('sunset')
    expect(calls).toHaveLength(1)
    expect(uniforms.dusk.value).toBe(false)
    sky.dispose()
    expect(calls[0].released).toHaveBeenCalledOnce()
  })
  it('never applies an obsolete request or abandons a still usable one', () => {
    const { sky, scene, uniforms, calls } = fixture()
    sky.change('sunset')
    sky.change('day')
    sky.change('dusk')
    expect(calls).toHaveLength(2)
    calls[1].finish()
    calls[0].finish()
    expect(calls[0].released).toHaveBeenCalledOnce()
    expect(scene.environment).toBe(calls[1].atlas)
    sky.change('day')
    expect(uniforms.hasAtlas.value).toBe(false)
    sky.change('dusk')
    expect(uniforms.hasAtlas.value).toBe(true)
    calls[2].finish()
    expect(calls[2].released).toHaveBeenCalledOnce()
    sky.change('day')
    calls[3].finish()
    expect(calls[1].released).toHaveBeenCalledOnce()
    expect(scene.environment).toBe(calls[3].atlas)
    sky.dispose()
    expect(calls[3].released).toHaveBeenCalledOnce()
  })
  it('falls back to the procedural sky and releases a late completion after exit', () => {
    const { sky, calls, scene, uniforms } = fixture()
    calls[0].fail()
    expect(uniforms.hasAtlas.value).toBe(false)
    sky.change('dusk')
    sky.change('day')
    expect(calls).toHaveLength(3)
    sky.dispose()
    calls[1].finish()
    calls[2].finish()
    expect(calls[1].released).toHaveBeenCalledOnce()
    expect(calls[2].released).toHaveBeenCalledOnce()
    expect(scene.environment).toBe(null)
    expect(scene.children).toHaveLength(0)
  })
})
