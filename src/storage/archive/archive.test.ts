import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { toCsv } from '../../exports'
import { RideEngine } from '../../ride'
import { recordedPulseZone } from '../../training/analysis'
import { defaults } from '../../training/profile'
import { Workout } from '../../training/session'
import { activitySensors, buildTrends } from '../../trends'
import { Journal, restoreEngine, type Entry, type Session } from '../journal'
import { exportArchive, previewArchive } from './index'
import { ArchiveValidator } from './format'

const name = () => 'archive-test-' + crypto.randomUUID()
const journal = () => new Journal(name())

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function training(db: Journal) {
  let ms = 0
  const start = Date.now() - 15000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => start + ms)
  const ride = new Workout(
    db,
    {
      ...defaults,
      route: 'long',
      pulseTarget: { min: 120, max: 140 },
      targetKm: 30,
    },
    () => ms,
  )
  ride.previewAt(2050)
  ride.devices.trainer = { name: 'PRIVATE_DEVICE', protocol: 'FTMS', disconnect: async () => {} }
  ride.receive('trainer', { powerW: 135, cadenceRpm: 75 })
  ride.receive('heart', { heartRateBpm: 121 })
  ride.start('trainer')
  ms += 2250
  ride.tick()
  expect(ride.drinkNow()).toBe(true)
  ride.pause()
  await ride.checkpoint()
  ms += 7000
  ride.receive('trainer', { powerW: 260, cadenceRpm: 85 })
  ride.receive('heart', { heartRateBpm: 160 })
  ride.resume()
  ms += 1150
  ride.receive('trainer', { powerW: 0, cadenceRpm: 0 })
  ms += 350
  const result = await ride.finish()
  clock.mockRestore()
  return result!
}

it('round trips the visual bottle timeline and rejects overlapping, invalid or out-of-ride cues', async () => {
  const src = journal()
  const activity = await training(src)
  const { blob } = await exportArchive(src)
  const restored = journal()
  await (await previewArchive(restored, blob)).apply()
  expect((await restored.load(activity.entry.id)).entry.bottleMovesMs).toEqual([2250])
  const { sensorSummary: _, ...entry } = activity.entry
  for (const bottleMovesMs of [[-1], [0.12], [6000], [1200, 300], [0, 2], [null], ['1100'], {}]) {
    expect(() => new ArchiveValidator().entry({ ...entry, bottleMovesMs })).toThrow()
  }
})

it('keeps the forecast of a pulse goal optional and rejects impossible watts', async () => {
  const src = journal()
  const { entry: recorded } = await training(src)
  const { sensorSummary: _, ...entry } = recorded
  expect(new ArchiveValidator().entry({ ...entry, forecastW: 115 }).forecastW).toBe(115)
  expect(new ArchiveValidator().entry(entry)).not.toHaveProperty('forecastW')
  for (const forecastW of [0, -5, 401, NaN, '115', null])
    expect(() => new ArchiveValidator().entry({ ...entry, forecastW })).toThrow()
})

it('round trips the automatic light of the start, keeps it optional and rejects unknown values', async () => {
  const src = journal()
  const { entry } = await training(src)
  const { sensorSummary: _, startLight, ...older } = entry
  expect(startLight).toMatch(/^(day|sunset|dusk)$/)
  const restored = journal()
  await (await previewArchive(restored, (await exportArchive(src)).blob)).apply()
  expect((await restored.load(entry.id)).entry.startLight).toBe(startLight)
  for (const light of ['day', 'sunset', 'dusk'])
    expect(new ArchiveValidator().entry({ ...older, startLight: light }).startLight).toBe(light)
  expect(new ArchiveValidator().entry(older)).not.toHaveProperty('startLight')
  for (const light of [null, '', 'dawn', 1])
    expect(() => new ArchiveValidator().entry({ ...older, startLight: light })).toThrow()
})

async function save(db: Journal, id: string, status: Entry['status'] = 'saved', duration = 2) {
  const session: Session = {
    id,
    source: 'trainer',
    route: 'city',
    startM: 0,
    startedAt: Date.now(),
    pauses: [],
    calibrated: false,
    targetMinutes: 0,
  }
  const engine = new RideEngine(defaults, () => 0)
  engine.advance(duration, { powerW: 100 })
  // Old entries predate the optional dashboard cache.
  return db.append(session, engine.snapshot(), status, 0)
}

async function unpack(blob: Blob) {
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).text()
}

it('reads 19-column v1 archives without shifting effort totals into the trainer speed channel', async () => {
  const src = journal()
  const activity = await training(src)
  const [header, entry, block] = (await unpack((await exportArchive(src)).blob)).trimEnd().split('\n')
  expect(JSON.parse(header).version).toBe(2)
  const oldColumns = (JSON.parse(block) as Array<number | null>).filter((_, i) => i % 20 !== 11)
  const v1 = JSON.stringify({ ...JSON.parse(header), version: 1 })
  const file = (record: string) => pack([v1, record, JSON.stringify(oldColumns), ''].join('\n'))
  const db = journal()
  await (await previewArchive(db, await file(entry))).apply()
  expect(await db.load(activity.entry.id)).toEqual(activity)
  const bad = JSON.parse(entry)
  bad.state.partial.mean.trainerSpeedKmh = 4
  await expect(previewArchive(journal(), await file(JSON.stringify(bad)))).rejects.toThrow()
  await expect(
    previewArchive(journal(), await pack([v1, entry, block, ''].join('\n'))),
  ).rejects.toThrow()
})

it('preserves trainer speed including zero, missing data and fractions, but never adds it to demos', async () => {
  let ms = 0
  const src = journal()
  const ride = new Workout(src, defaults, () => ms)
  ride.devices.trainer = { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
  ride.receive('trainer', { powerW: 2 })
  ride.start('trainer')
  for (const [time, speedKmh] of [
    [1000, 0],
    [2000, 2.03],
    [3000, 5.23],
  ]) {
    ms = time
    ride.receive('trainer', { powerW: 3, speedKmh })
  }
  ms = 3200
  const activity = (await ride.finish())!
  expect(activity.samples.map((s) => s.trainerSpeedKmh)).toEqual([undefined, 0, 2.03])
  expect(activity.entry.state.partial?.mean.trainerSpeedKmh).toBe(5.23)
  const { blob } = await exportArchive(src)
  const dst = journal()
  await (await previewArchive(dst, blob)).apply()
  expect(await dst.load(activity.entry.id)).toEqual(activity)
  const spoof = (await unpack(blob)).replace('"source":"trainer"', '"source":"demo"')
  await expect(previewArchive(journal(), await pack(spoof))).rejects.toThrow()
})

it('restores a Workout, pauses, pulse target, partial second, demo and legacy data through reload', async () => {
  const src = journal()
  const ride = await training(src)
  const demo = new Workout(src, defaults, () => 0)
  demo.start('demo')
  demo.tick(500)
  const simulated = (await demo.finish())!
  await save(src, 'open', 'open')
  await save(src, 'legacy')
  const { blob, filename, count } = await exportArchive(src)
  expect(filename).toMatch(/\.strom\.gz$/)
  expect(blob.type).toBe('application/gzip')
  expect(count).toBe(3)
  expect(await unpack(blob)).not.toMatch(/PRIVATE_DEVICE|FTMS|sensorSummary|"open"|"rider"/)

  const target = name()
  const db = new Journal(target)
  const file = new File([blob], filename)
  const plan = await previewArchive(db, file)
  expect(plan).toMatchObject({ newCount: 3, existingCount: 0 })
  expect(plan.incoming).toHaveLength(3)
  expect(Object.keys(plan.incoming[0]).sort()).toEqual([
    'distanceM',
    'route',
    'seconds',
    'source',
    'startedAt',
  ])
  // Displaying the summary can never give a consumer write access to
  // the records checked by validateSeries.
  for (const summary of plan.incoming) summary.seconds = -1
  expect(await db.list()).toEqual([])
  expect(await plan.apply()).toEqual({ newCount: 3, existingCount: 0 })
  const reloaded = new Journal(target)
  const restored = await reloaded.load(ride.entry.id)
  expect(restored).toEqual(ride)
  expect(restoreEngine(restored).frame).toEqual(ride.entry.state.frame)
  expect(recordedPulseZone(restored.entry)).toEqual({
    target: { min: 120, max: 140 },
    measuredSeconds: 3.75,
    inZoneSeconds: 2.25,
  })
  expect(restored.entry.pauses).toEqual([{ at: 2.25, duration: 7 }])
  expect(toCsv(restored)).toBe(toCsv(ride))
  expect(await reloaded.load(simulated.entry.id)).toEqual(simulated)
  const legacy = await reloaded.load('legacy')
  expect(legacy.entry.sensorSummary).toEqual(activitySensors(legacy))
  const list = await reloaded.list()
  expect(buildTrends(list, { days: 'all', source: 'trainer' }).current.totals.count).toBe(2)
  expect(buildTrends(list, { days: 'all', source: 'demo' }).current.totals.count).toBe(1)
  expect(await plan.apply()).toEqual({ newCount: 0, existingCount: 3 })
  expect(await previewArchive(reloaded, blob)).toMatchObject({ newCount: 0, existingCount: 3 })
  expect(await reloaded.list()).toEqual(list)
})

it('skips saved and open IDs despite other data, including races after preview', async () => {
  const src = journal()
  for (const id of ['a', 'b', 'c', 'd', 'e']) await save(src, id)
  const { blob } = await exportArchive(src)
  const target = name()
  const db = new Journal(target)
  const other = new Journal(target)
  await save(db, 'a', 'saved', 5)
  await save(db, 'b', 'open', 7)
  const plan = await previewArchive(db, blob)
  expect(plan).toMatchObject({ newCount: 3, existingCount: 2 })
  await save(other, 'c', 'open', 8.5)
  await save(other, 'd', 'saved', 9)
  const before = await Promise.all(['a', 'b', 'c', 'd'].map((id) => db.load(id)))
  expect(await plan.apply()).toEqual({ newCount: 1, existingCount: 4 })
  for (const activity of before) expect(await db.load(activity.entry.id)).toEqual(activity)
  expect((await db.load('e')).samples).toHaveLength(2)
  expect(await db.list()).toHaveLength(5)
})

it('serializes competing imports and inserts each ID once', async () => {
  const src = journal()
  await save(src, 'x')
  await save(src, 'y')
  const { blob } = await exportArchive(src)
  const target = name()
  const a = await previewArchive(new Journal(target), blob)
  const b = await previewArchive(new Journal(target), blob)
  const results = await Promise.all([a.apply(), b.apply()])
  expect(results.map((r) => r.newCount).sort()).toEqual([0, 2])
  expect(await new Journal(target).ids()).toEqual(['x', 'y'])
})

it.each(['signal', 'transaction', 'quota'] as const)(
  'rolls back both stores after one complete ride (%s)',
  async (mode) => {
    const src = journal()
    await save(src, 'x')
    await save(src, 'y')
    const db = journal()
    await save(db, 'existing')
    await save(db, 'active', 'open')
    const before = await db.list()
    const plan = await previewArchive(db, (await exportArchive(src)).blob)
    const controller = new AbortController()
    const add = IDBObjectStore.prototype.add
    let chunks = 0
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value,
    ) {
      if (this.name === 'chunks' && ++chunks === 2) {
        if (mode === 'quota') throw new DOMException('QA', 'QuotaExceededError')
        const request = add.call(this, value)
        request.addEventListener('success', () => {
          if (mode === 'transaction') this.transaction.abort()
          else controller.abort()
        })
        return request
      }
      return add.call(this, value)
    })
    await expect(plan.apply(controller.signal)).rejects.toThrow(
      mode === 'signal' ? /abgebrochen/ : mode === 'quota' ? /Speicherplatz/ : /keine Fahrten/,
    )
    expect(chunks).toBe(2)
    spy.mockRestore()
    expect(await db.list()).toEqual(before)
    // A retry also exercises rollback of all previous chunks, even the first ride's.
    expect(await plan.apply()).toEqual({ newCount: 2, existingCount: 0 })
    expect((await db.load('x')).samples).toHaveLength(2)
    expect((await db.load('y')).samples).toHaveLength(2)
  },
)

it('supports explicit cancellation and a source with only checkpoints', async () => {
  const src = journal()
  await save(src, 'open', 'open')
  const db = journal()
  const { blob, count } = await exportArchive(src)
  expect(count).toBe(0)
  const plan = await previewArchive(db, blob)
  expect(await plan.apply()).toEqual({ newCount: 0, existingCount: 0 })
  const signal = AbortSignal.abort()
  await expect(exportArchive(src, signal)).rejects.toThrow(/abgebrochen/)
  await expect(previewArchive(db, blob, signal)).rejects.toThrow(/abgebrochen/)
  await expect(plan.apply(signal)).rejects.toThrow(/abgebrochen/)
  expect(await db.list()).toEqual([])
})

it('cancels while streaming a file in either direction', async () => {
  const src = journal()
  await save(src, 'recording')
  const { blob } = await exportArchive(src)
  const outgoing = new AbortController()
  const load = src.load.bind(src)
  vi.spyOn(src, 'load').mockImplementationOnce(async (id) => {
    const activity = await load(id)
    outgoing.abort()
    return activity
  })
  await expect(exportArchive(src, outgoing.signal)).rejects.toThrow(/abgebrochen/)

  const db = journal()
  const incoming = new AbortController()
  vi.spyOn(db, 'ids').mockImplementationOnce(async () => {
    incoming.abort()
    return []
  })
  await expect(previewArchive(db, blob, incoming.signal)).rejects.toThrow(/abgebrochen/)
  expect(await db.list()).toEqual([])
})

async function pack(text: string | Uint8Array<ArrayBuffer>) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Response(stream).blob()
}

it('rejects broken, truncated, oversized and unrelated files without touching existing storage', async () => {
  const src = journal()
  await save(src, 'x')
  const { blob } = await exportArchive(src)
  const text = await unpack(blob)
  const corrupt = new Uint8Array(await blob.arrayBuffer())
  corrupt[corrupt.length - 8] ^= 0x80 // gzip CRC32
  const huge = new Blob()
  vi.spyOn(huge, 'size', 'get').mockReturnValue(128 * 1024 * 1024 + 1)
  const invalid = [
    new Blob(),
    new Blob([text]),
    huge,
    new Blob([corrupt]),
    blob.slice(0, -1),
    new Blob([blob, blob]),
    await pack(' '.repeat(1024 * 1024) + '\n'),
    await pack(new Uint8Array([0xc3, 0x28, 10])),
    await pack('{"format":"foreign","version":1,"count":0}\n'),
    await pack(text.replace('"version":2', '"version":3')),
    await pack(text.replace('"count":1', '"count":10001')),
    await pack(text.replace('"count":1', '"count":2')),
    await pack(text.slice(0, -1)),
    await pack(text + '{}\n'),
    await pack(text + '{invalid json}\n'),
  ]
  const db = journal()
  await save(db, 'active', 'open')
  const before = await db.load('active')
  const writer = vi.spyOn(db, 'addSaved')
  for (const file of invalid) {
    await expect(previewArchive(db, file)).rejects.toThrow(/Archiv|Datei|Version|Fahrten/)
  }
  expect(writer).not.toHaveBeenCalled()
  expect(await db.list()).toEqual([before.entry])
  expect(await db.load('active')).toEqual(before)
})

it('validates even skipped entries and rejects a bad second ride, unknown fields and duplicate IDs', async () => {
  const src = journal()
  const ride = await training(src)
  await save(src, 'other')
  const text = await unpack((await exportArchive(src)).blob)
  const [header, first, part, trainingRecord, last] = text.trimEnd().split('\n')
  expect(JSON.parse(trainingRecord).id).toBe(ride.entry.id)
  const db = journal()
  await save(db, ride.entry.id, 'open')
  const before = await db.load(ride.entry.id)
  const writer = vi.spyOn(db, 'addSaved')
  const mutations: Array<(entry: Entry, block: number[]) => void> = [
    (e) => (e.id = JSON.parse(first).id),
    (e) => (e.id = ''),
    (e) => (e.status = 'open'),
    (e) => (e.revision = 0),
    (e) => (e.route = '__proto__' as Entry['route']),
    (e) => (e.startedAt = 1e20),
    (e) => (e.startM = -5),
    (e) => (e.targetMinutes = 99999),
    (e) =>
      (e.pauses = [
        { at: 2, duration: 1 },
        { at: 1, duration: 1 },
      ]),
    (e) => (e.pauses[0].duration = -1),
    (e) => (e.pauses[0].at = 10),
    (e) => Object.assign(e, { deviceId: 'private' }),
    (e) => Object.assign(e.state.frame, { rawBluetooth: [0, 1] }),
    (e) =>
      Object.assign(e, {
        pulseZone: { target: { min: 130, max: 170 }, measuredSeconds: 2, inZoneSeconds: 3 },
      }),
    (e) => Object.assign(e, { sensorSummary: { avgHeartRateBpm: 33 } }),
    (e) => (e.source = 'demo'),
    (e) => (e.state.config.weightKg = -12),
    (e) => (e.state.samples = [e.state.frame]),
    (e) => (e.state.frame.seconds = 86401),
    (e) => (e.state.frame.distanceM = -1),
    (e) => (e.state.frame.avgPowerW += 5),
    (e) => e.state.frame.zoneSeconds.pop(),
    (e) => (e.state.frame.zoneSeconds = [0, 0, 0, 0, 0, 0, 0, 3.75]),
    (e) => (e.state.partial!.seconds = 0.25),
    (e) => (e.state.partial!.mean.powerW = 999),
    (_, b) => b.pop(),
    (_, b) => (b[0] = 0), // second
    (_, b) => (b[1] = 1000), // metres
    (_, b) => (b[2] = 250), // speed
    (_, b) => (b[3] = -999), // grade
    (_, b) => (b[4] = 100), // ascent
    (_, b) => (b[5] = 0), // work
    (_, b) => b[6]++, // average
    (_, b) => (b[7] = 0), // peak
    (_, b) => (b[8] = 4501), // watts
    (_, b) => (b[9] = 301), // cadence
    (_, b) => (b[10] = 0), // pulse
    (_, b) => (b[11] = 200.01), // trainer speed
    (_, b) => (b[11] = -1),
    (_, b) => (b[12] = 1), // first zone
    (_, b) => (b[20] = 1), // duplicate second
    (_, b) => (b[20 + 1] = 0), // regressing distance
    (_, b) => (b[20 + 8] = Number.NaN), // required channel would become null
  ]
  for (const mutate of mutations) {
    const entry = JSON.parse(trainingRecord)
    const block = JSON.parse(last)
    mutate(entry, block)
    const file = await pack(
      [header, first, part, JSON.stringify(entry), JSON.stringify(block), ''].join('\n'),
    )
    await expect(previewArchive(db, file), mutate.toString()).rejects.toThrow()
  }
  expect(writer).not.toHaveBeenCalled()
  expect(await db.list()).toEqual([before.entry])
  expect(await db.load(ride.entry.id)).toEqual(before)
})

it('checks the duration before loading an oversized recording', async () => {
  const src = journal()
  const entry = await save(src, 'excessive')
  const spy = vi.spyOn(src, 'load')
  entry.state.frame = { ...entry.state.frame, seconds: 86401 }
  vi.spyOn(src, 'list').mockResolvedValue([entry])
  await expect(exportArchive(src)).rejects.toThrow(/24 Stunden/)
  entry.state.frame.seconds = 86400
  const many = Array.from({ length: 21 }, (_, i) => ({ ...entry, id: String(i) }))
  vi.mocked(src.list).mockResolvedValue(many)
  await expect(exportArchive(src)).rejects.toThrow(/500 Stunden/)
  expect(spy).not.toHaveBeenCalled()
})

it('round-trips six hours in bounded blocks, including the last fraction, without a whole-file read', async () => {
  const src = journal()
  await save(src, 'first', 'saved', 4 * 3600 + 0.125)
  await save(src, 'second', 'saved', 2 * 3600 + 0.5)
  const { blob } = await exportArchive(src)
  expect(blob.size).toBeGreaterThan(16 * 1024)
  const read = vi.spyOn(blob, 'arrayBuffer')
  const target = name()
  const plan = await previewArchive(new Journal(target), blob)
  expect(read).not.toHaveBeenCalled()
  const add = IDBObjectStore.prototype.add
  let largest = 0
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value) {
    if (this.name === 'chunks') largest = Math.max(largest, value.samples.length)
    return add.call(this, value)
  })
  expect(await plan.apply()).toEqual({ newCount: 2, existingCount: 0 })
  expect(largest).toBe(256)
  const reloaded = new Journal(target)
  for (const id of ['first', 'second']) {
    const original = await src.load(id)
    const result = await reloaded.load(id)
    expect(result.entry.state).toEqual(original.entry.state)
    expect(result.samples).toHaveLength(original.samples.length)
    expect(toCsv(result)).toBe(toCsv(original))
  }
}, 15000)
