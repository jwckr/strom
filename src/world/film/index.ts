import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { Quality } from '../sky'
import { framebufferOf, sceneTarget } from './display'
import { warmDraw } from './warmup'
import horizon from './horizon.glsl?raw'
import highlights from './glow.glsl?raw'
import composite from './print.glsl?raw'

const vertexShader = /* glsl */ `
  varying vec2 coord;
  void main() {
    coord = uv;
    gl_Position = vec4(position.xy,0.,1.);
  }
`

/** Keep the screen, contact shadows and highlights on the GPU. No readbacks. */
export function createFilm(renderer: THREE.WebGLRenderer, { direct = false } = {}) {
  // Scene normally replaces the entire world on context loss. Standalone
  // captures can retain the renderer. Three rebuilds its capabilities first.
  let film: ReturnType<typeof pipeline> | undefined = pipeline(renderer, direct)
  function release() {
    const previous = film
    film = undefined
    previous?.dispose()
  }
  function restored() {
    release()
    // r188 behält das gebundene Ziel, ersetzt aber die WebGL-Eigenschaften.
    // Nur schon im neuen Kontext gebundene Ziele darf die Probe wiederherstellen.
    const target = renderer.getRenderTarget()
    if (target && !framebufferOf(renderer, target)) renderer.setRenderTarget(null)
    film = pipeline(renderer, direct)
  }
  renderer.domElement.addEventListener('webglcontextlost', release)
  renderer.domElement.addEventListener('webglcontextrestored', restored)
  return {
    prepare: (scene, camera, quality, variants, signal) =>
      film?.prepare(scene, camera, quality, variants, signal) ?? Promise.resolve(),
    draw: (scene, camera, quality, evening, portrait) =>
      film?.draw(scene, camera, quality, evening, portrait),
    dispose() {
      renderer.domElement.removeEventListener('webglcontextlost', release)
      renderer.domElement.removeEventListener('webglcontextrestored', restored)
      release()
    },
  } satisfies ReturnType<typeof pipeline>
}

function pipeline(renderer: THREE.WebGLRenderer, direct: boolean) {
  const main = direct ? null : sceneTarget(renderer)
  const hdr = main?.texture.type === THREE.HalfFloatType
  const resolveEco = renderer.capabilities.samples < 2
  const ao = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGFormat,
    depthBuffer: false,
  })
  const glow = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false })
  if (main) main.texture.name = hdr ? 'Strom · HDR' : 'Strom · sRGB'
  ao.texture.name = 'Strom · Kontakt'
  glow.texture.name = 'Strom · Lichter'
  const uniforms = {
    radiance: { value: main?.texture },
    depth: { value: main?.depthTexture },
    ambient: { value: ao.texture },
    glow: { value: glow.texture },
    pixel: { value: new THREE.Vector2() },
    frustum: { value: new THREE.Vector4() },
    zRange: { value: new THREE.Vector2() },
    evening: { value: 0 },
    portrait: { value: 0 },
  }
  function shader(fragmentShader: string, name: string, toneMapped = true) {
    return new THREE.ShaderMaterial({
      name,
      vertexShader,
      fragmentShader,
      toneMapped,
      uniforms,
      depthWrite: false,
      depthTest: false,
      blending: THREE.NoBlending,
    })
  }
  const shade = shader(horizon, 'Strom · Umgebungslicht')
  const bright = shader(highlights, 'Strom · Streulicht')
  const output = shader(composite, 'Strom · Film')
  // Eco keeps the multisampled scene when the canvas has no AA. Only
  // linear HDR still needs tone mapping and output conversion here.
  const copy = hdr
    ? new THREE.MeshBasicMaterial({
        name: 'Strom · Ausgabe',
        map: main.texture,
        depthWrite: false,
        depthTest: false,
        blending: THREE.NoBlending,
      })
    : shader(
        `varying vec2 coord;
         uniform sampler2D radiance;
         void main() { gl_FragColor = vec4(texture2D(radiance, coord).rgb, 1.); }`,
        'Strom · Kopie',
        false,
      )
  const quad = new FullScreenQuad(output)
  const size = new THREE.Vector2()
  let otherOutput: { hdr: boolean; variants: THREE.Object3D[] } | undefined
  let cancel: (() => void) | undefined
  async function prepare(
    scene: THREE.Scene,
    camera: THREE.Camera,
    quality: Quality,
    variants: THREE.Object3D[],
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted()
    cancel?.()
    let cancelled = false
    // Der Abbruch gehört nur zu diesem Aufbau. Ein altes Signal darf
    // keinen inzwischen gestarteten Aufwärmdurchlauf beenden.
    let wake!: () => void
    const stopped = new Promise<void>((resolve) => {
      wake = () => resolve()
      cancel = () => {
        cancelled = true
        resolve()
      }
    })
    // compileAsync wählt die Shader synchron aus. Während Three auf die
    // Programme wartet, gehört das Ziel wieder dem Aufrufer.
    function onTarget<T>(run: () => T) {
      const previous = renderer.getRenderTarget()
      const face = renderer.getActiveCubeFace()
      const level = renderer.getActiveMipmapLevel()
      try {
        renderer.setRenderTarget(resolveEco || quality !== 'eco' ? main : null)
        return run()
      } finally {
        if (!cancelled) renderer.setRenderTarget(previous, face, level)
      }
    }
    try {
      signal?.addEventListener('abort', wake)
      // Bei Verlust oder Streckenwechsel darf die Freigabe nicht auf Three warten.
      await Promise.race([stopped, onTarget(() => renderer.compileAsync(scene, camera))])
      signal?.throwIfAborted()
      if (cancelled || !variants.length) return
      onTarget(() => warmDraw(renderer, scene, camera, variants))
      if (hdr && !resolveEco) otherOutput = { hdr: quality === 'eco', variants }
    } catch (error) {
      if (!cancelled) throw error
    } finally {
      signal?.removeEventListener('abort', wake)
      if (!cancelled) cancel = undefined
    }
  }
  function drawScene(scene: THREE.Scene, camera: THREE.Camera, hdr: boolean) {
    // When the rider switches to the other colour space, link the remaining
    // materials while the target is active. The depth pass is already warm.
    if (otherOutput?.hdr === hdr) {
      warmDraw(renderer, scene, camera, otherOutput.variants, 'compile')
      otherOutput = undefined
    }
    renderer.render(scene, camera)
  }
  function draw(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    quality: Quality,
    evening: boolean,
    portrait: boolean,
  ) {
    if (!main || (quality === 'eco' && !resolveEco)) {
      drawScene(scene, camera, false)
      return
    }
    renderer.getDrawingBufferSize(size)
    const w = size.x,
      h = size.y
    main.setSize(w, h)
    if (!hdr || quality === 'eco') {
      try {
        renderer.setRenderTarget(main)
        drawScene(scene, camera, hdr)
      } finally {
        renderer.setRenderTarget(null)
      }
      quad.material = copy
      quad.render(renderer)
      return
    }
    ao.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
    glow.setSize(Math.ceil(w / 4), Math.ceil(h / 4))
    const projection = camera.projectionMatrix.elements
    uniforms.depth.value = main.depthTexture
    uniforms.pixel.value.set(1 / w, 1 / h)
    uniforms.frustum.value.set(
      2 / projection[0],
      2 / projection[5],
      (projection[8] - 1) / projection[0],
      (projection[9] - 1) / projection[5],
    )
    uniforms.zRange.value.set(1 / camera.near, 1 / camera.far)
    uniforms.evening.value = evening ? 1 : 0
    uniforms.portrait.value = portrait ? 1 : 0
    try {
      renderer.setRenderTarget(main)
      drawScene(scene, camera, true)
      renderer.setRenderTarget(ao)
      quad.material = shade
      quad.render(renderer)
      renderer.setRenderTarget(glow)
      quad.material = bright
      quad.render(renderer)
    } finally {
      renderer.setRenderTarget(null)
    }
    quad.material = output
    quad.render(renderer)
  }
  return {
    draw,
    prepare,
    dispose() {
      cancel?.()
      otherOutput = undefined
      if (main && renderer.getRenderTarget() === main) renderer.setRenderTarget(null)
      main?.dispose()
      ao.dispose()
      glow.dispose()
      quad.dispose()
      shade.dispose()
      bright.dispose()
      output.dispose()
      copy.dispose()
    },
  }
}
