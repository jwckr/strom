import * as THREE from 'three'
import type { Quality } from '../sky'

// Only direct starts need a multisampled canvas. A separate context cannot
// predict which formats the ride will get, even on the same device.
export function needsCanvasAA(quality: Quality, direct: boolean) {
  return quality === 'eco' || direct
}

export function framebufferOf(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget) {
  const properties = renderer.properties.get(target) as { __webglFramebuffer?: WebGLFramebuffer }
  return properties.__webglFramebuffer
}

// Check the actual 1×1 warm-up surface before compiling any coverage shaders.
// With WEBGL_multisampled_render_to_texture there is just one framebuffer.
// Otherwise r188 blits to a second one (including the HDR depth texture).
function complete(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget) {
  const gl = renderer.getContext()
  const previous = renderer.getRenderTarget()
  const face = renderer.getActiveCubeFace()
  const level = renderer.getActiveMipmapLevel()
  try {
    renderer.setRenderTarget(target)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false
    const draw = renderer.state.getBoundFramebuffer(gl.FRAMEBUFFER)
    if (!draw || !(gl.getParameter(gl.SAMPLES) > 1)) return false
    const resolve = framebufferOf(renderer, target)
    if (!resolve) return false
    if (draw === resolve) return true
    renderer.state.bindFramebuffer(gl.FRAMEBUFFER, resolve)
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  } finally {
    renderer.setRenderTarget(previous, face, level)
  }
}

export function sceneTarget(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const { maxSamples, samples } = renderer.capabilities
  function counts(format: number): Int32Array | null {
    try {
      return gl.getInternalformatParameter(gl.RENDERBUFFER, format, gl.SAMPLES)
    } catch {
      return null
    }
  }
  // Three uses DEPTH_COMPONENT24 for both UnsignedInt depth textures and
  // ordinary depth renderbuffers without stencil.
  const depth = counts(gl.DEPTH_COMPONENT24)
  function choose(hdr: boolean) {
    const color = counts(hdr ? gl.RGBA16F : gl.RGBA8)
    for (const n of [4, 2]) {
      if (n > maxSamples || !depth?.includes(n) || !color?.includes(n)) continue
      const target = hdr
        ? new THREE.WebGLRenderTarget(1, 1, {
            samples: n,
            type: THREE.HalfFloatType,
            depthTexture: new THREE.DepthTexture(1, 1),
          })
        : displayTarget(n)
      if (complete(renderer, target)) return target
      target.dispose()
    }
    return null
  }
  const film = renderer.extensions.has('EXT_color_buffer_float') ? choose(true) : null
  return film ?? (samples > 1 ? null : choose(false))
}

// r188's display-target flag applies the same tone mapping and sRGB transfer
// as the canvas, before quantisation. Pin BOTH attachments to RGBA8 so the
// resolve and final copy preserve those encoded bytes without another transfer.
function displayTarget(samples: number) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    samples,
    colorSpace: THREE.SRGBColorSpace,
    internalFormat: 'RGBA8',
    resolveDepthBuffer: false,
  })
  return Object.assign(target, { isXRRenderTarget: true })
}
