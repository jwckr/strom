import { describe, expect, it } from 'vitest'
import {
  createWorkout,
  decodeWorkout,
  dispatch,
  firstProgramPower,
  recordBounds,
  slowPacing,
  storeWorkout,
  timing,
  view,
  type Event,
  type Limits,
  type Phase,
  type Plan,
  type WorkoutState,
} from '.'
import { free, limits, rig, watts, zone } from './testing'

const device = (own: Partial<Limits['device']>) => ({ device: { ...limits.device, ...own } })
const pause = (r: ReturnType<typeof rig>) => {
  r.set({ riding: false })
  r.ride(2)
  r.set({ riding: true })
  r.ride(1)
}

describe('bounds that outlive a switch-off', () => {
  it('keeps the regulated watts as the bound of a cooldown', () => {
    const r = rig({ main: { goal: zone }, cooldown: { goal: watts(110) } })
    r.engage()
    r.set({ heartRateBpm: 140 })
    r.ride(181)
    expect(r.watts).toBe(90)
    pause(r)
    r.send({ type: 'cooldown' })
    r.engage()
    r.ride(5)
    expect(r.watts).toBe(90)
    expect(r.view.limitedBy).toBe('earlier-request')
  })

  it('keeps fixed watts as the bound of a planned cooldown, also after a reload', () => {
    for (const reload of [false, true]) {
      const r = rig({ main: { goal: watts(60), seconds: 60 }, cooldown: { goal: watts(100) } })
      r.engage()
      r.ride(10)
      if (reload) r.reload()
      else r.send({ type: 'disengage' })
      r.ride(60)
      expect(r.view.phase).toBe('cooldown')
      r.engage()
      r.ride(5)
      expect(r.watts).toBe(60)
      // Neither more time nor a lower figure is a wish for more watts, only a higher one is.
      r.send({ type: 'change', now: { goal: watts(100), seconds: 600 } })
      r.ride(5)
      expect(r.watts).toBe(60)
      r.send({ type: 'change', now: { goal: watts(90) } })
      r.ride(5)
      expect(r.watts).toBe(60)
      expect(r.view.limitedBy).toBe('earlier-request')
      r.send({ type: 'change', now: { goal: watts(95) } })
      r.ride(1)
      expect(r.watts).toBe(95)
    }
  })

  it.each([true, false])('new pulse bounds do not bring back the planned start, on: %s', (on) => {
    const r = rig({ main: { goal: zone } })
    r.engage()
    r.set({ heartRateBpm: 140 })
    r.ride(181)
    expect(r.watts).toBe(90)
    r.set({ heartRateBpm: 125 })
    if (!on) pause(r)
    r.send({ type: 'change', now: { goal: { ...zone, max: 132 } } })
    if (!on) expect(r.engage()).toBeUndefined()
    r.ride(5)
    expect(r.watts).toBe(90)
    r.send({ type: 'change', now: { goal: { ...zone, startWatts: 100 } } })
    r.ride(1)
    expect(r.watts).toBe(90)
    r.send({ type: 'change', now: { goal: { ...zone, startWatts: 101 } } })
    r.ride(1)
    expect(r.watts).toBe(101)
  })
})

describe('switching on', () => {
  it('requests its target at once, from readings of a tick just before', () => {
    const r = rig({ main: { goal: watts(150) } })
    expect(r.engage({}, 1500)).toBe('stale')
    expect(r.engage({}, -1)).toBe('stale')
    expect(r.engage({}, NaN)).toBe('stale')
    expect(r.watts).toBeNull()
    expect(r.engage({}, 500)).toBeUndefined()
    expect(r.view.requested).toEqual({ seq: 1, watts: 150, answer: 'pending' })
  })

  it.each([14999, 15000, 15001])(
    'checks the previous pulse at %i ms before using an arriving sample',
    (gap) => {
      const r = rig({ main: { goal: zone } }, { heartRateAgeSeconds: 2 })
      expect(r.engage()).toBeUndefined()
      // The sensor value stays visible for seven seconds. It is still the same beat.
      for (let age = 3; age <= 6; age++) {
        r.set({ heartRateAgeSeconds: age })
        r.ride(1, 1)
      }
      r.set({ heartRateBpm: undefined, heartRateAgeSeconds: undefined })
      r.ride(8, 1)
      expect(r.view.control.on).toBe(true)
      r.set({ heartRateBpm: 120, heartRateAgeSeconds: 0 })
      const last = (gap - 14000) / 1000
      r.jump(last, last)
      if (gap < 15000) expect(r.view.control.on).toBe(true)
      else expect(r.view.control).toEqual({ on: false, reason: 'pulse-lost' })
    },
  )
  it('counts the time since the last tick towards the age of the pulse', () => {
    const r = rig({ main: { goal: zone } }, { heartRateAgeSeconds: 2.5 })
    expect(r.engage({}, 900)).toBe('no-pulse')
    expect(r.engage({}, 100)).toBeUndefined()
  })

  it('waits for an open release and gives up after a refused one', () => {
    const r = rig({ main: { goal: watts(150) } })
    r.engage()
    r.ride(5)
    r.mute()
    r.send({ type: 'disengage' })
    r.ride(60)
    expect(r.engage()).toBe('release-pending')
    r.send({ type: 'answer', seq: 2, ok: false })
    expect(r.engage()).toBe('needs-reconnect')
    // A contradicting answer does not make the trainer any more trustworthy.
    r.send({ type: 'answer', seq: 2, ok: true })
    expect(r.engage()).toBe('needs-reconnect')
    r.ride(60)
    expect(r.watts).toBeNull()
    r.reconnect()
    expect(r.view.requested.answer).toBe('lost')
    expect(r.engage()).toBeUndefined()
    // Late answers of the old connection do not touch the new session.
    r.send({ type: 'answer', seq: 1, ok: false })
    r.send({ type: 'answer', seq: 2, ok: false })
    expect(r.view).toMatchObject({ control: { on: true }, requested: { seq: 3, answer: 'pending' } })
  })

  it('keeps a lower limit open if only the first target was answered', () => {
    const r = rig({ main: { goal: watts(170) } })
    r.mute()
    r.engage()
    r.ride(2)
    r.send({ type: 'limit', acceptedMaxWatts: 100 })
    r.send({ type: 'answer', seq: 1, ok: true })
    expect(r.view).toMatchObject({
      requested: { seq: 2, watts: 100, answer: 'pending' },
      confirmed: { seq: 1, watts: 170 },
    })
    r.send({ type: 'answer', seq: 2, ok: true })
    expect(r.view.confirmed).toEqual({ seq: 2, watts: 100 })
  })

  it('allows the next click after an attempt that sent nothing', () => {
    const r = rig({ main: { goal: watts(150) } })
    r.mute()
    r.engage()
    r.send({ type: 'ended' })
    expect(r.engage()).toBe('release-pending')
    r.send({ type: 'answer', seq: 2, ok: true })
    expect(r.engage()).toBeUndefined()
  })

  it('leaves no open release behind after a reload', () => {
    const r = rig({ main: { goal: watts(150) } })
    r.engage()
    r.ride(5)
    r.mute()
    r.reload()
    expect(r.view).toMatchObject({ requested: { watts: null, answer: 'lost' }, confirmed: null })
    expect(r.engage()).toBe('disconnected')
    r.ride(1)
    expect(r.engage()).toBeUndefined()
  })

  it('allows a pairing dialog, but not an endless one', () => {
    const r = rig({ main: { goal: watts(150) } }, { powerW: 60 })
    r.mute()
    r.engage()
    r.ride(timing.activationSeconds - 1)
    expect(r.view.control.on).toBe(true)
    r.ride(1)
    expect(r.view.control).toEqual({ on: false, reason: 'device-silent' })
  })

  it('needs a new click after every free phase', () => {
    const r = rig({
      warmup: { goal: watts(80), seconds: 60 },
      main: { goal: free, seconds: 60 },
      cooldown: { goal: watts(70) },
    })
    r.engage()
    r.ride(59)
    expect(r.view).toMatchObject({ next: 'main', nextGoal: free })
    r.ride(1)
    expect(r.view.control).toEqual({ on: false, reason: 'free-phase' })
    expect(r.state.requests.at(-1)).toMatchObject({ watts: null, reason: 'free-phase', phase: 'main' })
    expect(r.engage()).toBe('free-phase')
    r.ride(120)
    expect(r.view.phase).toBe('cooldown')
    expect(r.watts).toBeNull()
    expect(r.engage()).toBeUndefined()
    expect(r.watts).toBe(70)
    r.send({ type: 'change', now: { goal: free } })
    expect(r.view.control).toEqual({ on: false, reason: 'free-phase' })
  })

  it('stays off if a late tick spans the whole free phase', () => {
    const r = rig({
      warmup: { goal: watts(80), seconds: 10 },
      main: { goal: free, seconds: 1 },
      cooldown: { goal: watts(70) },
    })
    r.engage()
    r.ride(9)
    r.jump(4)
    expect(r.view).toMatchObject({ phase: 'cooldown', control: { on: false, reason: 'free-phase' } })
  })
})

describe('lowering the accepted watts', () => {
  it.each(['limit', 'engage'] as const)('works at once and at a standstill with %s', (type) => {
    const r = rig({ main: { goal: watts(170) } })
    r.engage()
    r.ride(5)
    r.set({ powerW: 0 })
    r.ride(2)
    if (type === 'limit') expect(r.send({ type, acceptedMaxWatts: 100 })).toBeUndefined()
    else expect(r.engage({ acceptedMaxWatts: 100 }, 60_000)).toBeUndefined()
    expect(r.watts).toBe(100)
    expect(r.view.control).toEqual({ on: true, acceptedMaxWatts: 100 })
    r.follow()
    r.ride(60)
    expect(r.watts).toBe(100)
  })

  it('never raises, and lets go below the minimum of the trainer', () => {
    const r = rig({ main: { goal: zone } })
    expect(r.send({ type: 'limit', acceptedMaxWatts: 100 })).toBe('not-engaged')
    r.engage()
    for (const acceptedMaxWatts of [181, 0, -1, NaN, Infinity])
      expect(r.send({ type: 'limit', acceptedMaxWatts })).toBe('invalid-limits')
    r.send({ type: 'limit', acceptedMaxWatts: 150 })
    expect(r.watts).toBe(120)
    r.send({ type: 'limit', acceptedMaxWatts: 20 })
    expect(r.view.control).toEqual({ on: false, reason: 'limit-too-low' })
    expect(r.watts).toBeNull()
  })

  it.each(['limit', 'engage'] as const)(
    'releases instead of going below an attainable pulse setting on %s',
    (type) => {
      const r = rig({ main: { goal: zone } })
      const grid = device({ minWatts: 7, stepWatts: 5 })
      expect(r.engage({ ...grid, acceptedMaxWatts: 26 })).toBe('invalid-limits')
      expect(r.state.requests).toHaveLength(0)
      expect(r.engage(grid)).toBeUndefined()
      expect(r.send({ type: 'limit', acceptedMaxWatts: 27 })).toBeUndefined()
      expect(r.watts).toBe(27)
      if (type === 'limit') expect(r.send({ type, acceptedMaxWatts: 26 })).toBeUndefined()
      else expect(r.engage({ ...grid, acceptedMaxWatts: 26 })).toBeUndefined()
      expect(r.view.control).toEqual({ on: false, reason: 'limit-too-low' })
      expect(r.watts).toBeNull()
    },
  )

  it('keeps the approved fixed target if a pulse edit would require a higher cap', () => {
    const r = rig({ main: { goal: watts(15) } })
    expect(r.engage({ ...device({ minWatts: 5, stepWatts: 5 }), acceptedMaxWatts: 20 })).toBeUndefined()
    expect(r.send({ type: 'change', now: { goal: zone } })).toBe('invalid-limits')
    expect(r.watts).toBe(15)
    expect(r.view.goal).toEqual(watts(15))
    expect(r.state.requests).toHaveLength(1)
  })

  it('does not round a low start up to reach the lower bound for automatic corrections', () => {
    const plan = { main: { goal: { ...zone, startWatts: 25 } } }
    const grid = device({ minWatts: 0, stepWatts: 4 })
    const r = rig(plan)
    const cap = { ...grid, acceptedMaxWatts: 28 }
    expect(firstProgramPower(plan, cap)).toBe(24)
    expect(r.engage(cap)).toBeUndefined()
    expect(r.watts).toBe(24)
    r.set({ heartRateBpm: 145 })
    r.ride(90)
    expect(r.watts).toBe(24)
    expect(r.view.hold).toBe('at-limit')
  })

  it('does not let an overdue increase through', () => {
    const r = rig({ main: { goal: zone } }, { heartRateBpm: 110 })
    r.engage()
    r.ride(30)
    r.set({ heartRateAgeSeconds: 5 })
    r.ride(60)
    expect(r.view.hold).toBe('pulse-stale')
    r.send({ type: 'limit', acceptedMaxWatts: 170 })
    expect(r.watts).toBe(120)
  })
})

describe('pulse steps', () => {
  it('raises on a fresh pulse only, but still lowers on an older one', () => {
    const r = rig({ main: { goal: zone } }, { heartRateBpm: 110 })
    r.engage()
    r.set({ heartRateAgeSeconds: 3.5 })
    r.ride(120)
    expect(r.view).toMatchObject({ hold: 'pulse-stale', requested: { watts: 120 } })
    r.set({ heartRateAgeSeconds: 1 })
    r.ride(0.5)
    expect(r.watts).toBe(125)
    r.set({ heartRateBpm: 140, heartRateAgeSeconds: 6 })
    r.ride(31)
    expect(r.watts).toBe(120)
  })

  it.each([1, 3, 4, 6, 7, 9, 10])('stays within the chosen step on a grid of %i W', (stepWatts) => {
    const pacing = { ...slowPacing, stepUpWatts: 10, stepDownWatts: 10 }
    const r = rig({ main: { goal: { ...zone, pacing } } }, { heartRateBpm: 100 })
    expect(r.engage(device({ stepWatts }))).toBeUndefined()
    r.ride(1200)
    const { requests } = r.state
    expect(requests.length).toBeGreaterThan(5)
    for (const { watts, previousWatts } of requests.slice(1))
      expect(watts! - previousWatts!).toBeLessThanOrEqual(10)
    expect(r.watts).toBeGreaterThan(limits.acceptedMaxWatts - stepWatts)
  })

  it('refuses a grid above the chosen step, also for a main part still to come', () => {
    const coarse = device({ stepWatts: 10 })
    expect(rig({ main: { goal: zone } }).engage(coarse)).toBe('coarse-device')
    const warmup = { goal: watts(80), seconds: 60 }
    expect(rig({ warmup, main: { goal: zone } }).engage(coarse)).toBe('coarse-device')
    const r = rig({ warmup, main: { goal: watts(100) } })
    expect(r.engage(coarse)).toBeUndefined()
    expect(r.send({ type: 'change', main: { goal: zone } })).toBe('coarse-device')
  })

  it.each([35, 45])('recovers from the lowest watts if the trainer cannot go below %i W', (powerW) => {
    const r = rig({ main: { goal: { ...zone, startWatts: 40 } } })
    r.engage(device({ minWatts: 0 }))
    r.set({ heartRateBpm: 150, powerW })
    r.ride(600)
    expect(r.watts).toBe(25)
    expect(r.view.hold).toBe('at-limit')
    r.set({ heartRateBpm: 100 })
    r.ride(400)
    expect(r.watts).toBeGreaterThan(35)
  })

  it('never requests zero watts', () => {
    const r = rig({ main: { goal: watts(0.4) } })
    r.engage(device({ minWatts: 0 }))
    expect(r.watts).toBe(1)
  })
})

describe('commands for a section that is over', () => {
  const plan: Plan = {
    warmup: { goal: watts(80), seconds: 60 },
    main: { goal: zone, seconds: 600 },
    cooldown: { goal: watts(60) },
  }
  it('are refused instead of hitting the next one', () => {
    const r = rig(plan)
    r.engage()
    r.ride(59.5)
    const at = r.view.section
    r.ride(0.5)
    const before = r.state
    expect(before.sections.at(-1)!.phase).toBe('main')
    expect(r.send({ type: 'next', at })).toBe('outdated')
    expect(r.send({ type: 'cooldown', at })).toBe('outdated')
    expect(r.send({ type: 'change', at, now: { goal: watts(90) } })).toBe('outdated')
    expect(r.send({ type: 'engage', at, atMs: r.atMs, ...limits })).toBe('outdated')
    // Also without types, e.g. from a stale caller.
    expect(dispatch(before, { type: 'next' } as Event).refused).toBe('outdated')
    expect(r.state).toBe(before)
  })
  it('include a section replaced by a change', () => {
    const r = rig(plan)
    r.ride(5)
    const at = r.view.section
    r.send({ type: 'change', now: { goal: watts(90), seconds: 60 } })
    expect(r.send({ type: 'next', at })).toBe('outdated')
    expect(r.send({ type: 'next' })).toBeUndefined()
  })
})

it('switches off when the trainer ends the control by itself', () => {
  const r = rig({ main: { goal: watts(150) } })
  r.engage()
  r.ride(5)
  r.mute()
  r.send({ type: 'ended' })
  expect(r.view.control).toEqual({ on: false, reason: 'device-ended' })
  expect(r.view.requested).toEqual({ seq: 2, watts: null, answer: 'pending' })
  const before = r.state
  r.send({ type: 'ended' })
  expect(r.state).toBe(before)
})

/** Small deterministic generator, so that a failure can be repeated by its seed. */
function random(seed: number) {
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  return {
    next,
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)],
  }
}

it('keeps every promise on 400 arbitrary rides', () => {
  let raises = 0
  let cooldowns = 0
  let reductions = 0
  let adjustments = 0
  for (let seed = 1; seed <= 400; seed++) {
    const { next, chance, pick } = random(seed * 7919)
    const easy = (): Phase<any> => ({
      goal: chance(0.25) ? free : watts(40 + Math.round(next() * 200)),
      ...(chance(0.8) && { seconds: 20 + Math.round(next() * 200) }),
    })
    const pulse = (): Phase => ({
      goal: {
        kind: 'pulse',
        min: 120,
        max: 130,
        startWatts: 30 + Math.round(next() * 150),
        pacing: {
          stepUpWatts: pick([2, 5, 10]),
          upSeconds: 30,
          stepDownWatts: 15,
          downSeconds: 10,
          hysteresisBpm: 3,
        },
      },
      ...(chance(0.5) && { seconds: 300 }),
    })
    const main = () => (chance(0.75) ? pulse() : easy())
    let state = createWorkout({
      warmup: chance(0.6) ? easy() : undefined,
      main: main(),
      cooldown: chance(0.8) ? easy() : undefined,
    })
    const grid = { minWatts: pick([0, 25, 30]), maxWatts: 400, stepWatts: pick([1, 3, 5, 9, 10]) }
    let atMs = 0
    let activeSeconds = 0
    let bpm = 120
    let heldInPhase: number | null = null
    let mostInCooldown = Infinity
    /** Since the last change that was no wish for more watts. Ends with the next one or when switched off. */
    let noNewStart = false

    const send = (event: Event) => {
      const before: WorkoutState = state
      const old = view(before)
      const { state: after, refused } = dispatch(before, event)
      state = after
      const now = view(after)
      // A plain check, because hundreds of thousands of `expect` calls take ten times as long.
      const must = (holds: boolean, rule: string) => {
        if (!holds) throw new Error(`Seed ${seed}, ${event.type} at ${activeSeconds} s: ${rule}`)
      }
      if (refused) must(after === before, 'a refusal changes nothing')
      const from = old.requested.watts ?? 0
      const to = now.requested.watts ?? 0
      if (now.control.on) {
        must(old.control.on || event.type === 'engage', 'only a click switches on')
        must(now.goal.kind !== 'free', 'no control without a target')
        must(to > 0 && to <= now.control.acceptedMaxWatts, 'target within the accepted watts')
      } else must(now.requested.watts === null, 'no target while switched off')

      if (to > from) {
        raises++
        const { powerW, heartRateBpm, heartRateAgeSeconds } = after.last!
        must(event.type === 'tick' || event.type === 'engage', 'commands do not raise')
        must(['none', 'confirmed', 'lost'].includes(old.requested.answer), 'unanswered before a raise')
        must(powerW! > 0, 'raise while pedalling')
        if (now.goal.kind === 'pulse') {
          must(heartRateBpm! <= now.goal.max, 'raise up to the upper bound of the pulse')
          must(heartRateAgeSeconds! <= 3, 'raise on a fresh pulse')
          if (after.requests.at(-1)!.reason === 'pulse-low')
            must(to - from <= now.goal.pacing.stepUpWatts, 'one step at most')
        }
      }
      const figure = ({ goal }: typeof now) =>
        goal.kind === 'power' ? goal.watts : goal.kind === 'pulse' ? goal.startWatts : NaN
      const changed = event.type === 'change' && event.now && !refused
      if (to > from && now.phase === old.phase) {
        const { reason } = after.requests.at(-1)!
        must(!noNewStart || reason === 'pulse-low', 'no jump after a reduction or new bounds')
      }
      if (changed && old.control.on && now.control.on) {
        must(to === from, 'a change itself requests nothing')
        const same = figure(now) === figure(old) && now.goal.kind === old.goal.kind
        const lower =
          figure(now) < figure(old) && !(old.goal.kind === 'pulse' && now.goal.kind === 'power')
        // An increase the rider had chosen before may still be waiting for its moment.
        const waiting = old.hold !== null && old.pulse === null
        noNewStart = lower || (same && (!waiting || noNewStart))
        if (lower) reductions++
        if (same) {
          adjustments++
          if (old.pulse) must(now.pulse !== null, 'new bounds keep the regulation going')
        }
      } else if (changed || now.phase !== old.phase || !now.control.on) noNewStart = false
      // A cooldown stays below the last target of the phase before it, until a higher one is chosen.
      if (now.phase !== old.phase) {
        if (now.phase === 'cooldown') {
          mostInCooldown = old.requested.watts ?? heldInPhase ?? Infinity
          if (mostInCooldown < Infinity) cooldowns++
        }
        heldInPhase = now.requested.watts
      } else {
        if (changed && !(figure(now) <= figure(old))) mostInCooldown = Infinity
        heldInPhase = now.requested.watts ?? old.requested.watts ?? heldInPhase
      }
      if (now.phase === 'cooldown') must(to <= mostInCooldown, 'cooldown below the phase before')
      before.sections.slice(0, -1).forEach((section, i) => {
        must(after.sections[i] === section, 'ridden sections stay')
      })
      if (event.type !== 'tick' || chance(0.02)) {
        const stored = storeWorkout(after)
        const decoded = decodeWorkout(JSON.parse(JSON.stringify(stored)))
        must(decoded.ok, 'every state can be stored')
        if (decoded.ok)
          must(JSON.stringify(decoded.workout) === JSON.stringify(stored), 'nothing is lost')
      }
    }

    for (let i = 0; i < 400; i++) {
      const gap = chance(0.004) ? 5 : pick([0.5, 1, 1, 2])
      atMs += gap * 1000
      const riding = !chance(0.005)
      if (riding) activeSeconds += gap
      const target = view(state).requested.watts ?? 90
      bpm += (90 + target * 0.3 - bpm) * 0.05 + (next() - 0.5) * 8
      send({
        type: 'tick',
        atMs,
        activeSeconds,
        riding,
        connected: !chance(0.004),
        powerW: chance(0.03) ? 0 : chance(0.01) ? undefined : target * (0.9 + next() * 0.2),
        heartRateBpm: chance(0.02) ? undefined : Math.round(bpm),
        heartRateAgeSeconds: chance(0.05) ? undefined : next() * 4,
      })
      const { requested, section, control } = view(state)
      if (requested.answer === 'pending' && chance(0.6))
        send({ type: 'answer', seq: requested.seq, ok: !chance(0.03) })
      const at = chance(0.95) ? section : { phase: 'warmup' as const, from: 0 }
      if (!control.on && chance(0.3))
        send({ type: 'engage', at, atMs: atMs + 100, acceptedMaxWatts: 60 + next() * 200, device: grid })
      if (chance(0.01)) send({ type: 'limit', acceptedMaxWatts: next() * 250 })
      if (chance(0.005)) send({ type: 'next', at })
      if (chance(0.003)) send({ type: 'cooldown', at, phase: chance(0.5) ? easy() : undefined })
      if (chance(0.01)) send({ type: 'change', at, now: section.phase === 'main' ? main() : easy() })
      if (chance(0.01)) {
        const { goal } = view(state)
        const less = chance(0.5) ? 1 : 0.7 + next() * 0.3
        const seconds = 20 + Math.round(next() * 200)
        if (goal.kind === 'power')
          send({ type: 'change', at, now: { goal: watts(goal.watts * less), seconds } })
        if (goal.kind === 'pulse') {
          const startWatts = Math.max(25, goal.startWatts * less)
          const max = 128 + Math.round(next() * 6)
          send({ type: 'change', at, now: { goal: { ...goal, max, startWatts }, seconds } })
        }
      }
      if (chance(0.01)) send(pick([{ type: 'disengage' }, { type: 'ended' }]))
    }
  }
  expect(raises).toBeGreaterThan(1000)
  expect(cooldowns).toBeGreaterThan(50)
  expect(reductions).toBeGreaterThan(200)
  expect(adjustments).toBeGreaterThan(200)
  // A few seconds of plain computing on an idle machine, many times that on a busy one.
}, 120_000)

it('refuses endless changes instead of growing without bound', () => {
  const r = rig({ main: { goal: watts(100) }, cooldown: { goal: watts(50), seconds: 5 } })
  let refused
  for (let i = 0; !refused; i++) {
    r.ride(0.5)
    refused = r.send({ type: 'change', now: { goal: watts(100 + (i % 2)) } })
  }
  expect(refused).toBe('too-many-changes')
  expect(r.state.sections).toHaveLength(recordBounds.sections)
  r.send({ type: 'next' })
  r.ride(6)
  expect(r.view.phase).toBe('free')
  expect(decodeWorkout(storeWorkout(r.state)).ok).toBe(true)
})
