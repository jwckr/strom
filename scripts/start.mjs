import { fileStamp, installedAssets, verifyWebAssets, verifyWebProgram } from './asset-id.mjs'
import { makeBleBridge } from './ble-bridge.mjs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { stat, realpath } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { pipeline } from 'node:stream/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = new Set(process.argv.slice(2))
// Use the same HTTP headers, content types and streaming as the Mac launcher.
// Browser tests run on a separate origin, without touching live training data.
const testing = args.has('--test-app')
const port = testing ? 5189 : 5190
const dist = path.resolve(root, (testing && process.env.STROM_DIST) || 'dist')
const url = 'http://localhost:' + port
// Strom.app computes the same SHA-256 in Server.swift. Only these JS
// modules stay in memory. The web entries and the next helper are read from disk.
const code = createHash('sha256')
for (const file of ['start.mjs', 'ble-bridge.mjs'])
  code.update(readFileSync(new URL(file, import.meta.url)))
function version() {
  try {
    const hash = code.copy().update(readFileSync(path.join(dist, 'index.html')))
    const discovery = path.join(dist, 'entdecken/index.html')
    if (existsSync(discovery)) hash.update(readFileSync(discovery))
    const helper = path.join(root, '.cache/strom-ble')
    if (existsSync(helper)) hash.update(readFileSync(helper))
    return hash.digest('hex')
  } catch {
    return undefined
  }
}
const headers = {
  'X-Strom': 'local-v1',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
}
const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.csv': 'text/csv; charset=utf-8',
}
function open() {
  console.log('Strom läuft auf ' + url)
  if (testing || args.has('--no-open')) return
  if (process.platform === 'darwin') {
    const child = spawn('/usr/bin/open', ['-a', 'Google Chrome', url], {
      stdio: 'ignore',
      detached: true,
    })
    child.unref()
  }
}
function otherVersion() {
  console.error(
    'Auf Port ' +
      port +
      ' läuft bereits eine ältere oder andere Fassung von Strom. Sie bleibt unverändert.\n' +
      '1. Speichere zuerst deine Fahrt in Chrome.\n' +
      '2. Beende die bisherige Fassung dort, wo du sie gestartet hast. Strom.app über das Fahrrad in der Menüleiste, im Terminal mit Ctrl+C.\n' +
      '3. Starte Strom danach erneut.',
  )
  process.exitCode = 1
}
// A matching build can still predate an assets:sync in this checkout.
// Never replace dist under an active ride. A packaged Mac app only has dist.
async function reuse() {
  if (!args.has('--no-build')) {
    try {
      verifyWebProgram(dist)
      const { id } = await installedAssets(root)
      const html = readFileSync(path.join(dist, 'index.html'), 'utf8')
      if (!html.includes('<meta name="strom-assets" content="' + id + '"')) return otherVersion()
    } catch (error) {
      console.error(
        'Die Web-App oder die lokalen Streckendaten konnten nicht geprüft werden.',
        error.message,
      )
      process.exitCode = 1
      return
    }
  }
  open()
}

// 'same' may be reused, 'other' is a Strom with different code or a different web build.
async function running() {
  try {
    const r = await fetch(url + '/', {
      method: 'HEAD',
      signal: AbortSignal.timeout(2000),
      redirect: 'error',
    })
    if (r.headers.get('x-strom') !== 'local-v1') return null
    if (!r.ok) {
      if (r.status === 503) console.error('Die laufende Web-App ist unvollständig oder verändert.')
      return 'other'
    }
    // Servers before this header never send it. Without a build of our own nothing can match.
    return r.headers.get('x-strom-version') === version() ? 'same' : 'other'
  } catch {
    return null
  }
}
function serve(program) {
  const bridge = testing ? null : makeBleBridge()
  const server = createServer(async (req, res) => {
    const stop = (status) => {
      res.writeHead(status, headers)
      res.end()
    }
    if (!['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host)) return stop(403)
    if (req.url.startsWith('/local/ble/')) {
      if (!bridge) return stop(503)
      try {
        await bridge.handle(req, res, headers)
      } catch {
        if (!res.headersSent) stop(503)
        else res.destroy()
      }
      return
    }
    if (!['GET', 'HEAD'].includes(req.method)) return stop(405)
    try {
      const resource = path.posix.normalize(decodeURIComponent(new URL(req.url, url).pathname))
      const page = resource === '/entdecken' || resource === '/entdecken/'
      const file = resource === '/' ? 'index.html' : page ? 'entdecken/index.html' : resource.slice(1)
      // Both launchers probe HEAD /. Never advertise a damaged build, even on a 304.
      const entry = file === 'index.html' || file === 'entdecken/index.html'
      if (entry) {
        try {
          program = verifyWebProgram(dist, program)
        } catch (error) {
          console.error('Die Web-App konnte nicht geprüft werden.', error.message)
          res.writeHead(503, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' })
          return res.end(
            'Strom ist unvollständig. Bitte die Fahrt speichern und die App neu installieren.',
          )
        }
      }
      const filename = await realpath(path.join(dist, file))
      if (!filename.startsWith(dist + path.sep)) return stop(403)
      const info = await stat(filename)
      if (!info.isFile()) return stop(404)
      const checked = program.get(file)
      if (resource.startsWith('/assets/') && !checked) return stop(404)
      if (checked && fileStamp(info) !== checked.stamp) return stop(503)
      const stamp = checked
        ? '"' + checked.digest + '"'
        : '"' + info.size + '-' + Math.floor(info.mtimeMs) + '"'
      if (stamp === req.headers['if-none-match']) return stop(304)
      // Browsers ask for parts of a film, for example to start it again.
      const part = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
      const start = part ? Number(part[1]) : 0
      const end = part?.[2] ? Math.min(Number(part[2]), info.size - 1) : info.size - 1
      if (part && start > end) return stop(416)
      res.writeHead(part ? 206 : 200, {
        ...headers,
        'Content-Type': types[path.extname(filename)] ?? 'application/octet-stream',
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
        ...(part && { 'Content-Range': `bytes ${start}-${end}/${info.size}` }),
        'Cache-Control': resource.startsWith('/assets/')
          ? 'private, max-age=31536000, immutable'
          : 'private, no-cache',
        ETag: stamp,
        ...(resource === '/' && { 'X-Strom-Version': version() }),
      })
      if (req.method === 'HEAD') return res.end()
      await pipeline(createReadStream(filename, { start, end: Math.max(start, end) }), res)
    } catch {
      if (!res.headersSent) stop(404)
      else res.destroy()
    }
  })
  function shutdown() {
    bridge?.close()
    server.close()
    server.closeAllConnections()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  server.on('error', async (error) => {
    const found = !testing && error.code === 'EADDRINUSE' && (await running())
    if (found === 'same') await reuse()
    else if (found === 'other') otherVersion()
    else {
      console.error('Strom konnte den lokalen Port ' + port + ' nicht öffnen.', error.message)
      process.exitCode = 1
    }
  })
  server.listen(port, '127.0.0.1', () => {
    try {
      if (!program && prepare()) program = verifyWebProgram(dist)
    } catch (error) {
      console.error('Die Web-App konnte nicht geprüft werden.', error.message)
    }
    if (!program) {
      process.exitCode = 1
      return shutdown()
    }
    open()
    console.log('Mit Ctrl+C kannst du den lokalen Server beenden.')
  })
}

// Only the process that actually owns the port may replace files in dist.
// While the synchronous build runs, this server cannot answer any requests.
function prepare() {
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
    cwd: root,
    stdio: 'inherit',
  })
  if (result.status !== 0) return false
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    const helper = spawnSync('/bin/bash', ['native/mac-ble/build.sh'], { cwd: root, timeout: 60000 })
    if (helper.status !== 0)
      console.warn('Mac-Suche konnte nicht erstellt werden. Chrome-Bluetooth bleibt verfügbar.')
  }
  return true
}

async function start() {
  // A copied app can have intact HTML but missing or different modules or media.
  const found = testing ? null : await running()
  if (found === 'other') return otherVersion()
  let program
  if (testing || args.has('--no-build')) {
    try {
      program = await verifyWebAssets(root, dist)
    } catch (error) {
      console.error(
        'Die Web-App oder die lokalen Streckendaten konnten nicht geprüft werden.',
        error.message,
      )
      process.exitCode = 1
      return
    }
  }
  if (found === 'same') await reuse()
  else serve(program)
}
await start()
