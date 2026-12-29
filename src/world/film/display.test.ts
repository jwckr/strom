import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { needsCanvasAA, sceneTarget } from './display'

it('requests canvas samples only on direct starts, without consulting another context', () => {
  const probe = vi.fn()
  vi.stubGlobal('OffscreenCanvas', probe)
  try {
    expect(needsCanvasAA('auto', false)).toBe(false)
    expect(needsCanvasAA('high', false)).toBe(false)
    expect(needsCanvasAA('eco', false)).toBe(true)
    expect(needsCanvasAA('high', true)).toBe(true)
    expect(probe).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})

function device({ color = [4, 2], depth = [4, 2], byte = [4], max = 4, float = true } = {}) {
  const previous = new THREE.WebGLRenderTarget()
  let target = previous
  const draw = {},
    resolve = {}
  let bound = draw
  const tried: THREE.WebGLRenderTarget[] = []
  const disposed: THREE.WebGLRenderTarget[] = []
  const formats = new Map([
    [34842, color],
    [33190, depth],
    [32856, byte],
  ])
  const gl = {
    RENDERBUFFER: 36161,
    SAMPLES: 32937,
    RGBA16F: 34842,
    DEPTH_COMPONENT24: 33190,
    RGBA8: 32856,
    FRAMEBUFFER: 36160,
    FRAMEBUFFER_COMPLETE: 36053,
    getInternalformatParameter: (buffer: number, format: number, query: number) => {
      expect([buffer, query]).toEqual([36161, 32937])
      return Int32Array.from(formats.get(format)!)
    },
    getParameter: () => target.samples,
    checkFramebufferStatus: vi.fn(() => 36053),
  }
  const renderer = {
    capabilities: { maxSamples: max, samples: 0 },
    extensions: { has: (name: string) => float && name === 'EXT_color_buffer_float' },
    getContext: () => gl,
    getActiveCubeFace: () => 3,
    getActiveMipmapLevel: () => 2,
    getRenderTarget: () => target,
    setRenderTarget(next: THREE.WebGLRenderTarget, face: number, level: number) {
      target = next
      bound = draw
      if (next === previous) {
        expect([face, level]).toEqual([3, 2])
        return
      }
      tried.push(next)
      next.addEventListener('dispose', () => disposed.push(next))
    },
    properties: { get: () => ({ __webglFramebuffer: resolve }) },
    state: {
      getBoundFramebuffer: () => bound,
      bindFramebuffer: (_: number, fb: object) => {
        bound = fb
      },
    },
  } as unknown as THREE.WebGLRenderer
  function select() {
    const result = sceneTarget(renderer)
    expect(target).toBe(previous)
    expect(disposed).toEqual(tried.filter((t) => t !== result))
    return result
  }
  return { select, tried, gl }
}

it.each<[Parameters<typeof device>[0], number]>([
  [{ color: [8, 4, 2] }, 4],
  [{ color: [2] }, 2],
  [{ depth: [2] }, 2],
  [{ max: 2 }, 2],
])('uses only common HDR and unsigned depth samples for %j', (options, count) => {
  const { select, tried } = device(options)
  const target = select()!
  expect(tried).toEqual([target])
  expect(target.samples).toBe(count)
  expect(target.texture.type).toBe(THREE.HalfFloatType)
  expect(target.depthTexture?.type).toBe(THREE.UnsignedIntType)
  expect(target.resolveDepthBuffer).toBe(true)
  target.dispose()
})

it('rejects incomplete drawing and resolve surfaces before compiling the scene', () => {
  const { gl, select, tried } = device()
  gl.checkFramebufferStatus
    .mockReturnValueOnce(36182)
    .mockReturnValueOnce(36053)
    .mockReturnValueOnce(36054)
  const target = select()!
  expect(tried.map((t) => t.samples)).toEqual([4, 2, 4])
  expect(target.texture.type).toBe(THREE.UnsignedByteType)
  target.dispose()
})

it.each([{ float: false }, { color: [] }, { color: [2], depth: [4] }])(
  'uses display-referred RGBA8 without an invalid HDR request for %j',
  (options) => {
    const { select, tried } = device(options)
    const target = select()!
    expect(tried).toEqual([target])
    expect(target).toMatchObject({
      samples: 4,
      isXRRenderTarget: true,
      depthTexture: null,
      resolveDepthBuffer: false,
      texture: {
        type: THREE.UnsignedByteType,
        colorSpace: THREE.SRGBColorSpace,
        internalFormat: 'RGBA8',
      },
    })
    target.dispose()
  },
)

it('leaves the scene on the canvas if no shared sample count works', () => {
  const { select, tried } = device({ depth: [] })
  expect(select()).toBeNull()
  expect(tried).toEqual([])
})

it('does not trust an advertised sample count if the bound target is single-sampled', () => {
  const { gl, select } = device()
  gl.getParameter = () => 0
  expect(select()).toBeNull()
})

it('stays on the canvas when format queries are unavailable', () => {
  const { gl, select, tried } = device()
  gl.getInternalformatParameter = () => {
    throw new Error('unavailable')
  }
  expect(select()).toBeNull()
  expect(tried).toEqual([])
})
