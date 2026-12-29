import * as THREE from 'three'

// compileAsync visits the material currently attached to a mesh. A passing
// cyclist switches material and casts a skinned depth pass much later. Draw
// those paths once before the ride, on the same target as the real scene.
export function warmDraw(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  objects: THREE.Object3D[],
  mode: 'draw' | 'compile' = 'draw',
) {
  if (!objects.length) return
  const pass = new THREE.Scene()
  pass.fog = scene.fog
  pass.environment = scene.environment
  // Borrow the existing shadow maps, lights and buffers for this one draw.
  // Object3D.add would reparent them and remove them from the real scene.
  pass.children.push(...scene.children.filter((child) => child instanceof THREE.Light), ...objects)
  const direct = mode === 'draw' && !renderer.getRenderTarget()
  const clip = direct ? renderer.getScissor(new THREE.Vector4()) : undefined
  const clipped = renderer.getScissorTest()
  // The scene may start far from the crowd. Submit its real buffers,
  // including zero-count batches, without populating or advancing them.
  const borrowed =
    mode === 'draw'
      ? objects.map((object) => ({
          object,
          visible: object.visible,
          frustumCulled: object.frustumCulled,
        }))
      : []
  try {
    for (const { object } of borrowed) {
      object.visible = true
      object.frustumCulled = false
    }
    // HDR already has a private 1×1 surface. With direct display, protect
    // the whole visible surface, including its previous contents.
    if (direct) {
      renderer.setScissor(0, 0, 0, 0)
      renderer.setScissorTest(true)
    }
    renderer.compile(pass, camera)
    if (mode === 'draw') renderer.render(pass, camera)
  } finally {
    for (const { object, visible, frustumCulled } of borrowed) {
      object.visible = visible
      object.frustumCulled = frustumCulled
    }
    pass.children.length = 0
    if (clip) {
      renderer.setScissor(clip)
      renderer.setScissorTest(clipped)
    }
  }
}
