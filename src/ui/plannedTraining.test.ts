import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Journal } from '../storage/journal'
import { defaults } from '../training/profile'
import { personalBands } from '../training/pulseBands'
import { Workout } from '../training/session'
import {
  applyHistory,
  chooseDuration,
  createSetup,
  editSetup,
  parseSetup,
  selectBand,
  type PlanSetup,
} from './planSetup'

const profile = {
  ...defaults,
  pulseTarget: { min: 120, max: 135 },
  pulseBands: { 1: { min: 100, max: 119 }, 4: { min: 155, max: 170 } },
}
const bands = personalBands(profile)
const higher = { min: 130, max: 145 }
const forecast = (watts: number) => ({
  watts,
  limitW: watts + 10,
  cooldownW: watts / 2 - ((watts / 2) % 5),
  rides: 2,
  latest: 0,
  rough: false,
})
const next = () => new Workout(undefined, profile, () => 0)
const pulse = () => createSetup('pulse', bands)
const zone4 = () => applyHistory(selectBand(pulse(), 4, bands[4]!), forecast(190))
function accept(ride: Workout, setup: PlanSetup) {
  const result = parseSetup(setup)
  if (!result.ok) throw Error(result.message)
  expect(ride.plan(result.plan, result.limit, setup, setup.forecast)).toBe(true)
}
const reopen = (ride: Workout) =>
  createSetup(
    'pulse',
    personalBands(ride.profile),
    ride.plannedWorkout,
    ride.plannedLimit,
    ride.plannedChoice,
    ride.plannedForecast,
  )
const memory = new Map<string, string>()
const kept = new Map<string, string>()
const storage = (map: Map<string, string>) => ({
  getItem: (key: string) => map.get(key) ?? null,
  setItem: (key: string, value: string) => map.set(key, value),
  removeItem: (key: string) => map.delete(key),
})
beforeEach(() => {
  memory.clear()
  kept.clear()
  vi.stubGlobal('window', {
    sessionStorage: storage(memory),
    localStorage: storage(kept),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it('follows an explicitly chosen zone before a ride, but not a typed range with the same numbers', () => {
  const ride = next()
  accept(ride, pulse())
  const original = ride.plannedWorkout
  ride.updateProfile({ pulseTarget: higher })
  expect(ride.plannedWorkout?.main.goal).toMatchObject(higher)
  expect(ride.plannedWorkout).not.toBe(original)
  expect(reopen(ride).band).toBe(2)
  ride.updateProfile({ pulseTarget: profile.pulseTarget })
  accept(ride, editSetup(pulse(), 'max', '135'))
  expect(reopen(ride).band).toBeUndefined()
  ride.updateProfile({ pulseTarget: higher })
  expect(ride.plannedWorkout?.main.goal).toMatchObject(profile.pulseTarget)
  expect(next().plannedWorkout?.main.goal).toMatchObject(profile.pulseTarget)
})

it.each([undefined, { min: 135, max: 137 }, { min: 20, max: 40 }])(
  'detaches an unavailable zone %s from the accepted range',
  (pulseTarget) => {
    const ride = next()
    accept(ride, pulse())
    ride.updateProfile({ pulseTarget })
    expect(ride.plannedWorkout?.main.goal).toMatchObject(profile.pulseTarget)
    expect(reopen(ride).band).toBeUndefined()
    ride.updateProfile({ pulseTarget: higher })
    expect(ride.plannedWorkout?.main.goal).toMatchObject(profile.pulseTarget)
  },
)

it('does not transfer a historical Zone 4 estimate to Zone 1, even after accepting and reloading', () => {
  accept(next(), zone4())
  const old = reopen(next())
  expect(old).toMatchObject({ band: 4, limit: '200', draft: { start: '190', warmupW: '190' } })
  expect(applyHistory(old, forecast(205))).toEqual(old)
  const easy = selectBand(old, 1, bands[1]!)
  expect(easy).toMatchObject({ limit: '110', draft: { start: '75', warmupW: '75' } })
  expect(applyHistory(easy, forecast(75))).toMatchObject({
    limit: '85',
    draft: { start: '75' },
  })
  expect(editSetup(old, 'max', '145')).toMatchObject({
    limit: '110',
    draft: { start: '75', warmupW: '75' },
  })
})

it('clears incomplete pulse caps and keeps them empty across a reload', () => {
  const ride = next()
  accept(ride, pulse())
  const plan = ride.plannedWorkout!
  ride.setPlannedLimit(plan, 24)
  expect(ride.plannedLimit).toBeUndefined()
  expect(reopen(next()).limit).toBe('')
  expect(ride.plan(plan, 24)).toBe(false)
  ride.setPlannedLimit(plan, 25)
  expect(next().plannedLimit).toBe(25)
})

it('does not turn a low cap from an older app into a higher automatic suggestion', () => {
  const ride = next()
  accept(ride, pulse())
  const key = 'strom.next-workout.1'
  memory.set(key, JSON.stringify({ ...JSON.parse(memory.get(key)!), limit: 20 }))
  const loaded = next()
  expect(loaded.plannedWorkout?.main.goal.kind).toBe('pulse')
  expect(loaded.plannedLimit).toBeUndefined()
  expect(reopen(loaded).limit).toBe('')
})

it('retains a lowered limit when the saved bounds are edited before departure', () => {
  const ride = next()
  accept(ride, pulse())
  ride.setPlannedLimit(ride.plannedWorkout!, 85)
  ride.updateProfile({ pulseTarget: higher })
  expect(ride.plannedLimit).toBe(85)
  expect(ride.plannedWorkout?.main.goal).toMatchObject(higher)
  const copy = new Workout(undefined, ride.profile, () => 0)
  expect(reopen(copy)).toMatchObject({ band: 2, limit: '85' })
  expect(copy.plannedWorkout?.main.goal).toMatchObject(higher)
})

it('retains the individually chosen fields when the zone changes', () => {
  accept(next(), editSetup(editSetup(zone4(), 'warmupW', '48'), 'limit', '90'))
  const easy = selectBand(reopen(next()), 1, bands[1]!)
  expect(easy).toMatchObject({ limit: '90', draft: { start: '75', warmupW: '48' } })
  expect(applyHistory(easy, forecast(190))).toMatchObject({
    limit: '90',
    draft: { start: '90', warmupW: '48' },
  })
  accept(next(), editSetup(zone4(), 'start', '85'))
  expect(selectBand(reopen(next()), 1, bands[1]!).draft).toMatchObject({ start: '85', warmupW: '85' })
})

it('holds the cap through a reload with no permission or recording and forgets the plan on explicit free ride', () => {
  const original = next()
  accept(original, pulse())
  const plan = original.plannedWorkout!
  original.setPlannedLimit(plan, 90)
  const restored = next()
  expect(restored.plannedWorkout).toEqual(plan)
  expect(restored.plannedLimit).toBe(90)
  expect(restored.session).toBeNull()
  expect(restored.drive.programmed).toBe(false)
  expect(restored.devices.trainer).toBeNull()
  expect(restored.plan()).toBe(true)
  restored.setPlannedLimit(plan, 205)
  expect(next().plannedWorkout).toBeUndefined()
  expect(memory.size).toBe(0)
})

it('never brings back a higher cap after an unfinished edit or stale dialog', () => {
  const ride = next()
  accept(ride, pulse())
  const stale = ride.plannedWorkout!
  accept(ride, editSetup(pulse(), 'limit', '90'))
  ride.setPlannedLimit(stale, 200)
  expect(next().plannedLimit).toBe(90)
  ride.setPlannedLimit(ride.plannedWorkout!, undefined)
  const copy = next()
  expect(copy.plannedWorkout).toEqual(ride.plannedWorkout)
  expect(copy.plannedLimit).toBeUndefined()
  expect(parseSetup(reopen(copy))).toMatchObject({ ok: false, field: 'limit' })
})

it('rejects broken tab data and can still use the in-memory proposal if saving is blocked', () => {
  accept(next(), createSetup('power', bands))
  expect(next().plannedWorkout?.main.goal).toMatchObject({ kind: 'power', watts: 100 })
  const [key, raw] = Array.from(memory.entries())[0]
  for (const stored of [
    '{',
    'null',
    '{}',
    raw.replace('"watts":100', '"watts":9999'),
    raw.replace('"limit":120', '"limit":999'),
  ]) {
    memory.set(key, stored)
    expect(next().plannedWorkout).toBeUndefined()
  }
  vi.stubGlobal('window', {
    get sessionStorage() {
      throw Error('disabled')
    },
  })
  const ride = next()
  accept(ride, pulse())
  expect(ride.plannedLimit).toBe(110)
})

describe('riding the same training again', () => {
  const at = Date.UTC(2026, 5, 1)
  /** Twenty minutes at one level, as the journal returns them. */
  function journal(rides: [watts: number, bpm: number][]) {
    const activities = rides.map(([powerW, heartRateBpm], i) => ({
      entry: {
        id: 'r' + i,
        status: 'saved',
        source: 'trainer',
        startedAt: at,
        pauses: [],
        state: { frame: { seconds: 1200 } },
      },
      samples: Array.from({ length: 1200 }, (_, s) => ({ seconds: s + 1, powerW, heartRateBpm })),
    }))
    return {
      list: async () => activities.map((a) => a.entry),
      load: async (id: string) => activities.find((a) => a.entry.id === id)!,
    } as unknown as Journal
  }
  const app = (rides: [number, number][] = []) => new Workout(journal(rides), profile, () => 0)
  const refresh = (ride: Workout) => ride.refreshForecast(new AbortController().signal)
  /** Rides for a moment. The training itself is what counts here. */
  async function departed(setup: PlanSetup, rides: [number, number][] = []) {
    const ride = app(rides)
    accept(ride, setup)
    ride.devices.trainer = { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
    ride.start('trainer')
    ride.receive('trainer', { powerW: 90 })
    expect(ride.phase).toBe('riding')
    await ride.discard()
    memory.clear()
    return ride
  }

  beforeEach(() => void vi.useFakeTimers({ now: at, toFake: ['Date'] }))
  afterEach(() => void vi.useRealTimers())

  it('is ready in a new session with the same zone and times, but without permission', async () => {
    await departed(chooseDuration(pulse(), 45))
    const ride = app()
    expect(ride.plannedChoice?.band).toBe(2)
    expect(ride.plannedWorkout?.main.seconds).toBe(35 * 60)
    expect(ride.drive.programmed).toBe(false)
  })

  it('takes its watts from the rides since, and falls back once they are too old', async () => {
    const ride = await departed(pulse())
    expect(ride.plannedLimit).toBe(110)
    // 120 W at 122 bpm, a little below the middle of 120 to 135.
    const later = app([[120, 122]])
    await refresh(later)
    expect(later.plannedForecast).toMatchObject({ watts: 125, rides: 1, rough: false })
    expect(later.plannedLimit).toBe(145)
    expect(later.plannedWorkout).toMatchObject({
      warmup: { goal: { watts: 125 } },
      main: { goal: { startWatts: 125 } },
      cooldown: { goal: { watts: 65 } },
    })
    const same = later.plannedWorkout
    await refresh(later)
    expect(later.plannedWorkout).toBe(same)

    vi.setSystemTime(at + 91 * 86_400_000)
    await refresh(later)
    expect(later.plannedForecast).toBeUndefined()
    expect(later.plannedLimit).toBe(110)
    expect(later.plannedWorkout?.main.goal).toMatchObject({ startWatts: 75 })
  })

  it('never moves watts the rider accepted for this ride or typed before', async () => {
    const accepted = app([[120, 122]])
    accept(accepted, pulse())
    await refresh(accepted)
    expect(accepted.plannedLimit).toBe(110)

    await departed(editSetup(pulse(), 'limit', '90'))
    const typed = app([[120, 122]])
    await refresh(typed)
    expect(typed.plannedLimit).toBe(90)
    expect(typed.plannedForecast).toMatchObject({ watts: 125 })
    expect(typed.plannedWorkout?.main.goal).toMatchObject({ startWatts: 90 })

    await departed(editSetup(pulse(), 'start', '80'))
    const own = app([[120, 122]])
    await refresh(own)
    expect(own.plannedForecast).toBeUndefined()
    expect(own.plannedWorkout?.main.goal).toMatchObject({ startWatts: 80 })
  })

  it('keeps the accepted watts if the start is cancelled before the first pedal stroke', async () => {
    const ride = app([[120, 122]])
    accept(ride, pulse())
    ride.devices.trainer = { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
    ride.start('trainer')
    expect(ride.phase).toBe('waiting')
    ride.pause()
    expect(ride.session).toBeNull()
    await refresh(ride)
    expect(ride.repeatsTraining).toBe(false)
    expect(ride.plannedLimit).toBe(110)
    expect(app().lastTraining).toBeUndefined()
  })

  it('leaves a demo free, unless the training was planned for it', async () => {
    await departed(pulse())
    const free = app()
    free.start('demo')
    expect(free.drive.programmed).toBe(false)
    const planned = app()
    accept(planned, pulse())
    planned.start('demo')
    expect(planned.drive.programmed).toBe(true)
  })

  it('lowers the cooldown along with a changed zone', () => {
    const ride = next()
    accept(ride, applyHistory(pulse(), forecast(190)))
    ride.updateProfile({ pulseTarget: higher })
    expect(ride.plannedWorkout).toMatchObject({
      main: { goal: { startWatts: 75 } },
      cooldown: { goal: { watts: 40 } },
    })
  })

  it('changes nothing once the start screen has cancelled the search', async () => {
    await departed(pulse())
    const ride = app([[120, 122]])
    const search = new AbortController()
    const pending = ride.refreshForecast(search.signal)
    search.abort()
    await pending
    expect(ride.plannedLimit).toBe(110)
  })

  it('stays removed after a free ride was chosen, but still fills the form', async () => {
    const ride = await departed(chooseDuration(pulse(), 60))
    ride.plan()
    const next = app()
    expect(next.plannedWorkout).toBeUndefined()
    expect(next.lastTraining?.plan.main.seconds).toBe(50 * 60)
  })

  it('follows the zones of today, not those of the last ride', async () => {
    await departed(pulse())
    const moved = new Workout(journal([]), { ...profile, pulseTarget: higher }, () => 0)
    expect(moved.plannedWorkout?.main.goal).toMatchObject(higher)
    expect(moved.lastTraining?.plan.main.goal).toMatchObject(higher)
  })

  it.each(['{', 'null', '{"plan":{}}'])('ignores broken data %s', (raw) => {
    kept.set('strom.last-training.1', raw)
    expect(app().plannedWorkout).toBeUndefined()
    expect(app().lastTraining).toBeUndefined()
  })
})
