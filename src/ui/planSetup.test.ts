import { describe, expect, it } from 'vitest'
import { guidedPacing, slowPacing, type Plan } from '../workout'
import { FIRST_TARGET_LIMIT_W } from '../sensors'
import {
  applyHistory,
  chooseDuration,
  createSetup,
  editSetup,
  repeatSetup,
  selectBand,
  takeSuggestion,
  parseSetup,
  easyPulseLimit,
  firstPower,
  outlineForTrainer,
  type PlanSetup,
} from './planSetup'

const z2 = { min: 132, max: 147 }
const zones = { 1: { min: 114, max: 131 }, 2: z2, 3: { min: 148, max: 160 } }
const history = { watts: 95, limitW: 105, cooldownW: 50, rides: 1, latest: 0, rough: false }
const range = { minW: 5, maxW: 600, stepW: 5 }
const pulse = () => createSetup('pulse', zones)

it('requires a reachable watt limit for a pulse plan, even when it begins with a warm-up', () => {
  const plan = submitted(pulse()).plan
  for (const [minW, stepW, minimum] of [
    [5, 5, 25],
    [0, 10, 30],
    [7, 5, 27],
    [38, 1, 38],
  ]) {
    const grid = { minW, stepW, maxW: 500 }
    expect(firstPower(plan, minimum - 1, grid)).toBeUndefined()
    expect(firstPower(plan, minimum, grid)).toBeLessThanOrEqual(minimum)
  }
  expect(firstPower(plan, 110, { minW: 5, stepW: 5, maxW: 20 })).toBeUndefined()
  expect(firstPower({ main: { goal: { kind: 'power', watts: 5 } } }, 5, range)).toBe(5)
})

function submitted(d: PlanSetup) {
  const x = parseSetup(d)
  if (!x.ok) throw Error(x.message)
  return x
}

describe('one choice of zone and total time before the ride', () => {
  it('uses the saved zone, never guesses bpm, and makes both easy phases rideable', () => {
    const s = submitted(pulse())
    expect(s.plan.main.goal).toEqual({ kind: 'pulse', ...z2, startWatts: 75, pacing: guidedPacing })
    expect(s.plan.warmup).toEqual({ goal: { kind: 'power', watts: 75 }, seconds: 300 })
    expect(s.plan.main.seconds).toBe(1200)
    expect(s.plan.cooldown).toEqual({ goal: { kind: 'power', watts: 40 }, seconds: 300 })
    expect(s.limit).toBe(110)
    expect(parseSetup(createSetup('pulse', {}))).toMatchObject({ ok: false, field: 'min' })
    expect(createSetup('pulse', { 3: zones[3] }).band).toBeUndefined()
  })
  it('keeps entered zones separate from generated watts', () => {
    const p = selectBand(pulse(), 3, zones[3])
    expect(submitted(p).plan.main.goal).toMatchObject(zones[3])
    expect(editSetup(p, 'min', '149').band).toBeUndefined()
    const own = applyHistory(p, history)
    expect(own.draft).toMatchObject({ start: '95', warmupW: '95', cooldownW: '50' })
    expect(submitted(own).limit).toBe(105)
    expect(firstPower(submitted(own).plan, 105, range)).toBe(55)
    expect(applyHistory(editSetup(p, 'start', '80'), history).draft.start).toBe('80')
    // A typed limit or easy phase stays, the rest still follows the rides.
    const capped = applyHistory(editSetup(p, 'limit', '92'), history)
    expect(capped).toMatchObject({ limit: '92', forecast: history, draft: { start: '92' } })
    expect(editSetup(capped, 'limit', '9').draft.start).toBe('95')
    expect(applyHistory(editSetup(p, 'warmupW', '63'), history)).toMatchObject({
      limit: '105',
      draft: { start: '95', warmupW: '63', cooldownW: '50' },
    })
    expect(editSetup(own, 'warmupW', '120')).toMatchObject({ limit: '120', forecast: history })
    // A typed range has its own rides, but the forecast of the zone does not move along with it.
    const narrower = editSetup(own, 'min', '145')
    expect(narrower).toMatchObject({ forecast: undefined, draft: { start: '75' } })
    expect(applyHistory(narrower, history).draft.start).toBe('95')
  })
  it('protects typed values and makes changed, provisional suggestions explicit', () => {
    const tuned = editSetup(editSetup(pulse(), 'limit', '90'), 'start', '80')
    expect(tuned.draft.warmupW).toBe('80')
    const p = selectBand(tuned, 3, zones[3])
    expect(p.limit).toBe('90')
    expect(p.draft.start).toBe('80')
    expect(editSetup(editSetup(p, 'warmupW', '55'), 'start', '88').draft.warmupW).toBe('55')
    expect(submitted(chooseDuration(applyHistory(pulse(), history), 60)).plan.main.seconds).toBe(3000)
    expect(chooseDuration(editSetup(pulse(), 'warmup', '15'), 15).draft.main).toBe('20')
    expect(submitted(chooseDuration(editSetup(pulse(), 'warmup', ''), 30)).plan.main.seconds).toBe(1500)
    const old = submitted(pulse())
    const manual = createSetup('pulse', zones, old.plan, 130)
    expect(applyHistory(manual, history)).toEqual(manual)
    expect(submitted(manual)).toEqual({ ...old, limit: 130 })
  })
  it('fills the form with the last times and keeps only watts the rider typed', () => {
    const last = submitted(applyHistory(chooseDuration(pulse(), 60), history))
    const choice = { band: 2 as const, manual: {} }
    const again = repeatSetup('pulse', zones, { ...last, choice })
    expect(again).toMatchObject({ band: 2, limit: '105', draft: { main: '50', start: '95' } })
    const newer = { ...history, watts: 120, limitW: 140 }
    expect(applyHistory(again, newer)).toMatchObject({ limit: '140', draft: { start: '120' } })
    // Every ride behind it became too old. The defaults never exceed what it said.
    const old = repeatSetup('pulse', zones, { ...last, choice, forecast: newer })
    expect(applyHistory(old)).toMatchObject({ limit: '110', draft: { start: '75', cooldownW: '40' } })
    const easy = { ...history, watts: 60, limitW: 70, cooldownW: 30 }
    expect(applyHistory(repeatSetup('pulse', zones, { ...last, choice, forecast: easy }))).toMatchObject(
      {
        limit: '70',
        forecast: undefined,
        draft: { start: '60', warmupW: '60', cooldownW: '30' },
      },
    )
    const capped = repeatSetup('pulse', zones, {
      ...last,
      limit: 90,
      choice: { ...choice, manual: { limit: true } },
    })
    expect(applyHistory(capped, history)).toMatchObject({ limit: '90', draft: { start: '90' } })
    expect(takeSuggestion(capped, history)).toMatchObject({
      limit: '105',
      manual: {},
      forecast: history,
    })
    expect(repeatSetup('power', zones, { ...last, choice })).toEqual(createSetup('power', zones))
  })
  it('preserves legacy timing and lets the rider ride without an easy phase or end time', () => {
    const plan: Plan = {
      main: { goal: { kind: 'pulse', ...z2, startWatts: 80, pacing: { ...slowPacing } } },
    }
    expect(submitted(createSetup('pulse', zones, plan)).plan).toEqual(plan)
    const open = editSetup(editSetup(editSetup(pulse(), 'warmup', '0'), 'main', ''), 'cooldown', '')
    expect(submitted(open).plan).toEqual({ main: { goal: submitted(pulse()).plan.main.goal } })
    expect(firstPower(submitted(open).plan, 75, range)).toBe(75)
  })
  it('keeps the offered first target on the trainer grid and below the visible cap', () => {
    const watts = createSetup('power', zones)
    const fixed = editSetup(watts, 'power', '121')
    const plan = submitted(fixed).plan
    expect(submitted(fixed).limit).toBeGreaterThan(121)
    expect(firstPower(plan, 60, range)).toBe(60)
    expect(firstPower({ ...plan, warmup: undefined }, 121, range)).toBe(120)
    expect(firstPower({ ...plan, warmup: undefined }, 121, { ...range, minW: 3 })).toBe(118)
    expect(firstPower({ ...plan, warmup: undefined }, 4, range)).toBeUndefined()
    expect(
      firstPower({ ...plan, warmup: { goal: { kind: 'free' }, seconds: 60 } }, 120, range),
    ).toBeUndefined()
    expect(submitted(editSetup(fixed, 'power', '400')).limit).toBe(FIRST_TARGET_LIMIT_W)
    expect(editSetup(editSetup(fixed, 'limit', '90'), 'power', '140').limit).toBe('90')
  })
  it.each(['0', '-3', '', '401', '120.4', 'Infinity'])('rejects invalid limits %s', (limit) => {
    expect(parseSetup(editSetup(pulse(), 'limit', limit))).toMatchObject({ ok: false, field: 'limit' })
  })
  it('updates both easy phases for every digit of a typed watt target', () => {
    for (const [digits, target] of [
      ['1', '12', '125'],
      ['9', '95', '95'],
    ].map((ds) => [ds, ds.at(-1)!] as const)) {
      const edit = digits.reduce(
        (draft, next) => editSetup(draft, 'power', next),
        createSetup('power', {}),
      )
      expect(edit.draft).toMatchObject({ power: target, warmupW: '60', cooldownW: '40' })
    }
    const manual = editSetup(createSetup('power', {}), 'warmupW', '77')
    expect(editSetup(manual, 'power', '120').draft.warmupW).toBe('77')
  })
  it('reflects the device grid and a lowered limit without changing any saved targets', () => {
    const { plan } = submitted(pulse())
    const before = structuredClone(plan)
    const result = outlineForTrainer(plan, 43, range)
    expect(result).toMatchObject({ warmupW: '40', start: '40', cooldownW: '40' })
    expect(firstPower(plan, 43, range)).toBe(40)
    expect(plan).toEqual(before)
    expect(outlineForTrainer(plan, 110, { ...range, minW: 7 })).toMatchObject({
      warmupW: '72',
      start: '72',
      cooldownW: '37',
    })
  })

  it('respects intentional gaps and never invents Z1', () => {
    const plan = submitted(pulse()).plan
    expect(easyPulseLimit(zones, plan)).toBe(131)
    expect(easyPulseLimit({ 2: z2 }, plan)).toBe(131)
    expect(easyPulseLimit({ 1: { min: 90, max: 115 }, 2: z2 }, plan)).toBe(115)
    expect(easyPulseLimit(zones, submitted(selectBand(pulse(), 1, zones[1])).plan)).toBe(131)
    expect(easyPulseLimit({}, submitted(createSetup('power', {})).plan)).toBeUndefined()
  })
})
