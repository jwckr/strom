import { describe, expect, it } from 'vitest'
import type { RideFrame } from '../ride'
import type { Activity } from '../storage/journal'
import { rideTargets } from '../training/sectionTargets'
import { activitySensors, pulseTargetTime } from '../trends/metrics'
import { storeWorkout, type Plan, type Section, type StoredWorkout } from '../workout'
import { free, freeze, rig, watts, zone } from '../workout/testing'
import { num } from './format'
import { measure } from './lanes'
import {
  adjustment,
  goalValue,
  gap,
  jumps,
  lasting,
  offTarget,
  timeAt,
  workoutLanes,
  workoutReport,
  workoutSize,
  type Report,
  type Row,
} from './workoutSections'

// Entirely synthetic numbers, no training advice.
type Second = { powerW?: number; heartRateBpm?: number }
function activity(
  workout: unknown,
  seconds: number,
  at: (second: number) => Second = () => ({ powerW: 100, heartRateBpm: 125 }),
  entry: object = {},
): Activity {
  const samples = Array.from(
    { length: Math.floor(seconds) },
    (_, i) => ({ seconds: i + 1, ...at(i) }) as RideFrame,
  )
  const state = { frame: { seconds }, samples: [] }
  return freeze({
    entry: { source: 'trainer', status: 'saved', route: 'city', workout, state, ...entry },
    samples,
  }) as unknown as Activity
}
const stored = (sections: Section[], clock: number, more = {}): StoredWorkout => ({
  version: 2,
  sections,
  requests: [],
  clock,
  ceilingWatts: null,
  heldWatts: null,
  ...more,
})
const main = (from: number, to?: number, more: Partial<Section> = {}): Section => ({
  phase: 'main',
  goal: watts(150),
  begunBy: from ? 'change' : 'plan',
  from,
  ...(to !== undefined && { to }),
  ...more,
})
const read = (ride: Activity) => {
  const report = workoutReport(ride)
  if (typeof report === 'string') throw new Error(report)
  return report
}
const rows = (report: Report) => report.groups.flatMap((group) => group.rows)
const texts = ({ details }: Row, label: string) =>
  details.filter((detail) => detail.label === label).map(({ text }) => text)
const plan: Plan = {
  warmup: { goal: watts(80), seconds: 60 },
  main: { goal: zone, seconds: 120 },
  cooldown: { goal: free, seconds: 30 },
}

describe('a ride with a workout', () => {
  it('groups the sections by phase in riding order', () => {
    const r = rig(plan)
    r.ride(240)
    const report = read(activity(storeWorkout(r.state), 240))
    expect(report.groups.map(({ phase, seconds }) => [phase, seconds])).toEqual([
      ['warmup', 60],
      ['main', 120],
      ['cooldown', 30],
      ['free', 30],
    ])
    expect(report).toMatchObject({ seconds: 240, count: 4, before: 0, mixedSeconds: 0, ahead: [] })
    expect(report.plannedFrom).toBeUndefined()
    expect(rows(report).flatMap(({ gaps }) => gaps)).toEqual([])
    expect(rows(report).map(({ details }) => details)).toEqual([
      [],
      [{ label: 'Startwert', text: num(zone.startWatts) + ' W' }],
      [],
      [],
    ])
  })

  it('counts the time in range with the bounds of each section, never with the last ones', () => {
    const late = { ...zone, min: 140, max: 150 }
    const sections = [main(0, 60, { goal: zone }), main(60, undefined, { goal: late })]
    const report = read(activity(stored(sections, 100), 100, () => ({ powerW: 90, heartRateBpm: 125 })))
    expect(report.pulse).toEqual({ insideSeconds: 60, measuredSeconds: 100 })
    expect(rows(report).map(({ heartRate }) => heartRate?.zone?.belowSeconds)).toEqual([0, 40])
    expect(rows(report)[1].adjusted).toBe('vorher 120–130 bpm')
  })

  it('leaves the pulse of sections without a range out of the time in range', () => {
    const sections = [main(0, 50), main(50, undefined, { goal: zone })]
    expect(read(activity(stored(sections, 80), 80)).pulse).toEqual({
      insideSeconds: 30,
      measuredSeconds: 30,
    })
    expect(read(activity(stored([main(0)], 80), 80)).pulse).toBeUndefined()
  })

  it('moves an outdated workout on to the riding time and says from where', () => {
    const r = rig(plan)
    r.ride(20)
    const ride = activity(storeWorkout(r.state), 200, (i) => ({ powerW: i < 60 ? 80 : 140 }))
    const report = read(ride)
    expect(report.plannedFrom).toBe(20)
    expect(rows(report).map(({ phase, from, to }) => [phase, from, to])).toEqual([
      ['warmup', 0, 60],
      ['main', 60, 180],
      ['cooldown', 180, 200],
    ])
    expect(rows(report).map(({ power }) => power?.meanWatts)).toEqual([80, 140, 140])
    // Less than a second is the usual rest between two ticks.
    expect(read(activity(stored([main(0)], 99.5), 100)).plannedFrom).toBeUndefined()
  })

  it('names an aborted section and the phases that were never ridden', () => {
    const r = rig(plan)
    r.ride(40)
    const saved = read(activity(storeWorkout(r.state), 40))
    expect(rows(saved)).toHaveLength(1)
    expect(texts(rows(saved)[0], 'Geplant')).toEqual(['01:00, Fahrt vorher beendet'])
    expect(saved.ahead).toEqual(['main', 'cooldown'])
    const open = read(activity(storeWorkout(r.state), 40, undefined, { status: 'open' }))
    expect(texts(rows(open)[0], 'Geplant')).toEqual(['01:00, Fahrt noch offen'])
  })

  it('counts a phase that began in the last instant as not ridden', () => {
    const r = rig(plan)
    r.ride(60)
    const report = read(activity(storeWorkout(r.state), 60))
    expect(rows(report).map(({ phase }) => phase)).toEqual(['warmup'])
    expect(rows(report)[0]).toMatchObject({ gaps: [], details: [] })
    expect(report.ahead).toEqual(['main', 'cooldown'])
  })

  it('tells an early end by hand from an adjustment', () => {
    const r = rig(plan)
    r.ride(30)
    r.send({ type: 'change', now: { goal: watts(90), seconds: 60 } })
    r.ride(20)
    r.send({ type: 'next' })
    r.ride(10)
    const report = read(activity(storeWorkout(r.state), 60))
    expect(rows(report).flatMap((row) => texts(row, 'Geplant'))).toEqual([
      '01:00, dann angepasst',
      '01:00, von Hand beendet',
      '02:00, Fahrt vorher beendet',
    ])
    expect(report.groups.map(({ adjustments }) => adjustments)).toEqual([1, 0])
    expect(rows(report)[1].adjusted).toBe('vorher 80 W, verlängert um 00:30')
    expect(texts(rows(report)[1], 'Angepasst')).toEqual(['vorher 80 W, verlängert um 00:30'])
  })

  it('compares adjustments only within a ridden phase, even when changing before the next tick', () => {
    const r = rig({ warmup: plan.warmup, main: { goal: watts(120), seconds: 60 } })
    r.ride(40)
    r.send({ type: 'next' })
    r.send({ type: 'change', now: { goal: watts(110), seconds: 60 } })
    r.ride(20)
    const report = read(activity(storeWorkout(r.state), 60))
    expect(report.groups.map(({ adjustments }) => adjustments)).toEqual([0, 0])
    expect(texts(rows(report)[0], 'Geplant')).toEqual(['01:00, von Hand beendet'])
    expect(rows(report)[1].adjusted).toBeUndefined()
    expect(rows(report)[1].goal).toEqual(watts(110))
  })

  it('reports a loss of full seconds without contradicting the displayed duration', () => {
    expect(gap('Puls', 120.4, 120)).toEqual([])
    expect(gap('Leistung', 60.6, 59.9)).toEqual([])
    expect(gap('Puls', 120.4, 119.4)).toEqual(['Puls nur 01:59 gemessen'])
  })

  it('names the seconds at a change and gives sections within them no value', () => {
    const sections = [main(0, 10.4), main(10.4, 10.7), main(10.7)]
    const report = read(activity(stored(sections, 20), 20))
    expect(rows(report).map(({ tooShort }) => tooShort)).toEqual([false, true, false])
    expect(rows(report)[1]).not.toHaveProperty('power')
    expect(rows(report).map((row) => texts(row, 'Am Wechsel'))).toEqual([
      ['0,4 s nicht zugeordnet'],
      ['0,3 s nicht zugeordnet'],
      ['0,3 s nicht zugeordnet'],
    ])
    expect(rows(report).flatMap(({ gaps }) => gaps)).toEqual([])
    expect(report.mixedSeconds).toBeCloseTo(1)
  })

  it('shows gaps as gaps and keeps a measured zero', () => {
    const half = (i: number) => (i < 30 ? { powerW: 0, heartRateBpm: 100 } : {})
    const [row] = rows(read(activity(stored([main(0)], 60), 60, half)))
    expect(row.power).toEqual({ measuredSeconds: 30, meanWatts: 0 })
    expect(row.gaps).toEqual(['Leistung nur 00:30 gemessen', 'Puls nur 00:30 gemessen'])
    const blank = read(activity(stored([main(0, undefined, { goal: zone })], 60), 60, () => ({})))
    expect(rows(blank)[0]).toMatchObject({ tooShort: false, gaps: [] })
    expect(rows(blank)[0]).not.toHaveProperty('power')
    expect(rows(blank)[0]).not.toHaveProperty('heartRate')
    expect(blank.scaleWatts).toBeUndefined()
    expect(blank.pulse).toEqual({ insideSeconds: 0, measuredSeconds: 0 })
  })

  it('compares targets and measurements on one scale', () => {
    const scale = (power: number) =>
      read(activity(stored([main(0)], 60), 60, () => ({ powerW: power }))).scaleWatts
    expect(scale(90)).toBe(160)
    expect(scale(310)).toBe(320)
  })

  it('keeps every one of the permitted adjustments', () => {
    const sections = Array.from({ length: 100 }, (_, i) =>
      main(i * 10, i < 99 ? i * 10 + 10 : undefined, { goal: watts(100 + i) }),
    )
    const report = read(activity(stored(sections, 1000), 1000))
    expect(report).toMatchObject({ count: 100, seconds: 1000 })
    expect(report.groups).toHaveLength(1)
    expect(report.groups[0].adjustments).toBe(99)
  })

  it('knows a workout that began during the ride', () => {
    expect(read(activity(stored([main(300, undefined, { begunBy: 'plan' })], 400), 400)).before).toBe(
      300,
    )
  })
})

describe('several plans in one ride', () => {
  const again: Plan = { main: { goal: zone, seconds: 40 } }
  const another = (r: ReturnType<typeof rig>, next: Plan) =>
    expect(r.send({ type: 'change', plan: next })).toBeUndefined()

  it('keeps equal phases apart and names the training of each', () => {
    const r = rig(plan)
    r.ride(240)
    another(r, plan)
    r.ride(70)
    r.send({ type: 'change', now: { goal: { ...zone, max: 140 } } })
    r.ride(10)
    r.send({ type: 'free' })
    r.ride(20)
    another(r, again)
    r.ride(30)
    const workout = storeWorkout(r.state)
    expect(workout.version).toBe(3)
    const report = read(activity(workout, 370))
    expect(report).toMatchObject({ seconds: 370, count: 9, plans: 3, ahead: [] })
    expect(report.groups.map(({ id, plan, seconds }) => [id, plan, seconds])).toEqual([
      ['workout-warmup', 1, 60],
      ['workout-main', 1, 120],
      ['workout-cooldown', 1, 30],
      ['workout-free', 1, 30],
      ['workout-warmup-2', 2, 60],
      ['workout-main-2', 2, 20],
      ['workout-free-2', 2, 20],
      ['workout-main-3', 3, 30],
    ])
    expect(report.groups.map(({ adjustments }) => adjustments)).toEqual([0, 0, 0, 0, 0, 1, 0, 0])
    expect(jumps(report).map(({ id, name, seconds }) => [id, name, seconds])).toEqual([
      ['workout-warmup', 'Training 1', 210],
      ['workout-free', 'Freies Fahren', 30],
      ['workout-warmup-2', 'Training 2', 80],
      ['workout-free-2', 'Freies Fahren', 20],
      ['workout-main-3', 'Training 3', 30],
    ])
  })

  it('starts a new group without any free riding in between', () => {
    const r = rig(again)
    r.ride(40)
    another(r, again)
    r.ride(20)
    const report = read(activity(storeWorkout(r.state), 60))
    expect(report.groups.map(({ id, plan }) => [id, plan])).toEqual([
      ['workout-main', 1],
      ['workout-main-2', 2],
    ])
  })

  it('names phases still ahead although an earlier plan had them', () => {
    const r = rig(plan)
    r.ride(240)
    another(r, plan)
    // Begun in the last instant, and with some riding time.
    expect(read(activity(storeWorkout(r.state), 240))).toMatchObject({
      plans: 2,
      ahead: ['warmup', 'main', 'cooldown'],
    })
    r.ride(10)
    expect(read(activity(storeWorkout(r.state), 250)).ahead).toEqual(['main', 'cooldown'])
  })

  it('does not call the first goal of a new plan an adjustment', () => {
    const r = rig(again)
    r.ride(50)
    another(r, again)
    r.send({ type: 'change', now: { goal: watts(90) } })
    r.ride(10)
    const last = rows(read(activity(storeWorkout(r.state), 60))).at(-1)
    expect(last).toMatchObject({ begunBy: 'change', goal: watts(90) })
    expect(last).not.toHaveProperty('adjusted')
  })

  // Nothing is ridden in a pause, so no section between the two plans remains.
  const adjust = { type: 'change', now: { goal: watts(90) } } as const
  it.each([
    ['adjusted at once', again, again, [adjust], 'main'],
    ['without a warm-up during one', plan, again, [], 'main'],
    ['without a warm-up during one, adjusted at once', plan, again, [adjust], 'main'],
    ['with its warm-up skipped at once', plan, plan, [{ type: 'next' }], 'main'],
    ['with only its cooldown ridden', again, plan, [{ type: 'cooldown' }], 'cooldown'],
  ] as const)('recognises a new plan in a pause: %s', (_, first, second, commands, phase) => {
    const r = rig(first)
    r.ride(20)
    r.send({ type: 'free' })
    another(r, second)
    for (const command of commands) expect(r.send(command)).toBeUndefined()
    r.reload()
    r.ride(10)
    const report = read(activity(storeWorkout(r.state), 30))
    expect(report).toMatchObject({ plans: 2, count: 2, seconds: 30 })
    expect(report.groups.map(({ plan, seconds }) => [plan, seconds])).toEqual([
      [1, 20],
      [2, 10],
    ])
    expect(rows(report)[1].phase).toBe(phase)
    expect(rows(report)[1]).not.toHaveProperty('adjusted')
  })

  it.each([
    ['the next phase', [{ type: 'next' }]],
    ['the next phase, adjusted at once', [{ type: 'next' }, adjust]],
    ['the cooldown', [{ type: 'cooldown' }]],
    ['a plan left again at once', [{ type: 'free' }, { type: 'change', plan }, { type: 'free' }]],
  ] as const)('takes no command within a plan for a new one: %s', (_, commands) => {
    const r = rig(plan)
    r.ride(20)
    for (const command of commands) expect(r.send(command)).toBeUndefined()
    r.ride(10)
    expect(read(activity(storeWorkout(r.state), 30)).plans).toBe(1)
  })

  it('does not count a plan left again at once during free riding', () => {
    const r = rig(again)
    r.ride(50)
    another(r, again)
    r.send({ type: 'free' })
    r.ride(10)
    expect(read(activity(storeWorkout(r.state), 60)).plans).toBe(1)
  })

  it('does not count a first plan left again before any of it was ridden', () => {
    const r = rig(plan)
    r.send({ type: 'free' })
    r.ride(20)
    expect(read(activity(storeWorkout(r.state), 20))).toMatchObject({ plans: 0, count: 1, ahead: [] })
    another(r, again)
    // Begun in the last instant.
    expect(read(activity(storeWorkout(r.state), 20))).toMatchObject({ plans: 1, ahead: ['main'] })
    r.ride(20)
    const once = read(activity(storeWorkout(r.state), 40))
    expect(once).toMatchObject({ plans: 1, seconds: 40 })
    expect(jumps(once)).toEqual([
      { id: 'workout-free', name: 'Freies Fahren', seconds: 20 },
      { id: 'workout-main', name: 'Hauptteil', seconds: 20 },
    ])
    r.send({ type: 'free' })
    another(r, again)
    r.ride(10)
    const twice = read(activity(storeWorkout(r.state), 50))
    expect(twice.plans).toBe(2)
    expect(jumps(twice).map(({ name, after }) => [name, after])).toEqual([
      ['Freies Fahren', 'vor Training 1'],
      ['Training 1', undefined],
      ['Training 2', undefined],
    ])
  })
})

describe('the target of the ride from before the workout', () => {
  const pulseZone = { target: { min: 90, max: 110 }, measuredSeconds: 600, inZoneSeconds: 590 }
  const workout = stored([main(600, undefined, { goal: zone, begunBy: 'plan' })], 660)
  const ride = (zoneBefore: object) =>
    activity(workout, 660, (i) => ({ powerW: 90, heartRateBpm: i < 600 ? 100 : 125 }), {
      pulseZone: zoneBefore,
    })
  /** What this ride adds to the week. */
  const week = (saved: Activity) => pulseTargetTime(saved.entry, activitySensors(saved))

  it('counts in the dialog as in the report and the week, but is no section', () => {
    const saved = ride(pulseZone)
    const report = read(saved)
    const time = { measuredSeconds: 660, insideSeconds: 650 }
    expect(report).toMatchObject({ seconds: 60, count: 1, before: 600, pulse: time })
    expect(rideTargets(saved)).toMatchObject({ time })
    expect(week(saved)).toEqual({ by: 'sections', ...time })
    expect(report.earlier).toEqual({
      target: pulseZone.target,
      measuredSeconds: 600,
      insideSeconds: 590,
    })
    expect(jumps(report).map(({ name, seconds }) => [name, seconds])).toEqual([
      ['Vor dem Workout', 600],
      ['Hauptteil', 60],
    ])
  })

  it('counts no time at all if it is damaged, but keeps the sections', () => {
    const saved = ride({ ...pulseZone, measuredSeconds: 601 })
    const report = read(saved)
    expect(report).toMatchObject({ count: 1, pulseUnreadable: true })
    expect(report).not.toHaveProperty('pulse')
    expect(report).not.toHaveProperty('earlier')
    expect(week(saved)).toBeUndefined()
  })
})

describe('a ride without usable sections', () => {
  const good = stored([main(0)], 50)
  it.each([
    ['none', undefined, 50, {}],
    ['demo', good, 50, { source: 'demo' }],
    ['version', { ...good, version: 1 }, 50, {}],
    ['version', null, 50, {}],
    ['mismatch', good, 49, {}],
    ['mismatch', good, NaN, {}],
    // Rejected once, and the ride has long passed the stored clock.
    ['mismatch', good, 500, { workoutRejected: true }],
    ['mismatch', { ...good, sections: [] }, 50, { workoutRejected: true }],
    ['damaged', { ...good, sections: [] }, 50, {}],
    ['damaged', { ...good, sections: [main(0, 20), main(30)] }, 50, {}],
    ['empty', stored([main(0)], 0), 0, {}],
  ])('says %s', (reason, workout, seconds, entry) => {
    expect(workoutReport(activity(workout, seconds, undefined, entry))).toBe(reason)
  })
})

describe('the words for an adjustment', () => {
  const from = (goal: Section['goal'], seconds?: number) => main(0, 60, { goal, seconds })
  const to = (goal: Section['goal'], seconds?: number) => main(60, undefined, { goal, seconds })
  const pacing = { ...zone.pacing, stepUpWatts: 4 }
  it.each([
    ['vorher 150 W', from(watts(150)), to(watts(170))],
    ['vorher ohne Vorgabe', from(free), to(watts(170))],
    ['vorher 120–130 bpm', from(zone), to(watts(120))],
    ['Startwert vorher 120 W', from(zone), to({ ...zone, startWatts: 130 })],
    ['Regelung geändert', from(zone), to({ ...zone, pacing })],
    ['Ende festgelegt', from(watts(150)), to(watts(150), 60)],
    ['Ende offen', from(watts(150), 300), to(watts(150))],
    ['verlängert um 01:00', from(watts(150), 300), to(watts(150), 300)],
    ['verkürzt um 02:00', from(watts(150), 300), to(watts(150), 120)],
    // The old end is kept, apart from the fraction of a tick.
    ['vorher 150 W', from(watts(150), 300), to(watts(160), 240.4)],
    ['', from(watts(150), 300), to(watts(150), 240)],
  ])('%s', (text, before, after) => {
    expect(adjustment(before, after)).toBe(text)
  })
})

describe('a power goal that single watts can move', () => {
  const steady = { main: { goal: watts(120) } }
  const coarse = { device: { minWatts: 30, maxWatts: 600, stepWatts: 5 } }
  type Rig = ReturnType<typeof rig>
  const step = (r: Rig, by: 1 | -1, times = 1) => {
    for (let i = 0; i < times; i++) {
      expect(r.send({ type: 'adjust', by })).toBeUndefined()
      r.tick()
    }
  }
  /** Goal, whether it is only known for the end, and what is said about the distance. */
  const said = (r: Rig, seconds = r.state.clock) => {
    const report = read(activity(storeWorkout(r.state), seconds, () => ({ powerW: 118 })))
    return rows(report).map((row) => [
      goalValue(row.goal),
      !!row.goalAtEnd,
      row.compared ? offTarget(row) : undefined,
    ])
  }
  const asked = (r: Rig) => r.state.requests.map((request) => request.watts)
  const riding = (plan: Plan = steady, own = {}) => {
    const r = rig(plan)
    expect(r.engage(own)).toBeUndefined()
    return r
  }

  it('compares with the one target that was asked for all along', () => {
    const r = riding()
    r.ride(200)
    expect(said(r)).toEqual([['120 W', false, '2 W unter Soll']])
  })

  it('never compares the whole section with a goal corrected on the way', () => {
    const r = riding()
    r.ride(190)
    step(r, 1, 20)
    r.ride(10)
    expect(said(r)).toEqual([['140 W', true, undefined]])
    // Back at the first goal the way there still counts.
    step(r, -1, 20)
    r.ride(10)
    expect(said(r)).toEqual([['120 W', true, undefined]])
  })

  it('does not take a correction that never reached the trainer for the goal all along', () => {
    const r = riding(steady, coarse)
    r.ride(190)
    step(r, 1, 4)
    r.ride(10)
    expect(asked(r)).toEqual([120])
    expect(said(r)).toEqual([['124 W', true, undefined]])
    // Back again the goal is what the trainer was asked for all along.
    step(r, -1, 4)
    r.ride(10)
    expect(asked(r)).toEqual([120])
    expect(said(r)).toEqual([['120 W', false, '2 W unter Soll']])
    // An untouched goal beside the grid leaves the very same record.
    const untouched = riding({ main: { goal: watts(124) } }, coarse)
    untouched.ride(200)
    expect(asked(untouched)).toEqual([120])
    expect(said(untouched)).toEqual([['124 W', true, undefined]])
  })

  it('compares with the plan as long as nothing was ever switched on', () => {
    const r = rig(steady)
    r.ride(200)
    expect(asked(r)).toEqual([])
    expect(said(r)).toEqual([['120 W', false, '2 W unter Soll']])
  })

  it('allows a late click or a short stop, but no longer time without the target', () => {
    const r = rig(steady)
    r.ride(5)
    r.engage()
    r.ride(195)
    r.send({ type: 'disengage' })
    r.ride(2)
    r.engage()
    r.ride(98)
    expect(said(r)).toEqual([['120 W', false, '2 W unter Soll']])
    r.send({ type: 'disengage' })
    r.ride(60)
    expect(said(r)).toEqual([['120 W', true, undefined]])
  })

  it('keeps a comparison after a short restart ramp but not when it dominates the section', () => {
    const r = riding()
    r.ride(90)
    r.send({ type: 'disengage' })
    r.ride(4)
    expect(r.engage({ program: { restart: true } })).toBeUndefined()
    r.ride(60)
    expect(asked(r)).toEqual(expect.arrayContaining([120, null, 70, 75]))
    expect(said(r)).toEqual([['120 W', true, undefined]])
    r.ride(1100, 1)
    expect(said(r)).toEqual([['120 W', false, '2 W unter Soll']])
  })

  it('does not compare with a cooldown goal capped by the previous phase', () => {
    const r = riding(
      { main: { goal: watts(74), seconds: 300 }, cooldown: { goal: watts(80), seconds: 300 } },
      { program: { restart: false } },
    )
    r.ride(600, 1)
    expect(asked(r)).toEqual([74, null])
    expect(said(r)[1]).toEqual(['80 W', false, undefined])
  })

  it('keeps a comparison for a brief tap back within the rounding of one watt', () => {
    const r = riding()
    r.ride(110)
    step(r, 1)
    r.ride(2)
    step(r, -1)
    r.ride(88)
    expect(asked(r)).toEqual([120, 121, 120])
    expect(said(r)).toEqual([['120 W', false, '2 W unter Soll']])
  })

  it('judges every section by its own requests', () => {
    const r = riding({ ...steady, warmup: { goal: watts(90), seconds: 60 } })
    // The first request of a phase follows its planned start with the next tick.
    r.jump(1.3)
    r.ride(160)
    step(r, 1)
    r.ride(20)
    r.send({ type: 'change', now: { goal: watts(130) } })
    r.ride(100)
    expect(said(r)).toEqual([
      ['90 W', false, '28 W über Soll'],
      ['121 W', true, undefined],
      ['130 W', false, '12 W unter Soll'],
    ])
  })

  it('says nothing about requests that dropped out', () => {
    const r = riding({ ...steady, warmup: { goal: watts(90), seconds: 60 } })
    r.ride(70)
    for (let i = 0; i < 125; i++) {
      step(r, 1)
      step(r, -1)
    }
    r.ride(1000)
    r.send({ type: 'change', now: { goal: watts(130) } })
    r.ride(100)
    expect(r.state.requests[0].seq).toBeGreaterThan(1)
    expect(said(r)).toEqual([
      ['90 W', false, undefined],
      ['120 W', true, undefined],
      ['130 W', false, '12 W unter Soll'],
    ])
    // The same with only requests left that all agree.
    const { requests, ...rest } = storeWorkout(riding().state)
    const cut = { ...rest, clock: 200, requests: [{ ...requests[0], seq: 9, activeSeconds: 50 }] }
    expect(rows(read(activity(cut, 200)))[0]).toMatchObject({ compared: false, goalAtEnd: true })
  })

  it('does not measure a gradual warm-up by its end', () => {
    const r = rig({ warmup: { goal: watts(100), seconds: 120 }, main: { goal: zone } })
    r.engage({ program: { restart: false } })
    r.ride(110)
    expect(new Set(asked(r)).size).toBeGreaterThan(3)
    // Nobody can have corrected it, so it stays the goal of the whole section.
    expect(said(r)).toEqual([['100 W', false, undefined]])
  })

  it('does not take the first step of a warm-up left early for its goal', () => {
    const r = rig({ warmup: { goal: watts(100), seconds: 120 }, main: { goal: zone } })
    r.engage({ program: { restart: false } })
    r.ride(10)
    r.send({ type: 'next' })
    r.ride(10)
    expect(asked(r)[0]).toBe(60)
    expect(said(r)[0]).toEqual(['100 W', false, undefined])
  })

  it('still compares a fixed warm-up beside the grid of the trainer', () => {
    const r = riding({ ...steady, warmup: { goal: watts(122), seconds: 60 } }, coarse)
    r.ride(50)
    expect(asked(r)).toEqual([120])
    expect(said(r)).toEqual([['122 W', false, '4 W unter Soll']])
  })

  it('compares nothing beyond the stored part of the workout', () => {
    const r = riding({ main: { goal: watts(120), seconds: 100 }, cooldown: { goal: watts(80) } })
    r.ride(60)
    expect(said(r, 60.9)).toEqual([['120 W', false, '2 W unter Soll']])
    expect(said(r, 200)).toEqual([
      ['120 W', true, undefined],
      ['80 W', false, undefined],
    ])
  })

  it('keeps a goal without comparison out of the scale', () => {
    const r = riding({ main: { goal: watts(400) } })
    r.ride(60)
    // The accepted limit held the request at 180 W.
    expect(asked(r)).toEqual([180])
    const report = read(activity(storeWorkout(r.state), 60, () => ({ powerW: 150 })))
    expect(rows(report)[0].compared).toBe(false)
    expect(report.scaleWatts).toBe(160)
  })
})

it('names the distance from a power goal as the shown values give it', () => {
  const power = (meanWatts: number) => ({ measuredSeconds: 60, meanWatts })
  expect(offTarget({ goal: watts(150), power: power(141.6) })).toBe('8 W unter Soll')
  expect(offTarget({ goal: watts(150), power: power(153.7) })).toBe('4 W über Soll')
  expect(offTarget({ goal: watts(150), power: power(150.4) })).toBe('im Soll')
  expect(offTarget({ goal: watts(150), power: power(0) })).toBe('150 W unter Soll')
  expect(offTarget({ goal: watts(150) })).toBeUndefined()
  expect(offTarget({ goal: free, power: power(150) })).toBeUndefined()
  expect(offTarget({ goal: zone, power: power(150) })).toBeUndefined()
})

it('does not lose a second to the sum of fractional readings', () => {
  expect(lasting(599.9999997)).toBe('10:00')
  expect(timeAt(599.9999997)).toBe('10:00')
  expect(timeAt(0, true)).toBe('00:00:00')
  expect(lasting(0.4)).toBe('< 1 s')
  expect(goalValue(free)).toBeUndefined()
})

describe('the lanes', () => {
  const sizes = [
    [1280, 643],
    [1040, 700],
    [1280, 960],
    [1600, 900],
    [2560, 1440],
    [3440, 1440],
    [3840, 2160],
    [390, 844],
    [844, 390],
    [1024, 768],
    [768, 1024],
  ] as const
  it.each(sizes)('stay clear of the text at %i × %i', (width, height) => {
    const size = workoutSize(measure(width, height))
    const { u, narrow } = size
    expect(narrow).toBe(width < 1040 || height < 480)
    for (const { left, right } of workoutLanes(size)) {
      for (const side of [left, right])
        for (let i = 0; i < side.length; i += 2) {
          const x = side[i] / u
          const y = side[i + 1] / u
          // Measures of workout-report.css: the page ends above the lanes, or the text on both sides.
          if (narrow) expect(y).toBeGreaterThan(height / u - 34)
          else if (y > 84 && y < height / u) {
            expect(x).toBeLessThan(610)
            if (y < 330) expect(x).toBeGreaterThan(64 + 350)
            else if (y < 460) expect(x).toBeGreaterThan(64 + 300)
            else if (y < 784) expect(x).toBeGreaterThan(64 + 250)
          }
        }
    }
  })
})
