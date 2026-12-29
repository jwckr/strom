import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, cpSync, mkdirSync, mkdtempSync } from 'node:fs'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { installedAssets, verifyWebProgram, webManifest } from '../scripts/asset-id.mjs'

const scripts = fileURLToPath(new URL('../scripts/', import.meta.url))
const preload = new URL('./launcher-socket.mjs', import.meta.url).href
let folder, socketPath, app, cleanup

function build(root, html, discovery = html) {
  const dist = join(root, 'dist')
  const files = {
    'index.html': html,
    'entdecken/index.html': discovery,
    'assets/main.js': 'import("./renderer.js")',
    'assets/renderer.js': 'export default 1',
  }
  mkdirSync(join(dist, 'entdecken'), { recursive: true })
  mkdirSync(join(dist, 'assets'), { recursive: true })
  for (const [file, contents] of Object.entries(files)) writeFileSync(join(dist, file), contents)
  writeFileSync(join(dist, 'strom-web.json'), webManifest(files))
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'strom-'))
  socketPath = join(folder, 's')
  app = join(folder, 'app')
  cleanup = []
  mkdirSync(join(app, 'scripts'), { recursive: true })
  mkdirSync(join(app, 'dist'))
  for (const name of ['start.mjs', 'ble-bridge.mjs', 'asset-id.mjs', 'assets.sha256'])
    copyFileSync(join(scripts, name), join(app, 'scripts', name))
  const { id } = await installedAssets(app)
  build(app, '<title>Strom</title><meta name="strom-assets" content="' + id + '">')
  writeFileSync(join(app, 'dist/film.mp4'), '0123456789')
})
afterEach(async () => {
  for (const stop of cleanup.reverse()) await stop()
  rmSync(folder, { recursive: true, force: true })
})

function launch(root = app, env = {}, build = false) {
  const child = spawn(
    process.execPath,
    [
      '--import',
      preload,
      join(root, 'scripts/start.mjs'),
      ...(build ? [] : ['--no-build']),
      '--no-open',
    ],
    { env: { PATH: process.env.PATH, STROM_TEST_SOCKET: socketPath, ...env } },
  )
  const run = { child, output: '' }
  const closed = new Promise((resolve) => child.once('close', resolve))
  run.serving = new Promise((resolve) => {
    const collect = (chunk) => {
      run.output += chunk
      if (run.output.includes('Ctrl+C kannst du')) resolve('serving')
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
  })
  run.outcome = Promise.race([run.serving, closed])
  run.stop = () => {
    child.kill('SIGTERM')
    return closed
  }
  cleanup.push(run.stop)
  return run
}
function ask(path = '/', headers = {}, method = 'HEAD') {
  return new Promise((resolve, reject) => {
    const options = { socketPath, path, method, headers: { host: 'localhost:5190', ...headers } }
    const req = request(options, async (res) => {
      let body = ''
      for await (const chunk of res) body += chunk
      resolve({ status: res.statusCode, headers: res.headers, body })
    })
    req.on('error', reject).end()
  })
}
// A server that this launcher did not start. It records everything it is asked.
async function occupy(headers, stallFirst = false) {
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req.method + ' ' + req.url)
    if (stallFirst && seen.length === 1) return
    res.writeHead(200, { 'Content-Type': 'text/html', ...headers }).end()
  })
  await new Promise((resolve) => server.listen(socketPath, resolve))
  cleanup.push(() => new Promise((resolve) => server.close(resolve)))
  return { server, seen }
}
function version(root = app) {
  const hash = createHash('sha256')
  for (const file of [
    'scripts/start.mjs',
    'scripts/ble-bridge.mjs',
    'dist/index.html',
    'dist/entdecken/index.html',
  ])
    hash.update(readFileSync(join(root, file)))
  return hash.digest('hex')
}
function expectAdvice({ output }) {
  expect(output).toContain('ältere oder andere Fassung')
  const steps = ['Speichere zuerst', 'Beende', 'Starte Strom danach erneut'].map((s) =>
    output.indexOf(s),
  )
  expect(steps).not.toContain(-1)
  expect(steps).toEqual(steps.toSorted((a, b) => a - b))
  expect(output).not.toContain('Strom läuft auf')
}

it('serves films in parts and names the version that Strom.app computes from its package', async () => {
  const first = launch()
  expect(await first.outcome).toBe('serving')
  const index = await ask()
  expect(index.headers).toMatchObject({ 'x-strom': 'local-v1', 'x-strom-version': version() })
  const film = await ask('/film.mp4', { range: 'bytes=2-5' }, 'GET')
  expect(film).toMatchObject({ status: 206, body: '2345' })
  expect(film.headers).toMatchObject({ 'content-type': 'video/mp4', 'content-range': 'bytes 2-5/10' })
  expect(film.headers).not.toHaveProperty('x-strom-version')
})

it('reuses the server for the same web folder, after a rebuild and from an identical copy', async () => {
  const first = launch()
  expect(await first.outcome).toBe('serving')
  const second = launch()
  expect(await second.outcome).toBe(0)
  expect(second.output).toContain('Strom läuft auf http://localhost:5190')
  build(app, readFileSync(join(app, 'dist/index.html'), 'utf8') + 'new build')
  const copy = join(folder, 'copy')
  cpSync(app, copy, { recursive: true })
  for (const root of [app, copy]) expect(await launch(root).outcome).toBe(0)
  expect(first.child.exitCode).toBeNull()
})

async function prepareAssets() {
  copyFileSync(join(scripts, 'assets.mjs'), join(app, 'scripts/assets.mjs'))
  const movie = 'scenes/haxterberg-day.mp4'
  const hash = createHash('sha256').update('B').digest('hex')
  writeFileSync(join(app, 'scripts/assets.sha256'), hash + '  ' + movie)
  const base = await installedAssets(app)
  expect(base.missingScenes).toEqual(['haxterberg-day.mp4'])
  const index = join(app, 'dist/index.html')
  const bundle = (id) => '<meta name="strom-assets" content="' + id + '">'
  build(app, bundle(base.id))
  return { movie, index, bundle, base }
}

it('does not open an older build or rebuild an active ride after installing a data pack', async () => {
  const { movie, index, bundle, base } = await prepareAssets()
  const first = launch()
  expect(await first.outcome).toBe('serving')
  expect(await launch(app, {}, true).outcome).toBe(0)
  mkdirSync(join(app, 'public/scenes'), { recursive: true })
  const file = join(app, 'public', movie)
  writeFileSync(file, 'A')
  const old = await installedAssets(app)
  expect(old.missingScenes).toEqual([])
  expect(old.id).not.toEqual(base.id)
  const stale = launch(app, {}, true)
  expect(await stale.outcome).toBe(1)
  expectAdvice(stale)
  expect(readFileSync(index, 'utf8')).toBe(bundle(base.id))
  expect(first.child.exitCode).toBeNull()

  // Even exchanging an existing film for a new one of the same size must be noticed.
  mkdirSync(join(app, 'dist/scenes'))
  copyFileSync(file, join(app, 'dist', movie))
  build(app, bundle(old.id))
  expect(await launch(app, {}, true).outcome).toBe(0)
  writeFileSync(file, 'B')
  const changed = launch(app, {}, true)
  expect(await changed.outcome).toBe(1)
  expectAdvice(changed)
  const complete = await installedAssets(app)
  copyFileSync(file, join(app, 'dist', movie))
  build(app, bundle(complete.id))
  expect(await launch(app, {}, true).outcome).toBe(0)
  // The self-contained Mac launcher only has dist, never public or the asset installer.
  const copy = join(folder, 'package')
  cpSync(app, copy, {
    recursive: true,
    filter: (p) =>
      !['public', 'scripts/assets.mjs'].includes(p.slice(app.length + 1).replaceAll('\\', '/')),
  })
  expect(await launch(copy).outcome).toBe(0)
  writeFileSync(join(copy, 'dist/index.html'), bundle(base.id))
  const other = launch(copy)
  expect(await other.outcome).toBe(1)
  expectAdvice(other)
})

it('rejects a partial --no-build package even with the original HTML and launch scripts', async () => {
  const { movie, bundle } = await prepareAssets()
  mkdirSync(join(app, 'public/scenes'), { recursive: true })
  writeFileSync(join(app, 'public', movie), 'A')
  build(app, bundle((await installedAssets(app)).id))
  const copy = join(folder, 'offline')
  cpSync(app, copy, {
    recursive: true,
    filter: (p) =>
      !['public', 'scripts/assets.mjs'].includes(p.slice(app.length + 1).replaceAll('\\', '/')),
  })
  // Anything missing from both the original and the copy is fine. A missing
  // or substituted file in the bundle is not the build named in its entry point.
  const moviePath = join(copy, 'dist', movie)
  mkdirSync(join(copy, 'dist/scenes'), { recursive: true })
  for (const film of [undefined, 'B']) {
    if (film) writeFileSync(moviePath, film)
    const attempt = launch(copy)
    expect(await attempt.outcome).toBe(1)
    expect(attempt.output).toContain('Streckendaten')
    expect(attempt.output).not.toContain('Strom läuft auf')
  }
  writeFileSync(moviePath, 'A')
  expect(await launch(copy).outcome).toBe('serving')
  expect((await ask('/' + movie, {}, 'GET')).body).toBe('A')
})

it('requires the complete program list and rejects foreign paths even with a valid checksum', () => {
  const dist = join(app, 'dist')
  const list = join(dist, 'strom-web.json')
  const manifest = JSON.parse(readFileSync(list, 'utf8'))
  manifest.entries = manifest.entries.filter(([name]) => name !== 'assets/renderer.js')
  writeFileSync(list, JSON.stringify(manifest))
  expect(() => verifyWebProgram(dist)).toThrow('strom-web.json')
  for (const name of [
    '../external.js',
    'assets/../external.js',
    'assets/sub/file.js',
    'strom-web.json',
  ]) {
    writeFileSync(list, webManifest({ [name]: 'test' }))
    expect(() => verifyWebProgram(dist)).toThrow('strom-web.json')
  }
})

it('refuses damaged modules on disk, at startup and when another launcher probes a running copy', async () => {
  const copy = join(folder, 'offline')
  cpSync(app, copy, { recursive: true })
  const file = join(app, 'dist/assets/renderer.js')
  const original = readFileSync(file)
  writeFileSync(file, 'export default 2')
  expect(await launch().outcome).toBe(1)
  expect(await launch(app, { STROM_TEST_BUILD: '0' }, true).outcome).toBe(1)
  writeFileSync(file, original)
  const server = launch()
  expect(await server.outcome).toBe('serving')
  const { etag } = (await ask()).headers
  writeFileSync(file, 'export default 2')
  expect((await ask('/assets/renderer.js')).status).toBe(503)
  for (const page of ['/', '/index.html', '/entdecken/', '/entdecken/index.html']) {
    const response = await ask(page, { 'if-none-match': etag })
    expect(response.status).toBe(503)
    expect(response.headers).not.toHaveProperty('x-strom-version')
  }
  expect(await launch(copy).outcome).toBe(1)
  rmSync(file)
  expect(await launch(copy, {}, true).outcome).toBe(1)
  expect(server.child.exitCode).toBeNull()
  writeFileSync(file, original)
  expect(await launch(copy).outcome).toBe(0)
  expect((await ask('/assets/renderer.js', {}, 'GET')).body).toBe(original.toString())
})

it('distinguishes releases where only the discovery page changed', async () => {
  const html = readFileSync(join(app, 'dist/index.html'), 'utf8')
  build(app, html, html + 'Berlin')
  const first = launch()
  expect(await first.outcome).toBe('serving')
  const other = join(folder, 'other')
  cpSync(app, other, { recursive: true })
  expect(await launch(other).outcome).toBe(0)
  build(other, html, html + 'Düsseldorf')
  const second = launch(other)
  expect(await second.outcome).toBe(1)
  expectAdvice(second)
  expect((await ask('/entdecken/', {}, 'GET')).body).toContain('Berlin')
  build(app, html, html + 'Düsseldorf')
  expect(await launch(other).outcome).toBe(0)
  expect((await ask('/entdecken/', {}, 'GET')).body).toContain('Düsseldorf')
  expect(first.child.exitCode).toBeNull()
})

it('does not rebuild over a slow local server after the first probe expires', async () => {
  const { seen, server } = await occupy({ 'X-Strom': 'local-v1' }, true)
  const before = readFileSync(join(app, 'dist/index.html'), 'utf8')
  const run = launch(app, { STROM_TEST_BUILD: '0' }, true)
  expect(await run.outcome).toBe(1)
  expect(run.output).not.toContain('npm run build')
  expectAdvice(run)
  expect(seen).toEqual(['HEAD /', 'HEAD /'])
  expect(server.listening).toBe(true)
  expect(readFileSync(join(app, 'dist/index.html'), 'utf8')).toBe(before)
}, 10_000)

it('lets only the listener build when launches race', async () => {
  await prepareAssets()
  const env = { STROM_TEST_RACE: '1', STROM_TEST_BUILD: '0' }
  const runs = [launch(app, env, true), launch(app, env, true)]
  const outcomes = await Promise.all(runs.map((run) => run.outcome))
  expect(outcomes.toSorted(), runs.map((r) => r.output).join('\n')).toEqual([0, 'serving'])
  expect(runs.filter((run) => run.output.includes('npm run build'))).toHaveLength(1)
  expect((await ask()).status).toBe(200)
})

it('releases the port on a failed build without offering the previous files', async () => {
  const run = launch(app, { STROM_TEST_BUILD: '1' }, true)
  expect(await run.outcome).toBe(1)
  expect(run.output).toContain('npm run build')
  expect(run.output).not.toContain('Strom läuft auf')
  expect(await launch().outcome).toBe('serving')
})

it('never runs npm to repair a missing entry point in a --no-build package', async () => {
  rmSync(join(app, 'dist/index.html'))
  const run = launch(app, { STROM_TEST_BUILD: '0' })
  expect(await run.outcome).toBe(1)
  expect(run.output).not.toContain('npm run build')
  expect(run.output).not.toContain('Strom läuft auf')
})

it('settles simultaneous starts on one server', async () => {
  const runs = [launch(), launch(), launch()]
  const outcomes = await Promise.all(runs.map((run) => run.outcome))
  expect(outcomes.toSorted(), runs.map((r) => r.output).join('\n')).toEqual([0, 0, 'serving'])
  const late = launch(app, { STROM_TEST_RACE: '1' })
  expect(await late.outcome).toBe(0)
  expect(late.output).toContain('Strom läuft auf')
})

it.each(['0', '1'])(
  'leaves a server from before the version header alone (lost race: %s)',
  async (race) => {
    const { server, seen } = await occupy({ 'X-Strom': 'local-v1' })
    const run = launch(app, { STROM_TEST_RACE: race })
    expect(await run.outcome).toBe(1)
    expectAdvice(run)
    expect(server.listening).toBe(true)
    expect(seen).toEqual(['HEAD /'])
  },
)

it('recognises a process that still runs the previous code from the same folder', async () => {
  const first = launch()
  expect(await first.outcome).toBe('serving')
  appendFileSync(join(app, 'scripts/ble-bridge.mjs'), '\n// update\n')
  const second = launch()
  expect(await second.outcome).toBe(1)
  expectAdvice(second)
  expect(first.child.exitCode).toBeNull()
  await first.stop()
  expect(await launch().outcome).toBe('serving')
})

it('distinguishes identical web builds with different Mac helpers without interrupting the owner', async () => {
  const relative = '.cache/strom-ble'
  mkdirSync(join(app, '.cache'))
  const helper = join(app, relative)
  writeFileSync(helper, Buffer.from([0, 3, 5, 0xff]))
  const first = launch()
  expect(await first.outcome).toBe('serving')
  const other = join(folder, 'other')
  cpSync(app, other, { recursive: true })
  expect(await launch(other).outcome).toBe(0)
  writeFileSync(join(other, relative), Buffer.from([0, 3, 6, 0xff]))
  const second = launch(other)
  expect(await second.outcome).toBe(1)
  expectAdvice(second)
  expect(first.child.exitCode).toBeNull()
  const digest = createHash('sha256')
  for (const file of [
    'scripts/start.mjs',
    'scripts/ble-bridge.mjs',
    'dist/index.html',
    'dist/entdecken/index.html',
    relative,
  ]) {
    digest.update(readFileSync(join(app, file)))
  }
  expect((await ask()).headers['x-strom-version']).toBe(digest.digest('hex'))
  rmSync(join(other, relative))
  const third = launch(other)
  expect(await third.outcome).toBe(1)
  expectAdvice(third)
  expect(first.child.exitCode).toBeNull()
})

it('recognises another web build and a checkout without its own build', async () => {
  const first = launch()
  expect(await first.outcome).toBe('serving')
  const other = join(folder, 'other')
  cpSync(app, other, { recursive: true })
  writeFileSync(join(other, 'dist/index.html'), '<title>Strom</title>other')
  const second = launch(other)
  expect(await second.outcome).toBe(1)
  expectAdvice(second)
  rmSync(join(other, 'dist'), { recursive: true })
  const third = launch(other)
  expect(await third.outcome).toBe(1)
  expectAdvice(third)
  expect((await ask()).headers['x-strom-version']).toBe(version())
})

it('does not mistake another service for Strom', async () => {
  const { server } = await occupy({ 'X-Strom-Version': version() })
  const run = launch()
  expect(await run.outcome).toBe(1)
  expect(run.output).toContain('konnte den lokalen Port 5190 nicht öffnen')
  expect(run.output).not.toContain('Fassung')
  expect(server.listening).toBe(true)
})
