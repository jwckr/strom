import { describe, expect, it, vi } from 'vitest'
import { ShaderLib, Texture, Vector3 } from 'three'
import { foliage } from './material'

type Grass = ReturnType<typeof foliage>
type Shader = Parameters<Grass['onBeforeCompile']>[0]
type Renderer = Parameters<Grass['onBeforeCompile']>[1]

const lambert = () => ({ ...ShaderLib.lambert, uniforms: {}, defines: {} }) as unknown as Shader
const prepare = (m: Grass, renderer: unknown) =>
  (m.onBeforeRender as (renderer: unknown) => void)(renderer)

describe('grass coverage', () => {
  it.each([0, 1, 2, 4, 8])('rounds the sward to the available %i samples', (samples) => {
    const grass = foliage(new Vector3(), new Texture())
    const getParameter = vi.fn(() => samples)
    const gl = { getContextAttributes: () => ({ antialias: samples > 0 }), SAMPLES: 32937, getParameter }
    const renderer = { getContext: () => gl, getRenderTarget: () => null }
    const shader = lambert()
    grass.onBeforeCompile(shader, renderer as unknown as Renderer)
    prepare(grass, renderer)
    prepare(grass, renderer)
    expect(shader.uniforms.vergeSamples.value).toBe(samples > 1 ? samples : 0)
    expect(getParameter).toHaveBeenCalledTimes(samples > 0 ? 1 : 0)
    // The cutout without multisampling keeps its own threshold.
    expect(
      /coverage = wholeSamples\(coverage\);\s+if \(coverage < 0\.055\) discard/.test(
        shader.fragmentShader,
      ),
    ).toBe(samples > 0)
    expect(grass.transparent).toBe(false)
    expect(grass.depthWrite).toBe(true)
    grass.dispose()
  })

  it('keeps the blades smoothed by the scene even if the display is single-sampled', () => {
    const grass = foliage(new Vector3(), new Texture())
    const target = { samples: 4 }
    const gl = {
      getContextAttributes: () => ({ antialias: false }),
      SAMPLES: 32937,
      getParameter: () => 4,
    }
    const renderer = { getContext: () => gl, getRenderTarget: () => target }
    const shader = lambert()
    grass.onBeforeCompile(shader, renderer as unknown as Renderer)
    prepare(grass, renderer)
    expect(shader.uniforms.vergeSamples.value).toBe(4)
    expect(shader.fragmentShader).toContain('coverage = wholeSamples(coverage);')
    grass.dispose()
  })

  it('follows a cached program between outputs with different sample counts', () => {
    const grass = foliage(new Vector3(), new Texture())
    const film = {}
    let target: object | null = film
    const getParameter = vi.fn(() => (target ? 2 : 4))
    const gl = { getContextAttributes: () => ({ antialias: true }), SAMPLES: 32937, getParameter }
    const renderer = { getContext: () => gl, getRenderTarget: () => target }
    const shader = lambert()
    grass.onBeforeCompile(shader, renderer as unknown as Renderer)
    for (const [next, samples] of [
      [film, 2],
      [null, 4],
      [film, 2],
      [null, 4],
    ] as const) {
      target = next
      prepare(grass, renderer)
      expect(shader.uniforms.vergeSamples.value).toBe(samples)
    }
    expect(getParameter).toHaveBeenCalledTimes(2)
    grass.dispose()
  })

  it('leaves the solid blades and flowers alone', () => {
    const detail = foliage(new Vector3(), null)
    const shader = lambert()
    const gl = { getContextAttributes: () => ({ antialias: true }) }
    detail.onBeforeCompile(shader, { getContext: () => gl } as unknown as Renderer)
    expect(shader.uniforms).not.toHaveProperty('vergeSamples')
    expect(shader.fragmentShader).not.toContain('uniform float vergeSamples')
    detail.dispose()
  })
})
