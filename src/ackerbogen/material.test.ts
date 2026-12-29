import { describe, expect, it, vi } from 'vitest'
import { ShaderLib } from 'three'
import { materials } from './material'

const prepare = (m: ReturnType<typeof materials>['hedges'], renderer: unknown) =>
  (m.onBeforeRender as (renderer: unknown) => void)(renderer)

describe('distant tree coverage', () => {
  it.each([0, 1, 2, 4, 8])('only rounds distant tree edges to the available %i samples', (samples) => {
    const field = materials()
    const sampleCount = vi.fn(() => samples)
    const gl = {
      getContextAttributes: () => ({ antialias: samples > 0 }),
      SAMPLES: 32937,
      getParameter: sampleCount,
    }
    const renderer = { getContext: () => gl, getRenderTarget: () => null }
    try {
      for (const m of [field.hedges, field.close, field.edges]) {
        const shader = { ...ShaderLib.lambert, uniforms: {}, defines: {} } as Parameters<
          typeof m.onBeforeCompile
        >[0]
        m.onBeforeCompile(shader, renderer as unknown as Parameters<typeof m.onBeforeCompile>[1])
        prepare(m, renderer)
        prepare(m, renderer)
        expect(shader.uniforms.crownSamples?.value ?? 0).toBe(
          m === field.hedges && samples > 1 ? samples : 0,
        )
        expect(m.transparent).toBe(false)
        expect(m.depthWrite).toBe(true)
      }
      expect(sampleCount).toHaveBeenCalledTimes(samples > 0 ? 1 : 0)
    } finally {
      field.dispose()
    }
  })
  it.each([
    ['hedges', 'crownSamples'],
    ['stands', 'fieldSamples'],
    ['close', 'fieldSamples'],
  ] as const)(
    'follows a cached %s program between outputs with different sample counts',
    (layer, uniform) => {
      const field = materials()
      const film = {}
      let target: object | null = film
      const getParameter = vi.fn(() => (target ? 2 : 4))
      const gl = { getContextAttributes: () => ({ antialias: true }), SAMPLES: 32937, getParameter }
      const renderer = { getContext: () => gl, getRenderTarget: () => target }
      const shader = { ...ShaderLib.lambert, uniforms: {}, defines: {} } as Parameters<
        typeof field.hedges.onBeforeCompile
      >[0]
      try {
        field[layer].onBeforeCompile(
          shader,
          renderer as unknown as Parameters<typeof field.hedges.onBeforeCompile>[1],
        )
        for (const [next, samples] of [
          [film, 2],
          [null, 4],
          [film, 2],
          [null, 4],
        ] as const) {
          target = next
          prepare(field[layer], renderer)
          expect(shader.uniforms[uniform].value).toBe(samples)
        }
        expect(getParameter).toHaveBeenCalledTimes(2)
      } finally {
        field.dispose()
      }
    },
  )
})

describe('field coverage', () => {
  it.each([0, 1, 2, 4, 8])('rounds only crops and swards to the available %i samples', (samples) => {
    const field = materials()
    const getParameter = vi.fn(() => samples)
    const gl = {
      getContextAttributes: () => ({ antialias: samples > 0 }),
      SAMPLES: 32937,
      getParameter,
    }
    const renderer = { getContext: () => gl, getRenderTarget: () => null }
    try {
      // Stands and crops come first here, before any tree has read the samples.
      for (const name of ['stands', 'close', 'edges', 'objects', 'hedges'] as const) {
        const m = field[name]
        const shader = { ...ShaderLib.lambert, uniforms: {}, defines: {} } as Parameters<
          typeof m.onBeforeCompile
        >[0]
        m.onBeforeCompile(shader, renderer as unknown as Parameters<typeof m.onBeforeCompile>[1])
        prepare(m, renderer)
        const rounded = name === 'stands' || name === 'close'
        // An explicit zero, because layers with the same program share its uniforms.
        expect(shader.uniforms.fieldSamples).toEqual({ value: rounded && samples > 1 ? samples : 0 })
        expect(shader.fragmentShader).toMatch(/cover(age)?=wholeSamples\(cover(age)?\);\s+if ?\(cover/)
        expect(m.transparent).toBe(false)
        expect(m.depthWrite).toBe(true)
      }
      expect(getParameter).toHaveBeenCalledTimes(samples > 0 ? 1 : 0)
    } finally {
      field.dispose()
    }
  })
})
