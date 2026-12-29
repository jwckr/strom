import {
  AdditiveBlending,
  FramebufferTexture,
  HalfFloatType,
  NoBlending,
  ShaderMaterial,
  WebGLRenderTarget,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Pair opposite pupil positions and pixel offsets, keep the pattern fixed over
// time. Neither the focus point nor a static edge should wander from frame to frame.
export function pupil(i, n, radius) {
  if (n === 1) return [0, 0, 0, 0]
  if (n % 2 !== 0) throw Error('Even sample count required')
  const k = Math.floor(i / 2)
  const angle = k * 2.39996323
  const sign = i % 2 === 0 ? 1 : -1
  const r = sign * radius * Math.sqrt((2 * k + 1) / n)
  return [
    r * Math.cos(angle),
    r * Math.sin(angle),
    sign * (((0.5 + k * 0.7548776662 + 0.25) % 1) - 0.5),
    sign * (((0.5 + k * 0.569840291 + 0.25) % 1) - 0.5),
  ]
}

// A lateral lens shift and a compensating shift of the sensor leave the
// plane through the subject in focus. The remaining jitter is subpixel.
export function focusLens(camera, distance, { width, height, x, y, fov }, i, samples, radius) {
  camera.fov = fov
  const [hx, hy, jx, jy] = pupil(i, samples, radius)
  const scale = height / (2 * Math.tan((fov * Math.PI) / 360) * distance)
  camera.translateX(hx)
  camera.translateY(hy)
  camera.setViewOffset(
    width,
    height,
    (0.5 - x) * width + jx - hx * scale,
    (0.5 - y) * height + jy + hy * scale,
    width,
    height,
  )
}

// Keep the app's complete HDR, glow, contact and print pass. Accumulate the
// resulting exposures in linear display light on the same GPU context.
export function exposure(renderer, width, height, n) {
  const source = new FramebufferTexture(width, height)
  const sum = new WebGLRenderTarget(width, height, { type: HalfFloatType, depthBuffer: false })
  function pass(map, body, additive) {
    return new ShaderMaterial({
      uniforms: { picture: { value: map }, weight: { value: 1 / n } },
      vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: `uniform sampler2D picture; uniform float weight;
     void main(){ vec4 c=texelFetch(picture,ivec2(gl_FragCoord.xy),0); ${body} }`,
      transparent: additive,
      blending: additive ? AdditiveBlending : NoBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
  }
  const add = pass(source, 'gl_FragColor=vec4(sRGBTransferEOTF(c).rgb*weight,1.);', true)
  const show = pass(sum.texture, 'gl_FragColor=vec4(sRGBTransferOETF(c).rgb,1.);', false)
  const quad = new FullScreenQuad(add)
  return {
    sample(i) {
      renderer.copyFramebufferToTexture(source)
      renderer.setRenderTarget(sum)
      if (i === 0) renderer.clear()
      renderer.autoClear = false
      quad.material = add
      quad.render(renderer)
      renderer.autoClear = true
      renderer.setRenderTarget(null)
      if (i === n - 1) {
        quad.material = show
        quad.render(renderer)
      }
    },
    dispose() {
      quad.dispose()
      add.dispose()
      show.dispose()
      source.dispose()
      sum.dispose()
    },
  }
}
