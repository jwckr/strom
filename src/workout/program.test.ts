import { describe, expect, it } from 'vitest'
import { createWorkout, dispatch, view, storeWorkout, restoreWorkout, type Event } from './machine'
import { slowPacing, type Plan } from './plan'

const steady: Plan = {
  warmup: { goal: { kind: 'power', watts: 100 }, seconds: 60 },
  main: { goal: { kind: 'power', watts: 120 }, seconds: 120 },
  cooldown: { goal: { kind: 'power', watts: 40 }, seconds: 120 },
}
const guided: Plan = {
  ...steady,
  main: {
    goal: { kind: 'pulse', min: 135, max: 145, startWatts: 100, pacing: { ...slowPacing } },
    seconds: 120,
  },
}
function ride(plan = steady, stepWatts = 5) {
  let s = createWorkout(plan)
  const feed = (e: Event) => {
    const res = dispatch(s, e)
    s = res.state
    return res.refused
  }
  const answer = () => {
    const req = view(s).requested
    if (req.answer === 'pending') feed({ type: 'answer', seq: req.seq, ok: true })
  }
  const tick = (time: number, bpm: number | undefined, powerW = 100, age = 0) => {
    feed({
      type: 'tick',
      riding: true,
      connected: true,
      activeSeconds: time,
      atMs: time * 1000,
      powerW,
      heartRateBpm: bpm,
      heartRateAgeSeconds: age,
    })
    return view(s).requested.watts
  }
  const start = (restart = false, guide = true, acceptedMaxWatts = 155) =>
    feed({
      type: 'engage',
      at: view(s).section,
      atMs: s.clock * 1000,
      acceptedMaxWatts,
      device: { minWatts: 5, maxWatts: 600, stepWatts },
      ...(guide && { program: { easyMaxBpm: 120, restart } }),
    })
  const to = (time: number, bpm = 110, powerW = 100) => {
    for (let i = s.clock + 1; i <= time; i++) {
      answer()
      tick(i, bpm, powerW)
    }
    return view(s).requested.watts
  }
  return {
    get s() {
      return s
    },
    feed,
    tick,
    start,
    answer,
    to,
  }
}

describe('one guided ride across the three phases', () => {
  it('does not make up delayed warm-up steps on consecutive notifications', () => {
    const r = ride(guided)
    r.tick(0, 110)
    r.start()
    r.to(48, 130)
    r.answer()
    const once = r.tick(49, 115, 90)!
    expect(once).toBeLessThanOrEqual(70)
    for (let i = 1; i <= 5; i++) {
      r.answer()
      expect(r.tick(49 + i / 10, 115, 90)).toBe(once)
    }
  })
  it('keeps a smaller final target on resuming in a cooldown', () => {
    const r = ride()
    r.tick(0, 110)
    r.start()
    r.to(191)
    r.to(205, 116, 0)
    r.answer()
    r.tick(206, 116, 36)
    r.start(true)
    const first = r.to(206)!
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(100)
    expect(r.to(245)).toBeLessThanOrEqual(first)
    expect(r.to(299)).toBe(40)
  })
  it('avoids a jump to pulse start watts once the heart rate is already in range', () => {
    const r = ride(guided)
    r.tick(0, 110)
    r.start()
    r.to(58, 130)
    const prior = r.to(59, 136)
    expect(r.to(60, 136)).toBe(prior)
    expect(r.to(80, 141)).toBe(prior)
  })
  for (const skip of [false, true]) {
    it.each(['sent', 'withheld'] as const)(
      `keeps the real warm-up load on ${skip ? 'skip' : 'timeout'} into the zone (%s last step)`,
      (delivery) => {
        const goal = { kind: 'pulse' as const, min: 135, max: 145, startWatts: 30, pacing: slowPacing }
        const r = ride({ ...guided, main: { goal } })
        r.tick(0, 110)
        r.start()
        const at = skip ? 40 : 60
        const base = r.to(at - 2, 125)!
        r.answer()
        const step = r.tick(at - 1, 110)!
        const seq = view(r.s).requested.seq
        expect(step).toBeGreaterThan(base)
        expect(base).toBeGreaterThan(goal.startWatts)
        if (skip) r.feed({ type: 'next', at: view(r.s).section })
        expect(r.tick(at, skip ? goal.min : goal.max)).toBe(step)
        expect(view(r.s).phase).toBe('main')
        expect(r.s.interruptedRise).toBe(seq)
        if (delivery === 'sent') r.answer()
        else r.feed({ type: 'withheld', seq })
        const actual = delivery === 'sent' ? step : base
        expect(r.to(at + 10, 140)).toBe(actual)
        expect(view(r.s).confirmed?.watts).toBe(actual)
        expect(r.s.requests.at(-1)?.phase).toBe('warmup')
      },
    )
  }
  it.each([120, 127, 140])(
    'holds the warm-up watts only at handover, then accepts less at %i bpm',
    (bpm) => {
      const goal = { kind: 'pulse' as const, min: 120, max: 140, startWatts: 120, pacing: slowPacing }
      const r = ride({ ...guided, main: { goal } })
      r.tick(0, 100)
      r.start()
      expect(r.to(59, 100)).toBe(100)
      expect(r.to(62, bpm)).toBe(100)
      expect(r.s.requests.at(-1)?.phase).toBe('warmup')
      const now = { goal: { ...goal, startWatts: 85 } }
      expect(r.feed({ type: 'change', at: view(r.s).section, now })).toBeUndefined()
      expect(r.tick(62, bpm)).toBe(85)
      expect(r.s.requests.at(-1)).toMatchObject({ phase: 'main', previousWatts: 100, watts: 85 })
    },
  )
  it('honours device steps and caps during repeated changes, and can always restore the read-only record', () => {
    for (const grid of [1, 5, 10]) {
      const r = ride(steady, grid)
      r.tick(0, 90)
      r.start()
      let earlier = 155
      for (let t = 0; t <= 300; t++) {
        r.answer()
        const w = r.tick(t, 124, t === 123 ? 0 : 100)
        if (t === 156) r.feed({ type: 'limit', acceptedMaxWatts: 83 })
        if (w !== null) {
          expect(w).toBeLessThanOrEqual(t > 156 ? 83 : 155)
          expect((w - 5) % grid).toBe(0)
          if (t >= 180) expect(w).toBeLessThanOrEqual(earlier)
          earlier = w
        }
        if (t % 20 === 0)
          expect(restoreWorkout(storeWorkout(r.s), t)).toMatchObject({
            ok: true,
            state: { control: { on: false } },
          })
      }
    }
  })

  it('starts on the chosen watts, switches on the second and comes down in steps before release', () => {
    const r = ride()
    r.tick(0, 100)
    expect(r.start()).toBeUndefined()
    expect(r.to(0)).toBe(100)
    expect(r.to(59)).toBe(100)
    expect(r.to(60)).toBe(120)
    expect(r.to(179)).toBe(120)
    expect(r.to(180)).toBeGreaterThan(95)
    expect(r.to(180)).toBeLessThan(120)
    expect(r.to(240)).toBeGreaterThan(40)
    expect(r.to(298)).toBe(40)
    expect(r.to(300)).toBe(null)
    const watts = r.s.requests.filter((q) => q.phase === 'cooldown').map((q) => q.watts!)
    expect(watts.length).toBeGreaterThan(4)
    expect(watts).toEqual([...watts].sort((a, b) => b - a))
    expect(view(r.s).control).toEqual({ on: false, reason: 'completed' })
  })
  it('keeps the fixed phases of a workout that was not approved for a gradual ride', () => {
    const r = ride()
    r.tick(0, 100)
    r.start(false, false)
    expect(r.to(0)).toBe(100)
    expect(r.to(60)).toBe(120)
    expect(r.to(180)).toBe(40)
  })
  it('starts a pulse warm-up below the main goal and protects the easy zone from further increases', () => {
    const r = ride(guided)
    r.tick(0, 100)
    r.start()
    expect(r.to(0)).toBe(60)
    expect(r.to(16)).toBeGreaterThan(60)
    const before = r.to(17)
    expect(r.to(45, 130)).toBe(before)
    expect(r.to(58, 118)).toBeGreaterThan(before!)
    expect(r.to(60, 140)).toBeLessThanOrEqual(100)
    expect(view(r.s).phase).toBe('main')
  })
  it('starts only on fresh heart rate for a pulse program and never raises the warm-up on stale data or coasting', () => {
    const r = ride(guided)
    r.tick(0, undefined)
    expect(r.start()).toBe('no-pulse')
    r.tick(0, 151)
    expect(r.start()).toBe('above-zone')
    r.tick(0, 100)
    expect(r.start()).toBeUndefined()
    r.to(14)
    r.answer()
    expect(r.tick(15, 100, 100, 5)).toBe(60)
    expect(r.tick(16, 100, 0)).toBe(60)
    for (let t = 17; t <= 33; t++) r.tick(t, undefined)
    expect(view(r.s).control).toEqual({ on: false, reason: 'pulse-lost' })
  })
  it('returns to the last set point gradually, only after confirmation and under load', () => {
    const r = ride()
    r.tick(0, 108)
    r.start()
    r.to(68)
    r.to(80, 125, 0)
    expect(view(r.s).control).toEqual({ on: false, reason: 'standstill' })
    r.answer()
    r.tick(81, 118, 36)
    expect(r.start(true)).toBeUndefined()
    const first = r.to(81)!
    expect(first).toBeLessThan(100)
    expect(r.tick(84, 118)).toBe(first)
    r.answer()
    expect(r.tick(85, 118, 1)).toBe(first)
    expect(r.tick(86, 118, 100)).toBe(first + 5)
    expect(r.to(140)).toBe(120)
    expect(r.to(180)).toBeLessThan(120)
  })
  it('a shorter cooldown does not undo a reduction or increase a low target', () => {
    const r = ride({
      ...steady,
      main: { seconds: 4, goal: { kind: 'power', watts: 35 } },
      warmup: undefined,
    })
    r.tick(0, 120)
    r.start()
    expect(r.to(4)).toBe(35)
    expect(r.to(78)).toBe(35)
    expect(r.to(124)).toBe(null)
  })
  it('never hands a pending main increase to the cooldown and never stores approval', () => {
    const r = ride()
    r.tick(0, 110)
    r.start()
    expect(r.to(60)).toBe(120)
    r.feed({ type: 'cooldown', at: view(r.s).section })
    expect(r.tick(60, 120)).toBeLessThanOrEqual(100)
    const stored = storeWorkout(r.s)
    expect(JSON.stringify(stored)).not.toContain('easyMaxBpm')
    const restored = restoreWorkout(stored, 60)
    expect(restored).toMatchObject({ state: { control: { on: false } } })
  })
  function longCooldown(stepWatts = 5) {
    const r = ride(
      {
        main: { seconds: 60, goal: { kind: 'power', watts: 140 } },
        cooldown: { seconds: 300, goal: { kind: 'power', watts: 40 } },
      },
      stepWatts,
    )
    r.tick(0, 110, 140)
    r.start()
    expect(r.to(60, 110, 140)).toBe(135)
    return r
  }

  it.each(['power', 'pulse'] as const)(
    'keeps the timed descent after a fresh click during the %s phase',
    (kind) => {
      const r = ride({
        main: {
          goal:
            kind === 'power'
              ? { kind, watts: 140 }
              : { kind, min: 135, max: 145, startWatts: 140, pacing: { ...slowPacing } },
          seconds: 60,
        },
        cooldown: { seconds: 300, goal: { kind: 'power', watts: 40 } },
      })
      r.tick(0, 140, 140)
      r.start()
      r.to(25, 140, 140)
      r.answer()
      r.feed({ type: 'tick', riding: false, connected: true, activeSeconds: 25, atMs: 26000 })
      expect(view(r.s).control.on).toBe(false)
      expect(r.to(35, 140, 140)).toBeNull()
      // PowerPanel authorizes the displayed load. It gives no automatic restart permission.
      expect(r.start(false, false)).toBeUndefined()
      expect(r.to(59, 140, 140)).toBe(140)
      expect(r.to(60, 140, 140)).toBe(135)
      expect(r.to(74, 140, 140)).toBe(135)
      expect(r.to(75, 140, 140)).toBe(130)
      expect(r.to(345, 140, 140)).toBe(40)
      expect(r.to(360, 140, 140)).toBeNull()
    },
  )

  it('leaves a second plan in the same ride on its own fixed settings', () => {
    const r = longCooldown()
    r.to(360, 110, 100)
    r.answer()
    expect(r.feed({ type: 'change', at: view(r.s).section, plan: steady })).toBeUndefined()
    expect(r.start(false, false)).toBeUndefined()
    expect(r.to(539)).toBe(120)
    expect(r.to(540)).toBe(40)
  })

  function restartOnDescent(end: number, stop: number, step = 5, main = 140) {
    const r = ride(
      {
        main: { goal: { kind: 'power', watts: main }, seconds: 60 },
        cooldown: { seconds: 300, goal: { kind: 'power', watts: end } },
      },
      step,
    )
    r.tick(0, 115, main)
    r.start()
    r.to(60 + stop, 115, main)
    const begin = 60 + stop + 15
    r.to(begin - 1, 115, 0)
    expect(view(r.s).control).toEqual({ on: false, reason: 'standstill' })
    r.answer()
    r.tick(begin, 115, 50)
    expect(r.start(true)).toBeUndefined()
    return { r, begin }
  }
  it.each([
    [40, 251, 30],
    [80, 42, 75],
  ])('returns to the chosen %i W after an easy first request below them', (end, stop, first) => {
    const { r, begin } = restartOnDescent(end, stop)
    expect(r.to(begin)).toBe(first)
    expect(r.to(begin + 1)).toBe(first)
    expect(r.to(begin + 2)).toBe(first + 5)
    expect(r.to(359)).toBe(end)
    expect(r.to(360)).toBeNull()
  })
  it('waits for confirmation, pedalling and an easy pulse before returning to the final watts', () => {
    const { r, begin } = restartOnDescent(80, 42)
    expect(r.tick(begin + 2, 112, 75)).toBe(75)
    r.answer()
    expect(r.tick(begin + 3, 114, 10)).toBe(75)
    expect(r.tick(begin + 4, 130, 80)).toBe(75)
    expect(r.tick(begin + 5, 120, 80)).toBe(80)
  })
  it('still respects the previous phase and a new cap on a second stop', () => {
    const { r, begin } = restartOnDescent(80, 42, 5, 55)
    expect(r.to(begin)).toBe(35)
    expect(r.to(begin + 4)).toBe(45)
    expect(r.feed({ type: 'limit', acceptedMaxWatts: 48 })).toBeUndefined()
    expect(r.to(begin + 12)).toBe(45)
    r.to(begin + 25, 115, 0)
    r.answer()
    r.tick(begin + 26, 115, 50)
    expect(r.start(true, true, 48)).toBeUndefined()
    expect(r.to(begin + 26)).toBe(25)
    expect(r.to(begin + 27)).toBe(25)
    expect(r.to(359)).toBe(45)
  })

  it('waits two seconds from the answer, even when starting the trainer already took two seconds', () => {
    const { r, begin } = restartOnDescent(80, 42)
    const seq = view(r.s).requested.seq
    expect(r.tick(begin + 2, 112, 75)).toBe(75)
    expect(r.feed({ type: 'answer', seq, ok: true, atMs: (begin + 2.35) * 1000 })).toBeUndefined()
    expect(r.tick(begin + 2.36, 110, 75)).toBe(75)
    expect(r.tick(begin + 4.349, 110, 75)).toBe(75)
    expect(r.tick(begin + 4.35, 110, 75)).toBe(80)
  })

  it('does not apply a late high pulse retroactively to the entire cooldown', () => {
    const r = longCooldown()
    expect(r.to(239, 110, 140)).toBe(80)
    expect(r.to(240, 142, 140)).toBe(75)
    expect(r.to(249, 142, 140)).toBe(75)
    expect(r.to(250, 142, 140)).toBe(70)
    expect(r.to(251, 110, 140)).toBe(70)
    expect(r.to(264, 110, 140)).toBe(70)
    expect(r.to(265, 110, 140)).toBe(65)
  })

  it('does not speed up the cooldown over missing, stale or isolated high measurements', () => {
    const r = longCooldown()
    expect(r.to(120, 110)).toBe(115)
    for (let second = 121; second < 150; second++) {
      r.answer()
      const bpm = second % 4 === 0 ? undefined : second % 4 === 2 ? 120 : 142
      const age = second % 4 === 2 ? 0 : second % 4 === 3 ? 9 : 0
      expect(r.tick(second, bpm, 100, age)).toBe(second < 135 ? 115 : 110)
    }
    expect(r.to(150, 120)).toBe(105)
  })
  it.each([1, 5])('counts active time, not signal frequency, on a %i W device', (step) => {
    const regular = longCooldown(step)
    const repeated = longCooldown(step)
    const frequent = longCooldown(step)
    let previous = 135
    for (let second = 61; second < 360; second++) {
      const expected = regular.to(second, 142)
      for (let quarter = 3; quarter >= 0; quarter--) {
        frequent.answer()
        frequent.tick(second - quarter / 4, second === 61 && quarter > 0 ? 110 : 142)
        repeated.answer()
        repeated.tick(second, 142)
      }
      expect(view(frequent.s).requested.watts).toBe(expected)
      expect(view(repeated.s).requested.watts).toBe(expected)
      expect(previous - expected!).toBeLessThanOrEqual(5)
      expect(expected).toBeLessThanOrEqual(previous)
      expect(expected).toBeGreaterThanOrEqual(40)
      previous = expected!
    }
    expect(previous).toBe(40)
    expect(regular.to(360, 142)).toBeNull()
  })

  it('only credits uninterrupted high time, then continues on the timer if the strap drops out', () => {
    const r = longCooldown()
    expect(r.to(181, 142)).toBe(75)
    for (let second = 182; second < 196; second++) {
      r.answer()
      expect(r.tick(second, second % 2 ? 140 : undefined, 100, 11)).toBe(second < 195 ? 75 : 70)
    }
    expect(r.to(204, 142)).toBe(70)
    expect(r.to(206, 142)).toBe(65)
  })

  it('times each sustained high-pulse step even between two asynchronous sensor packets', () => {
    const r = ride({
      main: { goal: { kind: 'power', watts: 140 }, seconds: 60 },
      cooldown: { seconds: 300, goal: { kind: 'power', watts: 40 } },
    })
    r.tick(0, 142, 140)
    r.start()
    r.to(59, 142, 140)
    const source = Symbol()
    let last = 59967,
      next = 60476,
      n = 0
    for (let ms = 60000; ms <= 250000; ms += 20) {
      if (ms >= next) {
        last = next
        next += [443, 577, 471, 509][n++ % 4]
      }
      r.answer()
      r.feed({
        type: 'tick',
        riding: true,
        connected: true,
        activeSeconds: ms / 1000,
        atMs: ms,
        powerW: 140,
        heartRateBpm: 141,
        heartRateAgeSeconds: (ms - last) / 1000,
        heartRatePacket: { source, atMs: last },
      })
      if (ms % 10000 === 0) expect(view(r.s).requested.watts).toBe(135 - (5 * (ms - 60000)) / 10000)
    }
  })

  it('only credits new pulse packets, even if a single high value stays fresh for many frames', () => {
    const r = longCooldown()
    const source = Symbol()
    for (let frame = 1; frame < 60 * 15; frame++) {
      const time = 60 + frame / 60
      r.answer()
      const age = frame < 240 ? 0 : (frame - 240) / 60
      // The wall clock and the animation clock disagree by a fraction of a millisecond.
      r.feed({
        type: 'tick',
        riding: true,
        connected: true,
        activeSeconds: time,
        atMs: time * 1000,
        powerW: 125,
        heartRateBpm: frame < 240 ? 120 : 142,
        heartRateAgeSeconds: age + (frame % 2) * 0.0004,
        heartRatePacket: { source, atMs: Math.min(64000, time * 1000) },
      })
      expect(view(r.s).requested.watts).toBe(135)
    }
    r.answer()
    expect(r.tick(75, 120)).toBe(130)
  })

  it('does not bridge a pulse gap, a change of source or repeated packets during a cooldown', () => {
    const r = longCooldown()
    const trainer = Symbol(),
      strap = Symbol()
    for (let i = 1; i < 30; i++) {
      r.answer()
      const source = i % 2 ? trainer : strap
      const time = 60 + i
      r.feed({
        type: 'tick',
        riding: true,
        connected: true,
        activeSeconds: time,
        atMs: time * 1000,
        powerW: 120,
        heartRateBpm: 140,
        heartRateAgeSeconds: 0,
        heartRatePacket: { source, atMs: time * 1000 },
      })
      expect(view(r.s).requested.watts).toBe(i < 15 ? 135 : 130)
    }
  })

  it('finishes progressively earlier if the pulse stays above the easy band, without later raising', () => {
    const low = ride(guided)
    const high = ride(guided)
    for (const r of [low, high]) {
      r.tick(0, 105)
      r.start()
      r.to(59, 104)
      r.to(180, 140)
    }
    expect(high.to(218, 142)).toBeLessThan(low.to(218, 115)!)
    const lower = high.to(225, 142)!
    expect(high.to(226, 116)).toBeLessThanOrEqual(lower)
    expect(high.to(296, 116)).toBe(40)
  })
})
