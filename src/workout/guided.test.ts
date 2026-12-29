import { describe, expect, it } from 'vitest'
import {
  createWorkout,
  decodeWorkout,
  dispatch,
  guidedPacing,
  pacingBounds,
  planProblems,
  slowPacing,
  storeWorkout,
  view,
  type Event,
  type Pacing,
  type PulseGoal,
  type WorkoutState,
} from '.'
import { limits, rig, zone } from './testing'

// Entirely synthetic riders and pulse curves, no training advice.
const guided: PulseGoal = { ...zone, pacing: guidedPacing }
const wide = { acceptedMaxWatts: 400 }
const zones = [
  [98, 110],
  [111, 123],
  [124, 136],
  [137, 149],
  [150, 162],
] as const

type Heart = { name: string; gain: number; rise: number; fall: number; dead: number; noise: number }
/** `gain` in bpm per watt, `rise` and `fall` as time constants, `dead` as a pure delay in seconds. */
const hearts: Heart[] = [
  { name: 'quick', gain: 0.5, rise: 25, fall: 30, dead: 5, noise: 1 },
  { name: 'usual', gain: 0.45, rise: 50, fall: 60, dead: 10, noise: 1.5 },
  { name: 'sluggish', gain: 0.45, rise: 100, fall: 120, dead: 15, noise: 1.5 },
  { name: 'steep and sluggish', gain: 0.8, rise: 110, fall: 130, dead: 20, noise: 2 },
]
type Conditions = { step?: number; stepWatts?: number; short?: number; seconds?: number }

/** A trainer that follows, a pulse that follows the watts late. The zone needs 140 W. */
function simulate(
  pacing: Pacing,
  [min, max]: readonly [number, number],
  heart: Heart,
  { step = 0.5, stepWatts = 1, short = 55, seconds = 2400 }: Conditions = {},
) {
  let seed = 7919
  const noise = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1
  const startWatts = 140 - short
  const rest = (min + max) / 2 - heart.gain * 140
  let state: WorkoutState = createWorkout({
    main: { goal: { kind: 'pulse', min, max, startWatts, pacing } },
  })
  const send = (event: Event) => void (state = dispatch(state, event).state)
  let watts = startWatts
  let bpm = rest + heart.gain * startWatts
  let read = Math.round(bpm)
  let age = 0
  const delayed: number[] = []
  let reached = Infinity
  let highest = 0
  for (let at = 0; at <= seconds; at += step) {
    watts += ((view(state).requested.watts ?? startWatts) - watts) * (1 - Math.exp(-step / 2))
    delayed.push(watts)
    const felt = delayed.length * step > heart.dead ? delayed.shift()! : startWatts
    const goal = rest + heart.gain * felt
    bpm += (goal - bpm) * (1 - Math.exp(-step / (goal > bpm ? heart.rise : heart.fall)))
    age += step
    if (age >= 1) {
      read = Math.round(bpm + heart.noise * noise())
      age = 0
    }
    send({
      type: 'tick',
      atMs: at * 1000,
      activeSeconds: at,
      riding: true,
      connected: true,
      // Pedalling sways slowly and from one packet to the next.
      powerW: watts * (1 + 0.06 * noise() + 0.05 * Math.sin(at / 7)),
      heartRateBpm: read,
      heartRateAgeSeconds: age,
    })
    if (!at) {
      const device = { minWatts: 25, maxWatts: 800, stepWatts }
      send({ type: 'engage', at: view(state).section, atMs: 0, acceptedMaxWatts: 300, device })
    }
    const { seq, answer } = view(state).requested
    if (answer === 'pending') send({ type: 'answer', seq, ok: true })
    // As displayed, in whole beats.
    if (bpm >= min - 0.5) reached = Math.min(reached, at)
    highest = Math.max(highest, bpm)
  }
  expect(view(state).control.on).toBe(true)
  const steps = state.requests.slice(1)
  const turns = steps.filter(({ watts, previousWatts }, i) => {
    const before = steps[i - 1]
    return before && watts! > previousWatts! !== before.watts! > before.previousWatts!
  }).length
  return { reached, over: highest - max, turns, steps, bpm, state }
}

const raises = (state: WorkoutState) => state.requests.filter(({ reason }) => reason === 'pulse-low')
const stepsUp = (state: WorkoutState) => raises(state).map((r) => r.watts! - r.previousWatts!)

describe('the preset', () => {
  it('is a valid pacing within the hard bounds and stays recognisable in a checkpoint', () => {
    expect(planProblems({ main: { goal: guided } })).toEqual([])
    expect(guidedPacing.stepUpWatts).toBeLessThanOrEqual(pacingBounds.maxStepUpWatts)
    expect(guidedPacing.upSeconds).toBeGreaterThanOrEqual(pacingBounds.minUpSeconds)
    expect(Object.isFrozen(guidedPacing)).toBe(true)
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 115 })
    r.engage()
    r.ride(100)
    // The trend is no part of the format.
    expect(r.state.regulation).toHaveProperty('trend')
    expect(Object.keys(storeWorkout(r.state)).sort()).toEqual(
      ['ceilingWatts', 'clock', 'heldWatts', 'requests', 'sections', 'version'].sort(),
    )
    expect(decodeWorkout(JSON.parse(JSON.stringify(storeWorkout(r.state)))).ok).toBe(true)
    r.reload()
    r.ride(1)
    expect(r.engage()).toBeUndefined()
    const from = r.watts!
    r.ride(59)
    expect(r.watts).toBe(from)
    r.ride(3)
    expect(r.watts).toBe(from + 5)
  })

  it('leaves every other pacing literal, however close its figures are', () => {
    const close = { ...guidedPacing, hysteresisBpm: 3 }
    const own = rig({ main: { goal: { ...zone, pacing: close } } }, { heartRateBpm: 119 })
    own.engage()
    own.ride(62)
    expect(own.watts).toBe(140)
    const slow = rig({ main: { goal: { ...zone, pacing: slowPacing } } }, { heartRateBpm: 90 })
    slow.engage()
    slow.ride(62)
    expect(slow.watts).toBe(125)
    expect(own.state.regulation).not.toHaveProperty('trend')
    expect(slow.state.regulation).not.toHaveProperty('trend')
  })
})

describe('guided steps', () => {
  it('starts with full steps far below the zone and needs a response to go on like that', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 90 })
    r.engage(wide)
    r.ride(1200)
    const all = raises(r.state)
    // A frozen or very weak pulse gets two full steps, then only the slow pace.
    expect(stepsUp(r.state).slice(0, 4)).toEqual([10, 10, 5, 5])
    all
      .slice(2)
      .forEach(({ activeSeconds }, i) =>
        expect(activeSeconds - all[i + 1].activeSeconds).toBeGreaterThanOrEqual(60),
      )
  })

  it('takes the slow pace close to the zone', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 115 })
    r.engage()
    r.ride(59)
    expect(r.watts).toBe(120)
    r.ride(3)
    expect(r.watts).toBe(125)
  })

  it('waits while the pulse is already rising towards the zone, and goes on once it stops', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 100 })
    r.engage()
    for (let bpm = 100; bpm < 116; bpm += 1) {
      r.set({ heartRateBpm: bpm })
      r.ride(6)
    }
    expect(raises(r.state)).toHaveLength(0)
    r.ride(60)
    expect(stepsUp(r.state)).toEqual([5])
  })

  it('never raises on a reading inside the zone and settles without a correction there', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 120 })
    r.engage()
    r.ride(1800)
    expect(r.state.requests).toHaveLength(1)
  })

  it('lowers near the zone like the slow pacing and faster only far above it', () => {
    for (const [heartRateBpm, watts] of [
      [132, 115],
      [150, 110],
    ]) {
      const r = rig({ main: { goal: guided } })
      r.engage()
      r.ride(1)
      r.set({ heartRateBpm })
      r.ride(31)
      expect(r.watts).toBe(watts)
    }
  })

  it.each([1, 3, 5, 6, 10])('stays slow near the zone on a grid of %i W', (stepWatts) => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 115 })
    const device = { ...limits.device, stepWatts }
    expect(r.engage({ ...wide, device })).toBeUndefined()
    const { atMs } = r
    const from = r.watts!
    r.ride(1800)
    expect(r.watts).toBeGreaterThan(from + 60)
    expect(r.watts! - from).toBeLessThanOrEqual((5 * (r.atMs - atMs)) / 60_000)
    expect(Math.max(...stepsUp(r.state))).toBeLessThanOrEqual(10)
  })
})

describe('faulty and missing readings', () => {
  it('is not hurried by single low beats and not stopped by single high ones', () => {
    for (const stray of [60, 119]) {
      const r = rig({ main: { goal: guided } }, { heartRateBpm: 115 })
      r.engage()
      for (let i = 0; i < 65; i++) {
        r.set({ heartRateBpm: i % 20 === 10 ? stray : 115 })
        r.ride(1)
      }
      expect(r.watts).toBe(125)
    }
  })

  it('does not begin an increase after a single low beat inside the zone', () => {
    const r = rig({ main: { goal: guided } })
    r.engage()
    r.ride(5)
    r.set({ heartRateBpm: 60 })
    r.ride(1)
    r.set({ heartRateBpm: 125 })
    r.ride(1)
    expect(r.view.pulse).toBe('holding')
  })

  it.each([
    ['a lost pulse', { heartRateBpm: undefined }],
    ['an implausible pulse', { heartRateBpm: 20 }],
    ['coasting', { powerW: 0 }],
    ['fading watts', { powerW: 40 }],
  ] as const)('starts the waiting time again after %s', (_, gap) => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 90 })
    r.engage()
    for (let i = 0; i < 20; i++) {
      r.follow()
      r.set({ heartRateBpm: 90 })
      r.ride(25)
      r.set(gap)
      r.ride(5)
    }
    expect(r.view.control.on).toBe(true)
    expect(raises(r.state)).toHaveLength(0)
  })

  it('does not renew permission indefinitely on a pulse without a sample time', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 90 })
    r.engage()
    r.ride(20)
    r.set({ heartRateAgeSeconds: undefined })
    r.ride(14.5)
    expect(r.view.control.on).toBe(true)
    r.ride(0.5)
    expect(r.view.control).toEqual({ on: false, reason: 'pulse-lost' })
    r.set({ heartRateAgeSeconds: 0 })
    r.ride(300)
    expect(raises(r.state)).toHaveLength(0)
    expect(r.view.control.on).toBe(false)
  })

  it.each([3.5, 6])('does not count time with a pulse of age %s', (heartRateAgeSeconds) => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 90 })
    r.engage()
    r.ride(20)
    r.set({ heartRateAgeSeconds })
    r.ride(300)
    r.set({ heartRateAgeSeconds: 0 })
    r.ride(8)
    expect(raises(r.state)).toHaveLength(0)
    r.ride(4)
    expect(stepsUp(r.state)).toEqual([10])
  })

  it.each([80, 90, 155, 200])('does not raise while %i W ignore a request of 120 W', (powerW) => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 90, powerW })
    r.engage()
    r.ride(900)
    expect(raises(r.state)).toHaveLength(0)
    expect(r.view.hold).toBe('not-following')
  })

  it('notices an ignored request also after a long wait at the lower bound', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 120 })
    r.engage()
    r.ride(1200)
    expect(r.view.pulse).toBe('raising')
    // One minute hardly changes the mean of twenty, but it is what counts.
    r.set({ powerW: 72 })
    r.ride(60)
    r.set({ heartRateBpm: 112 })
    r.ride(300)
    expect(raises(r.state)).toHaveLength(0)
    expect(r.view.hold).toBe('not-following')
  })

  it('does not raise before the trainer has confirmed the request before', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 90 })
    r.mute()
    r.engage()
    r.ride(44)
    expect(raises(r.state)).toHaveLength(0)
    expect(r.view.hold).toBe('unanswered')
    r.send({ type: 'answer', seq: 1, ok: true })
    r.ride(1)
    expect(stepsUp(r.state)).toEqual([10])
  })

  it('stays off after an interruption and then starts no higher than before', () => {
    const r = rig({ main: { goal: guided } }, { heartRateBpm: 90 })
    r.engage()
    r.ride(62)
    expect(r.watts).toBe(140)
    r.set({ riding: false })
    r.ride(2)
    r.set({ riding: true })
    r.ride(300)
    expect(r.watts).toBeNull()
    r.engage()
    expect(r.watts).toBe(120)
    r.ride(29)
    expect(r.watts).toBe(120)
  })
})

describe('guided corrections near a narrow zone', () => {
  const goal = { ...guided, min: 96, max: 100, startWatts: 70 }

  it.each([guidedPacing, slowPacing])(
    'never lowers on a return to the upper bound with %o',
    (pacing) => {
      const r = rig({ main: { goal: { ...goal, pacing } } }, { heartRateBpm: 98 })
      r.engage()
      r.ride(10)
      r.set({ heartRateBpm: 103 })
      r.ride(29)
      r.set({ heartRateBpm: goal.max })
      r.ride(60)
      expect(r.watts).toBe(70)
      for (let i = 0; i < 10; i++) {
        r.set({ heartRateBpm: 101 })
        r.ride(1)
        r.set({ heartRateBpm: 99 })
        r.ride(7)
      }
      expect(r.watts).toBe(70)
    },
  )

  it('eventually corrects a steady pulse just below the zone, even on a slow strap', () => {
    const r = rig({ main: { goal } }, { heartRateBpm: 98 })
    r.engage()
    r.ride(60)
    for (let t = 0; t < 180; t += 0.5) {
      r.set({ heartRateBpm: 95, heartRateAgeSeconds: t % 4 })
      r.ride(0.5)
      if (r.watts !== 70) break
    }
    expect(r.watts).toBe(75)
    expect(r.state.last!.heartRateAgeSeconds).toBeLessThanOrEqual(3)
  })

  it.each([
    [92, 5, 96, 1, 1],
    [95, 55, 96, 1, 1],
    [101, 1, 99, 7, 0],
    [101, 25, 99, 10, -1],
  ])(
    'reacts to repeated %i bpm for %i s with %i bpm for %i s between',
    (outside, seconds, inside, gap, direction) => {
      for (const stepWatts of [1, 5, 10]) {
        const r = rig({ main: { goal } }, { heartRateBpm: 98 })
        r.engage({ device: { ...limits.device, stepWatts } })
        r.ride(10)
        for (let t = 0; t < 240; t += seconds + gap) {
          r.set({ heartRateBpm: outside })
          r.ride(seconds)
          const before = r.watts
          r.set({ heartRateBpm: inside })
          r.ride(gap)
          expect(r.watts).toBe(before)
        }
        expect(Math.sign(r.watts! - 70)).toBe(direction)
      }
    },
  )

  it('does not spend time at the lower bound on a single low packet', () => {
    const r = rig({ main: { goal } }, { heartRateBpm: goal.min })
    r.engage()
    r.ride(120)
    r.set({ heartRateBpm: 75 })
    r.ride(1)
    r.set({ heartRateBpm: goal.min })
    r.ride(120)
    expect(r.watts).toBe(70)
    r.set({ heartRateBpm: 94 })
    r.ride(65)
    expect(r.watts).toBe(75)
  })

  it.each([1, 5, 10])(
    'does not turn a single high reading into repeated drops on a %i W grid',
    (stepWatts) => {
      const r = rig({ main: { goal } }, { heartRateBpm: 99 })
      r.engage({ device: { ...limits.device, stepWatts } })
      r.ride(60)
      r.set({ heartRateBpm: 107 })
      r.ride(1)
      r.set({ heartRateBpm: 99 })
      r.ride(180)
      expect(r.watts).toBe(70)
      expect(r.view.pulse).toBe('holding')
      // A few normal packets in a long high stretch must not prevent a real correction.
      for (let i = 0; i < 40; i++) {
        r.set({ heartRateBpm: i % 10 ? 103 : 99 })
        r.ride(1)
      }
      expect(r.watts).toBe(70 - Math.max(5, stepWatts))
    },
  )
})

describe('handover to a pre-approved pulse goal', () => {
  const program = { restart: false, easyMaxBpm: 110 }
  const main = { goal: { ...guided, startWatts: 150 } }
  const plan = { warmup: { goal: { kind: 'power' as const, watts: 100 }, seconds: 60 }, main }

  it.each([1, 5, 10])(
    'does not stack a phase jump and start edits on the last %i W grid step',
    (stepWatts) => {
      const r = rig(plan, { heartRateBpm: 90 })
      r.engage({ program, device: { ...limits.device, stepWatts } })
      r.ride(15)
      expect(r.watts).toBe(70)
      r.send({ type: 'next' })
      r.tick()
      expect(r.watts).toBe(70)
      r.ride(31)
      expect(r.watts).toBe(80)
      for (const startWatts of [160, 170, 180]) {
        r.send({ type: 'change', now: { goal: { ...main.goal, startWatts } } })
        r.ride(1)
        expect(r.watts).toBe(80)
      }
      r.ride(31)
      expect(r.watts).toBe(90)
    },
  )

  it.each([0.25, 0.5, 1])(
    'waits for a rising pulse across the warm-up boundary at %s s ticks',
    (step) => {
      const r = rig(plan, { heartRateBpm: 78 })
      r.engage({ program })
      for (let t = 1; t <= 59; t++) {
        r.set({ heartRateBpm: Math.round(78 + t * 0.49) })
        r.ride(1, step)
      }
      const before = r.watts
      // Still below the easy band. Hold the ramp without reporting an excessive reading.
      expect(before).toBeLessThan(plan.warmup.goal.watts)
      expect(r.state.regulation.hold).toBeNull()
      r.ride(1, step)
      expect(r.watts).toBe(before)
      // The main goal is pre-approved. Once the rise stops, resume without a click.
      r.ride(100, step)
      expect(r.watts).toBeGreaterThan(before!)
      expect(r.view.control.on).toBe(true)
    },
  )

  it('keeps the first main step after a flat warm-up, even after a single high packet', () => {
    const r = rig(plan, { heartRateBpm: 90 })
    r.engage({ program })
    r.ride(58)
    r.set({ heartRateBpm: 118 })
    r.ride(1)
    r.set({ heartRateBpm: 90 })
    r.ride(1)
    expect(r.watts).toBe(110)
  })

  it('keeps a quick rise from prompting more watts on an early switch to the main goal', () => {
    const r = rig(plan, { heartRateBpm: 78 })
    r.engage({ program })
    for (let t = 1; t <= 43; t++) {
      r.set({ heartRateBpm: Math.round(78 + t * 0.7) })
      r.ride(1)
    }
    const before = r.watts
    r.send({ type: 'next' })
    r.tick()
    expect(r.watts).toBe(before)
    r.set({ heartRateBpm: guided.min })
    r.ride(120)
    expect(r.watts).toBe(before)
  })

  it('discards the warm-up trend after a pulse gap and does not bank the gap as low time', () => {
    const r = rig(plan, { heartRateBpm: 75 })
    r.engage({ program })
    for (let t = 1; t <= 54; t++) {
      r.set({ heartRateBpm: Math.round(75 + t * 0.6) })
      r.ride(1)
    }
    const before = r.watts
    r.set({ heartRateAgeSeconds: 4 })
    r.ride(6)
    expect(r.watts).toBe(before)
    expect(r.state.regulation.trend).toBeUndefined()
    r.set({ heartRateBpm: 95, heartRateAgeSeconds: 0 })
    r.ride(29)
    expect(r.watts).toBe(before! + guidedPacing.stepUpWatts)
    r.ride(2)
    expect(r.watts).toBe(before! + 2 * guidedPacing.stepUpWatts)
  })

  it('lets the pulse settle when just below the zone at the end of a light warm-up', () => {
    const r = rig(plan, { heartRateBpm: 90 })
    r.engage({ program })
    r.ride(59)
    const reached = r.watts
    r.set({ heartRateBpm: guided.min - 1 })
    r.ride(2)
    r.set({ heartRateBpm: guided.min + 2 })
    r.ride(120)
    expect(r.watts).toBe(reached)
  })

  it('uses the selected smaller step even on a direct jump far below the zone', () => {
    const r = rig({ ...plan, main: { goal: zone } }, { heartRateBpm: 90 })
    r.engage({ program })
    r.ride(10)
    r.send({ type: 'next' })
    r.tick()
    expect(r.watts).toBe(60 + zone.pacing.stepUpWatts)
  })
})

describe('synthetic pulse curves', () => {
  it.each(hearts)('reaches five zones sooner than before without overshooting: $name', (heart) => {
    for (const bounds of zones) {
      const slow = simulate(slowPacing, bounds, heart)
      const own = simulate(guidedPacing, bounds, heart)
      expect(own.reached).toBeLessThan(0.85 * slow.reached)
      expect(own.over).toBeLessThan(0.5)
      expect(own.turns).toBeLessThanOrEqual(1)
      expect(own.bpm).toBeGreaterThan(bounds[0] - 1)
    }
  })

  it('does not oscillate where the same figures taken literally do', () => {
    const heart = hearts[3]
    const literal = simulate({ ...guidedPacing, hysteresisBpm: 3 }, zones[1], heart)
    const own = simulate(guidedPacing, zones[1], heart)
    expect(literal.over).toBeGreaterThan(4)
    expect(literal.turns).toBeGreaterThan(1)
    expect(own.over).toBeLessThan(0.5)
    expect(own.turns).toBeLessThanOrEqual(1)
  })

  it('depends neither on the interval of the ticks nor on the grid of the trainer', () => {
    for (const step of [0.25, 1, 2, 4])
      for (const stepWatts of [1, 5, 10]) {
        const own = simulate(guidedPacing, zones[2], hearts[2], { step, stepWatts })
        expect(own.reached).toBeLessThan(720)
        expect(own.over).toBeLessThan(1)
        expect(own.turns).toBeLessThanOrEqual(1)
      }
  })
})

it('keeps every promise on 200 disturbed rides', () => {
  let raised = 0
  for (let ride = 1; ride <= 200; ride++) {
    let seed = ride * 7919
    const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const goal: PulseGoal = { ...guided, startWatts: 40 + Math.round(next() * 100) }
    let state = createWorkout({ main: { goal } })
    const device = { minWatts: 25, maxWatts: 600, stepWatts: [1, 3, 5, 10][ride % 4] }
    const gain = 0.2 + next() * 0.6
    let at = 0
    let bpm = 100
    let lastStep = -Infinity
    const send = (event: Event) => {
      const before = view(state).requested
      state = dispatch(state, event).state
      const request = state.requests.at(-1)
      if (!request || request.seq === before.seq) return
      const must = (holds: boolean, rule: string) => {
        if (!holds) throw new Error(`Ride ${ride} at ${at} s: ${rule}`)
      }
      if (request.reason === 'pulse-high')
        must(state.last!.heartRateBpm! > goal.max, 'reduction only above the zone')
      if (request.reason === 'pulse-low') {
        raised++
        const { powerW, heartRateBpm, heartRateAgeSeconds } = state.last!
        must(event.type === 'tick', 'only a tick raises')
        must(request.watts! - before.watts! <= 10, 'one step at most')
        must(at - lastStep >= 30, 'shortest interval')
        must(before.answer === 'confirmed', 'confirmed request')
        must(heartRateBpm! >= 35 && heartRateBpm! < goal.min, 'reading below the zone')
        must(heartRateAgeSeconds! <= 3, 'fresh reading')
        must(powerW! >= before.watts! / 2, 'pedalling')
        must(request.watts! <= 200, 'accepted watts')
      }
      lastStep = at
    }
    for (let i = 0; i < 900; i++) {
      at += [0.5, 1, 1, 2][Math.floor(next() * 4)]
      const target = view(state).requested.watts ?? 80
      bpm += (125 + (target - 130) * gain - bpm) * 0.02
      const odd = next()
      send({
        type: 'tick',
        atMs: at * 1000,
        activeSeconds: at,
        riding: true,
        connected: next() > 0.001,
        powerW: next() < 0.01 ? 0 : target * (0.85 + next() * 0.3),
        heartRateBpm:
          odd < 0.01
            ? undefined
            : odd < 0.02
              ? 20
              : odd < 0.04
                ? 200
                : odd < 0.06
                  ? 60
                  : Math.round(bpm),
        heartRateAgeSeconds: next() < 0.02 ? undefined : next() * 3.5,
      })
      const { control, requested, section } = view(state)
      if (requested.answer === 'pending' && next() < 0.5)
        send({ type: 'answer', seq: requested.seq, ok: true })
      if (!control.on)
        send({ type: 'engage', at: section, atMs: at * 1000, acceptedMaxWatts: 200, device })
    }
  }
  expect(raised).toBeGreaterThan(300)
}, 60_000)
