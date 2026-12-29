import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeBleBridge } from '../scripts/ble-bridge.mjs'
import { macScan, offersMacScan } from '../src/sensors/mac'
const realFetch = globalThis.fetch
const host = 'localhost:5190'
const origin = 'http://' + host
const json = { 'X-Strom-Ble': '1', 'Content-Type': 'application/json' }
let relay, server, send, commands, requests, startURL, advertisement, selectedSession

beforeEach(async () => {
  selectedSession = undefined
  advertisement = { featureQuery: true }
  commands = []
  requests = []
  relay = makeBleBridge({
    available: () => true,
    launch() {
      const stream = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        exitCode: null,
        kill: vi.fn(),
      })
      send = (packet) => stream.stdout.write(JSON.stringify(packet) + '\n')
      stream.stdin.on('data', (chunk) => {
        const cmd = JSON.parse(chunk.toString('utf8'))
        commands.push(cmd)
        if (cmd.cmd === 'scan') {
          send({ type: 'state', state: 'poweredOn' })
          send({ type: 'count', total: 11 })
          send({ type: 'device', id: 'bike-1', name: 'VANRYSEL-HT-Test', services: [0x1826], rssi: -60 })
        }
        if (cmd.cmd === 'connect') {
          send({ type: 'connected', name: 'VANRYSEL-HT-Test', protocol: 'FTMS', ...advertisement })
          send({ type: 'data', characteristic: 0x2ad2, bytes: [0x45, 0, 180, 0, 175, 0] })
        }
        if (cmd.cmd === 'quit') {
          stream.exitCode = 0
          stream.stdout.end()
          stream.emit('close')
        }
      })
      return stream
    },
  })
  server = createServer((req, res) => {
    req.headers.host = req.headers['x-test-host'] ?? host
    requests.push(req.url)
    void relay.handle(req, res, { 'X-Strom': 'local-v1' })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  startURL = 'http://127.0.0.1:' + server.address().port
  vi.stubGlobal('location', new URL(origin))
  vi.stubGlobal('fetch', (path, init) => {
    if (path === '/local/ble/select') selectedSession = JSON.parse(init.body).session
    return realFetch(startURL + path, { ...init, headers: { origin, ...init?.headers } })
  })
})
afterEach(async () => {
  relay.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  vi.unstubAllGlobals()
})

it('only starts a local scan on request, presents a device and decodes the chosen FTMS stream', async () => {
  expect(await offersMacScan()).toBe(true)
  expect(commands).toEqual([])
  const seen = vi.fn(),
    data = vi.fn(),
    lost = vi.fn()
  const scan = macScan('trainer', seen)
  const promise = scan.open(data, lost)
  await vi.waitFor(() => expect(seen.mock.lastCall[0].devices).toHaveLength(1))
  expect(seen.mock.lastCall[0]).toMatchObject({ stage: 'search', count: 11 })
  await scan.select('unadvertised')
  expect(commands).toEqual([{ cmd: 'scan', kind: 'trainer' }])
  expect(requests).toEqual(['/local/ble/available', '/local/ble/scan'])
  await scan.select('bike-1')
  const sensor = await promise
  expect(sensor.protocol).toBe('FTMS · Mac')
  scan.cancel()
  await vi.waitFor(() => expect(data).toHaveBeenCalledWith({ cadenceRpm: 90, powerW: 175 }))
  send({ type: 'data', characteristic: 0x2a37, bytes: [0, 121] })
  send({ type: 'data', characteristic: 0x2ad2, bytes: [0x41, 0, 256, 1] })
  send({ type: 'data', characteristic: 0x2ad2, bytes: [0x41, 0, 0, 0] })
  await vi.waitFor(() => expect(data).toHaveBeenLastCalledWith({ powerW: 0 }))
  expect(data).toHaveBeenCalledTimes(2)
  await sensor.disconnect()
  expect(lost).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'quit' }))
})
async function selectedTrainer() {
  const receive = vi.fn(),
    lost = vi.fn(),
    seen = vi.fn()
  const scan = macScan('trainer', seen)
  const pending = scan.open(receive, lost)
  await vi.waitFor(() => expect(seen.mock.lastCall[0].devices).toHaveLength(1))
  await scan.select('bike-1')
  return { sensor: await pending, receive, lost }
}
const supported = [2, 64, 0, 0, 8, 32, 0, 0]
it('reads declared features once on demand without offering trainer control or interrupting data', async () => {
  const { sensor, receive, lost } = await selectedTrainer()
  expect(sensor.powerControl).toBeUndefined()
  expect(requests).toEqual(['/local/ble/scan', '/local/ble/select'])
  send({ type: 'features', bytes: Array(8).fill(0) })
  const a = sensor.readFeatures()
  const b = sensor.readFeatures()
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'features' }))
  send({ type: 'data', characteristic: 0x2ad2, bytes: [0x41, 0, 121, 0] })
  send({ type: 'features', bytes: supported })
  send({ type: 'features', bytes: Array(8).fill(0) })
  const answer = { power: true, cadence: true, powerTarget: true, bikeSimulation: true }
  expect(await a).toEqual(answer)
  expect(await b).toEqual(answer)
  expect(await sensor.readFeatures()).toEqual(answer)
  expect(commands).toHaveLength(3)
  expect(requests.filter((s) => s.endsWith('/features'))).toHaveLength(1)
  await vi.waitFor(() => expect(receive).toHaveBeenLastCalledWith({ powerW: 121 }))
  expect(lost).not.toHaveBeenCalled()
  await sensor.disconnect()
  expect(await sensor.readFeatures()).toBeUndefined()
})

it.each([{}, { protocol: 'CPS', featureQuery: true }])(
  'keeps older or CPS helpers read-only without sending a new command · %o',
  async (hello) => {
    advertisement = hello
    const { sensor } = await selectedTrainer()
    expect(sensor.readFeatures).toBeUndefined()
    expect(sensor.powerControl).toBeUndefined()
    expect(commands).toHaveLength(2)
    await sensor.disconnect()
  },
)

it.each(
  [undefined, [1, 2], Array(9).fill(0), Array(8).fill(-1), Array(8).fill(256), Array(8).fill(0.1)].map(
    (bytes) => [bytes],
  ),
)('treats a failed or malformed feature reply as unknown · %#', async (bytes) => {
  const { sensor, receive, lost } = await selectedTrainer()
  const result = sensor.readFeatures()
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'features' }))
  send({ type: 'features', bytes })
  send({ type: 'data', characteristic: 0x2ad2, bytes: [0x41, 0, 180, 0] })
  expect(await result).toBeUndefined()
  await vi.waitFor(() => expect(receive).toHaveBeenLastCalledWith({ powerW: 180 }))
  expect(lost).not.toHaveBeenCalled()
  await sensor.disconnect()
})

it('can start a fresh scan immediately after disconnect, including after a feature read', async () => {
  const { sensor, lost } = await selectedTrainer()
  const lookup = sensor.readFeatures()
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'features' }))
  send({ type: 'features', bytes: supported })
  expect((await lookup).powerTarget).toBe(true)
  await Promise.all([sensor.disconnect(), sensor.disconnect()])
  expect(lost).toHaveBeenCalledOnce()
  const seen = vi.fn()
  const next = macScan('trainer', seen)
  const pending = next.open(vi.fn(), vi.fn())
  await Promise.race([pending, vi.waitFor(() => expect(seen.mock.lastCall[0].devices).toHaveLength(1))])
  next.cancel()
  await expect(pending).rejects.toThrow('abgebrochen')
  const fresh = await selectedTrainer()
  expect(requests.filter((s) => s.endsWith('/close'))).toHaveLength(2)
  expect(commands.filter((c) => c.cmd === 'scan')).toHaveLength(3)
  await fresh.sensor.disconnect()
})

it('cancels before the session frame arrives and never hands off a late device', async () => {
  const request = fetch
  const seen = vi.fn()
  const first = macScan('trainer', seen)
  let resume
  const held = new Promise((resolve) => (resume = resolve))
  let received = false
  vi.stubGlobal('fetch', async (path, init) => {
    const reply = await request(path, init)
    if (!received && path.endsWith('/scan')) {
      received = true
      await held
    }
    return reply
  })
  const pending = first.open(vi.fn(), vi.fn())
  await vi.waitFor(() => expect(received).toBe(true))
  first.cancel()
  await expect(pending).rejects.toThrow('abgebrochen')
  const next = selectedTrainer()
  expect(requests).toEqual(['/local/ble/scan'])
  resume()
  const { sensor } = await next
  expect(seen).toHaveBeenCalledOnce()
  expect(requests.slice(0, 3)).toEqual(['/local/ble/scan', '/local/ble/close', '/local/ble/scan'])
  expect(commands.map((c) => c.cmd)).toEqual(['scan', 'quit', 'scan', 'connect'])
  await sensor.disconnect()
})

it('cancels queued searches without starting a helper and never blocks the other sensor', async () => {
  const request = fetch
  const { sensor } = await selectedTrainer()
  let resume
  const held = new Promise((resolve) => (resume = resolve))
  vi.stubGlobal('fetch', async (path, init) => {
    if (path.endsWith('/close')) await held
    return request(path, init)
  })
  const closing = sensor.disconnect()
  const unseen = macScan('trainer', vi.fn())
  const pending = unseen.open(vi.fn(), vi.fn())
  unseen.cancel()
  await expect(pending).rejects.toThrow('abgebrochen')
  const other = vi.fn()
  const heart = macScan('heart', other)
  const watching = heart.open(vi.fn(), vi.fn())
  await vi.waitFor(() => expect(other.mock.lastCall[0].devices).toHaveLength(1))
  resume()
  await closing
  expect(commands.filter((c) => c.cmd === 'scan').map((c) => c.kind)).toEqual(['trainer', 'heart'])
  heart.cancel()
  await expect(watching).rejects.toThrow('abgebrochen')
  await vi.waitFor(() => expect(commands.filter((c) => c.cmd === 'quit')).toHaveLength(2))
})

it('lets the next search proceed if a cancelled scan never delivers a response', async () => {
  const request = fetch
  const stuck = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(request).mockImplementationOnce((_path, { signal }) => {
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          stuck()
          reject(signal.reason)
        })
      })
    }),
  )
  const first = macScan('trainer', vi.fn())
  const pending = first.open(vi.fn(), vi.fn())
  first.cancel()
  await expect(pending).rejects.toThrow('abgebrochen')
  const seen = vi.fn()
  const next = macScan('trainer', seen)
  const fresh = next.open(vi.fn(), vi.fn())
  await vi.waitFor(() => expect(seen.mock.lastCall[0].devices).toHaveLength(1), { timeout: 2500 })
  expect(stuck).toHaveBeenCalledOnce()
  expect(requests).toEqual(['/local/ble/scan'])
  next.cancel()
  await expect(fresh).rejects.toThrow('abgebrochen')
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'quit' }))
})

it('only lets a scan owner release that session, even with a late close after re-pairing', async () => {
  const { sensor, lost } = await selectedTrainer()
  const session = selectedSession
  const post = (body, headers = {}) =>
    fetch('/local/ble/close', {
      method: 'POST',
      headers: { ...json, ...headers },
      body: JSON.stringify(body),
    })
  expect((await post({ session: 'stale' })).status).toBe(409)
  expect((await post({ session }, { origin: 'https://example.org' })).status).toBe(403)
  expect(
    (await post({ session }, { origin: 'http://127.0.0.1:5190', 'x-test-host': '127.0.0.1:5190' }))
      .status,
  ).toBe(409)
  expect((await post({ session, kind: 'trainer' })).status).toBe(400)
  expect(lost).not.toHaveBeenCalled()
  await sensor.disconnect()
  const next = await selectedTrainer()
  expect((await post({ session })).status).toBe(409)
  send({ type: 'data', characteristic: 0x2ad2, bytes: [0x41, 0, 131, 0] })
  await vi.waitFor(() => expect(next.receive).toHaveBeenLastCalledWith({ powerW: 131 }))
  expect(next.lost).not.toHaveBeenCalled()
  await next.sensor.disconnect()
})

it('limits the read to the chosen session, origin and fixed request', async () => {
  const { sensor } = await selectedTrainer()
  const session = selectedSession
  const post = (body, headers = {}) =>
    fetch('/local/ble/features', {
      method: 'POST',
      headers: { ...json, ...headers },
      body: JSON.stringify(body),
    })
  expect((await post({ session: 'stale' })).status).toBe(409)
  expect((await post({ session }, { origin: 'https://example.org' })).status).toBe(403)
  expect(
    (await post({ session }, { origin: 'http://127.0.0.1:5190', 'x-test-host': '127.0.0.1:5190' }))
      .status,
  ).toBe(409)
  expect((await post({ session, uuid: 0x2ad9 })).status).toBe(400)
  expect(commands).toHaveLength(2)
  const lookup = sensor.readFeatures()
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'features' }))
  expect((await post({ session })).status).toBe(409)
  send({ type: 'features', bytes: supported })
  expect((await lookup).bikeSimulation).toBe(true)
  expect((await post({ session })).status).toBe(409)
  expect(commands).toHaveLength(3)
  await sensor.disconnect()
})

it('keeps eight reported zero bytes distinct from no answer', async () => {
  const { sensor } = await selectedTrainer()
  const lookup = sensor.readFeatures()
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'features' }))
  send({ type: 'features', bytes: Array(8).fill(0) })
  expect(await lookup).toEqual({
    power: false,
    cadence: false,
    bikeSimulation: false,
    powerTarget: false,
  })
  await sensor.disconnect()
})

it('bounds a missing answer and ignores an unsolicited late reply', async () => {
  const { sensor, lost } = await selectedTrainer()
  expect(await sensor.readFeatures()).toBeUndefined()
  send({ type: 'features', bytes: supported })
  expect(await sensor.readFeatures()).toBeUndefined()
  expect(commands).toHaveLength(3)
  expect(lost).not.toHaveBeenCalled()
  await sensor.disconnect()
})

it('settles an unanswered lookup when the trainer disconnects', async () => {
  const { sensor, lost } = await selectedTrainer()
  const pending = sensor.readFeatures()
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'features' }))
  send({ type: 'disconnected' })
  await vi.waitFor(() => expect(lost).toHaveBeenCalledOnce())
  expect(await pending).toBeUndefined()
  expect(await sensor.readFeatures()).toBeUndefined()
}, 1500)

it('refuses cross-origin requests, unsupported headers, arbitrary actions and stale sessions', async () => {
  for (const headers of [
    { origin: 'https://example.org' },
    { origin: '' },
    { 'X-Strom-Ble': '' },
    { 'Content-Type': 'text/plain' },
    { 'x-test-host': 'unknown.test:5190' },
    { 'Sec-Fetch-Site': 'cross-site' },
  ]) {
    const reply = await fetch('/local/ble/scan', {
      method: 'POST',
      headers: { ...json, ...headers },
      body: '{"kind":"trainer"}',
    })
    expect(reply.status).toBe(403)
  }
  expect(
    (
      await fetch('/local/ble/select', {
        method: 'POST',
        headers: json,
        body: '{"session":"dummy","id":"bike-1"}',
      })
    ).status,
  ).toBe(409)
  expect(
    (await fetch('/local/ble/scan', { method: 'POST', headers: json, body: '{"kind":"other"}' })).status,
  ).toBe(400)
  expect(commands).toHaveLength(0)
})
it('cleans up the subprocess if the user dismisses a scan or refuses access', async () => {
  const seen = vi.fn()
  const first = macScan('heart', seen)
  const closed = first.open(vi.fn(), vi.fn())
  await vi.waitFor(() => expect(seen.mock.lastCall[0].devices.length).toBe(1))
  const duplicate = macScan('heart', vi.fn())
  await expect(duplicate.open(vi.fn(), vi.fn())).rejects.toThrow('anderen Fenster')
  first.cancel()
  await expect(closed).rejects.toThrow('abgebrochen')
  await vi.waitFor(() => expect(commands.at(-1)).toEqual({ cmd: 'quit' }))
  const denied = macScan('trainer', seen)
  const waiting = denied.open(vi.fn(), vi.fn())
  await vi.waitFor(() => expect(commands.at(-1).kind).toBe('trainer'))
  send({ type: 'state', state: 'unauthorized' })
  await expect(waiting).rejects.toThrow('macOS')
})
