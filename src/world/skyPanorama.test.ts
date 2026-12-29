import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker as Thread } from 'node:worker_threads'
import * as T from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { build, type Rolldown } from 'vite'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initialMaps } from './initialMaps'
import { createSky, type LightMode } from './sky'

const assets = join(process.env.STROM_ASSETS ?? 'public', 'materials')
const names = ['sky', 'sunset'] as const
const hasAssets = names.every((name) => existsSync(join(assets, name + '.hdr')))

function bytes(name: string) {
  const file = readFileSync(join(assets, name + '.hdr'))
  return new Uint8Array(file).buffer
}
/** Four by two flat RGBE pixels, distinguishable by their first byte. */
function tiny(first: number) {
  const header = new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n')
  const pixels = Array.from({ length: 32 }, (_, i) => (i % 4 === 3 ? 126 + (i >> 2) : first + i * 5))
  return new Uint8Array([...header, ...pixels]).buffer
}

let bundle = ''
beforeAll(async () => {
  // The production worker, run in a real thread with real transfers.
  const result = (await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      target: 'es2022',
      rolldownOptions: { input: fileURLToPath(new URL('./sky.worker.ts', import.meta.url)) },
    },
  })) as Rolldown.RolldownOutput
  expect(result.output).toHaveLength(1)
  bundle = result.output[0].code
}, 30_000)

const shim = `
  import { parentPort } from 'node:worker_threads'
  globalThis.self = { postMessage: (data, options) => parentPort.postMessage(data, options?.transfer) }
  parentPort.on('message', (data) => self.onmessage({ data }))
`
/** The browser's Worker interface on top of a Node thread. */
class NodeWorker {
  onmessage?: (event: { data: unknown }) => void
  onerror?: (event: { message: string; preventDefault(): void }) => void
  thread = new Thread(new URL('data:text/javascript,' + encodeURIComponent(shim + bundle)))
  constructor() {
    this.thread.on('message', (data) => this.onmessage?.({ data }))
    this.thread.on('error', (error: Error) =>
      this.onerror?.({ message: error.message, preventDefault() {} }),
    )
  }
  postMessage(data: unknown, transfer: ArrayBuffer[]) {
    this.thread.postMessage(data, transfer)
  }
  terminate() {
    void this.thread.terminate()
  }
}
/** Holds every decode back until the test finishes it. */
class HeldWorker {
  static all: HeldWorker[] = []
  onmessage?: (event: { data: unknown }) => void
  onerror?: (event: { message: string; preventDefault(): void }) => void
  file?: ArrayBuffer
  terminate = vi.fn()
  constructor() {
    HeldWorker.all.push(this)
  }
  postMessage(file: ArrayBuffer, transfer: ArrayBuffer[]) {
    this.file = structuredClone(file, { transfer })
  }
  start() {
    this.onmessage?.({ data: 'ready' })
  }
  finish() {
    this.onmessage?.({ data: new HDRLoader().parse(this.file!) })
  }
}

let files: Record<string, ArrayBuffer>
const request = vi.fn()
beforeEach(() => {
  files = { sky: tiny(3), sunset: tiny(60) }
  HeldWorker.all = []
  request.mockReset()
  vi.stubGlobal(
    'Request',
    class {
      constructor(
        readonly url: string,
        readonly init: RequestInit,
      ) {}
    },
  )
  vi.stubGlobal('fetch', async ({ url, init }: { url: string; init: RequestInit }) => {
    request(url)
    init.signal?.throwIfAborted()
    const file = files[url.replace('/materials/', '').replace('.hdr', '')]
    if (!file) return new Response(null, { status: 404 })
    return new Response(file)
  })
})
afterEach(() => vi.unstubAllGlobals())

function start(worker: unknown, light: LightMode = 'day') {
  vi.stubGlobal('Worker', worker)
  const maps = initialMaps()
  const itemStart = vi.spyOn(maps.manager, 'itemStart')
  const itemEnd = vi.spyOn(maps.manager, 'itemEnd')
  const itemError = vi.spyOn(maps.manager, 'itemError')
  const scene = new T.Scene()
  const renderer = {
    toneMappingExposure: 1,
    extensions: { has: (name: string): boolean => name === 'EXT_color_buffer_float' },
  } as T.WebGLRenderer
  const sky = createSky(scene, renderer, light, maps.manager)
  const { uniforms } = (scene.getObjectByName('Himmel') as T.Mesh<T.SphereGeometry, T.ShaderMaterial>)
    .material
  return { ...maps, itemStart, itemEnd, itemError, scene, sky, uniforms }
}
function expectSame(actual: T.Texture | null, file: ArrayBuffer) {
  const expected = new HDRLoader().createDataTexture(file)
  const texture = actual as T.DataTexture
  const data = texture.image.data as Uint16Array
  const reference = expected.image.data as Uint16Array
  expect(data).toBeInstanceOf(Uint16Array)
  expect(data.length).toBe(reference.length)
  expect(Buffer.compare(Buffer.from(data.buffer), Buffer.from(reference.buffer))).toBe(0)
  for (const key of [
    'type',
    'format',
    'colorSpace',
    'minFilter',
    'magFilter',
    'wrapT',
    'flipY',
    'generateMipmaps',
    'anisotropy',
    'version',
  ] as const)
    expect(texture[key], key).toBe(expected[key])
  expect([texture.image.width, texture.image.height]).toEqual([
    expected.image.width,
    expected.image.height,
  ])
}

describe('sky decoding in the production worker', () => {
  it('stays a small bundle without the renderer', () => {
    expect(bundle.length).toBeLessThan(130_000)
    expect(bundle).not.toContain('WebGLRenderer')
  })
  it('keeps the loading gate closed until the decoded sky is applied, with a single request', async () => {
    const { ready, scene, sky, uniforms, itemStart, itemEnd, itemError } = start(NodeWorker)
    await ready(undefined, 10_000)
    expectSame(scene.environment, files.sky)
    expect(uniforms.cloudAtlas.value).toBe(scene.environment)
    expect(request).toHaveBeenCalledOnce()
    expect(itemStart).toHaveBeenCalledOnce()
    expect(itemEnd).toHaveBeenCalledOnce()
    expect(itemError).not.toHaveBeenCalled()
    sky.dispose()
  })
  it('keeps the procedural sky for a damaged file and can ask for it again', async () => {
    files.sky = new TextEncoder().encode('damaged\n').buffer
    const { ready, scene, sky, uniforms, itemStart, itemEnd } = start(NodeWorker)
    await ready(undefined, 10_000)
    expect(uniforms.hasAtlas.value).toBe(false)
    expect(scene.environment).toBe(null)
    expect(itemEnd).toHaveBeenCalledTimes(itemStart.mock.calls.length)
    sky.change('sunset')
    await ready(undefined, 10_000)
    files.sky = tiny(9)
    sky.change('day')
    await ready(undefined, 10_000)
    expectSame(scene.environment, files.sky)
    sky.dispose()
  })
  it.skipIf(!hasAssets)(
    'returns exactly the bytes and texture settings of Three for both real panoramas',
    async () => {
      for (const name of names) files[name] = bytes(name)
      const { ready, scene, sky } = start(NodeWorker)
      await ready(undefined, 20_000)
      expectSame(scene.environment, files.sky)
      sky.change('dusk')
      await ready(undefined, 20_000)
      expectSame(scene.environment, files.sunset)
      sky.dispose()
    },
    45_000,
  )
})

describe('sky decoding around its worker', () => {
  const workers = (count: number) => vi.waitFor(() => expect(HeldWorker.all).toHaveLength(count))

  it('gives two overlapping worlds independent buffers and loading gates for the same sky', async () => {
    const old = start(HeldWorker)
    const next = start(HeldWorker)
    await workers(2)
    const [a, b] = HeldWorker.all
    a.start()
    b.start()
    a.finish()
    await old.ready()
    expectSame(old.scene.environment, files.sky)
    expect(next.scene.environment).toBe(null)
    old.sky.dispose()
    old.manager.abort()
    b.finish()
    await next.ready()
    expectSame(next.scene.environment, files.sky)
    expect(next.itemStart).toHaveBeenCalledTimes(next.itemEnd.mock.calls.length)
    next.sky.dispose()
  })

  it('applies only the wanted panorama when decodes finish out of order', async () => {
    const { ready, scene, sky, itemStart, itemEnd } = start(HeldWorker)
    sky.change('sunset')
    sky.change('day')
    sky.change('dusk')
    await workers(2)
    const [day, evening] = HeldWorker.all
    day.start()
    evening.start()
    evening.finish()
    await vi.waitFor(() => expect(scene.environment).not.toBe(null))
    const applied = scene.environment
    expectSame(applied, files.sunset)
    day.finish()
    await ready()
    expect(scene.environment).toBe(applied)
    expect(request).toHaveBeenCalledTimes(2)
    expect(itemEnd).toHaveBeenCalledTimes(itemStart.mock.calls.length)
    for (const worker of HeldWorker.all) expect(worker.terminate).toHaveBeenCalledOnce()
    sky.dispose()
  })
  it('stops the decode and opens the gate when the world is torn down', async () => {
    const { manager, ready, scene, sky, itemStart, itemEnd, itemError } = start(HeldWorker)
    await workers(1)
    HeldWorker.all[0].start()
    sky.dispose()
    manager.abort()
    await ready()
    expect(HeldWorker.all[0].terminate).toHaveBeenCalledOnce()
    HeldWorker.all[0].finish()
    await Promise.resolve()
    expect(scene.environment).toBe(null)
    expect(itemError).toHaveBeenCalledOnce()
    expect(itemEnd).toHaveBeenCalledTimes(itemStart.mock.calls.length)
  })
  it('decodes in the window without another request if the worker cannot start', async () => {
    const blocked = start(
      class {
        constructor() {
          throw new Error('Blocked')
        }
      },
    )
    await blocked.ready()
    expectSame(blocked.scene.environment, files.sky)
    blocked.sky.dispose()

    const missing = start(HeldWorker)
    await workers(1)
    HeldWorker.all[0].onerror?.({ message: 'Missing script', preventDefault() {} })
    await missing.ready()
    expectSame(missing.scene.environment, files.sky)
    expect(HeldWorker.all[0].terminate).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledTimes(2)
    missing.sky.dispose()
  })
  it('starts no worker for a missing optional file', async () => {
    files = {}
    const { ready, scene, sky, uniforms } = start(HeldWorker)
    await ready()
    expect(HeldWorker.all).toHaveLength(0)
    expect(uniforms.hasAtlas.value).toBe(false)
    expect(scene.environment).toBe(null)
    sky.dispose()
  })
})
