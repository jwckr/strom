import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const localHelper = fileURLToPath(new URL('../.cache/strom-ble', import.meta.url))
const prefix = '/local/ble/'
const origins = new Set(['localhost:5190', '127.0.0.1:5190'])

// No network beyond localhost, no persistent device IDs and no general-purpose GATT API.
// The scan response is also the lifetime of the native subprocess, including after selection.
export function makeBleBridge({
  available = () => process.platform === 'darwin' && existsSync(localHelper),
  launch = () => spawn(localHelper, [], { stdio: ['pipe', 'pipe', 'ignore'] }),
  scanTimeout = 55_000,
  connectTimeout = 22_000,
} = {}) {
  const active = new Map()
  async function handle(req, res, headers) {
    const base = {
      ...headers,
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
    }
    const reply = (status, data = {}) => {
      res.writeHead(status, base)
      res.end(JSON.stringify(data))
    }
    if (!origins.has(req.headers.host)) return reply(403)
    if (req.url === prefix + 'available' && req.method === 'GET') {
      return reply(200, { enabled: available() })
    }
    if (
      req.method !== 'POST' ||
      req.headers.origin !== 'http://' + req.headers.host ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') ||
      req.headers['content-type'] !== 'application/json' ||
      req.headers['x-strom-ble'] !== '1'
    )
      return reply(403)
    if (!available()) return reply(503)
    let data
    try {
      if (
        !Number.isInteger(Number(req.headers['content-length'])) ||
        Number(req.headers['content-length']) > 1024
      )
        return reply(413)
      const input = []
      for await (const chunk of req) input.push(chunk)
      data = JSON.parse(Buffer.concat(input).toString('utf8'))
    } catch {
      return reply(400)
    }
    if (!data || typeof data !== 'object' || res.destroyed) return reply(400)
    if (req.url === prefix + 'features' || req.url === prefix + 'close') {
      if (typeof data.session !== 'string' || Object.keys(data).length !== 1) return reply(400)
      const scan = active.get(data.session)
      if (!scan || scan.origin !== req.headers.origin) return reply(409)
      if (req.url === prefix + 'close') {
        scan.end()
        return reply(200)
      }
      const pending = scan.features()
      if (!pending) return reply(409)
      const bytes = await pending
      if (!res.destroyed) reply(200, { bytes })
      return
    }
    if (req.url === prefix + 'select') {
      const scan = active.get(data.session)
      if (!scan || scan.origin !== req.headers.origin || !scan.choose(data.id)) return reply(409)
      return reply(200, { accepted: true })
    }
    if (req.url !== prefix + 'scan' || !['trainer', 'heart'].includes(data.kind)) return reply(400)
    if (Array.from(active.values()).some((s) => s.kind === data.kind)) return reply(409)
    let child
    try {
      child = launch()
    } catch {
      return reply(503)
    }
    const key = randomUUID()
    const seen = new Set()
    let selected = false,
      ended = false,
      connected = false
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const write = (message) => {
      if (!ended && !res.destroyed && !res.writableEnded) res.write(JSON.stringify(message) + '\n')
    }
    const command = (cmd) => child.stdin.write(JSON.stringify(cmd) + '\n')
    const timer = setTimeout(
      () => end('Suche beendet. Wecke die Rolle auf und versuche es erneut.'),
      scanTimeout,
    )
    // Only the FTMS helper can opt in. Never forward a GATT address, data
    // or a command from the caller. Older helpers reject unknown commands.
    let canQuery = false,
      finishFeatures
    function features() {
      if (!canQuery || ended) return
      canQuery = false
      return new Promise((resolve) => {
        const deadline = setTimeout(() => finishFeatures(), 2100)
        finishFeatures = (bytes) => {
          clearTimeout(deadline)
          finishFeatures = undefined
          resolve(bytes)
        }
        command({ cmd: 'features' })
      })
    }
    let pending
    const beat = setInterval(() => write({ type: 'ping' }), 10000)
    function end(reason) {
      if (ended) return
      if (reason) write({ type: 'error', message: reason })
      ended = true
      finishFeatures?.()
      active.delete(key)
      clearTimeout(timer)
      clearTimeout(pending)
      clearInterval(beat)
      lines.close()
      if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.end('{"cmd":"quit"}\n')
      if (child.exitCode === null && child.signalCode == null) {
        const force = setTimeout(() => child.kill('SIGKILL'), 1500)
        force.unref()
        child.once('close', () => clearTimeout(force))
      }
      if (!res.writableEnded && !res.destroyed) res.end()
    }
    function choose(id) {
      if (ended || selected || !seen.has(id)) return false
      selected = true
      clearTimeout(timer)
      pending = setTimeout(
        () => end('Das Gerät antwortet nicht. Trenne es von anderen Trainings-Apps.'),
        connectTimeout,
      )
      command({ cmd: 'connect', id })
      return true
    }
    const failed = () => end('Die Mac-Suche wurde beendet. Prüfe die Bluetooth-Freigabe in macOS.')
    child.on('error', failed)
    child.stdin.on('error', failed)
    child.stdout.on('error', failed)
    child.once('close', () =>
      end(connected ? undefined : 'Der Bluetooth-Helfer ist nicht verfügbar. Prüfe die macOS-Freigabe.'),
    )
    res.on('close', () => end())
    res.on('error', () => end())
    lines.on('line', (line) => {
      if (ended || line.length > 8192) return
      let event
      try {
        event = JSON.parse(line)
      } catch {
        return
      }
      if (!event || typeof event !== 'object') return
      switch (event.type) {
        case 'device':
          if (!selected && typeof event.id === 'string' && event.id.length <= 128 && seen.size < 128) {
            seen.add(event.id)
            write({
              type: 'device',
              id: event.id,
              name: String(event.name || 'Sensor').slice(0, 90),
              services: event.services,
              rssi: event.rssi,
            })
          }
          break
        case 'state':
          write({ type: 'state', state: event.state })
          if (['unauthorized', 'unsupported', 'poweredOff'].includes(event.state)) end()
          break
        case 'count':
          if (!selected) write({ type: 'count', total: event.total })
          break
        case 'connected':
          if (!selected || connected) return
          clearTimeout(pending)
          connected = true
          canQuery = data.kind === 'trainer' && event.protocol === 'FTMS' && event.featureQuery === true
          write({
            type: 'connected',
            name: String(event.name || 'Sensor').slice(0, 90),
            protocol: event.protocol,
            ...(canQuery && { featureQuery: true }),
          })
          break
        case 'features':
          if (finishFeatures) {
            const bytes = event.bytes
            const valid =
              Array.isArray(bytes) &&
              bytes.length === 8 &&
              bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
            finishFeatures(valid ? bytes : undefined)
          }
          break
        case 'data':
          if (
            !connected ||
            !(data.kind === 'trainer' ? [0x2ad2, 0x2a63] : [0x2a37]).includes(event.characteristic)
          )
            return
          if (
            Array.isArray(event.bytes) &&
            event.bytes.length <= 512 &&
            event.bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
          ) {
            write({ type: 'data', characteristic: event.characteristic, bytes: event.bytes })
          }
          break
        case 'error':
          end(String(event.message || 'Die Verbindung ist fehlgeschlagen.').slice(0, 256))
          break
        case 'disconnected':
          write({ type: 'disconnected' })
          end()
          break
      }
    })
    active.set(key, { kind: data.kind, origin: req.headers.origin, choose, features, end })
    res.writeHead(200, { ...base, 'Content-Type': 'application/x-ndjson; charset=utf-8' })
    write({ type: 'session', session: key, canClose: true })
    command({ cmd: 'scan', kind: data.kind })
  }
  return {
    handle,
    close: () => {
      for (const entry of active.values()) entry.end()
    },
  }
}
