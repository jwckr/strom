import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { RideEngine, type Reading } from '../ride'
import { Journal, type Activity, type Entry } from '../storage/journal'
import { guidedPacing } from '../workout'
import { rig } from '../workout/testing'
import { pulseHistory, validForecast } from './pulseHistory'

// Entirely synthetic. One reading per active second.
type Second = (second: number) => Reading
const zone = { min: 130, max: 150 }
const steady =
  (powerW: number, heartRateBpm?: number): Second =>
  () => ({ powerW, heartRateBpm })
/** 105 to 110 W while the pulse climbs from 132 to 147 bpm within a quarter of an hour. */
const example: Second = (s) => ({ powerW: 105 + (s % 6), heartRateBpm: 132 + Math.floor(s / 60) })

let serial = 0
function ride(parts: [minutes: number, second: Second][], change: Partial<Entry> = {}): Activity {
  const engine = new RideEngine({ weightKg: 75, bikeKg: 9, ftp: 200 }, () => 0)
  for (const [minutes, second] of parts)
    for (let s = 0; s < minutes * 60; s++) engine.advance(1, second(s))
  return {
    entry: {
      id: 'ride-' + ++serial,
      source: 'trainer',
      status: 'saved',
      revision: 1,
      startedAt: Date.UTC(2026, 0, 10),
      updatedAt: Date.UTC(2026, 0, 10, 2),
      route: 'city',
      startM: 0,
      pauses: [],
      calibrated: false,
      targetMinutes: 0,
      state: engine.snapshot(engine.samples.length),
      ...change,
    },
    samples: engine.samples,
  }
}

/** Newest ride first, as in the journal. */
function log(...rides: Activity[]) {
  return {
    list: vi.fn(async () => rides.map((r) => r.entry)),
    load: vi.fn(async (id: string) => rides.find((r) => r.entry.id === id)!),
  }
}
/** The day of the synthetic rides. */
const today = Date.UTC(2026, 0, 11)
const look = (journal: Parameters<typeof pulseHistory>[0], target = zone, signal?: AbortSignal) =>
  pulseHistory(journal, target, signal, today)
const suggest = (...rides: Activity[]) => look(log(...rides))

const at = (watts: number) => ({
  watts,
  limitW: Math.round((watts + Math.max(10, watts * 0.15)) / 5) * 5,
})

describe('a forecast from own rides', () => {
  it('takes what was ridden in the middle of the zone and leaves room above', async () => {
    expect(await suggest(ride([[15, steady(110, 140)]]))).toEqual({
      ...at(110),
      cooldownW: 55,
      rides: 1,
      latest: Date.UTC(2026, 0, 10),
      rough: false,
    })
  })

  it('moves up a little for a low pulse and further down for a high one', async () => {
    expect(await suggest(ride([[15, steady(110, 125)]]))).toMatchObject(at(125))
    expect(await suggest(ride([[15, steady(110, 150)]]))).toMatchObject(at(90))
    // A pulse that keeps climbing counts with its later part.
    expect(await suggest(ride([[15, example]]))).toMatchObject(at(95))
  })

  it('questions a limit that was too low, and names the result rough', async () => {
    // 40 bpm are missing, but the strap may be wrong. So one ride adds 25 W at most.
    const low = ride([[15, steady(110, 100)]])
    const rough = { limitW: 145, rides: 1, rough: true }
    expect(await suggest(low)).toMatchObject({ ...rough, watts: 135 })
    // Never beyond watts that were clearly too much on another ride.
    const hard = ride([[15, steady(120, 170)]])
    expect(await suggest(low, hard)).toMatchObject({ ...rough, watts: 120, limitW: 130 })
    // Any ride near the zone is better evidence, even an older one.
    expect(await suggest(low, ride([[15, steady(180, 140)]]))).toMatchObject({
      ...at(180),
      rides: 1,
      rough: false,
    })
  })

  it('lets rides in the zone decide, and newer ones just below it only raise the result', async () => {
    const inside = ride([[15, steady(150, 140)]])
    const above = ride([[15, steady(150, 157)]])
    const under = ride([[15, steady(150, 125)]])
    expect(await suggest(above, inside)).toMatchObject({ ...at(150), rides: 1 })
    expect(await suggest(under, inside)).toMatchObject({ ...at(165), rides: 1 })
    expect(await suggest(inside, under)).toMatchObject({ ...at(150), rides: 1 })
    const weak = ride([[15, steady(100, 125)]])
    expect(await suggest(weak, inside)).toMatchObject({ ...at(150), rides: 1 })
    // Without any ride inside, both sides count.
    expect(await suggest(above, under, under)).toMatchObject({ ...at(165), rides: 3 })
  })

  it('judges a long ride before the pulse drifts away', async () => {
    const drift: Second = (s) => ({ powerW: 130, heartRateBpm: 140 + Math.max(0, s - 1200) / 120 })
    expect(await suggest(ride([[90, drift]]))).toMatchObject(at(130))
  })

  it('reads a ride back from the real journal', async () => {
    const journal = new Journal('pulse-history-' + crypto.randomUUID())
    const { entry, samples } = ride([[15, example]])
    await journal.append(entry, { ...entry.state, samples }, 'open', 0)
    expect(await look(journal, zone)).toBeUndefined()
    await journal.append(entry, entry.state, 'saved', 1, samples)
    expect(await look(journal, zone)).toMatchObject({ ...at(95), rides: 1 })
  })

  it('never takes the watts of a much harder ride for an easy zone', async () => {
    const journal = log(ride([[20, steady(110, 140)]]))
    expect(await look(journal, { min: 100, max: 125 })).toBeUndefined()
  })

  it('takes a typical level rather than the highest', async () => {
    const rides = [150, 100, 120].map((watts) => ride([[15, steady(watts, 140)]]))
    expect(await suggest(...rides)).toMatchObject({ ...at(120), rides: 3 })
    expect(await suggest(...rides.slice(0, 2))).toMatchObject({ ...at(100), rides: 2 })
    const both = ride([
      [12, steady(100, 140)],
      [12, steady(140, 140)],
    ])
    expect(await suggest(both)).toMatchObject({ ...at(100), rides: 1 })
  })

  it('stays within the first target of a trainer and above the least the pulse control can hold', async () => {
    expect(await suggest(ride([[15, steady(290, 140)]]))).toMatchObject(at(290))
    expect(await suggest(ride([[15, steady(450, 140)]]))).toMatchObject({ watts: 390, limitW: 400 })
    expect(await suggest(ride([[15, steady(20, 140)]]))).toMatchObject({ watts: 25, limitW: 35 })
    expect(await suggest(ride([[15, steady(0, 140)]]))).toBeUndefined()
  })
})

/** Rides under the real pulse control, each with the forecast of the ones before. The rider is a
 * simple synthetic model, so this shows that the two fit together and nothing about real people. */
describe('ride after ride with the pulse control', () => {
  type Body = { rest: number; perWatt: number; seconds: number; drift: number }
  function guided(body: Body, startWatts: number, limitW: number, day: number) {
    const course = rig({
      warmup: { goal: { kind: 'power', watts: startWatts }, seconds: 300 },
      main: { goal: { kind: 'pulse', ...zone, startWatts, pacing: guidedPacing }, seconds: 1800 },
    })
    let bpm = body.rest + 10
    course.set({ heartRateBpm: bpm })
    const device = { minWatts: 5, maxWatts: 600, stepWatts: 5 }
    const program = { restart: true, easyMaxBpm: zone.min - 1 }
    expect(course.engage({ acceptedMaxWatts: limitW, device, program })).toBeUndefined()
    const activity = ride([
      [
        35,
        (s) => {
          const powerW = course.watts! + ((s * 7) % 5) - 2
          const settled = body.rest + day + body.perWatt * powerW + (body.drift * s) / 600
          bpm += (settled - bpm) / body.seconds
          course.set({ powerW, heartRateBpm: Math.round(bpm) })
          course.ride(1, 1)
          return { powerW, heartRateBpm: Math.round(bpm) }
        },
      ],
    ])
    const main = activity.samples.slice(300)
    return {
      activity,
      watts: main.reduce((sum, s) => sum + s.powerW, 0) / main.length,
      above: main.filter((s) => s.heartRateBpm! > zone.max).length / main.length,
    }
  }

  it.each([
    ['an average rider', { rest: 70, perWatt: 0.55, seconds: 70, drift: 1.5 }],
    ['a light rider', { rest: 75, perWatt: 0.85, seconds: 90, drift: 2 }],
    ['a strong rider far above the first limit', { rest: 55, perWatt: 0.36, seconds: 50, drift: 1 }],
  ])('settles for %s and predicts the ride', async (_, body) => {
    const rides: Activity[] = []
    const days = [0, 3, -3, 2, -2, 3, 0, -3]
    for (const [i, day] of days.entries()) {
      const forecast = await suggest(...rides)
      const next = guided(body, forecast?.watts ?? 75, forecast?.limitW ?? 110, day)
      rides.unshift(next.activity)
      expect(next.above).toBeLessThan(0.05)
      if (i < 5) continue
      expect(forecast!.rough).toBe(false)
      expect(Math.abs(next.watts - forecast!.watts)).toBeLessThanOrEqual(12)
    }
  })
})

describe('what does not count', () => {
  it('forgets rides from before a long break', async () => {
    const old = ride([[15, example]], { startedAt: today - 91 * 86_400_000 })
    const journal = log(old)
    expect(await look(journal)).toBeUndefined()
    expect(journal.load).not.toHaveBeenCalled()
  })

  it('ignores demos, open rides, short rides and rides without a pulse', async () => {
    const journal = log(
      ride([[15, example]], { source: 'demo' }),
      ride([[15, example]], { status: 'open' }),
      ride([[9, example]]),
    )
    expect(await look(journal, zone)).toBeUndefined()
    expect(journal.load).not.toHaveBeenCalled()
    expect(await suggest(ride([[15, steady(110)]]))).toBeUndefined()
  })

  it('never joins readings across a pause, a missing pulse or missing seconds', async () => {
    const parts: [number, Second][] = [[18, steady(110, 140)]]
    expect(await suggest(ride(parts))).toBeDefined()
    for (const at of [540, 540.4])
      expect(await suggest(ride(parts, { pauses: [{ at, duration: 60 }] }))).toBeUndefined()
    const lost: Second = (s) => ({ powerW: 110, heartRateBpm: s === 540 ? undefined : 140 })
    expect(await suggest(ride([[18, lost]]))).toBeUndefined()
    const whole = ride(parts)
    const gap = { ...whole, samples: whole.samples.filter((s) => s.seconds !== 540) }
    expect(await suggest(gap)).toBeUndefined()
  })

  it('is not moved by single outliers', async () => {
    const spikes: Second = (s) => ({
      powerW: s % 60 === 30 ? 900 : 110,
      heartRateBpm: s % 60 === 40 ? 230 : 140,
    })
    expect(await suggest(ride([[15, spikes]]))).toMatchObject(at(110))
    const drops: Second = (s) => ({ powerW: s % 60 < 5 ? 0 : 120, heartRateBpm: 140 })
    expect(await suggest(ride([[15, drops]]))).toMatchObject(at(110))
  })

  it.each([10, 15, 30, 60, 240, 480])('ignores intervals of %i seconds', async (length) => {
    const intervals: Second = (s) => ({
      powerW: Math.floor((s + 7) / length) % 2 ? 190 : 90,
      heartRateBpm: 140,
    })
    expect(await suggest(ride([[40, intervals]]))).toBeUndefined()
  })

  it('ignores a ramp and a pulse that has not settled or runs far above the zone', async () => {
    const ramp: Second = (s) => ({ powerW: 60 + s / 12, heartRateBpm: 140 })
    expect(await suggest(ride([[20, ramp]]))).toBeUndefined()
    // In the zone only while the pulse is still catching up with the power.
    const late: Second = (s) => ({ powerW: 180, heartRateBpm: Math.min(172, 130 + s / 8) })
    expect(await suggest(ride([[12, late]]))).toBeUndefined()
    const drift: Second = (s) => ({ powerW: 130, heartRateBpm: 142 + s / 60 })
    expect(await suggest(ride([[30, drift]]))).toBeUndefined()
  })

  it('refuses an unusable zone without reading anything', async () => {
    const journal = log(ride([[15, example]]))
    for (const target of [
      { min: 150, max: 130 },
      { min: NaN, max: 150 },
    ])
      expect(await look(journal, target)).toBeUndefined()
    expect(journal.list).not.toHaveBeenCalled()
  })
})

describe('reading the journal', () => {
  it('reads few rides, one at a time and the newest first', async () => {
    const many = Array.from({ length: 30 }, () => ride([[15, example]]))
    const useful = log(...many)
    expect(await look(useful, zone)).toMatchObject({ rides: 3 })
    expect(useful.load.mock.calls.flat()).toEqual(many.slice(0, 3).map((r) => r.entry.id))

    const useless = log(...many)
    let reading = 0
    const read = useless.load.getMockImplementation()!
    useless.load.mockImplementation(async (id) => {
      expect(++reading).toBe(1)
      await Promise.resolve()
      reading--
      return read(id)
    })
    expect(await look(useless, { min: 60, max: 80 })).toBeUndefined()
    expect(useless.load).toHaveBeenCalledTimes(25)
  })

  it('reads a ride once for every zone, and again only after it changed', async () => {
    const one = ride([[15, steady(110, 140)]])
    const journal = log(one)
    await look(journal)
    expect(await look(journal, { min: 140, max: 160 })).toMatchObject({ watts: 120 })
    expect(journal.load).toHaveBeenCalledTimes(1)
    one.entry = { ...one.entry, revision: 2 }
    await look(journal)
    expect(journal.load).toHaveBeenCalledTimes(2)
  })

  it('goes on after damaged rides', async () => {
    const good = ride([[15, example]])
    const broken = ride([[15, example]])
    const noPauses = ride([[15, example]], { pauses: undefined })
    const noState = ride([[15, example]], { state: undefined })
    const journal = log(broken, noPauses, noState, good)
    const read = journal.load.getMockImplementation()!
    journal.load.mockImplementation(async (id) => {
      if (id === broken.entry.id) throw new Error('damaged')
      return read(id)
    })
    expect(await look(journal, zone)).toMatchObject({ ...at(95), rides: 1 })
  })

  it('stops with the reason of the signal, even if the read then fails', async () => {
    const reason = new Error('another rider')
    const before = log(ride([[15, example]]))
    await expect(look(before, zone, AbortSignal.abort(reason))).rejects.toBe(reason)
    expect(before.list).not.toHaveBeenCalled()

    const listing = new AbortController()
    const listed = log(ride([[15, example]]))
    const rides = await listed.list()
    listed.list.mockImplementation(async () => {
      listing.abort(reason)
      return rides
    })
    await expect(look(listed, zone, listing.signal)).rejects.toBe(reason)
    expect(listed.load).not.toHaveBeenCalled()

    const loading = new AbortController()
    const loaded = log(ride([[15, example]]), ride([[15, example]]))
    loaded.load.mockImplementation(async () => {
      loading.abort(reason)
      throw new Error('closed')
    })
    await expect(look(loaded, zone, loading.signal)).rejects.toBe(reason)
    expect(loaded.load).toHaveBeenCalledTimes(1)
  })
})

it('reads back only a complete stored forecast', () => {
  const kept = { watts: 110, limitW: 120, cooldownW: 55, rides: 2, latest: today, rough: false }
  expect(validForecast(JSON.parse(JSON.stringify(kept)))).toEqual(kept)
  for (const wrong of [
    { watts: 130 },
    { watts: '110' },
    { limitW: 900 },
    { rides: 0 },
    { latest: null },
  ])
    expect(validForecast({ ...kept, ...wrong } as typeof kept)).toBeUndefined()
})
