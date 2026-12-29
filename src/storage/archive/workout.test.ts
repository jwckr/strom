import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toCsv } from '../../exports'
import { RideEngine } from '../../ride'
import { BOTTLE_GAP_MS } from '../../rider/timing'
import { total } from '../../training/analysis'
import { defaults } from '../../training/profile'
import type { PulseSession } from '../../training/pulse'
import { rideTargets } from '../../training/sectionTargets'
import { pulseTargetTime } from '../../trends/metrics'
import { recordBounds, restoreWorkout, storeWorkout, view, type StoredWorkout } from '../../workout'
import { rig, watts, zone } from '../../workout/testing'
import { Journal, type Entry, type Session } from '../journal'
import { ArchiveValidator, isNewerWorkout, validateWorkout } from './format'
import { DamagedRides, exportArchive, previewArchive } from './index'
import { compress, records } from './stream'

const journal = () => new Journal('workout-archive-' + crypto.randomUUID())
const third = 1 / 3

/** Invented ride: warm-up, pulse-guided main part and a planned cooldown. Still under control. */
function ridden(seconds = 100) {
  const r = rig({
    warmup: { goal: watts(80 + third), seconds: 60 },
    main: { goal: zone, seconds: 600 },
    cooldown: { goal: watts(110), seconds: 60 },
  })
  r.engage()
  r.set({ heartRateBpm: 140 })
  r.ride(seconds)
  expect(r.view.control.on).toBe(true)
  return storeWorkout(r.state)
}

const session = (id: string, more: Partial<Session> = {}): Session => ({
  id,
  source: 'trainer',
  route: 'city',
  startM: 0,
  startedAt: Date.UTC(2026, 0, 2),
  pauses: [],
  calibrated: false,
  targetMinutes: 0,
  ...more,
})

function recording(seconds: number) {
  const engine = new RideEngine(defaults, () => 0)
  engine.advance(seconds, { powerW: 150, cadenceRpm: 80 })
  return engine
}

async function save(db: Journal, id: string, workout?: unknown, seconds = 100.5) {
  const engine = recording(seconds)
  const more = workout === undefined ? {} : { workout: workout as StoredWorkout }
  await db.append(session(id, more), engine.snapshot(), 'saved', 0, engine.samples)
  return db.load(id)
}

async function unpack(blob: Blob) {
  return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text()
}

/** Same file with one edited ride. */
async function rewrite(blob: Blob, id: string, edit: (entry: Entry) => unknown) {
  const lines = (await unpack(blob)).split('\n').map((line) => {
    if (!line.includes(`"id":"${id}"`)) return line
    const entry = JSON.parse(line)
    edit(entry)
    return JSON.stringify(entry)
  })
  const packed = new Blob([lines.join('\n')]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Response(packed).blob()
}

async function failed(work: Promise<unknown>) {
  const error = await work.then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(Error)
  return error as Error
}

async function offer(db: Journal) {
  const error = await failed(exportArchive(db))
  expect(error).toBeInstanceOf(DamagedRides)
  return error as DamagedRides
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('replaces the workout with every checkpoint and continues it switched off', async () => {
  const db = journal()
  const engine = recording(50.25)
  const early = ridden(50)
  const open = await db.append(session('ride', { workout: early }), engine.snapshot(), 'open', 0)
  expect((await db.load('ride')).entry.workout).toEqual(early)

  engine.advance(50.25, { powerW: 150 })
  const late = ridden()
  await db.append(session('ride', { workout: late }), engine.snapshot(50), 'saved', open.revision)
  const { entry } = await db.load('ride')
  expect(entry.workout).toEqual(late)
  const restored = restoreWorkout(entry.workout, entry.state.frame.seconds)
  if (!restored.ok) throw new Error(restored.problem)
  expect(view(restored.state)).toMatchObject({
    control: { on: false, reason: 'restored' },
    requested: { watts: null },
  })
})

it('keeps the previous workout if a checkpoint fails and recognises an unconfirmed one', async () => {
  const db = journal()
  const engine = recording(50.25)
  const early = ridden(50)
  const unconfirmed: Entry[] = []
  await db.append(
    session('ride', { workout: early }),
    engine.snapshot(),
    'open',
    0,
    undefined,
    unconfirmed,
  )
  // The reply got lost, so the caller retries with the old revision and a newer workout.
  engine.advance(50.25, { powerW: 150 })
  const late = session('ride', { workout: ridden() })
  const retry = () => db.append(late, engine.snapshot(), 'saved', 0, undefined, unconfirmed)
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw new DOMException('QA', 'QuotaExceededError')
  })
  await expect(retry()).rejects.toThrow()
  expect((await db.load('ride')).entry.workout).toEqual(early)
  expect((await retry()).revision).toBe(2)
  expect((await db.load('ride')).entry.workout).toEqual(late.workout)
})

it('round trips exactly, next to rides without a workout, and stays off after the import', async () => {
  const src = journal()
  const workout = structuredClone(ridden())
  // Fractions of a second and watts must survive to the last bit.
  const fraction = 100 + 0.1 + 0.2
  workout.clock = fraction
  workout.sections[0].goal = watts(80 + third)
  const ride = await save(src, 'guided', workout, fraction)
  expect(ride.entry.state.frame.seconds).toBe(fraction)
  const plain = await save(src, 'plain')
  const { blob, count } = await exportArchive(src)
  expect(count).toBe(2)
  expect(await unpack(blob)).toContain('"workout":')

  const db = journal()
  const plan = await previewArchive(db, blob)
  expect(Object.keys(plan.incoming[0])).not.toContain('workout')
  expect(await plan.apply()).toEqual({ newCount: 2, existingCount: 0 })
  const guided = await db.load('guided')
  expect(guided).toEqual(ride)
  expect(guided.entry.workout).toStrictEqual(workout)
  expect(await db.load('plain')).toStrictEqual(plain)
  expect(plain.entry).not.toHaveProperty('workout')
  const { workout: _, ...bare } = guided.entry
  expect(toCsv(guided)).toBe(toCsv({ ...guided, entry: bare }))
  // A second export of the import holds the same records.
  expect(await unpack((await exportArchive(db)).blob)).toBe(await unpack(blob))
  const restored = restoreWorkout(guided.entry.workout, guided.entry.state.frame.seconds)
  expect(restored.ok && restored.state.control).toEqual({ on: false, reason: 'restored' })
})

it('never replaces the workout of a known ride, nor adds one to it', async () => {
  const src = journal()
  await save(src, 'a', ridden())
  await save(src, 'b', ridden())
  const { blob } = await exportArchive(src)
  const db = journal()
  const before = [await save(db, 'a', ridden(80)), await save(db, 'b')]
  const plan = await previewArchive(db, blob)
  expect(plan).toMatchObject({ newCount: 0, existingCount: 2 })
  await plan.apply()
  expect([await db.load('a'), await db.load('b')]).toEqual(before)
})

type Loose = Record<string, any>
const damage: [string, (workout: Loose) => unknown][] = [
  ['ahead of the ride', (w) => (w.clock = 100.51)],
  ['no version', (w) => delete w.version],
  ['older version', (w) => (w.version = 1)],
  ['no sections', (w) => (w.sections = [])],
  ['gap between sections', (w) => (w.sections[1].from += 1)],
  ['missing request', (w) => w.requests[1].seq++],
  ['negative limit', (w) => (w.heldWatts = -1)],
  ['text as limit', (w) => (w.ceilingWatts = '180')],
  ['too many requests', (w) => (w.requests = Array(recordBounds.requests + 1).fill(w.requests[0]))],
  ['known version as text', (w) => (w.version = '2')],
  ['empty version', (w) => (w.version = null)],
  ['no kind of goal', (w) => delete w.sections[1].goal.kind],
  ['empty goal', (w) => (w.main = { goal: null })],
  ['implausible pulse', (w) => (w.requests[0].measured.heartRateBpm = 999)],
  ['known words in the wrong place', (w) => (w.requests[0].reason = 'paused')],
]
const foreign: [string, (workout: Loose) => unknown][] = [
  ['newer version', (w) => (w.version = 4)],
  ['active control', (w) => (w.control = { on: true, acceptedMaxWatts: 400 })],
  ['newer version as text', (w) => (w.version = '4')],
  ['unknown field next to damage', (w) => Object.assign(w, { ramps: [], heldWatts: -1 })],
  ['nested field', (w) => (w.requests[0].measured.deviceId = 'private')],
  ['field in a goal', (w) => (w.sections[0].goal.ramp = 5)],
  ['version with a suffix', (w) => (w.version = '3-beta')],
  ['version with three parts', (w) => (w.version = '3.0.1')],
  ['suffix on the known version', (w) => (w.version = '2-beta')],
  ['version in words', (w) => (w.version = 'next')],
  ['version as an object', (w) => (w.version = { major: 3 })],
  ['no version and an unknown field', (w) => (delete w.version, (w.ramps = []))],
  ['older version and an unknown field', (w) => Object.assign(w, { version: 1, ramps: [] })],
  ['unknown kind of goal', (w) => (w.sections[1].goal = { kind: 'cadence', min: 80, max: 90 })],
  ['unknown kind of goal ahead', (w) => (w.cooldown = { goal: { kind: 'cadence' }, seconds: 60 })],
  ['fields of another goal', (w) => (w.sections[0].goal.min = 90)],
  ['unknown phase', (w) => (w.sections[1].phase = 'interval')],
  ['unknown origin', (w) => (w.sections[1].begunBy = 'coach')],
  ['unknown reason', (w) => (w.requests[0].reason = 'cadence-low')],
  ['nested field next to damage', (w) => ((w.heldWatts = -1), (w.requests[0].measured.cadenceRpm = 80))],
  ['field in a pacing next to damage', (w) => ((w.clock = 1e6), (w.sections[1].goal.pacing.mode = 1))],
  ['field in a damaged section', (w) => Object.assign(w.sections[1], { from: -1, repeat: 3 })],
  ['words as watts', (w) => (w.sections[0].goal.watts = '75%')],
  ['object as limit', (w) => (w.heldWatts = { ftpPercent: 75 })],
  ['other structure of sections', (w) => (w.sections = { first: w.sections[0] })],
  ['prototype key', (w) => Object.defineProperty(w, '__proto__', { value: {}, enumerable: true })],
]
const edited = (edit: (workout: Loose) => unknown) => {
  const workout = structuredClone(ridden()) as Loose
  edit(workout)
  return workout
}

it.each([...damage, ...foreign])('refuses a file with an unusable workout (%s)', async (_, edit) => {
  const src = journal()
  await save(src, 'good', ridden())
  await save(src, 'bad', ridden())
  const file = await rewrite((await exportArchive(src)).blob, 'bad', (e) => edit(e.workout!))
  const db = journal()
  await failed(previewArchive(db, file))
  // Also if the ride itself would be skipped.
  await save(db, 'bad')
  await failed(previewArchive(db, file))
  expect(await db.ids()).toEqual(['bad'])
})

it.each([null, 'plan', [], 2])('refuses %j in place of a workout', async (value) => {
  const src = journal()
  await save(src, 'ride', ridden())
  const file = await rewrite((await exportArchive(src)).blob, 'ride', (e) =>
    Object.assign(e, { workout: value }),
  )
  await failed(previewArchive(journal(), file))
})

it.each(damage)(
  'rescues the measurements of a ride with a damaged workout in a copy without it (%s)',
  async (_, edit) => {
    const db = journal()
    const good = await save(db, 'good', ridden())
    const bad = await save(db, 'bad', edited(edit))
    const { damaged, readableCount, rescue } = await offer(db)
    expect(damaged).toEqual([expect.objectContaining({ source: 'trainer', damage: 'workout' })])
    expect(readableCount).toBe(2)
    const writes = (['add', 'put', 'delete', 'clear'] as const).map((method) =>
      vi.spyOn(IDBObjectStore.prototype, method),
    )
    const { blob, count, filename } = await rescue()
    for (const write of writes) expect(write).not.toHaveBeenCalled()
    vi.restoreAllMocks()
    expect(count).toBe(2)
    expect(filename).toMatch(/^Strom-unvollstaendig-/)
    expect(JSON.parse((await unpack(blob)).split('\n')[0]).count).toBe(2)

    const copy = journal()
    expect(await (await previewArchive(copy, blob)).apply()).toEqual({ newCount: 2, existingCount: 0 })
    expect(await copy.load('good')).toEqual(good)
    const { workout: damagedWorkout, ...entry } = bad.entry
    expect(await copy.load('bad')).toStrictEqual({ entry, samples: bad.samples })
    // Next to the original the copy is only recognized, and the export stays strict.
    const again = await previewArchive(db, blob)
    expect(await again.apply()).toEqual({ newCount: 0, existingCount: 2 })
    expect(await db.load('bad')).toEqual(bad)
    expect(damagedWorkout).toBeDefined()
    await offer(db)
  },
)

it('never lets the global pulse zone take over in a copy without the damaged workout', async () => {
  const db = journal()
  const engine = new RideEngine(defaults, () => 0)
  engine.advance(600, { powerW: 150, heartRateBpm: 130 })
  const pulseZone = { target: { min: 120, max: 140 }, measuredSeconds: 600, inZoneSeconds: 600 }
  const store = async (id: string, workout?: unknown) => {
    const more = { pulseZone, ...(workout !== undefined && { workout: workout as StoredWorkout }) }
    await db.append({ ...session(id), ...more }, engine.snapshot(), 'saved', 0, engine.samples)
    return db.load(id)
  }
  const intact = await store('intact', ridden())
  const plain = await store('plain')
  const bad = await store(
    'bad',
    edited((w) => (w.heldWatts = -1)),
  )
  expect(total([plain.entry]).zone2).toBe(600)
  expect(total([bad.entry]).zone2).toBeUndefined()

  const { blob } = await (await offer(db)).rescue()
  const copy = journal()
  await (await previewArchive(copy, blob)).apply()
  const rescued = await copy.load('bad')
  const { workout: _, pulseZone: __, ...entry } = bad.entry as Entry & PulseSession
  expect(rescued).toStrictEqual({ entry, samples: bad.samples })
  // The pulse itself stays, only without a target it never had.
  expect(rescued.entry.sensorSummary).toMatchObject({ avgHeartRateBpm: 130, heartRateSeconds: 600 })
  expect(rideTargets(rescued)).toEqual({ kind: 'none' })
  expect(pulseTargetTime(rescued.entry, rescued.entry.sensorSummary)).toBeUndefined()
  expect(total([rescued.entry]).zone2).toBeUndefined()
  // Neither the other rides in the copy nor the original lose theirs.
  expect(await copy.load('intact')).toEqual(intact)
  expect(await copy.load('plain')).toEqual(plain)
  expect(await db.load('bad')).toStrictEqual(bad)
  expect(bad.entry).toMatchObject({ pulseZone, workout: { heldWatts: -1 } })
})

describe('a damaged pulse zone', () => {
  const sound = { target: { min: 120, max: 140 }, measuredSeconds: 5, inZoneSeconds: 5 }
  const store = async (db: Journal, id: string, pulseZone: unknown, workout?: StoredWorkout) => {
    const engine = recording(100.5)
    const more = { pulseZone, ...(workout && { workout }) }
    await db.append({ ...session(id), ...more }, engine.snapshot(), 'saved', 0, engine.samples)
    return db.load(id)
  }

  it.each<[string, unknown]>([
    ['too much time inside', { ...sound, inZoneSeconds: 999 }],
    ['swapped bounds', { ...sound, target: { min: 140, max: 120 } }],
    ['no bounds', { measuredSeconds: 5, inZoneSeconds: 5 }],
    ['no object', null],
  ])('does not lock up the measurements (%s)', async (_, pulseZone) => {
    const db = journal()
    const good = await store(db, 'good', sound, ridden())
    // Without the zone, the time in the targets of the plan would pass for the whole of it.
    const planned = await store(db, 'planned', pulseZone, ridden())
    const plain = await store(db, 'plain', pulseZone)
    const { damaged, readableCount, rescue } = await offer(db)
    expect(damaged.map((ride) => ride.damage)).toEqual(['pulse-zone', 'pulse-zone'])
    expect(readableCount).toBe(3)
    const copy = journal()
    await (await previewArchive(copy, (await rescue()).blob)).apply()
    expect(await copy.load('good')).toEqual(good)
    for (const { entry, samples } of [planned, plain]) {
      const { workout: _, pulseZone: __, ...rest } = entry as Entry & PulseSession
      const rescued = await copy.load(entry.id)
      expect(rescued).toStrictEqual({ entry: rest, samples })
      expect(rideTargets(rescued)).toEqual({ kind: 'none' })
      expect(await db.load(entry.id)).toStrictEqual({ entry, samples })
    }
  })

  it('stays an error without an offer if its format is unknown', async () => {
    const db = journal()
    await store(db, 'newer', { ...sound, inZoneSeconds: 999, zones: 5 }, ridden())
    const error = await exportArchive(db).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(DamagedRides)
  })

  it('makes a file invalid', async () => {
    const src = journal()
    await store(src, 'ride', sound, ridden())
    const file = await rewrite((await exportArchive(src)).blob, 'ride', (e) =>
      Object.assign(e, { pulseZone: { ...sound, inZoneSeconds: 999 } }),
    )
    await failed(previewArchive(journal(), file))
  })
})

it('rescues the only ride, also a demo with a workout that is no object', async () => {
  const db = journal()
  const engine = recording(20.5)
  const broken = { ...session('demo', { source: 'demo' }), workout: null as unknown as StoredWorkout }
  await db.append(broken, engine.snapshot(), 'saved', 0, engine.samples)
  const { damaged, readableCount, rescue } = await offer(db)
  expect(damaged).toEqual([expect.objectContaining({ source: 'demo', damage: 'workout' })])
  expect(readableCount).toBe(1)
  const { blob, count } = await rescue()
  expect(count).toBe(1)
  expect((await previewArchive(journal(), blob)).incoming).toEqual([
    expect.objectContaining({ source: 'demo', startedAt: broken.startedAt }),
  ])
})

/** Same journal, with the measurements of one ride cut short. */
async function cut(db: Journal, id: string) {
  const load = db.load.bind(db)
  vi.spyOn(db, 'load').mockImplementation(async (wanted) => {
    const activity = await load(wanted)
    return wanted === id ? { ...activity, samples: activity.samples.slice(1) } : activity
  })
}

it('leaves out a ride without usable measurements even if its workout is damaged too', async () => {
  const db = journal()
  await save(
    db,
    'plan',
    edited((w) => (w.heldWatts = -1)),
  )
  await save(
    db,
    'both',
    edited((w) => (w.heldWatts = -1)),
  )
  await save(db, 'good')
  await cut(db, 'both')
  const { damaged, readableCount, rescue } = await offer(db)
  expect(damaged.map((ride) => ride.damage).sort()).toEqual(['samples', 'workout'])
  expect(readableCount).toBe(2)
  const { blob, count } = await rescue()
  expect(count).toBe(2)
  const copy = journal()
  await (await previewArchive(copy, blob)).apply()
  expect((await copy.ids()).sort()).toEqual(['good', 'plan'])
})

it('asks again if a ride lost more or less than agreed', async () => {
  const db = journal()
  const { entry } = await save(
    db,
    'ride',
    edited((w) => (w.heldWatts = -1)),
  )
  await save(db, 'good', ridden())
  const { rescue } = await offer(db)
  await cut(db, 'ride')
  expect((await failed(rescue())).message).toMatch(/geändert/)
  vi.restoreAllMocks()
  // Another ride whose workout went bad in the meantime.
  const later = await save(
    db,
    'later',
    edited((w) => (w.clock = 1e6)),
  )
  expect((await failed(rescue())).message).toMatch(/geändert/)
  await db.remove('later', later.entry.revision)
  expect((await rescue()).count).toBe(2)
  await db.remove('ride', entry.revision)
  await save(db, 'ride', ridden())
  expect((await failed(rescue())).message).toMatch(/geändert/)
  expect((await exportArchive(db)).count).toBe(2)
})

it('never offers a copy without a newer workout, not even next to real damage', async () => {
  const db = journal()
  await save(
    db,
    'bad',
    edited((w) => (w.heldWatts = -1)),
  )
  const { rescue } = await offer(db)
  const newer = await save(db, 'newer', { version: 4, blocks: ['unknown'] })
  for (const work of [exportArchive(db), rescue()]) {
    const error = await failed(work)
    expect(error).not.toBeInstanceOf(DamagedRides)
    expect(error.message).toMatch(/neueren Version/)
  }
  expect(await db.load('newer')).toEqual(newer)
})

it('makes no offer for an unknown workout even if the measurements are damaged as well', async () => {
  const db = journal()
  await save(
    db,
    'ride',
    edited((w) => (w.version = '3-beta')),
  )
  await save(db, 'good')
  await cut(db, 'ride')
  const error = await failed(exportArchive(db))
  expect(error).not.toBeInstanceOf(DamagedRides)
  expect(error.message).toMatch(/neueren Version/)
})

it('keeps an unknown field apart from a workout that restores without it', () => {
  const workout = edited((w) => (w.sections[0].goal.ramp = 5))
  expect(restoreWorkout(workout, 100.5).ok).toBe(true)
  expect(isNewerWorkout(workout)).toBe(true)
})

it('takes values that only IndexedDB can hold for unknown', () => {
  const named = edited((w) => Object.assign(w.sections, { repeat: 3 }))
  for (const workout of [
    named,
    edited((w) => (w.clock = new Date(0))),
    edited((w) => (w.main = new Map())),
    edited((w) => (w.version = 3n)),
  ])
    expect(isNewerWorkout(workout)).toBe(true)
})

it('keeps a newer workout exactly if a resumed session leaves the field alone', async () => {
  const db = journal()
  const engine = recording(50.25)
  const workout = { version: 4, blocks: [{ watts: third }] } as unknown as StoredWorkout
  const open = await db.append(session('ride', { workout }), engine.snapshot(), 'open', 0)
  const stored = (await db.load('ride')).entry.workout
  expect(restoreWorkout(stored, 50.25)).toEqual({ ok: false, problem: 'version' })
  expect(isNewerWorkout(stored)).toBe(true)
  engine.advance(50.25, { powerW: 150 })
  await db.append(session('ride', { workout: stored }), engine.snapshot(50), 'saved', open.revision)
  expect((await db.load('ride')).entry.workout).toStrictEqual(workout)
})

it.each([
  [4, true],
  [3.1, true],
  [2.1, true],
  ['4', true],
  [3, false],
  ['3', false],
  [2, false],
  [1, false],
  ['', false],
  [null, false],
  [undefined, false],
  ['3-beta', true],
  ['3.0.1', true],
  ['2.0.1', true],
  ['v3', true],
  ['2', false],
  [' ', false],
  [NaN, false],
])('tells a newer workout from a damaged one (version %j)', (version, newer) => {
  expect(isNewerWorkout({ version })).toBe(newer)
})

it.each(damage)('takes no damage for a newer workout (%s)', (_, edit) => {
  expect(isNewerWorkout(edited(edit))).toBe(false)
})

it.each(foreign)('recognises a possibly newer workout (%s)', (_, edit) => {
  expect(isNewerWorkout(edited(edit))).toBe(true)
})

it('takes no workout of this version for a newer one', () => {
  for (const seconds of [0, 30, 100, 700]) expect(isNewerWorkout(ridden(seconds))).toBe(false)
})

it('takes no missing workout for a newer one', () => {
  for (const value of [undefined, null, 3, 'plan', []]) expect(isNewerWorkout(value)).toBe(false)
})

it.each(foreign.slice(0, -1))('offers no rescue for a possibly newer workout (%s)', async (_, edit) => {
  const db = journal()
  await save(db, 'good', ridden())
  await save(db, 'newer', edited(edit))
  expect(await failed(exportArchive(db))).not.toBeInstanceOf(DamagedRides)
})

it('accepts optional fields that are present but undefined', async () => {
  const db = journal()
  const workout = edited((w) => (w.sections[1].to = undefined)) as StoredWorkout
  await save(db, 'ride', workout)
  await db.append({ ...session('none'), workout: undefined }, recording(2).snapshot(), 'saved', 0)
  const copy = journal()
  await (await previewArchive(copy, (await exportArchive(db)).blob)).apply()
  expect((await copy.load('ride')).entry.workout).toEqual(workout)
  expect((await copy.load('none')).entry).not.toHaveProperty('workout')
})

it('fits one ride with pauses, bottle cues and workout at their limits into one line', async () => {
  const seconds = 24 * 3600
  const base = ridden()
  const [first] = base.requests
  const last = base.sections.at(-1)!
  const at = (i: number, n: number) => (i * seconds) / (n + third)
  const count = recordBounds.sections + 3
  const phase = { phase: last.phase, goal: last.goal, begunBy: 'change' as const }
  const workout: StoredWorkout = {
    version: 2,
    sections: Array.from({ length: count }, (_, i) => ({
      ...phase,
      from: at(i, count),
      ...(i < count - 1 && { to: at(i + 1, count) }),
    })),
    requests: Array.from({ length: recordBounds.requests }, (_, i) => ({
      ...first,
      reason: 'pulse-high' as const,
      phase: last.phase,
      seq: 10_000 + i,
      watts: 100 + i + third,
      previousWatts: 99 + i + third,
      activeSeconds: at(i, recordBounds.requests),
      measured: { powerW: 100 + third, heartRateBpm: 100 + third },
    })),
    clock: seconds - third,
    ceilingWatts: 100 + third,
    heldWatts: 100 + third,
  }
  expect(restoreWorkout(workout, seconds).ok).toBe(true)
  // The metadata alone, because a series of 24 hours would only make this slow.
  const state = recording(1).snapshot()
  const entry: Entry = {
    ...session('day', {
      workout,
      pauses: Array.from({ length: 10_000 }, (_, i) => ({ at: at(i, 10_000), duration: 1234 + third })),
      bottleMovesMs: Array.from(
        { length: Math.floor((seconds * 1000) / BOTTLE_GAP_MS) },
        (_, i) => i * BOTTLE_GAP_MS,
      ),
    }),
    status: 'saved',
    revision: 1,
    updatedAt: Date.UTC(2026, 0, 3),
    state: { ...state, frame: { ...state.frame, seconds }, samples: [] },
  }
  expect(JSON.stringify(entry).length).toBeGreaterThan(512 * 1024)
  async function* lines() {
    yield entry
  }
  const read = records(await compress(lines()))
  const copy = new ArchiveValidator().entry((await read.next()).value)
  validateWorkout(copy)
  expect(copy).toEqual(entry)
  expect((await read.next()).done).toBe(true)
})
