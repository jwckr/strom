import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { createFilm } from '.'
import type { Quality } from '../sky'

function studio(available: boolean, resolve = false, direct = false) {
  let target: THREE.WebGLRenderTarget | null = null
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera()
  const bike = new THREE.Mesh()
  const light = new THREE.DirectionalLight()
  scene.add(light)
  const commands: string[] = []
  const passes: string[] = []
  function record(verb: string, pass: THREE.Scene) {
    if (pass === scene) {
      commands.push(verb + ' scene')
      passes.push(target?.texture.name ?? 'screen')
    } else if (pass instanceof THREE.Mesh) {
      passes.push(pass.material.name)
    } else if (pass.children.includes(bike)) {
      expect(pass.children).toEqual([light, bike])
      commands.push(verb + (target ? ' HDR' : ' screen'))
    }
  }
  let queries = 0
  const framebuffer = {}
  const canvas = new EventTarget()
  const renderer = {
    domElement: canvas,
    getContext: () => ({
      getInternalformatParameter: () => {
        queries++
        return Int32Array.of(4)
      },
      checkFramebufferStatus: () => 36053,
      FRAMEBUFFER_COMPLETE: 36053,
      getParameter: () => target?.samples,
    }),
    properties: { get: () => ({ __webglFramebuffer: framebuffer }) },
    state: { getBoundFramebuffer: () => framebuffer },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    extensions: { has: () => available },
    capabilities: { maxSamples: 4, samples: resolve ? 0 : 4 },
    getRenderTarget: () => target,
    setRenderTarget: (value: THREE.WebGLRenderTarget | null) => {
      target = value
    },
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(1440, 820),
    getScissor: (rect: THREE.Vector4) => rect,
    getScissorTest: () => false,
    setScissor: () => {},
    setScissorTest: () => {},
    compileAsync: async () => {},
    compile: (pass: THREE.Scene) => record('link', pass),
    render: (pass: THREE.Scene) => record('draw', pass),
  } as unknown as THREE.WebGLRenderer
  const film = createFilm(renderer, { direct })
  return {
    renderer,
    prepare: (quality: Quality, signal?: AbortSignal) =>
      film.prepare(scene, camera, quality, [bike], signal),
    draw(quality: Quality) {
      film.draw(scene, camera, quality, false, false)
      expect(target).toBeNull()
      expect(light.parent).toBe(scene)
      expect(bike.parent).toBeNull()
    },
    queries: () => queries,
    restore(float: boolean) {
      available = float
      canvas.dispatchEvent(new Event('webglcontextrestored'))
    },
    commands,
    passes,
    dispose: film.dispose,
  }
}

it('retains the four-sample scene when a single-sample display switches to Eco', async () => {
  const world = studio(true, true)
  try {
    await world.prepare('auto')
    world.draw('auto')
    world.draw('eco')
    world.draw('high')
    const graded = ['Strom · HDR', 'Strom · Umgebungslicht', 'Strom · Streulicht', 'Strom · Film']
    expect(world.passes).toEqual([...graded, 'Strom · HDR', 'Strom · Ausgabe', ...graded])
    expect(world.commands.filter((s) => s.startsWith('link'))).toEqual(['link HDR'])
  } finally {
    world.dispose()
  }
})

it('uses a single encoded copy when the actual canvas has neither AA nor float', async () => {
  const world = studio(false, true)
  try {
    await world.prepare('auto')
    world.draw('auto')
    world.draw('eco')
    const pass = ['Strom · sRGB', 'Strom · Kopie']
    expect(world.passes).toEqual([...pass, ...pass])
    expect(world.queries()).toBe(2)
  } finally {
    world.dispose()
  }
})

it.each(['auto', 'eco'] as const)(
  'compiles passing riders on each output only once, starting in %s',
  async (quality) => {
    const world = studio(true)
    const next = quality === 'eco' ? 'high' : 'eco'
    const first = quality === 'eco' ? 'screen' : 'HDR'
    const second = quality === 'eco' ? 'HDR' : 'screen'
    try {
      await world.prepare(quality)
      world.draw(quality)
      world.draw(next)
      world.draw('high')
      world.draw('auto')
      world.draw('eco')
      expect(world.commands).toEqual([
        'link ' + first,
        'draw ' + first,
        'draw scene',
        'link ' + second,
        'draw scene',
        'draw scene',
        'draw scene',
        'draw scene',
      ])
    } finally {
      world.dispose()
    }
  },
)

it('shares direct output for all settings when floating point colour is unavailable', async () => {
  const world = studio(false)
  try {
    await world.prepare('auto')
    world.draw('eco')
    world.draw('high')
    expect(world.commands).toEqual(['link screen', 'draw screen', 'draw scene', 'draw scene'])
  } finally {
    world.dispose()
  }
})

it('keeps direct captures off all film targets, even on an unantialiased canvas', async () => {
  const world = studio(true, true, true)
  try {
    await world.prepare('eco')
    world.draw('high')
    expect(world.commands).toEqual(['link screen', 'draw screen', 'draw scene'])
    expect(world.passes).toEqual(['screen'])
    expect(world.queries()).toBe(0)
  } finally {
    world.dispose()
  }
})

it('reselects the target on restore and stops listening on disposal', () => {
  const world = studio(true, true)
  try {
    world.draw('high')
    world.restore(false)
    world.draw('auto')
    world.restore(true)
    world.draw('eco')
    expect(world.passes.slice(-4)).toEqual([
      'Strom · sRGB',
      'Strom · Kopie',
      'Strom · HDR',
      'Strom · Ausgabe',
    ])
  } finally {
    world.dispose()
  }
  const queries = world.queries()
  world.restore(false)
  expect(world.queries()).toBe(queries)
})

function compiling(world: ReturnType<typeof studio>, signal?: AbortSignal) {
  const { renderer } = world
  let finish!: () => void
  let fail!: (error: Error) => void
  let target: THREE.WebGLRenderTarget | null = null
  renderer.compileAsync = (scene) => {
    target = renderer.getRenderTarget()
    return new Promise((resolve, reject) => {
      finish = () => resolve(scene)
      fail = reject
    })
  }
  const pending = world.prepare('auto', signal)
  return { pending, finish, fail, target: () => target }
}

it('gibt das Ziel während des Wartens frei und erhält eine neue Bindung beim Aufwärmen', async () => {
  const world = studio(true, true)
  const { renderer } = world
  const bind = vi.spyOn(renderer, 'setRenderTarget')
  const other = new THREE.WebGLRenderTarget()
  try {
    const job = compiling(world)
    expect(job.target()?.texture.type).toBe(THREE.HalfFloatType)
    expect(renderer.getRenderTarget()).toBeNull()
    expect(world.commands).toEqual([])
    renderer.setRenderTarget(other)
    job.finish()
    await job.pending
    expect(bind.mock.calls.at(-2)?.[0]).toBe(job.target())
    expect(renderer.getRenderTarget()).toBe(other)
    expect(world.commands).toEqual(['link HDR', 'draw HDR'])
  } finally {
    renderer.setRenderTarget(null)
    other.dispose()
    world.dispose()
  }
})

it('gibt eine abgewählte Strecke frei, während Three die Programme noch erstellt', async () => {
  const world = studio(true, true)
  const controller = new AbortController()
  const remove = vi.spyOn(controller.signal, 'removeEventListener')
  const old = compiling(world, controller.signal)
  const ended = vi.fn()
  void old.pending.catch(ended)
  try {
    controller.abort()
    await new Promise<void>((resume) => setImmediate(resume))
    expect(ended).toHaveBeenCalledWith(controller.signal.reason)
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    const current = compiling(world)
    old.finish()
    await new Promise<void>((resume) => setImmediate(resume))
    expect(world.commands).toEqual([])
    current.finish()
    await current.pending
    expect(world.commands).toEqual(['link HDR', 'draw HDR'])
  } finally {
    old.finish()
    world.dispose()
  }
})

it('trennt eine verspätete Absage von der nächsten Vorbereitung', async () => {
  const world = studio(true, true)
  const controller = new AbortController()
  try {
    const old = compiling(world, controller.signal)
    const current = compiling(world)
    // Both waits still have listeners in the same task.
    controller.abort()
    await old.pending
    old.fail(Error('alte Strecke'))
    current.finish()
    await current.pending
    expect(world.commands).toEqual(['link HDR', 'draw HDR'])
  } finally {
    world.dispose()
  }
})

it('bereitet bei bereits abgebrochenem Aufbau keine Programme vor', async () => {
  const world = studio(true, true)
  const compile = vi.spyOn(world.renderer, 'compileAsync')
  const controller = new AbortController()
  try {
    controller.abort()
    await expect(world.prepare('auto', controller.signal)).rejects.toBe(controller.signal.reason)
    expect(compile).not.toHaveBeenCalled()
  } finally {
    world.dispose()
  }
})

it('beendet die Vorbereitung bei Verlust auch ohne Rückmeldung oder Wiederherstellung', async () => {
  const world = studio(true, true)
  const job = compiling(world)
  const done = vi.fn()
  void job.pending.then(done)
  world.renderer.domElement.dispatchEvent(new Event('webglcontextlost'))
  await new Promise<void>((resume) => setImmediate(resume))
  expect(done).toHaveBeenCalledOnce()
  world.dispose()
  const queries = world.queries()
  world.restore(false)
  job.fail(Error('zu spät'))
  await job.pending
  expect(world.queries()).toBe(queries)
  expect(world.commands).toEqual([])
})

it('bindet beim Wechsel auf RGBA8 kein altes Ziel und ignoriert die verspätete Vorbereitung', async () => {
  const world = studio(true, true)
  const { renderer } = world
  const bind = vi.spyOn(renderer, 'setRenderTarget')
  try {
    const old = compiling(world)
    const target = old.target()!
    const release = vi.spyOn(target, 'dispose')
    renderer.setRenderTarget(target)
    bind.mockClear()
    renderer.domElement.dispatchEvent(new Event('webglcontextlost'))
    world.restore(false)
    const next = compiling(world)
    expect(next.target()?.texture.type).toBe(THREE.UnsignedByteType)
    old.finish()
    await old.pending
    expect(world.commands).toEqual([])
    next.finish()
    await next.pending
    world.draw('auto')
    expect(world.passes).toEqual(['Strom · sRGB', 'Strom · Kopie'])
    expect(bind.mock.calls.some(([value]) => value === target)).toBe(false)
    expect(release).toHaveBeenCalledOnce()
  } finally {
    world.dispose()
  }
})

it('verwirft nach dispose auch bereits aufgelöste Arbeit und reicht aktive Fehler weiter', async () => {
  const world = studio(true, true)
  const first = compiling(world)
  first.fail(Error('Shader'))
  await expect(first.pending).rejects.toThrow('Shader')
  expect(world.renderer.getRenderTarget()).toBeNull()
  const last = compiling(world)
  const target = last.target()!
  const release = vi.spyOn(target, 'dispose')
  target.addEventListener('dispose', function again() {
    target.removeEventListener('dispose', again)
    world.dispose()
  })
  last.finish()
  world.dispose()
  expect(release).toHaveBeenCalledOnce()
  await last.pending
  expect(world.commands).toEqual([])
})

it.each([false, true])('erhält nur im neuen Kontext gebundene fremde Ziele (neu %s)', (fresh) => {
  const world = studio(true, true)
  const { renderer } = world
  const other = new THREE.WebGLRenderTarget()
  try {
    renderer.setRenderTarget(other)
    const bind = vi.spyOn(renderer, 'setRenderTarget')
    const get = renderer.properties.get
    renderer.properties.get = (target) => (target === other && !fresh ? {} : get(target))
    world.restore(false)
    expect(renderer.getRenderTarget()).toBe(fresh ? other : null)
    expect(bind.mock.calls.some(([target]) => target === other)).toBe(fresh)
  } finally {
    renderer.setRenderTarget(null)
    other.dispose()
    world.dispose()
  }
})
