import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { RideEngine, type Reading } from '../ride'
import { Journal, type Activity, type Entry } from '../storage/journal'
import { pulseHistory } from './pulseHistory'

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
const suggest = (...rides: Activity[]) => pulseHistory(log(...rides), zone)

describe('a suggestion from own rides', () => {
  it('begins below a steady quarter of an hour and ends at its level', async () => {
    expect(await suggest(ride([[15, example]]))).toEqual({ startW: 85, limitW: 105, rides: 1 })
    const narrow = { min: 135, max: 145 }
    expect(await pulseHistory(log(ride([[15, example]])), narrow)).toMatchObject({ limitW: 105 })
  })

  it('lowers a proposal by one step after short excursions close to the top of the band', async () => {
    // Just over a fifth of the settled interval slightly above the goal, then in range again.
    const series =
      (n: number, above: number, end = false): Second =>
      (s) => ({
        powerW: s < 540 ? 110 : 105,
        heartRateBpm: (s >= 260 && s < 260 + n) || (end && s >= 1020) ? above : 144,
      })
    expect(await suggest(ride([[18, series(212, 154)]]))).toEqual({ startW: 80, limitW: 100, rides: 1 })
    expect(await suggest(ride([[18, series(212, 160)]]))).toBeUndefined()
    expect(await suggest(ride([[18, series(212, 153, true)]]))).toBeUndefined()
    expect(await suggest(ride([[18, series(350, 152)]]))).toBeUndefined()
  })

  it('reads a ride back from the real journal', async () => {
    const journal = new Journal('pulse-history-' + crypto.randomUUID())
    const { entry, samples } = ride([[15, example]])
    await journal.append(entry, { ...entry.state, samples }, 'open', 0)
    expect(await pulseHistory(journal, zone)).toBeUndefined()
    await journal.append(entry, entry.state, 'saved', 1, samples)
    expect(await pulseHistory(journal, zone)).toEqual({ startW: 85, limitW: 105, rides: 1 })
  })

  it('never derives one zone from another', async () => {
    const journal = log(ride([[20, steady(110, 140)]]))
    expect(await pulseHistory(journal, { min: 150, max: 165 })).toBeUndefined()
    expect(await pulseHistory(journal, { min: 110, max: 125 })).toBeUndefined()
  })

  it('takes a typical level rather than the highest, and starts below all of them', async () => {
    const rides = [150, 100, 120].map((watts) => ride([[15, steady(watts, 140)]]))
    expect(await suggest(...rides)).toEqual({ startW: 80, limitW: 120, rides: 3 })
    expect(await suggest(...rides.slice(0, 2))).toEqual({ startW: 80, limitW: 100, rides: 2 })
    const both = ride([
      [12, steady(100, 132)],
      [12, steady(140, 145)],
    ])
    expect(await suggest(both)).toEqual({ startW: 80, limitW: 100, rides: 1 })
  })

  it('stays within 200 W and above the least the pulse control can hold', async () => {
    expect(await suggest(ride([[15, steady(290, 140)]]))).toEqual({ startW: 160, limitW: 200, rides: 1 })
    expect(await suggest(ride([[15, steady(28, 140)]]))).toBeUndefined()
  })
})

describe('what does not count', () => {
  it('ignores demos, open rides, short rides and rides without a pulse', async () => {
    const journal = log(
      ride([[15, example]], { source: 'demo' }),
      ride([[15, example]], { status: 'open' }),
      ride([[9, example]]),
    )
    expect(await pulseHistory(journal, zone)).toBeUndefined()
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
    expect(await suggest(ride([[15, spikes]]))).toEqual({ startW: 85, limitW: 110, rides: 1 })
    const drops: Second = (s) => ({ powerW: s % 60 < 5 ? 0 : 120, heartRateBpm: 140 })
    expect(await suggest(ride([[15, drops]]))).toMatchObject({ limitW: 110 })
  })

  it.each([10, 15, 30, 60, 240, 480])('ignores intervals of %i seconds', async (length) => {
    const intervals: Second = (s) => ({
      powerW: Math.floor((s + 7) / length) % 2 ? 190 : 90,
      heartRateBpm: 140,
    })
    expect(await suggest(ride([[40, intervals]]))).toBeUndefined()
  })

  it('ignores a ramp and a pulse that has not settled or leaves the zone', async () => {
    const ramp: Second = (s) => ({ powerW: 60 + s / 12, heartRateBpm: 140 })
    expect(await suggest(ride([[20, ramp]]))).toBeUndefined()
    // In the zone only while the pulse is still catching up with the power.
    const late: Second = (s) => ({ powerW: 180, heartRateBpm: Math.min(172, 130 + s / 8) })
    expect(await suggest(ride([[12, late]]))).toBeUndefined()
    const drift: Second = (s) => ({ powerW: 130, heartRateBpm: 135 + s / 60 })
    expect(await suggest(ride([[30, drift]]))).toBeUndefined()
  })

  it('refuses an unusable zone without reading anything', async () => {
    const journal = log(ride([[15, example]]))
    for (const target of [
      { min: 150, max: 130 },
      { min: NaN, max: 150 },
    ])
      expect(await pulseHistory(journal, target)).toBeUndefined()
    expect(journal.list).not.toHaveBeenCalled()
  })
})

describe('reading the journal', () => {
  it('reads few rides, one at a time and the newest first', async () => {
    const many = Array.from({ length: 12 }, () => ride([[15, example]]))
    const useful = log(...many)
    expect(await pulseHistory(useful, zone)).toMatchObject({ rides: 3 })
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
    expect(await pulseHistory(useless, { min: 60, max: 80 })).toBeUndefined()
    expect(useless.load).toHaveBeenCalledTimes(8)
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
    expect(await pulseHistory(journal, zone)).toEqual({ startW: 85, limitW: 105, rides: 1 })
  })

  it('stops with the reason of the signal, even if the read then fails', async () => {
    const reason = new Error('another rider')
    const before = log(ride([[15, example]]))
    await expect(pulseHistory(before, zone, AbortSignal.abort(reason))).rejects.toBe(reason)
    expect(before.list).not.toHaveBeenCalled()

    const listing = new AbortController()
    const listed = log(ride([[15, example]]))
    const rides = await listed.list()
    listed.list.mockImplementation(async () => {
      listing.abort(reason)
      return rides
    })
    await expect(pulseHistory(listed, zone, listing.signal)).rejects.toBe(reason)
    expect(listed.load).not.toHaveBeenCalled()

    const loading = new AbortController()
    const loaded = log(ride([[15, example]]), ride([[15, example]]))
    loaded.load.mockImplementation(async () => {
      loading.abort(reason)
      throw new Error('closed')
    })
    await expect(pulseHistory(loaded, zone, loading.signal)).rejects.toBe(reason)
    expect(loaded.load).toHaveBeenCalledTimes(1)
  })
})
