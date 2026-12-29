// Browser side of the recording. Every picture adds up several renders in linear light: offsets in
// time blur the motion, offsets on the lens the distance and offsets within the pixel the edges.
import * as THREE from 'three'
import { defaults } from '../../src/training/profile'
import { createWorld } from '../../src/world/renderer'
import { expose, frames, motionAt, type Lens, type Shot } from './lens'

declare global {
  interface Window {
    /** Called by the capture point from recording.mjs right before the scene is drawn. */
    filmCamera(scene: THREE.Scene, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer): void
    saveFrame(index: number, jpeg: string): Promise<void>
  }
}

/** Wider and finer than in the live ride. Trees keep their shadows across the shot. */
function widenShadows(scene: THREE.Scene) {
  scene.traverse((node) => {
    if (!(node instanceof THREE.DirectionalLight) || !node.castShadow) return
    node.shadow.mapSize.set(4096, 4096)
    node.shadow.map?.dispose()
    node.shadow.map = null
    const box = node.shadow.camera
    box.left = box.bottom = -52
    box.right = box.top = 52
    box.far = 260
    box.updateProjectionMatrix()
  })
}

/** Surfaces stay clear at a grazing angle. The app frees the pixels of many textures after their
 * upload, so change the filter on the GPU instead of uploading them again. */
function sharpenSurfaces(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const filter = gl.getExtension('EXT_texture_filter_anisotropic')
  if (!filter) return
  const most = renderer.capabilities.getMaxAnisotropy()
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return
    for (const material of [node.material].flat())
      for (const slot of ['map', 'normalMap', 'roughnessMap'] as const) {
        const map: THREE.Texture | null | undefined = (material as THREE.MeshStandardMaterial)[slot]
        if (!map?.isTexture || map.anisotropy >= most) continue
        const { __webglTexture: uploaded } = renderer.properties.get(map) as {
          __webglTexture?: WebGLTexture
        }
        if (!uploaded) continue
        const layers =
          map instanceof THREE.DataArrayTexture || map instanceof THREE.CompressedArrayTexture
        const target = layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D
        renderer.state.bindTexture(target, uploaded)
        gl.texParameterf(target, filter.TEXTURE_MAX_ANISOTROPY_EXT, most)
      }
  })
}

/** Adds up the exposures of a picture on a canvas of its own. */
function exposure(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    preserveDrawingBuffer: true,
  })!
  if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('EXT_float_blend'))
    throw Error('Die Grafikkarte kann keine Bilder in 32 Bit addieren')
  const vertex = `#version 300 es
    out vec2 uv; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); uv=p; gl_Position=vec4(p*2.-1.,0.,1.); }`
  function program(fragment: string) {
    const prog = gl.createProgram()!
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; in vec2 uv; out vec4 o;' + fragment],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader)!)
      gl.attachShader(prog, shader)
    }
    gl.linkProgram(prog)
    return prog
  }
  const add = program(
    'uniform sampler2D t; uniform float w; void main(){ vec3 c=texture(t,uv).rgb; o=vec4(pow(c,vec3(2.2))*w,1.); }',
  )
  const show = program(`uniform sampler2D t; uniform float seed; void main(){
    vec3 c=pow(max(texelFetch(t,ivec2(gl_FragCoord.xy),0).rgb,0.),vec3(1./2.2));
    float n=fract(52.982*fract(dot(gl_FragCoord.xy+seed*5.6,vec2(.06711056,.00583715))));
    o=vec4(c+(n-.5)/255.,1.); }`)
  function texture() {
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    for (const [key, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, key, value)
    return tex
  }
  const source = texture()
  const sum = texture()
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null)
  const target = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, target)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sum, 0)
  gl.bindVertexArray(gl.createVertexArray())
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.blendFunc(gl.ONE, gl.ONE)
  gl.viewport(0, 0, width, height)
  const weight = gl.getUniformLocation(add, 'w'),
    seed = gl.getUniformLocation(show, 'seed')
  return {
    begin() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
    },
    add(picture: HTMLCanvasElement, share: number) {
      gl.useProgram(add)
      gl.enable(gl.BLEND)
      gl.bindTexture(gl.TEXTURE_2D, source)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture)
      gl.uniform1f(weight, share)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    /** Half a step of fine grain hides the bands in the sky. */
    finish(index: number, quality: number) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.disable(gl.BLEND)
      gl.useProgram(show)
      gl.uniform1f(seed, index % 61)
      gl.bindTexture(gl.TEXTURE_2D, sum)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (gl.getError() || gl.isContextLost()) throw Error('Mehrfachbelichtung fehlgeschlagen')
      return canvas.toDataURL('image/jpeg', quality).split(',')[1]
    },
  }
}

export async function openStage(shot: Shot) {
  const canvas = document.querySelector('canvas')!
  let lens: Lens | undefined
  let drawn = 0
  let sharpen = false
  window.filmCamera = (scene, camera, renderer) => {
    if (!lens) throw Error('Kamera fehlt')
    if (drawn === 0) widenShadows(scene)
    if (sharpen) sharpenSurfaces(scene, renderer)
    sharpen = false
    drawn++
    const { eye, target, fov, shift } = lens
    camera.position.set(eye.x, eye.y, eye.z)
    camera.fov = fov
    camera.setViewOffset(innerWidth, innerHeight, ...shift, innerWidth, innerHeight)
    camera.lookAt(target.x, target.y, target.z)
  }
  const world = await createWorld(canvas, {
    ...defaults,
    route: shot.route,
    light: shot.light,
    quality: 'high',
    rider: { ...defaults.rider, ...shot.rider },
  })
  const film = exposure(innerWidth, innerHeight)

  function draw(t: number, next: Lens, worldSeconds = motionAt(shot, t).worldSeconds) {
    lens = next
    const before = drawn
    world.draw((100 + t) * 1000, { ...motionAt(shot, t), worldSeconds }, 'ride', 0, true)
    if (drawn !== before + 1) throw Error('Die Kamera der Aufnahme greift nicht')
    if (canvas.width !== innerWidth || canvas.height !== innerHeight)
      throw Error('Unerwartete Größe der 3D-Szene ' + world.stats.resolution)
  }
  async function preroll() {
    for (let i = 0; i < 5; i++) {
      // By now the earlier draws have uploaded the surfaces.
      sharpen = i === 3
      // Fresh terrain maps fade in by this clock. Run it ahead once, then back to the first picture.
      const ahead = i === 1 ? 1 : 0
      draw(0, expose(shot, 0, 0, innerHeight).lens, motionAt(shot, ahead).worldSeconds)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
  }
  await preroll()
  return {
    async record(indices: number[], quality: number) {
      await preroll()
      for (const index of indices) {
        if (index < 0 || index >= frames(shot)) throw Error('Bild ' + index)
        film.begin()
        for (let i = 0; i < shot.samples; i++) {
          const { t, lens } = expose(shot, index, i, innerHeight)
          draw(t, lens)
          film.add(canvas, 1 / shot.samples)
        }
        // One picture at a time keeps the memory small.
        await window.saveFrame(index, film.finish(index, quality))
      }
      return world.stats
    },
  }
}
