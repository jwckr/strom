import * as THREE from 'three'
import { silhouettes } from './silhouettes'
import { reflectedLamps, type Reflectors } from './lamps'

/** Pose of a planar capture. Keep its projection fixed until the *next*
 * capture; the current eye translation is reprojected with cached depth. */
export function reflection(sun: THREE.Vector3) {
  const layer = silhouettes(sun)
  let lighting: ReturnType<typeof reflectedLamps> = null
  const target = new THREE.WebGLRenderTarget(512, 288, {
    depthTexture: new THREE.DepthTexture(512, 288),
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  })
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 2400)
  const projection = new THREE.Matrix4()
  const wake = new THREE.Vector4()
  const hullLength = { value: 0 }
  const shift = new THREE.Vector4()
  const eye = new THREE.Vector3()
  const rotation = new THREE.Quaternion()
  const previousSun = new THREE.Vector3()
  const clear = new THREE.Color()
  let previousTime = -Infinity,
    previousRate = 0,
    previousFocal = 0,
    previousLights = 0,
    frames = 0

  function capture(
    renderer: THREE.WebGLRenderer,
    world: THREE.Scene,
    view: THREE.PerspectiveCamera,
    rate: number,
  ) {
    camera.position.copy(eye)
    camera.quaternion.copy(rotation)
    camera.aspect = view.aspect
    // Include a guard band for ripples, changes of heading and parallax.
    camera.fov = 2 * Math.atan(1.18 / view.projectionMatrix.elements[5]) * THREE.MathUtils.RAD2DEG
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    projection.copy(camera.matrixWorldInverse).setPosition(0, 0, 0).premultiply(camera.projectionMatrix)
    const width = rate === 1 ? 640 : rate === 3 ? 512 : 352
    target.setSize(width, Math.round(width / THREE.MathUtils.clamp(view.aspect, 1.3, 2.4)))
    layer.update(world, camera)
    lighting?.update(layer.dusk.value, target.height)
    const saved = renderer.getRenderTarget()
    const face = renderer.getActiveCubeFace()
    const level = renderer.getActiveMipmapLevel()
    const alpha = renderer.getClearAlpha()
    renderer.getClearColor(clear)
    const xr = renderer.xr.enabled
    try {
      renderer.xr.enabled = false
      renderer.setRenderTarget(target)
      renderer.setClearColor(0, 0)
      renderer.state.buffers.depth.setMask(true)
      if (!renderer.autoClear) renderer.clear()
      renderer.render(layer.scene, camera)
    } finally {
      renderer.setRenderTarget(saved, face, level)
      renderer.setClearColor(clear, alpha)
      renderer.xr.enabled = xr
    }
  }

  return {
    setLights(stages: readonly Reflectors[]) {
      lighting?.dispose()
      lighting = reflectedLamps(stages)
      if (lighting) layer.scene.add(lighting.mesh)
      previousRate = 0
    },
    setDusk(enabled: boolean) {
      if (layer.dusk.value !== enabled) previousRate = 0
      layer.dusk.value = enabled
    },
    uniforms: {
      wake: { value: wake },
      hullLength,
      mirrorColor: { value: target.texture },
      mirrorDepth: { value: target.depthTexture },
      mirrorProjection: { value: projection },
      mirrorShift: { value: shift },
      inverseRange: { value: new THREE.Vector2(1 / camera.near, 1 / camera.far) },
    },
    update(
      renderer: THREE.WebGLRenderer,
      world: THREE.Scene,
      view: THREE.Camera,
      time: number,
      rate: number,
      visible: boolean,
    ) {
      if (!(view instanceof THREE.PerspectiveCamera)) return
      eye.setFromMatrixPosition(view.matrixWorld)
      eye.y *= -1
      rotation.setFromRotationMatrix(view.matrixWorld)
      rotation.x *= -1
      rotation.z *= -1
      const moved = eye.distanceToSquared(camera.position)
      const alignment = Math.abs(rotation.dot(camera.quaternion))
      const cut =
        moved > 4 ||
        alignment < 0.999 ||
        view.aspect !== camera.aspect ||
        previousFocal !== view.projectionMatrix.elements[5] ||
        previousRate !== rate ||
        !previousSun.equals(sun) ||
        time < previousTime
      const lights = lighting?.revision ?? 0
      // At rest only the ships move, or a lamp fades in. In motion, update no more often than
      // the selected frame interval; large jumps or a sky change bypass it.
      frames++
      const due =
        visible &&
        (moved > 0.09 || alignment < 0.99993 || time - previousTime >= 0.08 || lights !== previousLights)
      if (cut || (frames >= rate && due)) {
        capture(renderer, world, view, rate)
        previousTime = time
        previousFocal = view.projectionMatrix.elements[5]
        previousRate = rate
        previousLights = lights
        previousSun.copy(sun)
        frames = 0
      }
      hullLength.value = layer.wakeFrame(wake)
      shift
        .set(eye.x - camera.position.x, eye.y - camera.position.y, eye.z - camera.position.z, 0)
        .applyMatrix4(projection)
    },
    dispose() {
      lighting?.dispose()
      layer.dispose()
      target.dispose()
    },
  }
}
