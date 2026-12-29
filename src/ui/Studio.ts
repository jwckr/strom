import { drinkPhase } from '../rider/timing'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { createJerseyPreview, createRider, startRider, type RiderStyle } from '../rider'
import { cyclorama } from './cyclorama'
import { clubDesign, sameOutfit, pictureId, type Kit, type Picture } from './fitting'
import { JerseyPrints } from './jerseyPrints'

/** Parts of the figure that can be opened with a click. */
export type Spot =
  'jersey' | 'bib' | 'socks' | 'shoes' | 'gloves' | 'helmet' | 'figure' | 'bike' | 'tape' | 'bottle'
const spotNames: [RegExp, Spot][] = [
  [/bottle/i, 'bottle'],
  [/shoe/i, 'shoes'],
  [/Vented road helmet/, 'helmet'],
  [/Glove/, 'gloves'],
  [/skin|Face|Neck|Fingertips|shield|hair|Head/, 'figure'],
  [/Jersey| arm$/, 'jersey'],
  [/ leg$/, 'bib'],
]

/** Two meshes hold several parts. Shorts and socks follow different bones of the leg,
 * bar tape and the rear bottle have fixed places on the bike. */
export function shared({ object, face, point }: THREE.Intersection): Spot | undefined {
  if (object instanceof THREE.SkinnedMesh && / leg$/.test(object.name) && face) {
    const { skinIndex, skinWeight } = object.geometry.attributes
    let bone = 0,
      most = 0
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight.getComponent(face.a, k)
      if (weight > most) {
        most = weight
        bone = skinIndex.getComponent(face.a, k)
      }
    }
    // Root, thigh, shin, knee and calf
    return bone === 2 || bone === 4 ? 'socks' : 'bib'
  }
  if (object.name === 'Contact points and cages') {
    const { x, y, z } = object.worldToLocal(point.clone())
    if (z < -0.39 && y > 0.73 && Math.abs(x) > 0.15) return 'tape'
    // The front brake and fork reach the same height as the two cages.
    if (y > 0.3 && y < 0.72 && z > -0.39 && z < 0.3) return 'bottle'
    return 'bike'
  }
}

/** Everything the page decides about the picture. A visit begins with a complete one. */
export type View = {
  width: number
  height: number
  ratio: number
  /** Part of the window that belongs to the rider. */
  place: { x: number; y: number; width: number; height: number }
  angle: number
  zoom: number
  focus: number
  playing: boolean
  visible: boolean
  /** The user prefers reduced motion, so the camera does not glide. */
  calm: boolean
}

/** Where the results go: to the page around the studio, or through a worker to it. */
export type Output = {
  /** False while the page has not shown a frame since the last picture or step of building. */
  free(): boolean
  /** A step of building is done. The display needs the graphics process before the next one. */
  built(): void
  /** The canvas holds a finished frame. */
  frame(): void
  photo(kit: Kit, id: string, image: HTMLCanvasElement | OffscreenCanvas): void
  spot(question: number, spot?: Spot): void
  lost(): void
}

/** Time per frame for building. On the page, the lanes need the rest of it. In a worker it keeps the
 * orders small, because all windows share one graphics process. */
const BUILD_MS = 10
/** New programs per frame at most. How many it really is depends on how long the last ones took. */
const BATCH = 4
/** A discarded outfit is taken off after the next page has settled, not while its lanes move. */
const CHANGE_MS = 1000
/** The lanes of a new page move for 850 ms, and the studio arrives a little after the click. Meanwhile it
 * only builds the rider. Its first draws would hold up the graphics process, and with it the display. */
const QUIET_MS = 780
/** Smallest pause between two frames of the rider. The page itself keeps the full rate. */
const FRAME_MS = 29

/** Small parts of a longer job. `'frame'` leaves the rest of the current frame to others. */
type Steps = Generator<'frame' | void, void>
/** The shadow needs no fabric. Three.js would compile further programs for it. */
const plainShadow: THREE.Object3D['onBeforeShadow'] = (_a, _b, _c, _d, _e, material) => {
  ;(material as THREE.MeshDepthMaterial).map = null
}

function sheet(width: number, height: number) {
  if (typeof document === 'undefined') return new OffscreenCanvas(width, height)
  return Object.assign(document.createElement('canvas'), { width, height })
}

/** The browser takes as long for the context as three.js for its first questions to it. */
export const openContext = (canvas: HTMLCanvasElement | OffscreenCanvas) =>
  canvas.getContext('webgl2', { antialias: true, alpha: true })

export type Studio = ReturnType<typeof studio>

/** Only the renderer is created at once. Light, programs and rider follow in steps between the
 * frames. It touches neither page nor window, so it draws the same in a worker as on the page. */
export function studio(canvas: HTMLCanvasElement | OffscreenCanvas, initial: RiderStyle, out: Output) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setClearColor(0, 0)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 0.98
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  const lost = () => out.lost()
  canvas.addEventListener('webglcontextlost', lost)
  const scene = new THREE.Scene()
  scene.environmentIntensity = 0.58
  const camera = new THREE.PerspectiveCamera(33, 1, 0.04, 24)
  const key = new THREE.DirectionalLight(0xffead5, 2.4)
  key.position.set(-1.85, 3.8, 2.2)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  Object.assign(key.shadow.camera, {
    left: -1.6,
    right: 1.6,
    top: 2.2,
    bottom: -1.25,
    near: 0.1,
    far: 10,
  })
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.bias = -0.0002
  key.shadow.normalBias = 0.0022
  key.shadow.radius = 4
  const rim = new THREE.DirectionalLight(0xddedff, 3.7)
  rim.position.set(1, 1.3, -1.7)
  const fill = new THREE.HemisphereLight(0xf4f5ff, 0xd1c3ba, 1.12)
  const rig = new THREE.Group()
  const back = cyclorama()
  scene.add(key, rim, fill, rig, back.root)

  const box = new THREE.Scene()
  box.environmentIntensity = 0.71
  const portrait = new THREE.OrthographicCamera(-0.389, 0.389, 0.325, -0.325, 0.01, 4)
  portrait.position.z = 1
  const softbox = key.clone()
  softbox.castShadow = false
  softbox.position.set(-1.5, 2.1, 2.8)
  box.add(softbox, rim.clone(), fill.clone())

  /** Until then the lanes of the page move, and the graphics process belongs to them. Every visit
   * that finds the studio unfinished starts this pause again. */
  let quiet = performance.now() + QUIET_MS
  let look = initial
  let target: THREE.WebGLRenderTarget | undefined
  type Model = ReturnType<typeof createRider>
  let rider: Model | undefined
  // Only for the current try-on. Keeping the original offstage until the
  // user leaves lets us return it immediately without relinking its materials.
  let original: { model: Model; look: RiderStyle } | undefined
  /** What a step has begun and not yet handed over. */
  let unfinished: { dispose: () => void } | undefined
  let halfSewn: { dispose: () => void } | undefined
  /** Parts of the rider that have not been drawn yet. */
  const sewn: THREE.Mesh[] = []
  const backdrop = back.root.children as THREE.Mesh[]
  const prints = new JerseyPrints()
  const queue = new Map<Kit, Picture>()

  /** Without KHR_parallel_shader_compile the programs always claim to be ready. */
  const ready = () =>
    (renderer.info.programs as unknown as { isReady(): boolean }[]).every((p) => p.isReady())
  function* linked(): Steps {
    while (!ready()) yield 'frame'
  }
  /** Otherwise the browser holds the orders back until somebody asks for a result. */
  const hurry = () => renderer.getContext().flush()
  /** Compiles for the canvas. Returns whether the graphics process has something new to work on. */
  function compile(root: THREE.Object3D, view: THREE.Camera, lit: THREE.Scene) {
    const before = renderer.info.programs!.length
    renderer.compile(root, view, lit)
    hurry()
    return renderer.info.programs!.length > before
  }
  /** The first draw uploads a mesh and builds its pipelines. Together that takes hundreds of
   * milliseconds, so every mesh gets a first draw of its own, on a few hidden pixels. New programs
   * need one pipeline for the picture and one for the shadow. Those take turns as well. */
  function debut(mesh: THREE.Mesh, shadow = true) {
    renderer.shadowMap.autoUpdate = shadow
    const seen = (layer: number) => {
      for (const node of [camera, key, rim, fill]) node.layers.set(layer)
    }
    const { frustumCulled } = mesh
    mesh.frustumCulled = false
    mesh.layers.enable(1)
    seen(1)
    aim()
    renderer.setViewport(0, 0, 4, 4)
    renderer.render(scene, camera)
    full()
    seen(0)
    mesh.layers.disable(1)
    mesh.frustumCulled = frustumCulled
    renderer.shadowMap.autoUpdate = true
  }

  function* illuminate(): Steps {
    const env = new RoomEnvironment()
    const generator = new THREE.PMREMGenerator(renderer)
    // The programs for drawing into a texture differ from those for the canvas.
    const texture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType })
    unfinished = {
      dispose() {
        generator.dispose()
        env.dispose()
        texture.dispose()
      },
    }
    const props: THREE.Object3D[] = []
    env.traverse((node) => void (node instanceof THREE.Mesh && props.push(node)))
    renderer.setRenderTarget(texture)
    for (const prop of props) renderer.compile(prop, camera, env)
    renderer.setRenderTarget(null)
    hurry()
    yield 'frame'
    yield* linked()
    // An empty room compiles two of the three filters. The real one then only waits for the last.
    generator.fromScene(new THREE.Scene()).dispose()
    hurry()
    yield 'frame'
    target = generator.fromScene(env, 0.04)
    unfinished.dispose()
    unfinished = undefined
    scene.environment = box.environment = target.texture
    yield 'frame'
  }

  /** Builds the rider part by part. This is pure page work, so it fills the time in which the
   * graphics process compiles. */
  function* sew(): Steps {
    const build = startRider(look, prints)
    halfSewn = build
    rig.add(build.root)
    const known = new Set<THREE.Object3D>()
    for (let next: typeof rider; !next;) {
      const parts = known.size
      next = build.step()
      build.root.traverse((node) => {
        if (!(node instanceof THREE.Mesh) || known.has(node)) return
        known.add(node)
        node.onBeforeShadow = plainShadow
        sewn.push(node)
      })
      if (next) {
        halfSewn = undefined
        rider = next
        rider.update(elapsed, 6.6, 73, 0.32)
      }
      yield known.size === parts && prints.waiting(look) ? 'frame' : undefined
    }
  }
  /** Prepares every finished part for the graphics card, a few new programs per frame. */
  function* fit(): Steps {
    sewn.push(...backdrop)
    let size = 1
    while (!rider || sewn.length) {
      const batch: { mesh: THREE.Mesh; novel: boolean }[] = []
      for (let fresh = 0; ;) {
        const mesh = sewn.shift()
        if (!mesh) break
        const novel = compile(mesh, camera, scene)
        if (novel) fresh++
        batch.push({ mesh, novel })
        if (fresh === size) break
        yield
      }
      yield 'frame'
      yield* linked()
      let waited = 0
      for (const [i, { mesh, novel }] of batch.entries()) {
        // The next programs start right behind the last draw, so that the graphics process has
        // work until the next frame.
        if (i) yield
        if (novel) {
          debut(mesh, false)
          hurry()
          yield 'frame'
        }
        const start = performance.now()
        debut(mesh)
        waited += performance.now() - start
      }
      if (waited < BUILD_MS / 2) size = Math.min(BATCH, size + 1)
      else if (waited > BUILD_MS) size = Math.max(1, size - 1)
    }
    // Parts that changed after they were built, such as the shirt with its drinking pose
    if (compile(scene, camera, scene)) yield 'frame'
    yield* linked()
  }

  /** Two prints ahead at most, because each one takes 8 MB. */
  function* expose(): Steps {
    // The last garment hands its program on to the next one.
    let last: ReturnType<typeof createJerseyPreview> | undefined
    while (queue.size) {
      const next = [...queue.values()].slice(0, 2)
      const [job] = next
      const { kit } = job
      const garment = (photo: Picture): RiderStyle => ({
        ...photo.style,
        ...(photo.kit === 'club' && clubDesign(photo.style)),
        build: 'regular',
        kit: photo.kit,
      })
      const ahead = next.map(garment)
      prints.keep(ahead)
      if (ahead.map((item) => prints.waiting(item))[0]) {
        yield 'frame'
        continue
      }
      const item = createJerseyPreview(ahead[0], prints.take(ahead[0]))
      unfinished = {
        dispose() {
          item.dispose()
          last?.dispose()
        },
      }
      item.root.rotation.set(0.055, -0.15, -0.034)
      yield 'frame'
      box.add(item.root)
      compile(box, portrait, box)
      last?.dispose()
      last = undefined
      item.root.traverse((node) => {
        const map = node instanceof THREE.Mesh && node.material.map
        if (map) renderer.initTexture(map)
      })
      yield 'frame'
      yield* linked()
      const image = sheet(336, 280)
      const w = Math.min(image.width, canvas.width, canvas.height * 1.2)
      const h = w / 1.2
      const ratio = renderer.getPixelRatio()
      renderer.setViewport(0, 0, w / ratio, h / ratio)
      renderer.render(box, portrait)
      const ctx = image.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
      ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, image.width, image.height)
      full()
      // The rider has to cover the garment again before this frame is shown.
      soiled = true
      item.root.removeFromParent()
      last = item
      unfinished = item
      if (queue.get(kit) !== job) continue
      out.photo(kit, pictureId(job), image)
      queue.delete(kit)
      yield 'frame'
    }
    last?.dispose()
    unfinished = undefined
  }

  let view: View | undefined
  let targetAngle = 0
  let frame = 0,
    last: number | undefined
  let angle = 0,
    zoom = 1,
    focus = 0,
    distance = 3.73
  let dirty = true
  const ray = new THREE.Raycaster()
  let elapsed = 0,
    drinkStart = -Infinity
  let work: Steps | undefined, tailor: Steps | undefined, gallery: Steps | undefined
  let later: ReturnType<typeof setTimeout> | undefined
  /** A visit begins with the final camera position. Later changes glide. */
  let fresh = true
  let soiled = false
  let parked = true
  let disposed = false
  /** The first picture of the next visit. */
  let spare: View | undefined

  function full() {
    const ratio = renderer.getPixelRatio()
    renderer.setViewport(0, 0, canvas.width / ratio, canvas.height / ratio)
  }
  /** Returns whether the canvas is empty now. */
  function frameUp(next: View) {
    const { width: w, height: h, ratio, place } = next
    view = next
    const turn = next.angle - targetAngle
    targetAngle += Math.atan2(Math.sin(turn), Math.cos(turn))
    // Setting a size empties the canvas, even if it is the old one.
    const changed = canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio)
    if (changed) {
      renderer.setPixelRatio(ratio)
      renderer.setSize(w, h, false)
    }
    camera.setViewOffset(w, h, w / 2 - place.x, h / 2 - place.y, w, h)
    distance = Math.max((3.15 * h) / place.height, (3.3 * h) / place.width)
    dirty = true
    return changed
  }
  /** Between two visits the drawing buffers are tiny. */
  function shrink() {
    renderer.setPixelRatio(1)
    renderer.setSize(1, 1, false)
  }
  /** Moves the camera. Returns whether it is still on its way. */
  function glide(k: number) {
    const { focus: height, zoom: size } = view!
    focus += (height - focus) * k
    angle += (targetAngle - angle) * k
    zoom += (size - zoom) * k
    return (
      Math.abs(focus - height) > 0.0005 ||
      Math.abs(angle - targetAngle) > 0.0005 ||
      Math.abs(zoom - size) > 0.0005
    )
  }

  function aim() {
    rig.rotation.y = angle
    back.angle.value = angle
    camera.position.set(0, focus + 0.274, distance / zoom)
    camera.lookAt(0, focus, 0)
  }
  /** The message about a lost context comes later. Until then nothing can be drawn. */
  const gone = () => renderer.getContext().isContextLost()
  function draw(dt: number) {
    if (gone()) return
    aim()
    rider!.update(view!.playing ? dt : 0, 6.6, 73, 0.32, drinkPhase(elapsed, drinkStart))
    renderer.render(scene, camera)
    dirty = soiled = false
    out.frame()
  }
  /** Leaves the first picture of the next visit with the page, before the buffers go. */
  function prepare() {
    if (!spare) return
    frameUp(spare)
    glide(1)
    draw(0)
    shrink()
  }
  /** Runs steps for a part of this frame. Returns whether some are left. */
  function advance(steps: Steps, budget = BUILD_MS) {
    const until = performance.now() + budget
    do {
      const { done, value } = steps.next()
      if (done) return false
      if (value) return true
    } while (performance.now() < until)
    return true
  }
  /** One frame of building: first what the graphics process has finished, then the next parts. */
  function build(steps: Steps) {
    const start = performance.now()
    const more = (start < quiet && !view?.calm) || advance(steps)
    const left = BUILD_MS - (performance.now() - start)
    if (tailor && !advance(tailor, Math.max(BUILD_MS / 2, left))) tailor = undefined
    return more
  }
  function rest() {
    cancelAnimationFrame(frame)
    frame = 0
  }
  function run() {
    rest()
    frame = requestAnimationFrame(move)
  }
  /** Without a time stamp the frame is drawn between two others. */
  function move(t?: number) {
    if (gone()) return rest()
    run()
    if (work) {
      if (!out.free()) return
      try {
        if (build(work)) return out.built()
      } catch (error) {
        // As for a lost context, the next studio may do better.
        console.warn('Umkleide', error)
        rest()
        return lost()
      }
      work = undefined
      if (parked) prepare()
    }
    if (parked || !view) {
      rest()
      prints.stop()
      return
    }
    // The gallery follows the rider, who is what the page is about.
    if ((!fresh || !view.visible) && queue.size) gallery ??= expose()
    if (gallery && !advance(gallery)) gallery = undefined
    if (!view.visible) {
      if (!gallery) rest()
      return
    }
    const passed = t === undefined || last === undefined ? FRAME_MS : t - last
    if (!out.free() || (!fresh && !soiled && passed < FRAME_MS)) return
    const dt = fresh ? 0 : Math.max(0, Math.min(0.075, passed / 1000))
    last = t
    const moving = glide(fresh || view.calm ? 1 : 1 - Math.exp(-dt * 10))
    if (!view.playing && !moving && !dirty && !soiled) {
      // Nothing changes until the page asks for something.
      if (!gallery) rest()
      return
    }
    if (view.playing) elapsed += dt
    draw(dt)
    fresh = false
  }
  function partAt(root: THREE.Object3D, x: number, y: number): Spot | undefined {
    ray.setFromCamera(new THREE.Vector2(x, y), camera)
    const hit = ray.intersectObject(root, true)[0]
    if (!hit) return
    const part = shared(hit)
    if (part) return part
    let node: THREE.Object3D | null = hit.object
    for (; node && node !== root; node = node.parent) {
      const { name } = node
      const found = spotNames.find(([pattern]) => pattern.test(name))
      if (found) return found[1]
    }
    return 'bike'
  }
  /** Roll back an unsaved change, either by hand or when leaving the studio. */
  function restoreOriginal(worn: RiderStyle) {
    if (!original || !sameOutfit(original.look, worn)) return false
    rider?.dispose()
    rider = original.model
    original = undefined
    rig.add(rider.root)
    dirty = true
    return true
  }
  /** Takes off whatever is worn or half finished, and starts on the current look. */
  function rebuild() {
    unfinished?.dispose()
    halfSewn?.dispose()
    unfinished = halfSewn = undefined
    sewn.length = 0
    gallery = undefined
    rider?.dispose()
    rider = undefined
    prints.waiting(look)
    tailor = sew()
    work = (function* (): Steps {
      if (!target) yield* illuminate()
      yield* fit()
    })()
  }
  rebuild()
  run()

  return {
    /** Begins a visit or changes something in it. A finished studio draws the rider at once. */
    view(next: View) {
      const resized = frameUp(next)
      if (parked) {
        clearTimeout(later)
        parked = false
        fresh = true
        if (work) quiet = performance.now() + QUIET_MS
      }
      if (work) return run()
      if (fresh) return move()
      // Without this the page would show an empty frame.
      if (resized && next.visible && out.free()) draw(0)
      run()
    },
    /** Stands still outside the page, dressed as the rider really is. `opening` is the view with which
     * the next visit will probably begin. */
    park(worn: RiderStyle, opening?: View) {
      rest()
      clearTimeout(later)
      queue.clear()
      if (gallery) {
        unfinished?.dispose()
        unfinished = gallery = undefined
      }
      parked = true
      spare = opening
      drinkStart = -Infinity
      prints.stop()
      shrink()
      if (restoreOriginal(worn)) {
        // A render list can hold the discarded textures until the next visit.
        renderer.renderLists.dispose()
        look = worn
      } else {
        original?.model.dispose()
        original = undefined
      }
      if (sameOutfit(look, worn)) {
        if (!work) prepare()
        return
      }
      look = worn
      rebuild()
      later = setTimeout(run, CHANGE_MS)
    },
    /** The page has shown a frame. Building goes on without waiting for the clock of the worker. */
    next() {
      if (work && frame) move()
    },
    drink() {
      drinkStart = elapsed
      dirty = true
      run()
    },
    photos(items: Picture[]) {
      const before = new Map(queue)
      queue.clear()
      for (const item of items) {
        // The picture in the making stays the same job.
        const old = before.get(item.kit)
        queue.set(item.kit, old && pictureId(old) === pictureId(item) ? old : item)
      }
      if (!parked) run()
    },
    style(next: RiderStyle) {
      if (disposed || sameOutfit(look, next)) return
      const before = look
      look = next
      // The rider on stage changes at once. Otherwise there is nobody to look at yet.
      if (parked || work) return rebuild()
      const previous = rider!
      if (restoreOriginal(next)) return run()
      rider = createRider(next)
      if (original) previous.dispose()
      else {
        previous.root.removeFromParent()
        original = { model: previous, look: before }
      }
      rider.root.traverse((node) => (node.onBeforeShadow = plainShadow))
      rig.add(rider.root)
      rider.update(elapsed, 6.6, 73, 0.32)
      dirty = true
      run()
    },
    /** Answers with the part under a point, given in the coordinates of the camera. */
    pick(question: number, x: number, y: number) {
      out.spot(question, rider && !work ? partAt(rider.root, x, y) : undefined)
    },
    dispose() {
      if (disposed) return
      disposed = true
      canvas.removeEventListener('webglcontextlost', lost)
      rest()
      clearTimeout(later)
      queue.clear()
      prints.stop()
      work = tailor = gallery = undefined
      unfinished?.dispose()
      halfSewn?.dispose()
      rider?.dispose()
      original?.model.dispose()
      original = undefined
      rider = undefined

      back.dispose()
      key.shadow.dispose()
      scene.environment = box.environment = null
      target?.dispose()
      scene.clear()
      box.clear()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
