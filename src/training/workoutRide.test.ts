import 'fake-indexeddb/auto'
import { describe, it, expect, vi } from 'vitest'
import type { ActivationOptions, PowerControl, PowerSession, SensorReading } from '../sensors'
import { DamagedRides, exportArchive, previewArchive } from '../storage/archive'
import { Journal, type Activity } from '../storage/journal'
import { buildTrends } from '../trends'
import { slowPacing, type Plan } from '../workout'
import { defaults } from './profile'
import type { PulseSession } from './pulse'
import { rideTargets } from './sectionTargets'
import { Workout } from './session'

const zone = { min: 115, max: 128 }
const pulse = { goal: { kind: 'pulse' as const, ...zone, startWatts: 105, pacing: slowPacing } }
const watts = (watts: number, seconds?: number) => ({ goal: { kind: 'power' as const, watts }, seconds })
const interval = { warmup: watts(95, 5), main: pulse, cooldown: watts(75, 3) }
const range = { minW: 5, maxW: 1000, stepW: 5 }
const gestures = () => new Event('click')
const settle = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

async function rig(plan?: Plan, pulseTarget = { min: 140, max: 160 }) {
  let ms = 0
  const journal = new Journal('training-' + crypto.randomUUID())
  const profile = { ...defaults, pulseTarget, zoneGuide: true }
  const create = () => new Workout(journal, profile, () => ms)
  const ride = create()
  const release = vi.fn(async () => 'reset' as const)
  let session: PowerSession
  const send = vi.fn(async (targetW: number) => ({ result: 'confirmed' as const, targetW }))
  const activate = vi.fn(async (options: ActivationOptions) => {
    session = {
      range,
      status: { phase: 'active', confirmedW: options.targetW },
      release,
      setTargetPower: send,
    }
    return session
  })
  const powerControl: PowerControl = {
    inspect: async () => ({ supported: true, range }),
    activate,
  }
  let disconnect!: () => void
  let notify!: (data: SensorReading) => void
  const pair = async () => {
    await ride.pair('trainer', async (data, lost) => {
      disconnect = lost
      notify = data
      return { name: 'Test', protocol: 'FTMS', disconnect: async () => {}, powerControl }
    })
  }
  await pair()
  expect(ride.plan(plan)).toBe(true)
  notify({ powerW: 95 })
  ride.receive('heart', { heartRateBpm: 120 })
  const step = (s: number, run = true) => {
    ms += s * 1000
    if (run) ride.tick()
  }
  const packet = (powerW = 105, heartRateBpm = 120) => {
    notify({ powerW })
    ride.receive('heart', { heartRateBpm })
  }
  /** One packet a second. */
  const pedal = (seconds: number, bpm: number, on = ride) => {
    for (let i = 0; i < seconds; i++) {
      on.receive('trainer', { powerW: 105 })
      on.receive('heart', { heartRateBpm: bpm })
      ms += 1000
      on.tick()
    }
  }
  const start = async (shownW = 95) => {
    ride.start('trainer')
    await ride.drive.inspect()
    const { section } = ride.drive.view!
    expect(ride.takeControl(gestures(), section, 160, shownW)).toBeUndefined()
    await settle()
  }
  return {
    journal,
    ride,
    create,
    start,
    step,
    packet,
    pedal,
    pair,
    lost: () => disconnect(),
    send,
    activate,
    release,
  }
}

describe('one ride, one journal and a separate, revocable trainer permission', () => {
  it.for([14999, 15000, 15001].flatMap((gap) => [0, 750].map((sleep) => ({ gap, sleep }))))(
    'checks a $gap ms heart sensor gap with $sleep ms asleep even when control began in the ride',
    async ({ gap: gapMs, sleep }, { onTestFinished }) => {
      let wall = Date.now()
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => wall)
      onTestFinished(() => {
        clock.mockRestore()
      })
      const { ride, start, step, activate, release } = await rig({ main: pulse })
      await start(105)
      for (let second = 1; second <= 14; second++) {
        wall += 1000
        step(1, false)
        ride.receive('trainer', { powerW: 105 })
      }
      expect(ride.drive.enabled).toBe(true)
      wall += gapMs - 14000
      step((gapMs - 14000 - sleep) / 1000, false)
      ride.receive('heart', { heartRateBpm: 120 })
      await settle()
      expect(ride.drive.enabled).toBe(gapMs < 15000)
      if (gapMs >= 15000) {
        expect(ride.drive.view?.control).toEqual({ on: false, reason: 'pulse-lost' })
        expect(release).toHaveBeenCalledOnce()
      } else expect(release).not.toHaveBeenCalled()
      expect(activate).toHaveBeenCalledOnce()
    },
  )
  it('keeps the first 5 s outside the pulse target, including when a packet spans the transition', async () => {
    const { ride, start, step, packet, activate, send, release, journal } = await rig(interval)
    expect(activate).not.toHaveBeenCalled()
    await start()
    expect(ride.cadence).toBeUndefined()
    expect(ride.pulseTarget).toBeUndefined()
    step(3)
    packet()
    step(3)
    await settle()
    expect(ride.drive.view?.phase).toBe('main')
    expect(ride.pulseTarget).toEqual(zone)
    expect(ride.drive.view?.requested).toMatchObject({ answer: 'confirmed', watts: 95 })
    expect(send).not.toHaveBeenCalled()
    packet()
    step(2)
    const here = ride.drive.view!.section
    expect(ride.changeGoal({ type: 'change', at: here, now: watts(80) })).toBeUndefined()
    expect(ride.pulseTarget).toBeUndefined()
    expect(ride.changeGoal({ type: 'next', at: here })).toBe('outdated')
    await settle()
    step(1)
    expect(send.mock.calls).toEqual([[80]])
    const before = ride.currentActivity()!
    expect(before.entry.workout?.clock).toBeCloseTo(9)
    expect(rideTargets(before)).toMatchObject({
      kind: 'sections',
      time: { measuredSeconds: 3, insideSeconds: 3 },
    })
    const result = await ride.finish()
    expect(release).toHaveBeenCalledOnce()
    const saved = await journal.load(result!.entry.id)
    expect(saved.entry.workout?.sections.map((s) => s.from)).toEqual([0, 5, 8])
    expect(saved.entry.workout?.requests.map((r) => r.watts)).toEqual([95, 80, null])
    expect(saved.entry.workout?.requests.at(-1)?.watts).toBeNull()
    expect(Reflect.get(saved.entry, 'pulseZone')).toBeUndefined()
    expect(rideTargets(saved)).toMatchObject({
      kind: 'sections',
      time: { measuredSeconds: 3, insideSeconds: 3 },
    })
    expect(ride.drive.view).toBeUndefined()
  })

  it('places a manual change at the action, not at the last animation frame', async () => {
    const { ride, start, step } = await rig(interval)
    await start()
    step(0.35)
    step(0.22, false)
    ride.changeGoal({ type: 'change', at: ride.drive.view!.section, now: watts(80) })
    expect(ride.drive.view!.section.from).toBeCloseTo(0.57)
    await ride.finish()
  })

  it('refuses a click on the previous phase while the menu is still open', async () => {
    const { ride, start, step, packet, send } = await rig(interval)
    await start()
    step(3)
    packet()
    const at = ride.drive.view!.section
    step(2.2, false)
    expect(ride.changeGoal({ type: 'change', at, now: watts(120) })).toBe('outdated')
    expect(ride.drive.view!.goal.kind).toBe('pulse')
    expect(send).not.toHaveBeenCalledWith(120)
    await ride.finish()
  })

  it('checks a zero packet before sending any new watts and never advances the pause', async () => {
    const { ride, start, step, packet, activate, send, release } = await rig(interval)
    await start()
    step(3)
    packet()
    step(2, false)
    packet(0)
    expect(send).not.toHaveBeenCalled()
    ride.pause()
    expect(release).toHaveBeenCalledOnce()
    step(60)
    packet(110, 120)
    ride.resume()
    expect(ride.frame.seconds).toBeCloseTo(5)
    expect(ride.drive.view!.control.on).toBe(false)
    expect(activate).toHaveBeenCalledOnce()
    await ride.finish()
  })

  it.each(['timeout', 'disconnect', 'sleep', 'finish', 'dispose'] as const)(
    'ends control and requires a new click on %s',
    async (how) => {
      const { ride, activate, start, step, lost, pair, packet, release } = await rig(interval)
      await start()
      step(1)
      if (how === 'disconnect') {
        lost()
        await pair()
      } else if (how === 'timeout') step(4)
      else if (how === 'sleep') {
        const wall = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 110_000)
        try {
          step(0.02)
        } finally {
          wall.mockRestore()
        }
      } else if (how === 'finish') await ride.finish()
      else ride.dispose()
      await settle()
      expect(release).toHaveBeenCalledOnce()
      expect(ride.drive.view?.control.on).toBeFalsy()
      if (how !== 'dispose' && how !== 'finish') {
        packet()
        ride.resume()
        step(0.2)
        expect(ride.running).toBe(true)
        await ride.finish()
      }
      expect(activate).toHaveBeenCalledOnce()
    },
  )

  it('restores goals from the same checkpoint without inheriting permission', async () => {
    const { ride, create, start, step, journal, activate } = await rig(interval)
    await start()
    step(3)
    await ride.checkpoint()
    const saved = await journal.load(ride.session!.session.id)
    expect(saved.entry.workout?.clock).toEqual(saved.entry.state.frame.seconds)
    const after = create()
    after.devices.trainer = ride.devices.trainer
    after.recover(saved)
    expect(after.drive.view?.control).toEqual({ on: false, reason: 'restored' })
    expect(after.drive.view?.phase).toBe('warmup')
    after.receive('trainer', { powerW: 100 })
    after.resume()
    expect(activate).toHaveBeenCalledOnce()
    await after.finish()
  })

  it('never overwrites an unrecognized plan when reopening a ride', async () => {
    const { ride, create, start, step } = await rig(interval)
    await start()
    step(2)
    const copy = ride.currentActivity()!
    Object.assign(copy.entry.workout!, { futureField: 1 })
    const after = create()
    expect(() => after.recover(copy)).toThrow(/Version|Trainingsplan/)
    expect(after.session).toBeNull()
    await ride.finish()
  })

  it('keeps guided demos separate from the trainer and saved training time', async () => {
    const { ride, step, activate } = await rig(interval)
    ride.start('demo')
    step(6)
    expect(ride.drive.view?.phase).toBe('main')
    expect(ride.takeControl(gestures(), ride.drive.view!.section, 120, 105)).toBe('not-riding')
    expect(activate).not.toHaveBeenCalled()
    const saved = await ride.finish()
    expect(rideTargets(saved!).kind).toBe('none')
    // A trial isolates the motor, but should not strand a connected real trainer afterwards.
    expect(ride.drive.available).toBe(true)
    await ride.drive.inspect()
    expect(ride.drive.support).toEqual({ supported: true, range })
    expect(activate).not.toHaveBeenCalled()
  })
  it('does not renew the heart strap when power or the trainer pulse arrives', async () => {
    const { ride, step } = await rig()
    step(2)
    ride.receive('trainer', { powerW: 130, heartRateBpm: 128 })
    step(2)
    expect(ride.pulse).toBe(120)
    expect(ride.signals.heartRateAgeSeconds(4000)).toBe(4)
    step(3)
    expect(ride.pulse).toBe(128)
    expect(ride.signals.heartRateAgeSeconds(7000)).toBe(5)
    step(2)
    expect(ride.signals.heartRateAgeSeconds(9000)).toBeUndefined()
  })
})

describe('goals that begin during the ride', () => {
  const week = ({ entry }: Activity) => {
    const { totals } = buildTrends([entry], {
      source: 'trainer',
      days: 7,
      now: Date.now() + 1000,
    }).current
    return { measuredSeconds: totals.zoneMeasuredSeconds, insideSeconds: totals.zone2Seconds }
  }
  const harder = { goal: { ...pulse.goal, min: 130, max: 140 } }
  /** After a crash. The window before writes nothing any more. */
  const reopened = (create: () => Workout, saved: Activity) => {
    const after = create()
    after.devices.trainer = { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
    after.recover(saved)
    after.receive('trainer', { powerW: 105 })
    after.receive('heart', { heartRateBpm: 120 })
    after.resume()
    expect(after.running).toBe(true)
    return after
  }

  it('keeps the time in the target of the ride from before the plan', async () => {
    const { ride, create, pedal, journal, activate } = await rig(undefined, zone)
    ride.start('trainer')
    pedal(120, 120)
    expect(ride.session!.session.pulseZone).toMatchObject({ inZoneSeconds: 120 })
    expect(ride.guideNow({ main: harder })).toBe(true)
    // The display follows the plan alone. The record has both from the very first checkpoint on.
    expect(ride.session!.session.pulseZone).toBeUndefined()
    expect(ride.pulseTarget).toEqual({ min: 130, max: 140 })
    await ride.checkpoint()
    const id = ride.session!.session.id
    const pulseZone = { target: zone, measuredSeconds: 120, inZoneSeconds: 120 }
    expect((await journal.load(id)).entry).toMatchObject({ pulseZone })

    pedal(30, 135)
    await ride.checkpoint()
    const after = reopened(create, await journal.load(id))
    expect(after.session!.session.pulseZone).toBeUndefined()
    pedal(30, 135, after)
    const time = { measuredSeconds: 180, insideSeconds: 180 }
    expect(rideTargets(after.currentActivity()!)).toMatchObject({ kind: 'sections', time })
    const saved = (await after.finish())!
    expect(saved.entry).toMatchObject({ pulseZone })
    expect(rideTargets(saved)).toMatchObject({
      sections: [{ from: 120, to: 180, goal: harder.goal }],
      spans: [
        { from: 0, to: 120, target: zone },
        { from: 120, to: 180, target: { min: 130, max: 140 } },
      ],
      time,
    })
    expect(week(saved)).toEqual(time)
    const copy = new Journal('training-' + crypto.randomUUID())
    await (await previewArchive(copy, (await exportArchive(journal)).blob)).apply()
    expect(rideTargets(await copy.load(id))).toEqual(rideTargets(saved))
    expect(activate).not.toHaveBeenCalled()
  })

  const damagedZones: [string, unknown][] = [
    ['more time inside than measured', { target: zone, measuredSeconds: 20, inZoneSeconds: 999 }],
    ['swapped bounds', { target: { min: 128, max: 115 }, measuredSeconds: 20, inZoneSeconds: 20 }],
    ['no bounds', { measuredSeconds: 20, inZoneSeconds: 20 }],
    // The ride overtakes this time, which makes it plausible but not true.
    ['time ahead of the ride', { target: zone, measuredSeconds: 45, inZoneSeconds: 20 }],
    ['text for a time', { target: zone, measuredSeconds: '20', inZoneSeconds: 20 }],
    ['no value', null],
  ]
  it.each(damagedZones)(
    'keeps a damaged zone from before the plan and never counts without it (%s)',
    async (_, damaged) => {
      const { ride, create, pedal, journal } = await rig(undefined, zone)
      ride.start('trainer')
      pedal(20, 120)
      expect(ride.guideNow({ main: harder })).toBe(true)
      pedal(20, 135)
      await ride.checkpoint()
      const id = ride.session!.session.id
      const broken = await journal.load(id)
      Object.assign(broken.entry, { pulseZone: damaged })
      const invalid = { kind: 'invalid', problem: 'pulse-zone' }
      expect(rideTargets(broken)).toEqual(invalid)

      let after = reopened(create, broken)
      // The plan itself is sound and goes on.
      expect(after.guideProblem).toBeUndefined()
      expect(after.pulseTarget).toEqual({ min: 130, max: 140 })
      expect(rideTargets(after.currentActivity()!)).toEqual(invalid)
      expect(after.warning).toMatch(/Pulsbereich.*nicht lesbar.*Messwerte bleiben erhalten/)
      pedal(5, 135, after)
      await after.checkpoint()
      after = reopened(create, await journal.load(id))
      pedal(5, 135, after)
      const saved = (await after.finish())!
      expect(saved.entry).toMatchObject({ pulseZone: damaged, state: { frame: { seconds: 50 } } })
      expect(rideTargets(saved)).toEqual(invalid)
      expect(week(saved)).toEqual({ measuredSeconds: 0, insideSeconds: null })
      const stored = await journal.load(id)
      expect(stored).toEqual(saved)
      expect(stored.samples).toHaveLength(50)
    },
  )

  const invalidZone = { kind: 'invalid', problem: 'pulse-zone' }
  /** 20 s in the own zone without a plan, then a crash and a damaged record. */
  const damagedRide = async (damaged: unknown) => {
    const { ride, create, pedal, journal } = await rig(undefined, zone)
    ride.start('trainer')
    pedal(20, 120)
    await ride.checkpoint()
    const id = ride.session!.session.id
    const broken = await journal.load(id)
    Object.assign(broken.entry, { pulseZone: damaged })
    expect(rideTargets(broken)).toEqual(invalidZone)
    return { create, pedal, journal, id, broken }
  }
  const unreadable = (ride: Workout) => {
    expect(ride.guideProblem).toBeUndefined()
    expect(ride.warning).toMatch(/Pulsbereich.*nicht lesbar.*Messwerte bleiben erhalten/)
    expect(rideTargets(ride.currentActivity()!)).toEqual(invalidZone)
  }

  describe.each(damagedZones)('a damaged zone of a ride without a plan (%s)', (_, damaged) => {
    it.each<[string, Plan | undefined]>([
      ['rides on without a plan', undefined],
      ['begins a pulse goal', { main: harder }],
      ['begins a free ride', { main: { goal: { kind: 'free' } } }],
    ])('stays as it was and is never replaced when the rider %s', async (_, plan) => {
      const { create, pedal, journal, id, broken } = await damagedRide(damaged)
      const after = reopened(create, broken)
      unreadable(after)
      expect(after.pulseTarget).toBeUndefined()
      if (plan) expect(after.guideNow(plan)).toBe(true)
      pedal(20, 135, after)
      expect(rideTargets(after.currentActivity()!)).toEqual(invalidZone)
      const saved = (await after.finish())!
      expect((saved.entry as PulseSession).pulseZone).toEqual(damaged)
      expect(rideTargets(saved)).toEqual(invalidZone)
      expect(week(saved)).toEqual({ measuredSeconds: 0, insideSeconds: null })
      expect(await journal.load(id)).toEqual(saved)

      const offer = await exportArchive(journal).catch((e: unknown) => e)
      expect(offer).toBeInstanceOf(DamagedRides)
      expect((offer as DamagedRides).damaged).toMatchObject([{ damage: 'pulse-zone' }])
      const copy = new Journal('training-' + crypto.randomUUID())
      await (await previewArchive(copy, (await (offer as DamagedRides).rescue()).blob)).apply()
      const { entry, samples } = await copy.load(id)
      expect(samples).toHaveLength(40)
      for (const key of ['workout', 'pulseZone', 'pulseZoneRejected'] satisfies (keyof PulseSession)[])
        expect(entry).not.toHaveProperty(key)
    })

    it('stays unreadable once the ride has overtaken it, through restarts and several plans', async () => {
      const { create, pedal, journal, id, broken } = await damagedRide(damaged)
      let after = reopened(create, broken)
      pedal(40, 120, after)
      expect(rideTargets(after.currentActivity()!)).toEqual(invalidZone)
      await after.checkpoint()
      after = reopened(create, await journal.load(id))
      unreadable(after)
      expect(after.guideNow({ main: harder })).toBe(true)
      pedal(10, 135, after)
      expect(after.changeGoal({ type: 'free' })).toBeUndefined()
      pedal(10, 120, after)
      await after.checkpoint()
      after = reopened(create, await journal.load(id))
      unreadable(after)
      expect(after.guideNow({ main: harder }, after.drive.view!.section)).toBe(true)
      pedal(10, 135, after)
      const saved = (await after.finish())!
      expect((saved.entry as PulseSession).pulseZone).toEqual(damaged)
      expect(saved.entry.state.frame.seconds).toBeCloseTo(90)
      expect(rideTargets(saved)).toEqual(invalidZone)
      expect(week(saved)).toEqual({ measuredSeconds: 0, insideSeconds: null })
      expect(await journal.load(id)).toEqual(saved)
    })
  })

  it('goes on with a sound zone after a restart without any warning', async () => {
    const { create, pedal, journal, id } = await damagedRide(null)
    const after = reopened(create, await journal.load(id))
    expect(after.warning).toBe('')
    pedal(20, 120, after)
    expect(after.guideNow({ main: harder })).toBe(true)
    pedal(20, 135, after)
    const saved = (await after.finish())!
    expect(saved.entry).not.toHaveProperty('pulseZoneRejected')
    const time = { measuredSeconds: 60, insideSeconds: 60 }
    expect(rideTargets(saved)).toMatchObject({ kind: 'sections', time })
  })

  it.each(['the plan has ended', 'it was left'])('takes another plan once %s', async (how) => {
    const { ride, create, start, pedal, journal, activate } = await rig({
      main: { ...pulse, seconds: 30 },
    })
    await start(105)
    const old = ride.drive.view!.section
    pedal(10, 120)
    expect(ride.guideNow({ main: harder }, old)).toBe(false)
    if (how === 'it was left') expect(ride.changeGoal({ type: 'free' })).toBeUndefined()
    pedal(21, 120)
    const at = ride.drive.view!.section
    expect(at.phase).toBe('free')
    expect(ride.changeGoal({ type: 'change', at, now: watts(90) })).toBe('finished')
    expect(ride.guideNow({ main: harder }, old)).toBe(false)
    expect(ride.guideNow({ main: harder }, at)).toBe(true)
    // The same click twice does not begin a third plan.
    expect(ride.guideNow({ main: harder }, at)).toBe(false)
    expect(ride.drive.view).toMatchObject({ control: { on: false }, requested: { watts: null } })
    pedal(9, 135)
    await ride.checkpoint()
    const id = ride.session!.session.id
    const after = reopened(create, await journal.load(id))
    expect(after.pulseTarget).toEqual({ min: 130, max: 140 })
    pedal(10, 135, after)
    const saved = (await after.finish())!
    const first = how === 'it was left' ? 10 : 30
    expect(saved.entry.workout).toMatchObject({
      version: 3,
      sections: [
        { phase: 'main', from: 0, to: first },
        { phase: 'free', from: first, to: 31 },
        { phase: 'main', from: 31, begunBy: 'rider' },
      ],
    })
    const time = { measuredSeconds: first + 19, insideSeconds: first + 19 }
    expect(rideTargets(saved)).toMatchObject({ kind: 'sections', time })
    expect(week(saved)).toEqual(time)
    const copy = new Journal('training-' + crypto.randomUUID())
    await (await previewArchive(copy, (await exportArchive(journal)).blob)).apply()
    expect((await copy.load(id)).entry.workout).toEqual(saved.entry.workout)
    // Only the click at the start ever reached the trainer.
    expect(activate).toHaveBeenCalledOnce()
  })

  it.each([
    ['ahead of the ride', { clock: 90 }, 'riding-time'],
    ['damaged', { sections: [] }, 'sections'],
  ])('never uses a plan again that was %s, and rides on', async (_, damage, problem) => {
    const { ride, create, pedal, journal } = await rig({ warmup: watts(95, 20), main: pulse })
    ride.start('trainer')
    pedal(60, 120)
    await ride.checkpoint()
    const id = ride.session!.session.id
    const broken = await journal.load(id)
    Object.assign(broken.entry.workout!, damage)
    const workout = structuredClone(broken.entry.workout)
    const invalid = { kind: 'invalid', problem }

    let after = reopened(create, broken)
    expect(after.guideProblem).toMatch(/nicht lesbar.*weiterfahren/)
    expect(after.warning).toBe(after.guideProblem)
    expect(after.guideNow({ main: harder })).toBe(false)
    pedal(20, 120, after)
    await after.checkpoint()
    expect(rideTargets(await journal.load(id))).toEqual(invalid)
    // The ride overtakes the stored clock, and is opened once more.
    pedal(20, 120, after)
    await after.checkpoint()
    after = reopened(create, await journal.load(id))
    expect(after.drive.view).toBeUndefined()
    expect(after.pulseTarget).toBeUndefined()
    expect(after.guideProblem).toBeDefined()
    expect(after.guideNow({ main: harder })).toBe(false)
    pedal(10, 120, after)
    const saved = (await after.finish())!
    expect(saved.entry.state.frame.seconds).toBeCloseTo(110)
    expect(saved.entry.workout).toEqual(workout)
    expect(rideTargets(saved)).toEqual(invalid)
    expect(week(saved)).toEqual({ measuredSeconds: 0, insideSeconds: null })

    const offer = await exportArchive(journal).catch((e: unknown) => e)
    expect(offer).toBeInstanceOf(DamagedRides)
    const copy = new Journal('training-' + crypto.randomUUID())
    await (await previewArchive(copy, (await (offer as DamagedRides).rescue()).blob)).apply()
    const { entry, samples } = await copy.load(id)
    expect(samples).toHaveLength(110)
    for (const key of ['workout', 'workoutRejected', 'pulseZone'] satisfies (keyof PulseSession)[])
      expect(entry).not.toHaveProperty(key)
  })
})
