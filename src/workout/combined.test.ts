import { describe, expect, it } from 'vitest'
import { createWorkout, dispatch, guidedPacing, view, type Event, type Plan } from '.'

// Invented numbers, no training advice.
const plan: Plan = {
  warmup: { goal: { kind: 'power', watts: 100 }, seconds: 480 },
  main: {
    goal: { kind: 'pulse', min: 125, max: 138, startWatts: 100, pacing: guidedPacing },
    seconds: 1200,
  },
  cooldown: { goal: { kind: 'power', watts: 40 }, seconds: 300 },
}
function ride(p = plan, stepWatts = 1) {
  let s = createWorkout(p)
  let at = 0
  let active = 0
  let answering = true
  const send = (e: Event) => {
    const { state, refused } = dispatch(s, e)
    s = state
    return refused
  }
  const watts = () => view(s).requested.watts
  const tick = (heartRateBpm: number | undefined, powerW = watts() ?? 60, riding = true) => {
    at++
    if (riding) active++
    send({
      type: 'tick',
      atMs: at * 1000,
      activeSeconds: active,
      riding,
      connected: true,
      powerW,
      heartRateBpm,
      heartRateAgeSeconds: 0,
    })
    const { seq, answer } = view(s).requested
    if (answering && answer === 'pending') send({ type: 'answer', seq, ok: true })
  }
  const run = (seconds: number, bpm: number | undefined, powerW?: number, riding?: boolean) => {
    for (let i = 0; i < seconds; i++) tick(bpm, powerW, riding)
  }
  const engage = (restart: boolean, acceptedMaxWatts = 200) =>
    send({
      type: 'engage',
      at: view(s).section,
      atMs: at * 1000,
      acceptedMaxWatts,
      device: { minWatts: 25, maxWatts: 600, stepWatts },
      program: { easyMaxBpm: 110, restart },
    })
  const change = (now: Plan['main']) => send({ type: 'change', at: view(s).section, now })
  const stop = (bpm: number) => {
    run(11, bpm, 0)
    run(30, bpm - 15, 0, false)
    run(2, bpm - 15, 60)
    return engage(true)
  }
  /** About 15 seconds. The pulse has hardly begun to follow. */
  const shortStop = (bpm: number, cap?: number) => {
    run(11, bpm, 0)
    run(3, bpm, 0, false)
    run(2, bpm, 60)
    return engage(true, cap)
  }
  run(1, 90)
  expect(engage(false)).toBeUndefined()
  return {
    run,
    engage,
    change,
    limit: (acceptedMaxWatts: number) => send({ type: 'limit', acceptedMaxWatts }),
    stop,
    shortStop,
    watts,
    seen: () => view(s),
    answers: (on: boolean) => void (answering = on),
    requests: () => s.requests,
    canceledStep: () => s.interruptedRise,
    withhold: (seq: number) => send({ type: 'withheld', seq }),
  }
}
/** In the main part, regulated up to 120 W and holding. */
function holding() {
  const r = ride()
  r.run(480, 100)
  expect(r.seen().phase).toBe('main')
  for (let i = 0; i < 600 && r.watts()! < 120; i++) r.run(1, 100)
  const level = r.watts()!
  expect(level).toBeGreaterThanOrEqual(120)
  r.run(30, 130)
  expect(r.watts()).toBe(level)
  return { r, level }
}

describe('stopping in a guided pulse phase', () => {
  it('eases off the confirmed intermediate load on a second stop but keeps the full destination', () => {
    const { r, level } = holding()
    r.stop(130)
    r.run(1, 115)
    expect(r.seen().confirmed?.watts).toBe(70)
    r.stop(130)
    expect(r.watts()).toBe(40)
    r.run(60, 115)
    expect(r.watts()).toBe(level)
  })

  it.each(['limit', 'start', 'zone'])('retires the unsent rise across a %s edit', (edit) => {
    const { r } = holding()
    r.stop(130)
    r.run(1, 115)
    const held = r.watts()!
    r.answers(false)
    r.run(1, 115)
    expect(r.watts()).toBe(held + 5)
    if (edit === 'limit') {
      r.run(1, 125)
      r.run(1, 115)
      expect(r.limit(held + 2)).toBeUndefined()
    } else {
      const patch = edit === 'start' ? { startWatts: held + 2 } : { min: 145, max: 155 }
      expect(r.change({ goal: { ...plan.main.goal, ...patch } as Plan['main']['goal'] })).toBeUndefined()
    }
    r.run(1, 115)
    const { seq } = r.seen().requested
    expect(r.canceledStep()).toBe(seq)
    r.withhold(seq)
    r.answers(true)
    r.run(3, 115)
    expect(r.watts()).toBe(held)
    r.run(2, 115)
    expect(r.watts()).toBe(held + (edit === 'zone' ? 5 : edit === 'limit' ? 2 : 0))
  })

  it.each([
    [115, 0],
    [31, 70],
  ])('does not revive a queued rise after %i bpm at %i W', (bpm, watts) => {
    const { r } = holding()
    r.stop(130)
    r.run(1, 115)
    r.answers(false)
    r.run(1, 115)
    const { seq } = r.seen().requested
    expect(r.canceledStep()).toBeUndefined()
    r.run(1, bpm, watts)
    r.run(1, 115)
    expect(r.canceledStep()).toBe(seq)
  })

  it('returns to the regulated level within a minute, in small steps', () => {
    const { r, level } = holding()
    expect(r.stop(130)).toBeUndefined()
    expect(r.watts()).toBeLessThan(0.7 * level)
    let last = r.watts()!
    for (let i = 0; i < 60; i++) {
      r.run(1, 115)
      expect(r.watts()! - last).toBeLessThanOrEqual(5)
      last = r.watts()!
    }
    expect(last).toBe(level)
  })
  it('does not ratchet down over several stops', () => {
    const { r, level } = holding()
    for (let i = 0; i < 4; i++) {
      r.stop(125)
      r.run(8, 115)
    }
    r.run(60, 115)
    expect(r.watts()).toBe(level)
  })
  it('stops returning above the zone and never passes the earlier level', () => {
    const { r, level } = holding()
    r.stop(130)
    r.run(6, 115)
    const reached = r.watts()!
    r.run(10, 142)
    expect(r.watts()).toBe(reached)
    expect(reached).toBeLessThan(level)
  })
  it('lets the pulse take over once it is in range, even if a higher level was held before', () => {
    const { r, level } = holding()
    expect(r.stop(130)).toBeUndefined()
    r.run(4, 117)
    const reached = r.watts()
    expect(reached).toBeLessThan(level)
    r.run(8, 132)
    expect(r.watts()).toBe(reached)
  })
  it('keeps the regulated level over a short stop with a late pulse', () => {
    const { r, level } = holding()
    expect(r.shortStop(130)).toBeUndefined()
    const first = r.watts()!
    expect(first).toBeLessThan(0.7 * level)
    // Still in range from the load before the stop: no increase, but no new level either.
    r.run(60, 130)
    expect(r.watts()).toBe(first)
    let last = first
    let since = 0
    for (let i = 0; i < 90; i++) {
      r.run(1, 121)
      since++
      if (r.watts() === last) continue
      expect(r.watts()! - last).toBeLessThanOrEqual(5)
      expect(since).toBeGreaterThanOrEqual(5)
      last = r.watts()!
      since = 0
    }
    expect(last).toBe(level)
  })
  it('does not ratchet down over short stops, not even on the way back', () => {
    const { r, level } = holding()
    for (let i = 0; i < 4; i++) {
      expect(r.shortStop(130)).toBeUndefined()
      r.run(20, i % 2 ? 130 : 121)
    }
    r.run(100, 121)
    expect(r.watts()).toBe(level)
  })
  it('waits again whenever the pulse is back in range', () => {
    const { r, level } = holding()
    r.shortStop(130)
    r.run(15, 121)
    const reached = r.watts()!
    expect(reached).toBeLessThan(level)
    r.run(30, 125)
    expect(r.watts()).toBe(reached)
    // Single low beats are noise.
    for (let i = 0; i < 20; i++) {
      r.run(1, 124)
      r.run(1, 126)
    }
    expect(r.watts()).toBe(reached)
  })
  it('does not lose the level to a single beat above the zone', () => {
    const { r, level } = holding()
    r.shortStop(137)
    const first = r.watts()!
    r.run(2, 140)
    expect(r.watts()).toBe(first)
    r.run(20, 136)
    r.run(100, 121)
    expect(r.watts()).toBe(level)
  })
  it('lowers above the zone as early as ever and then forgets the level', () => {
    const { r } = holding()
    r.shortStop(137)
    const first = r.watts()!
    r.run(29, 142)
    expect(r.watts()).toBe(first)
    r.run(3, 142)
    const lowered = r.watts()!
    expect(lowered).toBeLessThan(first)
    r.run(25, 121)
    expect(r.watts()).toBe(lowered)
  })
  it('does not go back to the old level long after the stop', () => {
    const { r, level } = holding()
    r.shortStop(130)
    const first = r.watts()!
    r.run(240, 130)
    r.run(25, 121)
    expect(r.watts()).toBe(first)
    // From here on only the ordinary steps.
    r.run(10, 121)
    expect(r.watts()!).toBeLessThanOrEqual(first + 10)
    expect(r.watts()!).toBeLessThan(level)
  })
  it('goes on waiting after a change of the duration alone', () => {
    const { r, level } = holding()
    r.shortStop(130)
    const first = r.watts()!
    r.run(20, 130)
    r.change({ ...plan.main, seconds: 900 })
    r.run(20, 130)
    expect(r.watts()).toBe(first)
    r.run(100, 121)
    expect(r.watts()).toBe(level)
  })
  it('does not carry the level into another zone before the first confirmation', () => {
    const { r } = holding()
    r.shortStop(130)
    const first = r.watts()!
    r.change({ ...plan.main, goal: { ...plan.main.goal, min: 139, max: 152 } as Plan['main']['goal'] })
    r.run(25, 130)
    expect(r.watts()).toBe(first)
  })
  it('keeps the original recovery clock on a late change to a higher zone', () => {
    const { r } = holding()
    expect(r.shortStop(130)).toBeUndefined()
    const first = r.watts()
    r.run(237, 130)
    expect(r.seen().recovery).toBeDefined()
    r.change({ ...plan.main, goal: { ...plan.main.goal, min: 139, max: 152 } as Plan['main']['goal'] })
    r.run(6, 130)
    expect(r.seen().recovery).toBeUndefined()
    expect(r.watts()).toBe(first)
  })
  it('does not count the time below the previous zone or double the step on two quick changes', () => {
    const { r, level } = holding()
    expect(r.shortStop(130)).toBeUndefined()
    r.run(6, 130)
    const first = r.watts()!
    for (const min of [139, 154]) {
      r.change({ ...plan.main, goal: { ...plan.main.goal, min, max: min + 13 } as Plan['main']['goal'] })
      r.run(4, 120)
      expect(r.watts()).toBe(first)
    }
    r.run(2, 120)
    expect(r.watts()).toBe(first + 5)
    expect(r.shortStop(154)).toBeUndefined()
    expect(r.watts()).toBeLessThanOrEqual(first + 5)
    r.run(16, 170)
    expect(r.watts()).toBeLessThanOrEqual(first + 5)
    expect(r.watts()).toBeLessThan(level)
  })
  it('leaves the return when the new range has a different start level', () => {
    const { r } = holding()
    r.shortStop(130)
    r.run(5, 130)
    r.change({
      ...plan.main,
      goal: { ...plan.main.goal, min: 143, max: 159, startWatts: 50 } as Plan['main']['goal'],
    })
    r.run(8, 110)
    expect(r.seen().recovery).toBeUndefined()
    expect(r.watts()).toBe(50)
  })
  it('can finish a confirmed, gentle return after choosing a higher zone', () => {
    const { r, level } = holding()
    expect(r.shortStop(130)).toBeUndefined()
    r.run(8, 130)
    const start = r.watts()!
    expect(
      r.change({
        ...plan.main,
        goal: { ...plan.main.goal, min: 139, max: 152 } as Plan['main']['goal'],
      }),
    ).toBeUndefined()
    expect(r.watts()).toBe(start)
    r.run(4, 130)
    expect(r.watts()).toBe(start)
    let w = start
    for (let i = 0; i < 70 && w < level; i++) {
      r.run(1, 130)
      expect(r.watts()! - w).toBeLessThanOrEqual(5)
      w = r.watts()!
    }
    expect(w).toBe(level)
    // The earlier watts were never proved for the new band. Revert to ordinary pacing.
    r.run(2, 130)
    expect(r.seen().recovery).toBeUndefined()
  })
  it.each([1, 2, 3, 4, 5])('returns by at most five watts on a %i W grid', (step) => {
    const r = ride(
      { main: { goal: { kind: 'pulse', min: 125, max: 138, startWatts: 180, pacing: guidedPacing } } },
      step,
    )
    r.run(3, 130)
    const level = r.watts()!
    expect(r.stop(130)).toBeUndefined()
    let last = r.watts()!
    expect(last).toBeLessThan(level)
    for (let i = 0; i < 80 && last < level; i++) {
      r.run(1, 115)
      expect(r.watts()! - last).toBeLessThanOrEqual(5)
      expect((r.watts()! - last) % step).toBe(0)
      last = r.watts()!
    }
    expect(last).toBe(level)
  })

  it.each(
    [false, true].flatMap((last) =>
      [true, false].flatMap((higher) => [false, true].map((before) => ({ last, higher, before }))),
    ),
  )(
    'does not revive a queued step on a zone edit (final=$last, higher=$higher, before=$before)',
    ({ last, higher, before }) => {
      const { r, level } = holding()
      expect(r.stop(130)).toBeUndefined()
      r.run(1, 115)
      if (last) for (let n = 0; n < 40 && r.watts()! < level - 5; n++) r.run(1, 115)
      const previous = r.watts()!
      r.answers(false)
      for (let n = 0; n < 8 && r.watts() === previous; n++) r.run(1, 115)
      const { seq, answer, watts } = r.seen().requested
      expect(answer).toBe('pending')
      expect(watts === level).toBe(last)
      if (!before) r.run(1, 130)
      const range = higher ? { min: 139, max: 152 } : { min: 130, max: 134 }
      expect(
        r.change({ ...plan.main, goal: { ...plan.main.goal, ...range } as Plan['main']['goal'] }),
      ).toBeUndefined()
      if (before) r.run(1, range.min)
      r.run(1, 120)
      expect(r.canceledStep()).toBe(seq)
      r.withhold(seq)
      expect(r.watts()).toBe(previous)
      r.answers(true)
      r.run(4, 120)
      expect(r.watts()).toBe(previous)
      r.run(1, 120)
      expect(r.watts()).toBe(higher ? watts : previous)
      expect(r.canceledStep()).toBeUndefined()
    },
  )

  it('keeps the return while one of its small steps is still unanswered', () => {
    const { r, level } = holding()
    expect(r.shortStop(130)).toBeUndefined()
    r.run(1, 130)
    const start = r.watts()!
    r.answers(false)
    for (let i = 0; i < 9 && r.watts() === start; i++) r.run(1, 121)
    expect(r.watts()).toBe(start + 5)
    expect(r.seen().requested.answer).toBe('pending')
    r.change({ ...plan.main, goal: { ...plan.main.goal, min: 139, max: 152 } as Plan['main']['goal'] })
    // Nothing more before the answer, then the usual five seconds.
    r.run(3, 130)
    expect(r.watts()).toBe(start + 5)
    r.answers(true)
    r.run(5, 130)
    expect(r.watts()).toBe(start + 5)
    r.run(60, 130)
    expect(r.watts()).toBeGreaterThanOrEqual(level)
  })
  it.each([
    [100, 110],
    [128, 142],
    [122, 136],
  ])('never carries an old level down or into an overlapping range %i–%i', (min, max) => {
    const { r } = holding()
    r.shortStop(130)
    r.run(8, 130)
    const start = r.watts()!
    r.change({ ...plan.main, goal: { ...plan.main.goal, min, max } as Plan['main']['goal'] })
    r.run(15, 100)
    expect(r.seen().recovery).toBeUndefined()
    expect(r.watts()).toBe(start)
  })
  it('does not hurry through a higher zone on a lost pulse, a coasting pedal or a lower cap', () => {
    const { r } = holding()
    expect(r.shortStop(130, 90)).toBeUndefined()
    r.run(8, 130)
    const start = r.watts()!
    r.change({ ...plan.main, goal: { ...plan.main.goal, min: 139, max: 152 } as Plan['main']['goal'] })
    r.run(8, undefined)
    r.run(6, 130, 0)
    r.run(6, 141)
    expect(r.watts()).toBe(start)
    r.run(45, 130)
    expect(r.watts()).toBe(90)
  })
  it('returns no further than the limit confirmed for the restart', () => {
    const { r } = holding()
    expect(r.shortStop(130, 90)).toBeUndefined()
    r.run(200, 121)
    expect(
      Math.max(
        ...r
          .requests()
          .slice(-8)
          .map((q) => q.watts ?? 0),
      ),
    ).toBeLessThanOrEqual(90)
    expect(r.watts()).toBe(90)
  })
  it('returns to the last confirmed watts, not to an unanswered increase', () => {
    const { r, level } = holding()
    r.run(5, 110)
    r.answers(false)
    for (let i = 0; i < 60 && r.watts() === level; i++) r.run(1, 110)
    expect(r.watts()).toBeGreaterThan(level)
    r.run(1, 110, 0, false)
    expect(r.seen().control.on).toBe(false)
    r.answers(true)
    r.run(3, 110, 60)
    expect(r.engage(true)).toBeUndefined()
    for (let i = 0; i < 25; i++) {
      r.run(1, 110)
      expect(r.watts()).toBeLessThanOrEqual(level)
    }
    expect(r.watts()).toBe(level)
  })
  it('waits for the pulse at a level that had reached the zone, but not forever', () => {
    const { r, level } = holding()
    expect(r.stop(130)).toBeUndefined()
    r.run(60, 115)
    expect(r.watts()).toBe(level)
    // About 235 s after the restart. The ordinary pace would have added several steps by now.
    r.run(175, 115)
    expect(r.watts()).toBe(level)
    // So close to the zone that pace is one small step a minute.
    r.run(75, 115)
    expect(r.watts()).toBeGreaterThan(level)
    expect(r.watts()).toBeLessThanOrEqual(level + 10)
  })
  it('keeps waiting there after another stop on the way', () => {
    const { r, level } = holding()
    r.stop(130)
    r.run(6, 115)
    r.shortStop(115)
    r.run(200, 115)
    expect(r.watts()).toBe(level)
  })
  it('goes on regulating at once from a level that had not reached the zone yet', () => {
    const r = ride()
    r.run(480, 100)
    r.run(65, 100)
    const level = r.watts()!
    expect(r.seen().pulse).toBe('raising')
    r.stop(100)
    r.run(60, 100)
    expect(r.watts()).toBeGreaterThanOrEqual(level)
    r.run(60, 100)
    expect(r.watts()).toBeGreaterThan(level)
  })
  it('leaves switching on by hand after a short stop as it was', () => {
    const { r } = holding()
    r.run(11, 130, 0)
    r.run(5, 121, 60)
    expect(r.engage(false)).toBeUndefined()
    expect(r.watts()).toBe(100)
    r.run(25, 121)
    expect(r.watts()).toBe(100)
  })
  it('does not increase without new readings on the way back', () => {
    const { r } = holding()
    expect(r.stop(130)).toBeUndefined()
    const first = r.watts()
    r.run(8, undefined)
    expect(r.watts()).toBe(first)
    r.run(3, 108)
    expect(r.watts()).toBeGreaterThan(first!)
  })
  it('begins gently if the main part has not been engaged before', () => {
    const r = ride()
    r.run(455, 100)
    r.run(16, undefined)
    expect(r.seen().control.on).toBe(false)
    r.run(12, 100, 60)
    expect(r.seen().phase).toBe('main')
    r.engage(true)
    expect(r.watts()).toBeLessThanOrEqual(60)
  })
})

describe('a stop across a phase boundary', () => {
  /** Ends the warm-up during the stop and engages again in the main part. */
  function crossing(p: Plan, cap?: number, unconfirmed = false) {
    const r = ride(p)
    r.run(464, 100)
    const before = r.watts()!
    if (unconfirmed) {
      r.answers(false)
      for (let i = 0; i < 20 && r.watts() === before; i++) r.run(1, 100)
      expect(r.watts()).toBeGreaterThan(before)
      r.run(1, 100, 0, false)
      r.answers(true)
      r.run(20, 100, 60)
    } else r.run(17, 100, 0)
    r.run(2, 100, 60)
    expect(r.seen().control.on).toBe(false)
    expect(r.seen().phase).toBe('main')
    expect(r.engage(true, cap)).toBeUndefined()
    return { r, before }
  }
  const fixed = (watts: number): Plan => ({
    ...plan,
    main: { goal: { kind: 'power', watts }, seconds: 600 },
  })
  it.each([70, 100, 180, 400])('counts from the load before it towards %i W', (goal) => {
    const { r, before } = crossing(fixed(goal))
    expect(r.watts()).toBeLessThan(before)
    expect(r.watts()).toBeLessThanOrEqual(goal)
    let last = r.watts()!
    for (let i = 0; i < 100; i++) {
      r.run(1, 100)
      expect(r.watts()! - last).toBeLessThanOrEqual(5)
      last = r.watts()!
    }
    expect(last).toBe(Math.min(goal, 200))
  })
  it('stays within a limit below the load before it', () => {
    const { r } = crossing(fixed(180), 45)
    expect(r.watts()).toBeLessThanOrEqual(45)
    r.run(60, 100)
    expect(r.watts()).toBe(45)
  })
  it.each([180, 400])('ignores an unanswered increase before %i W', (goal) => {
    const { r, before } = crossing(fixed(goal), undefined, true)
    expect(r.watts()).toBeLessThanOrEqual(before)
  })
  it('starts below the load before it even if the main part passes during the stop', () => {
    const { warmup } = plan
    const cooldown: Plan['cooldown'] = { goal: { kind: 'power', watts: 180 }, seconds: 300 }
    const r = ride({ warmup, main: { goal: { kind: 'power', watts: 150 }, seconds: 5 }, cooldown })
    r.run(472, 100)
    const before = r.watts()!
    r.run(16, 100, 0)
    r.run(1, 100, 60)
    expect(r.seen().phase).toBe('cooldown')
    expect(r.engage(true)).toBeUndefined()
    expect(r.watts()).toBeLessThan(before)
  })
  const pulse = (startWatts: number, warm = 100): Plan => ({
    ...plan,
    warmup: { goal: { kind: 'power', watts: warm }, seconds: 480 },
    main: { goal: { ...plan.main.goal, startWatts } as Plan['main']['goal'], seconds: 1200 },
  })
  it('eases into a pulse phase up to its start, also after another stop', () => {
    const { r, before } = crossing(pulse(90))
    expect(r.watts()).toBeLessThan(before)
    r.run(4, 110)
    r.shortStop(110)
    r.run(20, 110)
    expect(r.watts()).toBe(90)
  })
  it('never eases past the load before it, even if the pulse phase starts higher', () => {
    const { r, before } = crossing(pulse(150, 60))
    expect(r.watts()).toBeLessThan(before)
    let most = 0
    for (let i = 0; i < 25; i++) {
      r.run(1, 100)
      most = Math.max(most, r.watts()!)
    }
    expect(most).toBe(before)
  })
})

describe('changes on a ramp', () => {
  it.each([
    [100, 400],
    [105, 120],
  ])('keeps the warm-up watts on a change to %i W for %i s', (watts, seconds) => {
    const r = ride()
    r.run(360, 100)
    const before = r.watts()!
    expect(before).toBeGreaterThan(80)
    r.change({ goal: { kind: 'power', watts }, seconds })
    for (let i = 0; i < 100; i++) {
      r.run(1, 100)
      expect(r.watts()).toBeGreaterThanOrEqual(before)
    }
    r.change({ goal: { kind: 'power', watts: 70 }, seconds: 100 })
    r.run(1, 100)
    expect(r.watts()).toBeLessThanOrEqual(70)
  })
  it.each([35, 45])('goes on gradually after a cooldown change to %i W', (watts) => {
    const r = ride({
      ...plan,
      warmup: undefined,
      main: { goal: { kind: 'power', watts: 150 }, seconds: 60 },
    })
    r.run(60 + 100, 100)
    let last = r.watts()!
    expect(last).toBeGreaterThan(100)
    r.change({ goal: { kind: 'power', watts }, seconds: 200 })
    for (let i = 0; i < 199; i++) {
      r.run(1, 100)
      expect(r.watts()).toBeLessThanOrEqual(last)
      expect(last - r.watts()!).toBeLessThanOrEqual(10)
      last = r.watts()!
    }
    expect(last).toBe(watts)
  })
  it('does not switch on above the last cooldown watts', () => {
    const r = ride({
      ...plan,
      warmup: undefined,
      main: { goal: { kind: 'power', watts: 150 }, seconds: 60 },
    })
    r.run(60 + 150, 125)
    const before = r.watts()!
    r.run(11, 125, 0)
    expect(r.seen().control.on).toBe(false)
    // Low pulse now implies a slower cooldown ramp. The earlier, quicker ramp
    // must not rewind to that higher load.
    r.run(1, 100, 60)
    expect(r.engage(false)).toBeUndefined()
    expect(r.watts()).not.toBeNull()
    expect(r.watts()).toBeLessThanOrEqual(before)
  })
})

// First-order pulse with dead time. Invented bodies, only to exercise the timing.
describe.each([
  [95, 110],
  [111, 124],
  [125, 138],
  [139, 152],
  [153, 166],
])('stops with a simulated pulse, zone %i to %i', (min, max) => {
  describe.each([30, 60, 120])('time constant %i s', (tau) => {
    it.each([
      [[12], 1],
      [[15], 5],
      [[30], 1],
      [[60], 10],
      [[15, 15, 15], 1],
      [[15, 12, 30, 12], 5],
    ])('stops of %j s, trainer grid %i W', (rests, stepWatts) => {
      const gain = 0.45
      const need = (min - 72) / gain
      const startWatts = Math.round(0.8 * need)
      const goal = { kind: 'pulse', min, max, startWatts, pacing: guidedPacing } as const
      const r = ride({ main: { goal, seconds: 4000 } }, stepWatts)
      const late = Array<number>(10).fill(0)
      let hr = 72
      const pedal = (seconds: number, still = false) => {
        for (let i = 0; i < seconds; i++) {
          const load = still ? 0 : (r.watts() ?? 60)
          late.push(load)
          const aim = 72 + gain * late.shift()!
          hr += (aim - hr) * (1 - Math.exp(-1 / (aim > hr ? tau : 1.2 * tau)))
          r.run(1, Math.round(hr), load)
        }
      }
      pedal(1200)
      const level = r.watts()!
      expect(hr).toBeGreaterThan(min - 3)
      const cap = Math.round(1.1 * level)
      for (const rest of rests) {
        const before = r.watts()!
        pedal(rest, true)
        pedal(2)
        expect(r.engage(true, cap)).toBeUndefined()
        expect(r.watts()).toBeLessThanOrEqual(before)
        pedal(8)
      }
      let back = 0
      while (r.watts()! < 0.9 * level && back++ < 240) pedal(1)
      expect(back).toBeLessThan(200)
      pedal(600)
      expect(hr).toBeLessThan(max + 1)
      let restarted = false
      for (const { watts, previousWatts, measured, activeSeconds } of r.requests()) {
        if (activeSeconds > 1200) restarted ||= previousWatts === null
        if (watts === null || previousWatts === null || watts <= previousWatts) continue
        expect(measured.heartRateBpm).toBeLessThan(min)
        expect(watts - previousWatts).toBeLessThanOrEqual(10)
        if (restarted) expect(watts).toBeLessThanOrEqual(cap)
      }
      expect(restarted).toBe(true)
    })
  })
})
