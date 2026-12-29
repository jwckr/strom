import { describe, expect, it } from 'vitest'
import {
  createWorkout,
  decodeWorkout,
  dispatch,
  planProblems,
  recordBounds,
  slowPacing,
  storeWorkout,
  view,
  type Plan,
  type WorkoutState,
} from '.'
import { free, limits, rig, watts, zone } from './testing'

describe('phases', () => {
  const plan: Plan = {
    warmup: { goal: watts(80), seconds: 60 },
    main: { goal: watts(150), seconds: 120 },
    cooldown: { goal: watts(70), seconds: 30 },
  }

  it('runs warm-up, main part and cooldown on active time, then rides on freely', () => {
    const r = rig(plan)
    expect(r.engage()).toBeUndefined()
    r.ride(59)
    expect(r.view).toMatchObject({ phase: 'warmup', remainingSeconds: 1, next: 'main' })
    expect(r.watts).toBe(80)
    r.ride(1)
    expect(r.view.phase).toBe('main')
    expect(r.watts).toBe(150)
    r.ride(120)
    expect(r.watts).toBe(70)
    r.ride(30)
    expect(r.view).toMatchObject({
      phase: 'free',
      next: null,
      control: { on: false, reason: 'completed' },
    })
    expect(r.watts).toBeNull()
    r.ride(100)
    expect(r.state.sections.map(({ phase, from, to }) => [phase, from, to])).toEqual([
      ['warmup', 0, 60],
      ['main', 60, 180],
      ['cooldown', 180, 210],
      ['free', 210, undefined],
    ])
    expect(r.engage()).toBe('finished')
  })

  it('needs neither warm-up nor cooldown', () => {
    const r = rig({ main: { goal: free } })
    r.ride(600)
    expect(r.view).toMatchObject({
      phase: 'main',
      endsManually: true,
      remainingSeconds: null,
      next: 'free',
    })
    expect(r.state.requests).toHaveLength(0)
  })

  it('leaves an open main part only by hand', () => {
    const r = rig({ main: { goal: watts(150) }, cooldown: { goal: watts(70), seconds: 60 } })
    r.engage()
    r.ride(5000, 1)
    expect(r.view).toMatchObject({ phase: 'main', endsManually: true })
    expect(r.send({ type: 'cooldown' })).toBeUndefined()
    r.ride(1)
    expect(r.watts).toBe(70)
    expect(r.state.sections.at(-1)).toMatchObject({ phase: 'cooldown', begunBy: 'rider', from: 5000 })
  })

  it('skips to a cooldown that was not planned, but never invents one', () => {
    const r = rig({ main: { goal: watts(150) } })
    expect(r.send({ type: 'cooldown' })).toBe('no-cooldown')
    expect(r.send({ type: 'cooldown', phase: { goal: free } })).toBeUndefined()
    expect(r.view).toMatchObject({ phase: 'cooldown', endsManually: true })
    expect(r.send({ type: 'cooldown' })).toBe('wrong-phase')
    expect(r.send({ type: 'next' })).toBeUndefined()
    expect(r.view.phase).toBe('free')
    for (const type of ['next', 'cooldown', 'free'] as const) expect(r.send({ type })).toBe('finished')
  })

  it('never raises the watts for a cooldown', () => {
    const r = rig({ main: { goal: watts(60) }, cooldown: { goal: watts(100) } })
    r.engage()
    r.ride(5)
    r.send({ type: 'cooldown' })
    r.ride(5)
    expect(r.watts).toBe(60)
    expect(r.view.limitedBy).toBe('earlier-request')
  })

  it('starts in the middle of a free ride', () => {
    const state = createWorkout(plan, 1200)
    expect(view(state)).toMatchObject({ elapsedSeconds: 0, remainingSeconds: 60 })
    expect(state.sections[0].from).toBe(1200)
  })

  it('stops the phase clock during a pause', () => {
    const r = rig(plan)
    r.ride(30)
    r.set({ riding: false })
    r.ride(3600, 1)
    expect(r.view).toMatchObject({ phase: 'warmup', remainingSeconds: 30 })
  })

  it('keeps planned boundaries when a late tick skips several phases', () => {
    const r = rig(plan)
    r.engage()
    r.ride(1)
    r.jump(1000)
    expect(r.state.sections.map(({ from }) => from)).toEqual([0, 60, 180, 210])
    // One release instead of the skipped targets.
    expect(r.state.requests.map((q) => q.watts)).toEqual([80, null])
  })
})

describe('changes from now on', () => {
  it('closes the ridden section and leaves it untouched', () => {
    const r = rig({ main: { goal: watts(150), seconds: 600 } })
    r.engage()
    r.ride(100)
    const before = r.state.requests
    expect(r.send({ type: 'change', now: { goal: watts(130), seconds: 50 } })).toBeUndefined()
    r.ride(1)
    expect(r.watts).toBe(130)
    expect(r.view.remainingSeconds).toBe(49)
    expect(r.state.sections).toEqual([
      { phase: 'main', goal: watts(150), seconds: 600, begunBy: 'plan', from: 0, to: 100 },
      { phase: 'main', goal: watts(130), seconds: 50, begunBy: 'change', from: 100 },
    ])
    expect(r.state.requests.slice(0, before.length)).toEqual(before)
  })

  it('replaces later phases without interrupting the present one', () => {
    const r = rig({ warmup: { goal: watts(80), seconds: 60 }, main: { goal: watts(150) } })
    r.engage()
    r.ride(10)
    r.send({
      type: 'change',
      main: { goal: watts(100), seconds: 10 },
      cooldown: { goal: free, seconds: 5 },
    })
    expect(r.state.sections).toHaveLength(1)
    r.ride(50)
    expect(r.watts).toBe(100)
    expect(r.send({ type: 'change', main: { goal: free } })).toBe('wrong-phase')
    r.send({ type: 'change', cooldown: null })
    r.ride(10)
    expect(r.view.phase).toBe('free')
  })

  it.each(
    [120, 125, 130].flatMap((bpm) =>
      [100, 140].flatMap((power) => [true, false].map((skip) => ({ bpm, power, skip }))),
    ),
  )(
    'carries $power W into the pulse phase at $bpm bpm without a step (skip=$skip)',
    ({ bpm, power, skip }) => {
      const r = rig(
        { warmup: { goal: watts(power), seconds: 5 }, main: { goal: zone } },
        { heartRateBpm: bpm },
      )
      expect(r.engage()).toBeUndefined()
      r.ride(3)
      expect(r.view.requested.answer).toBe('confirmed')
      if (skip) expect(r.send({ type: 'next' })).toBeUndefined()
      r.ride(3)
      expect(r.view).toMatchObject({
        phase: 'main',
        pulse: 'holding',
        requested: { watts: power, answer: 'confirmed' },
      })
      expect(r.state.requests.map((req) => req.watts)).toEqual([power])
      r.ride(66)
      expect(r.watts).toBe(power)
      r.set({ heartRateBpm: 105 })
      r.ride(62)
      expect(r.watts).toBe(power + zone.pacing.stepUpWatts)
    },
  )

  it('takes over new pulse bounds at the present watts', () => {
    const r = rig({ main: { goal: zone } })
    r.engage()
    r.ride(5)
    r.send({ type: 'change', now: { goal: { ...zone, min: 122, max: 128 } } })
    r.ride(5)
    expect(r.state.requests).toHaveLength(1)
    expect(r.view).toMatchObject({ pulse: 'holding', goal: { min: 122 } })
  })

  it('switches nothing on and rejects unusable input as a whole', () => {
    const r = rig({ main: { goal: free } })
    expect(r.send({ type: 'change', now: { goal: watts(NaN) }, cooldown: { goal: free } })).toBe(
      'invalid-plan',
    )
    expect(r.view.next).toBe('free')
    r.send({ type: 'change', now: { goal: watts(120) } })
    r.ride(60)
    expect(r.watts).toBeNull()
    expect(r.state.sections.at(-1)!.goal).toEqual(watts(120))
  })

  it('leaves the plan at once', () => {
    const r = rig({ main: { goal: watts(150) }, cooldown: { goal: watts(80) } })
    r.engage()
    r.ride(5)
    r.send({ type: 'free' })
    expect(r.view).toMatchObject({ phase: 'free', control: { on: false, reason: 'rider' } })
    expect(r.watts).toBeNull()
  })
})

describe('another plan in the same ride', () => {
  const plan = { warmup: { goal: watts(90), seconds: 5 }, main: { goal: zone } }
  const again = (r: ReturnType<typeof rig>, next: Plan = plan) => r.send({ type: 'change', plan: next })

  it.each(['the planned end', 'free'])('begins switched off after %s and keeps every section', (how) => {
    const r = rig({ main: { goal: watts(150), seconds: 30 } })
    r.engage()
    r.ride(how === 'free' ? 20 : 31)
    if (how === 'free') {
      r.send({ type: 'free' })
      r.ride(2)
    }
    const ridden = r.state.sections
    const { clock } = r.state
    expect(r.send({ type: 'change', now: { goal: watts(100) } })).toBe('finished')
    expect(again(r)).toBeUndefined()
    expect(r.state.sections.slice(0, -1)).toEqual([...ridden.slice(0, -1), { ...ridden[1], to: clock }])
    expect(r.view).toMatchObject({
      phase: 'warmup',
      section: { phase: 'warmup', from: clock },
      control: { on: false, reason: 'not-engaged' },
      requested: { watts: null },
    })
    r.ride(6)
    expect(r.view).toMatchObject({ phase: 'main', goal: zone, requested: { watts: null } })
    // Neither the old watts nor an old bound reach into the new plan.
    expect(r.engage()).toBeUndefined()
    expect(r.watts).toBe(zone.startWatts)
    r.reload()
    expect(r.view.phase).toBe('main')
    expect(storeWorkout(r.state).version).toBe(3)
  })

  it('refuses a running plan, an outdated section, a bad plan and too many sections', () => {
    const r = rig({ main: { goal: watts(150), seconds: 30 } })
    const at = r.view.section
    const before = r.state
    expect(again(r)).toBe('wrong-phase')
    expect(r.state).toBe(before)
    r.ride(31)
    expect(r.send({ type: 'change', plan, at })).toBe('outdated')
    expect(again(r, { main: { goal: watts(0) } })).toBe('invalid-plan')
    let refused
    while (!(refused = again(r, { main: { goal: watts(100) } }))) {
      r.ride(0.5)
      r.send({ type: 'free' })
      r.ride(0.5)
    }
    expect(refused).toBe('too-many-changes')
    expect(r.state.sections.length).toBeGreaterThanOrEqual(recordBounds.sections)
    r.reload()
  })

  it('stays readable in any order of commands, also within one instant', () => {
    let seed = 5
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    let newer = 0
    for (let n = 0; n < 200; n++) {
      const r = rig({
        main: { goal: watts(100), seconds: 3 },
        cooldown: { goal: watts(80), seconds: 2 },
      })
      for (let i = 0; i < 25; i++) {
        const pick = Math.floor(random() * 7)
        if (pick === 0) r.send({ type: 'free' })
        else if (pick === 1) r.send({ type: 'next' })
        else if (pick === 2) r.send({ type: 'cooldown', phase: { goal: watts(70), seconds: 2 } })
        else if (pick === 3) r.send({ type: 'change', now: { goal: watts(90), seconds: 4 } })
        else if (pick < 6) again(r, random() < 0.5 ? plan : { main: { goal: zone, seconds: 2 } })
        else r.ride(random() < 0.5 ? 0.5 : 3)
        const { sections } = r.state
        const stored = storeWorkout(r.state)
        if (stored.version === 3) newer++
        expect(decodeWorkout(JSON.parse(JSON.stringify(stored)))).toEqual({ ok: true, workout: stored })
        r.reload()
        expect(r.state.sections).toEqual(sections)
      }
    }
    expect(newer).toBeGreaterThan(500)
  })
})

describe('limits', () => {
  it('asks for nothing before the rider switches it on', () => {
    const r = rig({ main: { goal: watts(150) } })
    r.ride(600)
    expect(r.state.requests).toHaveLength(0)
    expect(r.view.control).toEqual({ on: false, reason: 'not-engaged' })
  })

  it.each([
    [{ acceptedMaxWatts: 180 }, 500, 180, 'accepted'],
    [{ acceptedMaxWatts: 800 }, 700, 600, 'device-max'],
    [{ acceptedMaxWatts: 180 }, 10, 30, 'device-min'],
    [{ acceptedMaxWatts: 180 }, 150, 150, null],
  ] as const)('%o turns %i into %i W', (own, goal, expected, limitedBy) => {
    const r = rig({ main: { goal: watts(goal) } })
    r.engage(own)
    r.ride(1)
    expect(r.watts).toBe(expected)
    expect(r.view.limitedBy).toBe(limitedBy)
  })

  it('rounds down to the grid of the trainer', () => {
    const r = rig({ main: { goal: watts(200) } })
    r.engage({ acceptedMaxWatts: 178, device: { minWatts: 25, maxWatts: 600, stepWatts: 10 } })
    r.ride(1)
    expect(r.watts).toBe(175)
  })

  it('applies a lower limit immediately and a higher one after a new confirmation', () => {
    const r = rig({ main: { goal: watts(170) } })
    r.engage()
    r.ride(5)
    r.engage({ acceptedMaxWatts: 140 })
    r.ride(1)
    expect(r.watts).toBe(140)
    r.engage({ acceptedMaxWatts: 160 })
    r.ride(1)
    expect(r.watts).toBe(160)
    expect(r.engage({ device: { ...limits.device, minWatts: 100 } })).toBe('invalid-limits')
    expect(r.view.control).toEqual({ on: true, acceptedMaxWatts: 160 })
  })

  it.each([
    { acceptedMaxWatts: 0 },
    { acceptedMaxWatts: NaN },
    { acceptedMaxWatts: Infinity },
    { acceptedMaxWatts: 20 },
    { device: { minWatts: 100, maxWatts: 50, stepWatts: 1 } },
    { device: { minWatts: 0, maxWatts: 500, stepWatts: 0 } },
    { device: { minWatts: 0, maxWatts: 500, stepWatts: 25 } },
  ])('refuses %o', (own) => {
    const r = rig({ main: { goal: watts(150) } })
    expect(r.engage(own)).toBe('invalid-limits')
    r.ride(5)
    expect(r.state.requests).toHaveLength(0)
  })

  it.each([
    [{ connected: false }, 'disconnected'],
    [{ riding: false }, 'not-riding'],
    [{ powerW: 0 }, 'no-power'],
    [{ powerW: undefined }, 'no-power'],
  ] as const)('refuses to switch on with %o', (live, refused) => {
    expect(rig({ main: { goal: watts(150) } }, live).engage()).toBe(refused)
  })
})

describe('pulse regulation', () => {
  const steps = (state: WorkoutState) => state.requests.map(({ watts, reason }) => [watts, reason])

  it('raises one step per full interval below the zone', () => {
    const r = rig({ main: { goal: zone } }, { heartRateBpm: 110 })
    r.engage()
    r.ride(60)
    expect(steps(r.state)).toEqual([[120, 'goal']])
    r.ride(1)
    expect(steps(r.state).at(-1)).toEqual([125, 'pulse-low'])
    r.ride(59)
    expect(r.watts).toBe(125)
    r.ride(2)
    expect(r.watts).toBe(130)
  })

  it('lowers sooner than it raises, down to the minimum of the trainer', () => {
    const r = rig({ main: { goal: { ...zone, startWatts: 40 } } })
    r.engage()
    r.ride(1)
    r.set({ heartRateBpm: 150 })
    r.ride(31)
    expect(steps(r.state)).toEqual([
      [40, 'goal'],
      [35, 'pulse-high'],
    ])
    r.ride(300)
    expect(r.watts).toBe(30)
    expect(r.view).toMatchObject({ pulse: 'lowering', hold: 'at-limit', limitedBy: 'device-min' })
  })

  it('stops at the accepted watts, however low the pulse stays', () => {
    const r = rig({ main: { goal: zone } }, { heartRateBpm: 90 })
    r.engage({ acceptedMaxWatts: 133 })
    r.ride(3600)
    expect(steps(r.state).map(([w]) => w)).toEqual([120, 125, 130, 133])
    expect(r.view).toMatchObject({ hold: 'at-limit', limitedBy: 'accepted' })
  })

  it('does not react to beats around either bound', () => {
    const r = rig({ main: { goal: zone } })
    r.engage()
    r.ride(1)
    for (let i = 0; i < 600; i++) {
      r.set({ heartRateBpm: i % 2 ? 118 : 121 })
      r.ride(1)
    }
    expect(r.state.requests).toHaveLength(1)
    expect(r.view.pulse).toBe('holding')
    r.set({ heartRateBpm: 116 })
    r.ride(1)
    expect(r.view.pulse).toBe('raising')
    // Inside the zone the correction ends without waiting for another step.
    r.set({ heartRateBpm: 120 })
    r.ride(120)
    expect(r.state.requests).toHaveLength(1)
  })

  it('still lowers if single beats drop out of a high pulse', () => {
    const r = rig({ main: { goal: zone } })
    r.engage()
    r.ride(1)
    for (let i = 0; i < 45; i++) {
      r.set({ heartRateBpm: i % 10 === 9 ? 125 : 140 })
      r.ride(1)
    }
    expect(r.watts).toBe(115)
  })

  it.each([
    ['missing pulse', { heartRateBpm: undefined }],
    ['implausible pulse', { heartRateBpm: 0 }],
    ['zero watts', { powerW: 0 }],
    ['fading watts', { powerW: 40 }],
  ] as const)('does not raise across %s and starts the interval again', (_, gap) => {
    const r = rig({ main: { goal: zone } }, { heartRateBpm: 110 })
    r.engage()
    for (let i = 0; i < 20; i++) {
      r.follow()
      r.set({ heartRateBpm: 110 })
      r.ride(50)
      r.set(gap)
      r.ride(5)
      expect(r.view.hold).not.toBeNull()
    }
    expect(r.watts).toBe(120)
    expect(r.view.control.on).toBe(true)
  })

  it('does not raise while the measured watts ignore the request', () => {
    for (const powerW of [80, 160]) {
      const r = rig({ main: { goal: zone } }, { heartRateBpm: 110, powerW })
      r.engage()
      r.ride(600)
      expect(r.watts).toBe(120)
      expect(r.view.hold).toBe('not-following')
    }
  })

  it.each([
    [{ heartRateBpm: undefined }, 'no-pulse'],
    [{ heartRateBpm: 125, heartRateAgeSeconds: undefined }, 'no-pulse'],
    [{ heartRateBpm: 125, heartRateAgeSeconds: 3.5 }, 'no-pulse'],
    [{ heartRateBpm: 135 }, 'above-zone'],
  ] as const)('does not switch on or guess a target with %o', (live, refused) => {
    const r = rig({ main: { goal: zone } }, live)
    expect(r.engage()).toBe(refused)
    // A good pulse later does not make up for the click.
    r.set({ heartRateBpm: 125, heartRateAgeSeconds: 0 })
    r.ride(60)
    expect(r.state.requests).toHaveLength(0)
    expect(r.engage()).toBeUndefined()
    expect(r.watts).toBe(120)
  })

  it('takes over from the warm-up without a jump while the pulse is missing or too high', () => {
    const plan: Plan = { warmup: { goal: watts(80), seconds: 20 }, main: { goal: zone } }
    const without = rig(plan, { heartRateBpm: undefined })
    without.engage()
    without.ride(30)
    expect(without.watts).toBe(80)
    const high = rig(plan, { heartRateBpm: 140 })
    high.engage()
    high.ride(20)
    expect(high.watts).toBe(80)
    high.ride(31)
    expect(high.watts).toBe(75)
  })

  it('makes one step at most after delayed ticks and forgets the surplus time', () => {
    const r = rig({ main: { goal: zone } }, { heartRateBpm: 110 })
    r.engage()
    r.ride(59)
    r.jump(4.4)
    expect(r.watts).toBe(125)
    r.ride(59)
    expect(r.watts).toBe(125)
  })
})

describe('safe switch-off', () => {
  const plan: Plan = { main: { goal: zone, seconds: 3600 }, cooldown: { goal: watts(60) } }
  const engaged = () => {
    const r = rig(plan)
    r.engage()
    r.ride(10)
    expect(r.watts).toBe(120)
    return r
  }

  it.each([
    ['paused', { riding: false }, 0.5],
    ['disconnected', { connected: false }, 0.5],
    ['disconnected', { connected: false, riding: false }, 0.5],
    ['power-stale', { powerW: undefined }, 0.5],
    ['power-stale', { powerW: NaN }, 0.5],
    ['standstill', { powerW: 0 }, 10],
    ['stall', { powerW: 45 }, 20],
    ['pulse-lost', { heartRateBpm: undefined }, 15],
  ] as const)('%s: releases once and never resumes', (reason, live, seconds) => {
    const r = engaged()
    r.set(live)
    if (seconds > 1) {
      r.ride(seconds - 0.5)
      expect(r.watts).toBe(120)
    }
    r.ride(0.5)
    expect(r.view.control).toEqual({ on: false, reason })
    expect(r.state.requests.at(-1)).toMatchObject({ watts: null, previousWatts: 120, reason })
    const { length } = r.state.requests
    r.follow()
    r.set({ riding: true, connected: true, heartRateBpm: 100 })
    r.ride(4000, 1)
    expect(r.view.phase).toBe('cooldown')
    expect(r.state.requests).toHaveLength(length)
    expect(r.view.control.on).toBe(false)
  })

  it.each([
    ['a gap', 4.6, 4.6],
    ['a frozen riding time', 2, 0],
    ['a leap of the riding time', 0.5, 60],
    ['a reversed clock', -5, 0.5],
    ['a reversed riding time', 0.5, -5],
    ['an unusable clock', NaN, 0.5],
    ['an unusable riding time', 0.5, NaN],
  ])('treats %s as unobserved', (_, wall, active) => {
    const r = engaged()
    r.set({ heartRateBpm: 100 })
    r.jump(wall, active)
    expect(r.view.control).toEqual({ on: false, reason: 'clock-gap' })
    expect(r.watts).toBeNull()
    expect(Number.isFinite(r.state.clock)).toBe(true)
  })

  it('releases when the trainer refuses or stays silent', () => {
    const refusing = engaged()
    refusing.send({ type: 'change', now: { goal: watts(110) } })
    refusing.mute()
    refusing.ride(0.5)
    refusing.send({ type: 'answer', seq: 2, ok: false })
    expect(refusing.view.control).toEqual({ on: false, reason: 'device-refused' })

    const silent = engaged()
    silent.send({ type: 'change', now: { goal: watts(110) } })
    silent.mute()
    silent.ride(10)
    expect(silent.view.requested).toEqual({ seq: 2, watts: 110, answer: 'pending' })
    expect(silent.view.confirmed).toEqual({ seq: 1, watts: 120 })
    silent.ride(1)
    expect(silent.view.control).toEqual({ on: false, reason: 'device-silent' })
  })

  it('shows a release that failed', () => {
    const r = engaged()
    r.mute()
    r.send({ type: 'disengage' })
    expect(r.view.requested).toEqual({ seq: 2, watts: null, answer: 'pending' })
    r.send({ type: 'answer', seq: 2, ok: false })
    expect(r.view.requested.answer).toBe('refused')
    // Unknown and outdated answers change nothing.
    const before = r.state
    for (const seq of [0, 1, 3, NaN]) r.send({ type: 'answer', seq, ok: false })
    expect(r.state).toBe(before)
  })

  it('does not raise again before the trainer has answered', () => {
    const r = rig({ main: { goal: watts(100) } })
    r.mute()
    r.engage()
    r.ride(1)
    r.send({ type: 'change', now: { goal: watts(150) } })
    r.ride(5)
    expect(r.view).toMatchObject({ hold: 'unanswered', requested: { watts: 100 } })
    r.send({ type: 'change', now: { goal: watts(90) } })
    r.ride(1)
    expect(r.watts).toBe(90)
  })

  it('needs a new confirmation and starts no higher than before', () => {
    const r = engaged()
    r.set({ heartRateBpm: 140 })
    r.ride(61)
    expect(r.watts).toBe(110)
    r.set({ riding: false })
    r.ride(5)
    r.set({ riding: true, heartRateBpm: 125 })
    r.ride(5)
    expect(r.watts).toBeNull()
    expect(r.engage()).toBeUndefined()
    r.ride(1)
    expect(r.watts).toBe(110)
  })

  it('survives storage as plain JSON, always switched off', () => {
    const r = engaged()
    r.reload()
    expect(r.view).toMatchObject({
      phase: 'main',
      control: { on: false, reason: 'restored' },
      measured: {},
    })
    expect(r.state.requests.at(-1)).toMatchObject({ watts: null, reason: 'restored' })
    r.ride(60)
    expect(r.watts).toBeNull()
    expect(r.view.elapsedSeconds).toBe(70)
  })
})

it('keeps requests, answers and measurements apart', () => {
  const r = rig({ main: { goal: watts(150) } }, { powerW: 97, heartRateBpm: 118 })
  r.mute()
  r.engage()
  r.ride(1)
  expect(r.view).toMatchObject({
    requested: { seq: 1, watts: 150, answer: 'pending' },
    confirmed: null,
    measured: { powerW: 97, heartRateBpm: 118 },
  })
  expect(r.state.requests).toEqual([
    {
      seq: 1,
      watts: 150,
      previousWatts: null,
      reason: 'goal',
      activeSeconds: 0,
      phase: 'main',
      measured: { powerW: 97, heartRateBpm: 118 },
    },
  ])
})

describe('plan validation', () => {
  const pulse = (own: object): Plan => ({ main: { goal: { ...zone, ...own } } })
  const pace = (own: object) => pulse({ pacing: { ...slowPacing, ...own } })
  it.each([
    [pulse({ min: 0 }), 'min'],
    [pulse({ min: 120.5 }), 'min'],
    [pulse({ max: 120 }), 'max'],
    [pulse({ max: 256 }), 'max'],
    [pulse({ startWatts: undefined }), 'startWatts'],
    [pulse({ startWatts: 24 }), 'startWatts'],
    [pulse({ pacing: undefined }), 'pacing'],
    [pace({ stepUpWatts: 11 }), 'stepUpWatts'],
    [pace({ upSeconds: 29 }), 'upSeconds'],
    [pace({ stepDownWatts: 26 }), 'stepDownWatts'],
    [pace({ downSeconds: 61 }), 'downSeconds'],
    [pace({ hysteresisBpm: 10 }), 'hysteresisBpm'],
    [{ main: { goal: watts(-1) } }, 'watts'],
    [{ main: { goal: free, seconds: 0 } }, 'seconds'],
    [{ main: { goal: free, seconds: Infinity } }, 'seconds'],
    [{ main: {} } as Plan, 'goal'],
    [{ main: { goal: free }, cooldown: { goal: zone } } as unknown as Plan, 'goal'],
  ])('refuses %j', (plan, field) => {
    expect(planProblems(plan).map((p) => p.field)).toContain(field)
    expect(() => createWorkout(plan)).toThrow(RangeError)
  })
  it('accepts the documented pacing', () => expect(planProblems(pulse({}))).toEqual([]))
})
