import { describe, expect, it } from 'vitest'
import { decodeWorkout, storeWorkout, type Limits, type Plan } from '.'
import { free, limits, rig, watts, zone } from './testing'

// Invented numbers for the tests, no training advice.
type Rig = ReturnType<typeof rig>
const step = (r: Rig, ...steps: (1 | -1)[]) =>
  steps.map((by) => r.send({ type: 'adjust', by })).find((refused) => refused)
const targets = (r: Rig) => r.state.requests.map(({ watts }) => watts)
const grid = (stepWatts: number, minWatts = stepWatts) => ({
  device: { minWatts, maxWatts: 600, stepWatts },
})
const gentle = { program: { restart: true } }
const plan: Plan = {
  warmup: { goal: watts(90), seconds: 10 },
  main: { goal: watts(120), seconds: 600 },
  cooldown: { goal: watts(70), seconds: 60 },
}
function riding(own: Partial<Limits> = {}, main = plan.main) {
  const r = rig({ main })
  expect(r.engage(own)).toBeUndefined()
  r.ride(5)
  return r
}
/** Stopped at the full target, back on the pedals and switched on again. */
function returning(seconds: number) {
  const r = riding(gentle)
  r.ride(30)
  expect(r.watts).toBe(120)
  r.set({ riding: false })
  r.ride(5)
  r.set({ riding: true })
  r.ride(1)
  expect(r.engage(gentle)).toBeUndefined()
  r.tick()
  r.ride(seconds)
  expect(r.watts).toBeLessThan(115)
  return r
}

describe('trainer shifts', () => {
  const up = { type: 'shift', by: 1 } as const
  const down = { type: 'shift', by: -1 } as const
  const pulse = { ...plan.main, goal: zone }

  it('raises the fixed goal from the rider’s wish during the return ramp', () => {
    const r = returning(1)
    const previous = r.watts!
    for (const watts of [125, 130, 135]) {
      expect(r.send(up)).toBeUndefined()
      r.tick()
      expect(r.view.adjustable?.watts).toBe(watts)
    }
    expect(r.watts).toBe(previous)
    r.ride(60)
    expect(r.watts).toBe(135)
  })

  it('accepts a deliberate in-zone step once the first return load is confirmed', () => {
    const r = riding({}, pulse)
    r.set({ riding: false })
    r.ride(5)
    r.set({ riding: true })
    r.ride(1)
    expect(r.engage(gentle)).toBeUndefined()
    r.tick()
    const first = r.watts!
    expect(first).toBeLessThan(120)
    expect(r.send(up)).toBeUndefined()
    r.tick()
    r.ride(20)
    expect(r.watts).toBe(first + 5)
    expect(r.view.goal).toEqual(zone)
  })

  it.each([2, 70])(
    'distinguishes a new lighter load from one that held the zone for %i s',
    (seconds) => {
      const r = riding({ program: { restart: false } }, pulse)
      r.send(down)
      r.ride(seconds)
      r.set({ riding: false })
      r.ride(5)
      r.set({ riding: true, heartRateBpm: 105 })
      r.ride(1)
      expect(r.engage(gentle)).toBeUndefined()
      r.tick()
      r.ride(105)
      // Only a load that already held the zone warrants waiting for the pulse to catch up.
      expect(r.watts).toBe(seconds === 2 ? 120 : 115)
    },
  )

  it('resumes slow correction just below the zone after shifting down', () => {
    const r = riding({}, pulse)
    r.set({ heartRateBpm: 118 })
    r.tick()
    r.send(down)
    expect(r.watts).toBe(115)
    r.ride(65)
    expect(r.watts).toBe(120)
  })

  it('moves a fixed target one step, keeping fine adjustment and the cap', () => {
    const r = riding({ acceptedMaxWatts: 128 })
    r.send(up)
    r.tick()
    expect(r.watts).toBe(125)
    step(r, 1)
    r.tick()
    expect(r.watts).toBe(126)
    r.send(up)
    r.tick()
    expect(r.watts).toBe(128)
    expect(r.send(up)).toBe('invalid-limits')
    r.send(down)
    expect(r.watts).toBe(123)
  })

  it('keeps the zone, section end and cooldown, then regulates from the shifted watts', () => {
    const r = rig({ main: pulse, cooldown: plan.cooldown })
    r.engage()
    r.ride(5)
    const before = r.view
    r.send(up)
    expect(r.watts).toBe(120)
    r.tick()
    expect(r.watts).toBe(125)
    r.send(down)
    expect(r.watts).toBe(120)
    expect(r.view).toMatchObject({
      goal: zone,
      section: before.section,
      remainingSeconds: 595,
      next: 'cooldown',
    })
    r.set({ heartRateBpm: 105 })
    r.ride(58)
    r.send(down)
    r.ride(5)
    expect(r.watts).toBe(115)
    r.ride(60)
    expect(r.watts).toBe(120)
    r.set({ heartRateBpm: 140 })
    r.ride(31)
    expect(r.watts).toBe(115)
    expect(r.state.sections).toHaveLength(1)
    expect(decodeWorkout(storeWorkout(r.state)).ok).toBe(true)
  })

  it.each([{ heartRateBpm: 130 }, { heartRateAgeSeconds: 4 }, { powerW: 0 }])(
    'does not bank a shift through %o, but still allows easing off',
    (reading) => {
      const r = riding({}, pulse)
      r.send(up)
      r.set(reading)
      r.tick()
      expect(r.send(up)).toBeTruthy()
      r.set({ heartRateBpm: 125, heartRateAgeSeconds: 0, powerW: 120 })
      r.ride(2)
      expect(r.watts).toBe(120)
      r.set(reading)
      r.tick()
      expect(r.send(down)).toBeUndefined()
      expect(r.watts).toBe(115)
    },
  )

  it('respects the grid and never arms or stacks increases', () => {
    const r = rig({ main: pulse })
    expect(r.send(up)).toBe('not-engaged')
    r.engage({ ...grid(4), acceptedMaxWatts: 127 })
    expect(r.send(up)).toBe('not-engaged')
    r.tick()
    r.mute()
    r.send(up)
    r.tick()
    expect(r.watts).toBe(124)
    expect(r.send(up)).toBeTruthy()
    r.send(down)
    expect(r.watts).toBe(116)
    r.send({ type: 'disengage' })
    expect(r.send(up)).toBe('not-engaged')
    expect(r.watts).toBeNull()
  })
})

describe('one watt for the running main part', () => {
  it('corrects the goal in place', () => {
    const r = rig(plan)
    r.engage()
    r.ride(30)
    const { section, elapsedSeconds, remainingSeconds, control } = r.view
    const { cooldown } = r.state
    expect(step(r, 1)).toBeUndefined()
    // More waits for the checks of a tick, less applies in the command itself.
    expect(r.watts).toBe(120)
    r.tick()
    expect(r.watts).toBe(121)
    step(r, -1, -1)
    expect(r.watts).toBe(119)
    expect(r.view).toMatchObject({
      section,
      elapsedSeconds,
      remainingSeconds,
      control,
      goal: watts(119),
    })
    expect(r.state.cooldown).toBe(cooldown)
    expect(r.state.sections).toHaveLength(2)
    expect(r.state.requests.at(-1)).toMatchObject({ watts: 119, reason: 'goal', phase: 'main' })
    r.ride(580)
    expect(r.view).toMatchObject({ phase: 'cooldown', section: { from: 610 } })
  })

  it('is refused anywhere else and then leaves the state alone', () => {
    const off = rig({ main: plan.main })
    const warmup = rig(plan)
    warmup.engage()
    const pulse = rig({ main: { goal: zone } })
    pulse.engage()
    pulse.ride(5)
    const open = rig({ main: { goal: free } })
    const over = riding()
    over.send({ type: 'free' })
    const activating = rig({ main: plan.main })
    activating.mute()
    activating.engage()
    for (const [r, refused] of [
      [off, 'not-engaged'],
      [warmup, 'wrong-phase'],
      [pulse, 'wrong-phase'],
      [open, 'wrong-phase'],
      [over, 'finished'],
      [activating, 'not-engaged'],
    ] as const) {
      const { state } = r
      expect(r.view.adjustable).toBeNull()
      expect([step(r, 1), step(r, -1)]).toEqual([refused, refused])
      expect(r.state).toBe(state)
    }
    const r = riding()
    expect(r.send({ type: 'adjust', by: 1, at: { phase: 'main', from: 1 } })).toBe('outdated')
  })

  it('ends at the accepted limit and at the range of the trainer', () => {
    const r = riding({ acceptedMaxWatts: 121 })
    expect(step(r, 1)).toBeUndefined()
    r.tick()
    expect(step(r, 1)).toBe('invalid-limits')
    expect(r.view.adjustable).toEqual({ watts: 121, lowestWatts: 30, highestWatts: 121 })
    const low = riding({ device: { minWatts: 120, maxWatts: 600, stepWatts: 1 } })
    expect(step(low, -1)).toBe('invalid-limits')
    // From a goal above the limit, less is less than what applies.
    const capped = riding({ acceptedMaxWatts: 100 })
    step(capped, -1)
    expect(capped.watts).toBe(99)
    expect(capped.engage({ acceptedMaxWatts: 180 })).toBeUndefined()
    capped.ride(5)
    expect(capped.watts).toBe(99)
  })

  it('never runs out of steps and stays small and readable', () => {
    const r = riding()
    for (let i = 0; i < 500; i++) {
      expect(step(r, Math.floor(i / 25) % 2 ? -1 : 1)).toBeUndefined()
      r.ride(0.5)
    }
    expect(r.view).toMatchObject({ goal: watts(120), requested: { watts: 120, seq: 501 } })
    expect(r.state.sections).toHaveLength(1)
    const stored = storeWorkout(r.state)
    expect(decodeWorkout(JSON.parse(JSON.stringify(stored)))).toEqual({ ok: true, workout: stored })
    r.reload()
    expect(r.view).toMatchObject({ goal: watts(120), section: { from: 0 }, control: { on: false } })
  })
})

describe('less while an increase still waits', () => {
  it('only counts against steps that wait for an answer', () => {
    for (const own of [{}, gentle]) {
      const r = riding(own)
      r.ride(30)
      r.mute()
      step(r, 1)
      r.tick()
      const { seq } = r.view.requested
      step(r, 1, 1)
      r.tick()
      step(r, -1)
      r.tick()
      expect(r.view).toMatchObject({ goal: watts(122), requested: { watts: 121 } })
      expect(r.view.requested.answer).toBe('pending')
      r.send({ type: 'answer', seq, ok: true })
      r.ride(3)
      expect(r.watts).toBe(122)
    }
  })

  it.each([0, 2, 4, 6])('ends the gentle return for good, %i s after switching on', (seconds) => {
    const r = returning(seconds)
    const reached = r.watts!
    expect(step(r, -1)).toBeUndefined()
    expect(r.watts).toBe(reached)
    expect(r.view.goal).toEqual(watts(reached))
    r.ride(60)
    expect(r.watts).toBe(reached)
    step(r, 1)
    r.ride(5)
    expect(r.watts).toBe(reached + 1)
  })

  it('ends it even after steps up and with an answer on its way', () => {
    const r = returning(1)
    const accepted = r.watts!
    r.mute()
    r.ride(3)
    expect(r.watts).toBe(accepted + 5)
    const { seq } = r.view.requested
    step(r, 1, 1, -1)
    // The unanswered part of the return is an increase as well.
    expect(r.view).toMatchObject({ goal: watts(accepted), requested: { watts: accepted } })
    r.send({ type: 'answer', seq, ok: true })
    r.send({ type: 'answer', seq: seq + 1, ok: true })
    r.ride(30)
    expect(r.watts).toBe(accepted)
  })

  it('goes on returning towards one watt more', () => {
    const r = returning(1)
    step(r, 1)
    r.ride(60)
    expect(r.watts).toBe(121)
  })

  it('gives up what waits for the pedals, whenever they come back', () => {
    for (const own of [{}, gentle])
      for (const back of [false, true]) {
        const r = riding(own)
        r.ride(30)
        r.set({ powerW: 20 })
        r.ride(1)
        step(r, 1, 1, 1)
        r.ride(1)
        expect(r.view).toMatchObject({ hold: 'not-pedalling', goal: watts(123) })
        if (back) {
          // Power returns with the very reading that belongs to the press.
          const { last } = r.state
          r.send({ type: 'tick', ...last!, powerW: 120, beforeEdit: true })
        }
        step(r, -1)
        r.follow()
        r.ride(30)
        expect(r.view.goal).toEqual(watts(120))
        expect(targets(r).filter((w) => w! > 120)).toEqual([])
      }
  })

  it('takes back an unanswered step when the pedals stop', () => {
    const r = riding()
    r.mute()
    step(r, 1)
    r.tick()
    step(r, 1, 1)
    r.set({ powerW: 0 })
    r.ride(1)
    step(r, -1)
    expect(r.view).toMatchObject({ goal: watts(120), requested: { watts: 120 } })
  })
})

describe('a silent trainer on a grid of 5 W', () => {
  it('gets less at once and more only after its answer', () => {
    const r = riding(grid(5))
    r.mute()
    step(r, 1, 1, 1, 1)
    r.tick()
    expect(targets(r)).toEqual([120])
    step(r, 1)
    r.tick()
    expect(targets(r)).toEqual([120, 125])
    for (let i = 0; i < 6; i++) {
      step(r, i % 2 ? 1 : -1)
      r.tick()
    }
    // 125 W is wished for again, but it waits behind the unanswered 120 W.
    expect(targets(r)).toEqual([120, 125, 120])
    expect(r.view).toMatchObject({ goal: watts(125), hold: 'unanswered' })
    r.send({ type: 'answer', seq: 2, ok: true })
    r.tick()
    expect(r.watts).toBe(120)
    r.send({ type: 'answer', seq: 3, ok: true })
    r.tick()
    expect(targets(r)).toEqual([120, 125, 120, 125])
  })

  it('still ends the control after ten seconds, however often the rider presses', () => {
    const r = riding(grid(5))
    r.mute()
    step(r, 1, 1, 1, 1, 1)
    r.tick()
    for (let i = 0; i < 19; i++) {
      r.ride(0.5)
      step(r, i % 2 ? 1 : -1)
    }
    expect(r.view.control.on).toBe(true)
    r.ride(0.5)
    expect(r.view.control).toEqual({ on: false, reason: 'device-silent' })
    const { goal } = r.view
    expect(step(r, 1)).toBe('not-engaged')
    expect(r.view.goal).toEqual(goal)
  })
})

describe('together with other changes', () => {
  it('counts from what applies, not from an increase given up in the editor', () => {
    const r = riding({}, { goal: watts(100), seconds: 600 })
    r.set({ powerW: 0 })
    r.ride(1)
    r.send({ type: 'change', now: { goal: watts(160) } })
    r.send({ type: 'change', now: { goal: watts(140) } })
    r.follow()
    r.ride(1)
    expect(r.view.adjustable!.watts).toBe(100)
    step(r, 1)
    r.ride(5)
    expect(r.view).toMatchObject({ goal: watts(101), requested: { watts: 101 } })
  })

  it('gives the way up to a new goal a gentle climb that less ends', () => {
    const r = riding(gentle)
    r.ride(30)
    r.send({ type: 'change', now: { goal: watts(160), seconds: 300 } })
    r.ride(5)
    const reached = r.watts!
    expect(reached).toBeLessThan(150)
    step(r, -1)
    r.ride(30)
    expect(r.watts).toBe(reached)
  })

  it('leaves the bound of the cooldown alone', () => {
    const r = riding({}, plan.main)
    step(r, -1, -1)
    r.send({ type: 'cooldown', phase: { goal: watts(150), seconds: 60 } })
    r.ride(10)
    expect(r.watts).toBe(118)
  })
})

it('keeps its promises in random rides', () => {
  let discards = 0
  let sums = 0
  for (let seed = 1; seed <= 150; seed++) {
    let random = seed
    const next = () => (random = (random * 16807) % 2147483647) / 2147483647
    const chance = (p: number) => next() < p
    const own: Partial<Limits> = {
      acceptedMaxWatts: 110 + Math.floor(next() * 60),
      ...grid([1, 1, 3, 5, 10][Math.floor(next() * 5)]),
      ...(chance(0.5) && gentle),
    }
    const r = rig({ main: { goal: watts(120), seconds: 9000 }, cooldown: plan.cooldown })
    r.engage(own)
    /** After an increase was given up, nothing may rise above this until the rider asks for more. */
    let most = Infinity
    const must = (holds: boolean, rule: string) => {
      if (!holds) throw new Error(`Seed ${seed} at ${r.state.clock} s: ${rule}`)
    }
    for (let i = 0; i < 300; i++) {
      if (chance(0.05)) r.set({ powerW: 0 })
      else if (chance(0.3)) r.follow()
      if (chance(0.01)) {
        r.set({ riding: false })
        r.ride(1)
        r.set({ riding: true })
      }
      r.ride(0.5)
      must((r.watts ?? 0) <= most, 'nothing given up comes back')
      if (!r.view.control.on) {
        const { goal } = r.view
        must(step(r, 1) === 'not-engaged' && r.view.goal === goal, 'no wish while switched off')
        r.follow()
        r.ride(0.5)
        if (!r.engage(own)) most = Infinity
        continue
      }
      while (chance(0.5)) {
        const by = chance(0.5) ? 1 : -1
        const { state, view: old } = r
        const before = old.adjustable!
        const refused = step(r, by)
        const now = r.view
        if (refused) {
          must(refused === 'invalid-limits' && r.state === state, 'only the range refuses')
          continue
        }
        const goal = now.goal.kind === 'power' ? now.goal.watts : NaN
        const [asked, was] = [now.requested.watts!, old.requested.watts!]
        must(asked <= was, 'a step itself raises nothing')
        must(goal <= before.highestWatts && goal >= before.lowestWatts, 'goal within the range')
        must(now.section.from === old.section.from, 'the section stays')
        must(now.remainingSeconds === old.remainingSeconds, 'the planned end stays')
        must(r.state.sections.length === 1 && r.state.cooldown === state.cooldown, 'the plan stays')
        if (by > 0) {
          must(goal === before.watts + 1, 'one watt more')
          most = Infinity
        } else if (r.state.last!.powerW === 0 && goal - asked >= own.device!.stepWatts)
          must(false, 'nothing waits for the pedals after less')
        else if (goal === before.watts - 1) sums++
        else {
          must(goal < before.watts - 1 && goal <= was, 'less never waits for more')
          discards++
          most = goal
        }
      }
    }
    must(decodeWorkout(storeWorkout(r.state)).ok, 'every state can be stored')
  }
  expect(sums).toBeGreaterThan(1000)
  expect(discards).toBeGreaterThan(50)
})
