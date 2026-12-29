import * as THREE from 'three'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCyclingLife } from '../cycling-life'
import { RideEngine } from '../ride'
import { chainring, cogMarks, glint, jockeyMarks } from '../rider/drive'
import type { Activity } from '../storage/journal'
import { defaults } from '../training/profile'
import { rates, review, type Playback } from '../training/replay'
import { createFittingTour } from '../ui/fitting'
import { studio } from '../ui/Studio'
import { circuits } from './course'
import { createWorld, stock, type Motion } from './renderer'

/** The real world, replay and kit room, without a GPU. Only what draws or loads is replaced. */
const shown = vi.hoisted(() => ({
  scenes: [] as unknown[],
  camera: undefined as THREE.PerspectiveCamera | undefined,
  nothing: (): unknown => undefined,
}))
vi.mock('three', async (load) => {
  const three = await load<typeof THREE>()
  class WebGLRenderer {
    info = { programs: [], reset() {}, render: { calls: 0, triangles: 0 } }
    shadowMap = {}
    extensions = { has: () => false }
    capabilities = { maxTextureSize: 4096, getMaxAnisotropy: () => 1 }
    getPixelRatio = () => 1
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    setDrawingBufferSize() {}
    compile() {}
    setRenderTarget() {}
    setViewport() {}
    getContext() {
      return { flush() {}, isContextLost: () => false }
    }
    forceContextLoss() {}
    render(scene: unknown) {
      shown.scenes.push(scene)
    }
    dispose() {}
  }
  class PMREMGenerator {
    fromScene = () => ({ texture: null, dispose() {} })
    dispose() {}
  }
  return { ...three, WebGLRenderer, PMREMGenerator }
})
vi.mock('./sky', async () => {
  const { Vector3 } = await import('three')
  return {
    createSky: () => ({ direction: new Vector3(0, 1, 0), change() {}, update() {}, dispose() {} }),
  }
})
vi.mock('./water', async () => {
  const { Group } = await import('three')
  return {
    createWater: () => ({ root: new Group(), setLights() {}, setDusk() {}, update() {}, dispose() {} }),
  }
})
vi.mock('./film', () => ({
  createFilm: () => ({
    prepare: async () => {},
    draw: (scene: unknown, camera: THREE.PerspectiveCamera) => {
      shown.scenes.push(scene)
      shown.camera = camera
    },
    dispose() {},
  }),
}))
vi.mock('./urban', () => ({ urban: vi.fn(async () => []) }))
vi.mock('./country', () => ({ country: vi.fn(async () => []) }))
vi.mock('../riverlife', () => ({ createRiverLife: () => shown.nothing() }))
vi.mock('../schwingen', () => ({ createBirds: () => shown.nothing() }))

const context = {
  scale() {},
  fillRect() {},
  createRadialGradient: () => ({ addColorStop() {} }),
}
const canvas = {
  clientWidth: 1280,
  clientHeight: 720,
  width: 1280,
  height: 720,
  isConnected: true,
  dataset: {},
  addEventListener() {},
  removeEventListener() {},
  remove() {},
  style: {},
  getContext: () => context,
} as unknown as HTMLCanvasElement
let nextFrame: (now: number) => void = () => {}

beforeAll(() => {
  shown.nothing = () => ({ root: new THREE.Group(), update() {}, dispose() {} })
  vi.stubGlobal('document', {
    hidden: false,
    createElement: () => ({ ...canvas }),
    addEventListener() {},
    removeEventListener() {},
  })
  vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720 })
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('devicePixelRatio', 1)
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('requestAnimationFrame', (fn: typeof nextFrame) => {
    nextFrame = fn
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
})
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
  shown.scenes.length = 0
})

it('clears only the obstructed replay angle after framing the real ride camera', async () => {
  const traffic = createCyclingLife(circuits.long, () => -1)
  vi.mocked((await import('./country')).country).mockResolvedValueOnce([traffic])
  const world = await createWorld(canvas, {
    route: 'long',
    light: 'dusk',
    quality: 'auto',
    camera: 'chase',
    rider: stock,
  })
  try {
    const visible = () =>
      traffic.root.children.some((node) => node instanceof THREE.SkinnedMesh && node.visible)
    const motion: Motion = {
      distanceM: 7060,
      speedMps: 8,
      worldSeconds: 0,
      moving: true,
      cadenceRpm: 80,
      effort: 0.5,
    }
    world.draw(1000, motion)
    const t = 559 / 60
    motion.worldSeconds = t
    motion.distanceM += 8 * t
    const orbit = { yaw: -0.306487, lift: 0.258559, zoom: 1 }
    motion.playback = { seconds: t, along: 8 * t, phase: 0.5, cut: 1, orbit }
    world.draw(11000, motion)
    expect(visible()).toBe(false)
    // An immediate change of angle and no change of recording time.
    motion.playback.cut++
    orbit.yaw *= -1
    world.draw(11016, motion)
    expect(visible()).toBe(true)
  } finally {
    world.dispose()
  }
})

// The studio pans around a moving bike. A live switch from a fixed to a
// moving side camera can sweep through the same rider, even with no orbit.
it.each(['fitting', 'pan', 'normal'] as const)(
  'keeps the actual lens clear during a %s pass without losing the traffic',
  async (mode) => {
    const traffic = createCyclingLife(circuits.city, () => -1)
    vi.mocked((await import('./urban')).urban).mockResolvedValueOnce([traffic])
    const options = {
      route: 'city',
      light: 'day',
      quality: 'auto',
      camera: 'side',
      scenicCamera: mode === 'normal',
      rider: stock,
    } as const
    const world = await createWorld(canvas, options)
    const fitting = mode === 'fitting'
    const view = fitting ? { angle: 0.44, zoom: 0.95, width: 1840, focus: 0.685 } : ('ride' as const)
    const speed = fitting ? 6.6 : 8
    const rate = fitting ? 30 : 60
    const closest = fitting ? 269 : 487
    const shadow = traffic.root.children.find((n) => n instanceof THREE.InstancedMesh)!
    try {
      for (let i = 0; i <= closest + rate / 2; i++) {
        const t = i / rate
        if (mode === 'pan' && i === 485) world.setOptions({ ...options, scenicCamera: true })
        world.draw(
          1000 + t * 1000,
          {
            distanceM: speed * t,
            worldSeconds: t,
            speedMps: speed,
            moving: true,
            effort: 0.5,
            cadenceRpm: 75,
          },
          view,
        )
        if (i !== closest && i !== closest - rate / 2 && i !== closest + rate / 2) continue
        expect(traffic.root.visible).toBe(true)
        const visible = traffic.root.children.some((n) => n instanceof THREE.SkinnedMesh && n.visible)
        expect(visible).toBe(mode === 'normal' || i !== closest)
        expect(shadow.visible).toBe(visible)
      }
    } finally {
      world.dispose()
    }
  },
)

it('leaves the rider on the opposite path visible in a normal side shot', async () => {
  const traffic = createCyclingLife(circuits.long, () => -1)
  vi.mocked((await import('./country')).country).mockResolvedValueOnce([traffic])
  const world = await createWorld(canvas, {
    route: 'long',
    light: 'day',
    quality: 'auto',
    camera: 'side',
    rider: stock,
  })
  try {
    // At 2.05 km the two sides of the dike run next to each other. The
    // other lane sits close to the camera, but never crosses the near plane.
    const motion: Motion = {
      distanceM: 2050,
      speedMps: 0,
      moving: false,
      effort: 0,
      cadenceRpm: 0,
    }
    for (const t of [0, 16.2, 16.25]) {
      world.draw(1000 + t * 1000, { ...motion, worldSeconds: t })
      expect(traffic.root.visible).toBe(true)
      expect(traffic.root.children.some((n) => n instanceof THREE.SkinnedMesh && n.visible)).toBe(true)
    }
  } finally {
    world.dispose()
  }
})

it.each([188, 326, 334])(
  'releases the passing pair smoothly when pans start on frame %i',
  async (switchAt) => {
    const life = createCyclingLife(circuits.long, () => -1)
    vi.mocked((await import('./country')).country).mockResolvedValueOnce([life])
    const options = {
      route: 'long',
      light: 'day',
      quality: 'auto',
      camera: 'side',
      rider: stock,
    } as const
    const world = await createWorld(canvas, { ...options, scenicCamera: false })
    const motion: Motion = {
      distanceM: 9370,
      speedMps: 0,
      moving: false,
      effort: 0,
      cadenceRpm: 0,
    }
    try {
      // At a stop, the passing pair keeps the pan active for many seconds.
      // Switch before the group, or with the second rider still in the frame.
      const shadow = life.root.children.find(
        (n): n is THREE.InstancedMesh => n instanceof THREE.InstancedMesh,
      )!
      const width = new THREE.Vector3()
      const matrix = new THREE.Matrix4()
      let seconds = 0
      for (let i = 0; i <= 351; i++) {
        if (i) seconds += 1 / 20
        if (i === switchAt) world.setOptions({ ...options, scenicCamera: true })
        world.draw(1000 + seconds * 1000, { ...motion, worldSeconds: seconds })
        if (i < 340 || i > 343) continue
        // Every contact patch has the width of its rider's coverage. With a
        // late switch the hidden rider must not flash back under the eye.
        let min = shadow.count < 2 ? 0 : 1
        for (let j = 0; j < shadow.count; j++) {
          shadow.getMatrixAt(j, matrix)
          min = Math.min(min, width.setFromMatrixColumn(matrix, 0).length())
        }
        if (switchAt === 334) expect(min).toBeLessThan(0.1)
        else expect(min).toBeCloseTo(1)
      }
      expect(life.root.visible).toBe(true)
      const riders = life.root.children.filter((n) => n instanceof THREE.SkinnedMesh && n.visible)
      expect(riders).toHaveLength(2)
      expect(shadow.count).toBe(2)
    } finally {
      world.dispose()
    }
  },
)

it('keeps the side shot continuous when pushing off during a passing pair', async () => {
  const course = circuits.long
  const traffic = createCyclingLife(course, () => -1)
  vi.mocked((await import('./country')).country).mockResolvedValueOnce([traffic])
  const world = await createWorld(canvas, {
    route: 'long',
    light: 'day',
    quality: 'auto',
    camera: 'side',
    rider: stock,
  })
  const start = 9370
  const ride = new RideEngine(defaults, (d) => course.grade(start + d))
  const previous = new THREE.Vector3()
  let time = 0,
    fastest = 0,
    peak = 0,
    drift = 0,
    first = 0
  try {
    // At rest the scene still runs at 20 Hz. Start pedalling mid-pan at 60 Hz.
    for (let i = 0; time < 24; i++) {
      const moving = i > 240
      const dt = moving ? 1 / 60 : 1 / 20
      if (i) time += dt
      const powerW = moving ? 230 : 0
      const { distanceM, speedMps } = moving ? ride.advance(dt, { powerW }) : ride.frame
      const s = start + distanceM
      world.draw(1000 + time * 1000, {
        distanceM: s,
        speedMps,
        cadenceRpm: moving ? 65 : 0,
        effort: 0.5,
        moving,
        worldSeconds: time,
        stance: { ready: !moving, powerW },
      })
      peak = Math.max(peak, traffic.sidePass)
      const camera = shown.camera!
      const look = camera.getWorldDirection(new THREE.Vector3())
      if (i) fastest = Math.max(fastest, previous.angleTo(look) / dt)
      previous.copy(look)
      // Track the frame centre at 1080p, independently of pedalling and weight transfer.
      const p = course.ride(s, 3.8)
      const x = new THREE.Vector3(p.x, p.y + 0.94, p.z).project(camera).x * 960
      if (!i) first = x
      drift = Math.max(drift, Math.abs(x - first))
    }
    expect(peak).toBe(1)
    expect(traffic.sidePass).toBe(0)
    expect((fastest * 180) / Math.PI).toBeLessThan(17)
    expect(drift).toBeLessThan(2)
  } finally {
    world.dispose()
  }
})

const perTurn = [chainring, chainring / glint, cogMarks.perTurn, jockeyMarks.perTurn]
const sharp = [1, 1, 1, 1]
const uniforms = new WeakMap<THREE.Material, Record<string, THREE.IUniform>>()

/** What the shader gets in the picture just drawn: crank turn and clarity of the patterns. */
function drive(within?: string) {
  const scene = shown.scenes.at(-1) as THREE.Scene
  const root = within ? scene.getObjectByName(within)! : scene
  const { material } = root.getObjectByName('Rear mech, cassette and chain') as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshStandardMaterial
  >
  if (!uniforms.has(material)) {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.standard
    const shader = { uniforms: {}, vertexShader, fragmentShader }
    material.onBeforeCompile(shader as never, {} as never)
    uniforms.set(material, shader.uniforms)
  }
  const { driveTurn, driveClear } = uniforms.get(material)!
  return { turn: driveTurn.value as number, clear: [...(driveClear.value as number[])] }
}

/** Sprint, freewheel to a stop, hook the crank back, push off again. Invented, never recorded. */
function replay() {
  const engine = new RideEngine(defaults, () => 6)
  for (const [seconds, powerW, cadenceRpm] of [
    [5, 180, 85],
    [7, 0, 55],
    [5, 210, 75],
    [3, 190, 14],
    [3, 0, 0],
    [3, 200, 98],
  ])
    for (let i = 0; i < seconds; i++) engine.advance(1, { powerW, cadenceRpm })
  const activity: Activity = {
    entry: {
      id: 'synthetic',
      revision: 1,
      startedAt: 1,
      updatedAt: 2,
      route: 'long',
      source: 'trainer',
      startM: 0,
      status: 'saved',
      targetMinutes: 0,
      calibrated: true,
      pauses: [],
      state: engine.snapshot(engine.samples.length),
    },
    samples: engine.samples.slice(),
  }
  return review(activity, defaults).playback
}

describe('chain in the drawn world', () => {
  let world: Awaited<ReturnType<typeof createWorld>>
  let now = 1000
  beforeAll(async () => {
    world = await createWorld(canvas, {
      route: 'long',
      light: 'day',
      quality: 'auto',
      camera: 'chase',
      rider: stock,
    })
  })
  afterAll(() => world.dispose())

  /** One frame as in Scene.tsx. */
  function show(playback: Playback, ms = 1000 / 60) {
    now += ms
    playback.tick(now)
    world.draw(now, playback.point().motion, 'ride', 0, !playback.playing)
    return drive()
  }

  it.each(rates.flatMap((rate) => [30, 60].map((fps) => [rate, fps] as const)))(
    'never seems to run backwards in a replay at %s× and %s frames per second',
    (rate, fps) => {
      const p = replay()
      while (p.rate !== rate) p.nextRate()
      let last = show(p, 1000 / fps)
      let moving = 0
      const wrong: string[] = []
      while (p.playing) {
        const next = show(p, 1000 / fps)
        // The last picture stands still for good.
        if (!p.playing) break
        const turned = next.turn - last.turn - Math.round(next.turn - last.turn)
        if (turned) moving++
        perTurn.forEach((n, i) => {
          if (Math.abs(turned * n) >= 0.5 && next.clear[i] > 0.01)
            wrong.push(`${p.seconds.toFixed(2)} s, pattern ${i}: ${(turned * n).toFixed(2)}`)
        })
        last = next
      }
      expect(moving).toBeGreaterThan(50)
      expect(wrong).toEqual([])
      expect(drive().clear).toEqual(sharp)
    },
  )

  it.each(rates)('shows sharp links whenever a replay at %s× stands still', (rate) => {
    const p = replay()
    while (p.rate !== rate) p.nextRate()
    p.seek(3)
    // Blurred from the first frame, which takes no time of its own.
    expect(show(p).clear[0]).toBe(0)
    const { turn } = show(p)
    p.toggle()
    const still = show(p)
    expect(still.clear).toEqual(sharp)
    expect(still.turn).toBe(turn)
    p.seek(4.2)
    expect(show(p).clear).toEqual(sharp)
    p.nextRate()
    expect(show(p).clear).toEqual(sharp)
    p.toggle()
    expect(show(p).clear[0]).toBe(0)
    p.framePhoto(0.4, 0.1)
    expect(show(p).clear).toEqual(sharp)
    // The same instant looks the same, whichever way it was reached.
    p.toggle()
    p.seek(4.2)
    const there = show(p)
    p.seek(1)
    show(p)
    p.seek(4.2)
    expect(show(p)).toEqual(there)
  })

  it('tells a pause of the live ride from a frame without time', () => {
    const riding: Motion = { distanceM: 500, speedMps: 8, cadenceRpm: 85, effort: 0.4, moving: true }
    for (let i = 0; i < 60; i++) world.draw((now += 16), { ...riding, distanceM: 500 + i * 0.128 })
    const at = { ...riding, distanceM: 507.6 }
    expect(drive().clear[0]).toBe(0)
    // Browsers may round two frames to the same time.
    world.draw(now, at)
    expect(drive().clear[0]).toBe(0)
    world.draw((now += 16), { ...at, moving: false })
    expect(drive().clear).toEqual(sharp)
  })

  it('keeps the partner riding in a frame without time', () => {
    const own: Motion = { distanceM: 500, speedMps: 8, cadenceRpm: 85, effort: 0.4, moving: true }
    const draw = (i: number) =>
      world.draw(now, {
        ...own,
        distanceM: 500 + i * 0.128,
        companion: { style: stock, distanceM: 506 + i * 0.128, speedMps: 8, moving: true, opacity: 1 },
      })
    let i = 0
    for (; i < 400; i++) {
      now += 16
      draw(i)
    }
    expect(drive('Begleitrad').clear[0]).toBe(0)
    draw(i - 1)
    expect(drive('Begleitrad').clear[0]).toBe(0)
  })

  it('shows sharp links in a paused fitting on the road', () => {
    const tour = createFittingTour(700)
    const draw = () => world.draw((now += 34), tour.step(now), tour)
    for (let i = 0; i < 40; i++) draw()
    expect(drive().clear[0]).toBe(0)
    tour.playing = false
    draw()
    expect(drive().clear).toEqual(sharp)
  })
})

it('shows sharp links in the paused kit room, also after a change of clothes', () => {
  let ready = false
  const room = studio(canvas, stock, {
    free: () => true,
    built() {},
    frame() {
      ready = true
    },
    photo() {},
    spot() {},
    lost() {
      throw Error('lost context')
    },
  })
  const animate = (playing: boolean) =>
    room.view({
      width: 1280,
      height: 720,
      ratio: 1,
      place: { x: 640, y: 360, width: 940, height: 600 },
      zoom: 1,
      angle: -0.78,
      focus: 0.775,
      playing,
      visible: true,
      calm: true,
    })
  let now = 1000
  const frame = () => {
    const drawn = shown.scenes.length
    nextFrame((now += 34))
    expect(shown.scenes.length).toBe(drawn + 1)
    return drive().clear
  }
  try {
    // With reduced motion it is paused before its first picture.
    animate(false)
    // Hidden upload draws can span several frames. Check the first *visible*
    // one, before the next animation tick has a chance to change the chain.
    for (let i = 0; i < 120 && !ready; i++) nextFrame((now += 34))
    expect(ready).toBe(true)
    expect(drive().clear).toEqual(sharp)
    animate(true)
    expect(frame()[0]).toBe(0)
    room.style({ ...stock, bike: '#224466' })
    expect(frame()[0]).toBe(0)
    animate(false)
    expect(frame()).toEqual(sharp)
    room.style({ ...stock, bike: '#664422' })
    expect(frame()).toEqual(sharp)
  } finally {
    room.dispose()
  }
})
