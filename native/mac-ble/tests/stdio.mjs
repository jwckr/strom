import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

function fake(t, scenario) {
  const child = spawn(process.argv[2], [scenario], { timeout: 5000, killSignal: 'SIGKILL' })
  t.after(() => child.kill('SIGKILL'))
  const closed = once(child, 'close')
  let trace = ''
  child.stderr.setEncoding('utf8').on('data', chunk => { trace += chunk })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = command => child.stdin.write(JSON.stringify(command) + '\n')
  async function next(type) {
    const { value } = await lines.next()
    assert.ok(value, `Missing ${type}. Fake calls: ${trace}`)
    const event = JSON.parse(value)
    assert.equal(event.type, type)
    return event
  }
  async function scan(kind = 'trainer') {
    send({ cmd: 'scan', kind })
    if (scenario === 'power') assert.equal((await next('state')).state, 'poweredOff')
    assert.equal((await next('state')).state, 'poweredOn')
    assert.equal((await next('count')).total, 1)
    return next('device')
  }
  async function done(code = 0) {
    assert.deepEqual(await closed, [code, null], trace)
    assert.deepEqual(await lines.next(), { value: undefined, done: true })
    return trace.trim().split('\n').filter(Boolean)
  }
  return { send, next, scan, done, eof: () => child.stdin.end(), terminate: () => child.kill('SIGTERM') }
}

test('invalid input, unselected connect and quit do not initialize Bluetooth', async t => {
  const p = fake(t, 'idle')
  for (const command of [null, { cmd: 'scan', kind: 'any' }, { cmd: 'connect', id: 'secret' }]) {
    p.send(command)
    assert.doesNotMatch((await p.next('error')).message, /secret/)
  }
  p.send({ cmd: 'quit' })
  assert.deepEqual(await p.done(), [])
})

test('count all devices once, disclose only matching names and services, merge split ads', async t => {
  const p = fake(t, 'privacy')
  p.send({ cmd: 'scan', kind: 'trainer' })
  await p.next('state')
  for (const total of [1, 2, 3]) assert.deepEqual(await p.next('count'), { type: 'count', total })
  const first = await p.next('device')
  assert.match(first.id, /^[a-f0-9]{16}$/i)
  assert.deepEqual(first, { type: 'device', id: first.id, name: 'VANRYSEL-HT Demo', services: [], rssi: -65 })
  assert.deepEqual(await p.next('device'), { ...first, services: [0x1826] })
  assert.deepEqual(await p.next('device'), { ...first, services: [0x1826, 0x1818] })
  p.eof()
  assert.deepEqual(await p.done(), ['init', 'scan', 'stop'])
})

test('power recovery, rescan, and stale selection', async t => {
  const p = fake(t, 'power')
  const first = await p.scan()
  p.send({ cmd: 'scan', kind: 'trainer' })
  await p.next('state')
  await p.next('count')
  assert.notEqual((await p.next('device')).id, first.id)
  p.send({ cmd: 'connect', id: first.id })
  await p.next('error')
  p.send({ cmd: 'quit' })
  assert.deepEqual(await p.done(), ['init', 'scan', 'stop', 'scan', 'stop'])
})

test('permission denied does not start a scan', async t => {
  const p = fake(t, 'denied')
  p.send({ cmd: 'scan', kind: 'trainer' })
  assert.equal((await p.next('state')).state, 'unauthorized')
  await p.next('error')
  assert.deepEqual(await p.done(1), ['init'])
})

test('heart scan excludes trainers and stops on SIGTERM', async t => {
  const p = fake(t, 'heart-name')
  p.send({ cmd: 'scan', kind: 'heart' })
  await p.next('state')
  for (const total of [1, 2]) assert.equal((await p.next('count')).total, total)
  const device = await p.next('device')
  assert.equal(device.name, 'Polar H10 Demo')
  assert.deepEqual(device.services, [])
  p.terminate()
  assert.deepEqual(await p.done(), ['init', 'scan', 'stop'])
})

for (const [scenario, protocol, characteristic] of [
  ['preferred', 'FTMS', 0x2ad2],
  ['cps', 'CPS', 0x2a63],
  ['unreadable', 'CPS', 0x2a63],
  ['reject', 'CPS', 0x2a63],
  ['heart', 'HRS', 0x2a37],
  ['drop', 'FTMS', 0x2ad2],
]) {
  test(`${scenario} sends confirmed ${protocol}, raw bytes and one disconnect`, async t => {
    const p = fake(t, scenario)
    const heart = scenario === 'heart'
    const device = await p.scan(heart ? 'heart' : 'trainer')
    assert.deepEqual(device.services, heart ? [0x180d] : [])
    assert.equal(device.name, heart ? 'Pulssensor' : 'Van Rysel-HT Demo')
    p.send({ cmd: 'connect', id: device.id })
    assert.deepEqual(await p.next('connected'), { type: 'connected', name: device.name, protocol, ...(protocol === 'FTMS' && { featureQuery: true }) })
    assert.deepEqual(await p.next('data'), { type: 'data', characteristic, bytes: [0, 10, 128, 255] })
    if (protocol !== 'FTMS') p.send({ cmd: 'features' })
    if (heart) p.eof()
    else if (scenario !== 'drop') p.send({ cmd: 'quit' })
    await p.next('disconnected')
    const id = characteristic.toString(16)
    assert.deepEqual(await p.done(), [
      'init', 'scan', 'stop', 'connect', heart ? 'services 180d' : 'services 1826,1818',
      ...(scenario === 'unreadable' || scenario === 'reject' ? ['discover 2ad2'] : []),
      ...(scenario === 'reject' ? ['on 2ad2'] : []),
      `discover ${id}`, `on ${id}`,
      ...(scenario === 'drop' ? [] : [`off ${id}`, 'cancel']),
    ])
  })
}

for (const scenario of ['features', 'no-features', 'denied-read', 'read-error', 'short-read', 'silent-read', 'silent-discovery', 'discovery-error', 'late-read']) {
  test(`one optional FTMS read alongside real notifications · ${scenario}`, async t => {
    const p = fake(t, scenario)
    const { id } = await p.scan()
    p.send({ cmd: 'connect', id })
    const event = await p.next('connected')
    assert.equal(event.featureQuery, true)
    await p.next('data')
    p.send({ cmd: 'features' })
    p.send({ cmd: 'features' })
    const read = !['no-features', 'denied-read', 'silent-discovery', 'discovery-error'].includes(scenario)
    const power = { type: 'data', characteristic: 0x2ad2, bytes: [0x41, 0, 147, 0] }
    if (read) assert.deepEqual(await p.next('data'), power)
    assert.deepEqual(await p.next('features'), scenario === 'features'
      ? { type: 'features', bytes: [2,64,0,0,8,32,0,0] } : { type: 'features' })
    if (scenario === 'late-read') assert.deepEqual(await p.next('data'), power)
    p.send({ cmd: 'quit' })
    await p.next('disconnected')
    assert.deepEqual(await p.done(), [
      'init', 'scan', 'stop', 'connect', 'services 1826,1818',
      'discover 2ad2', 'on 2ad2', 'discover 2acc', ...(read ? ['read 2acc'] : []),
      'off 2ad2', 'cancel',
    ])
  })
}

for (const scenario of ['pending', 'missing', 'fail']) {
  test(`ends cleanly when connection is ${scenario}`, async t => {
    const p = fake(t, scenario)
    const device = await p.scan()
    p.send({ cmd: 'connect', id: device.id })
    if (scenario === 'pending') p.eof()
    else await p.next('error')
    const calls = await p.done(scenario === 'pending' ? 0 : 1)
    assert.equal(calls.at(-1), scenario === 'fail' ? 'connect' : 'cancel')
  })
}
