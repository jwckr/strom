import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaults } from '../training/profile'
import { personalBands } from '../training/pulseBands'
import { Workout } from '../training/session'
import {
  applyHistory,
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
const next = () => new Workout(undefined, profile, () => 0)
const pulse = () => createSetup('pulse', bands)
const zone4 = () =>
  applyHistory(selectBand(pulse(), 4, bands[4]!), { startW: 160, limitW: 200, rides: 4 })
function accept(ride: Workout, setup: PlanSetup) {
  const result = parseSetup(setup)
  if (!result.ok) throw Error(result.message)
  expect(ride.plan(result.plan, result.limit, setup)).toBe(true)
}
const reopen = (ride: Workout) =>
  createSetup(
    'pulse',
    personalBands(ride.profile),
    ride.plannedWorkout,
    ride.plannedLimit,
    ride.plannedChoice,
  )
const memory = new Map<string, string>()
beforeEach(() => {
  memory.clear()
  vi.stubGlobal('window', {
    sessionStorage: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
      removeItem: (key: string) => memory.delete(key),
    },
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
  expect(old).toMatchObject({ band: 4, limit: '200', draft: { start: '160', warmupW: '160' } })
  expect(applyHistory(old, { limitW: 215, startW: 175, rides: 3 })).toEqual(old)
  const easy = selectBand(old, 1, bands[1]!)
  expect(easy).toMatchObject({ limit: '110', draft: { start: '75', warmupW: '75' } })
  expect(applyHistory(easy, { limitW: 85, startW: 60, rides: 2 })).toMatchObject({
    limit: '85',
    draft: { start: '60' },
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
  expect(applyHistory(easy, { limitW: 200, startW: 160, rides: 3 })).toEqual(easy)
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
