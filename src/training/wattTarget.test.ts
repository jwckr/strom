import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import type { PowerControl, PowerRange, SensorReading, TargetOutcome } from '../sensors'
import { exportArchive, previewArchive } from '../storage/archive'
import { Journal } from '../storage/journal'
import { slowPacing, type Plan } from '../workout'
import { defaults } from './profile'
import { Workout } from './session'
import { stepWatts, wattTarget } from './wattTarget'

// Invented numbers for the tests, no training advice.
const watts = (watts: number, seconds?: number) => ({ goal: { kind: 'power' as const, watts }, seconds })
const settle = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}
type Options = { range?: PowerRange; cap?: number; engage?: boolean }

async function rig(plan: Plan, { range, cap = 200, engage = true }: Options = {}) {
  range ??= { minW: 0, maxW: 1000, stepW: 1 }
  let ms = 0
  let powerW = 110
  let notify!: (data: SensorReading) => void
  /** Answers wait here while the trainer is mute. */
  let mute: (() => void)[] | undefined
  const send = vi.fn(
    (targetW: number) =>
      new Promise<TargetOutcome>((done) => {
        const answer = () => done({ result: 'confirmed', targetW })
        if (mute) mute.push(answer)
        else answer()
      }),
  )
  const activate = vi.fn<PowerControl['activate']>(async ({ targetW }) => ({
    range,
    status: { phase: 'active', confirmedW: targetW },
    release: async () => 'reset',
    setTargetPower: send,
  }))
  const journal = new Journal('watt-' + crypto.randomUUID())
  const ride = new Workout(journal, { ...defaults }, () => ms)
  await ride.pair('trainer', async (data) => {
    notify = data
    const powerControl: PowerControl = { inspect: async () => ({ supported: true, range }), activate }
    return { name: 'Test', protocol: 'FTMS', disconnect: async () => {}, powerControl }
  })
  expect(ride.plan(plan)).toBe(true)
  notify({ powerW })
  ride.start('trainer')
  await ride.drive.inspect()
  const go = async (seconds: number, step = 0.25) => {
    for (let t = 0; t < seconds - 1e-9; t += step) {
      notify({ powerW })
      ms += step * 1000
      ride.tick()
      await settle()
    }
  }
  const allow = async (limit = cap) => {
    const offer = ride.drive.offer(ride.drive.view!.section, limit, ride.timeMs)
    if ('refused' in offer) throw new Error(offer.refused)
    const { section } = ride.drive.view!
    expect(ride.takeControl(new Event('click'), section, limit, offer.watts)).toBeUndefined()
    await settle()
  }
  if (engage) await allow()
  return {
    ride,
    journal,
    send,
    activate,
    go,
    allow,
    sent: () => send.mock.calls.map(([w]) => w),
    pedal: (w: number) => void (powerW = w),
    /** Time passes without a tick, as between two frames. */
    late: (time: number) => void (ms += time),
    mute: () => void (mute = []),
    answer: async () => {
      const waiting = mute ?? []
      mute = undefined
      waiting.forEach((done) => done())
      await settle()
    },
    step: async (by: 1 | -1) => {
      const result = stepWatts(ride, by)
      await settle()
      return result
    },
    goal: () => ride.drive.view!.goal,
    end: () => {
      const { section, elapsedSeconds, remainingSeconds } = ride.drive.view!
      return section.from + elapsedSeconds + remainingSeconds!
    },
  }
}

describe('one watt at a time', () => {
  it('sends every step at once without another activation', async () => {
    const { ride, step, sent, activate, goal } = await rig({ main: watts(120) })
    for (const by of [1, 1, 1, -1] as const) expect(await step(by)).toBeUndefined()
    expect(sent()).toEqual([121, 122, 123, 122])
    expect(goal()).toEqual({ kind: 'power', watts: 122 })
    expect(wattTarget(ride)).toMatchObject({ watts: 122, confirmedW: 122 })
    expect(ride.drive.view!.control).toEqual({ on: true, acceptedMaxWatts: 200 })
    expect(activate).toHaveBeenCalledOnce()
  })

  it('keeps the phase, the cooldown and the planned end to the fraction of a second', async () => {
    const plan = { warmup: watts(90, 3.3), main: watts(120, 61.7), cooldown: watts(70, 20) }
    const { ride, go, late, step, end, sent } = await rig(plan)
    expect(wattTarget(ride)).toBeUndefined()
    await go(4, 0.17)
    expect(ride.drive.view!.phase).toBe('main')
    for (let i = 0; i < 24; i++) {
      await go(0.5, 0.17)
      // A press never waits for the next frame.
      late(37.3)
      expect(await step(i % 3 ? 1 : -1)).toBeUndefined()
      expect(end()).toBeCloseTo(65, 9)
    }
    expect(sent().at(-1)).toBe(128)
    await go(65 - ride.frame.seconds - 0.01, 0.01)
    expect(ride.drive.view!.phase).toBe('main')
    await go(0.05, 0.01)
    expect(ride.drive.view!).toMatchObject({ phase: 'cooldown', goal: { kind: 'power', watts: 70 } })
    expect(ride.drive.view!.section.from).toBeCloseTo(65, 9)
    expect(wattTarget(ride)).toBeUndefined()
    expect(await step(1)).toBe('not-engaged')
  })

  it('leaves an open main part open', async () => {
    const { ride, step } = await rig({ main: watts(120) })
    await step(1)
    expect(ride.drive.view!).toMatchObject({ remainingSeconds: null, endsManually: true })
  })

  it('does not touch the next phase when the press comes after the end', async () => {
    const { ride, go, late, step, goal } = await rig({ main: watts(120, 5), cooldown: watts(70, 20) })
    await go(4.75)
    late(400)
    expect(await step(1)).toBe('outdated')
    expect(goal()).toEqual({ kind: 'power', watts: 70 })
    expect(ride.drive.view!.phase).toBe('cooldown')
  })
})

describe('the permission stays as it was given', () => {
  it('stops exactly at the accepted limit', async () => {
    const { ride, step, sent } = await rig({ main: watts(120) }, { cap: 122 })
    expect([await step(1), await step(1), await step(1)]).toEqual([undefined, undefined, 'limit'])
    expect(sent()).toEqual([121, 122])
    expect(wattTarget(ride)).toMatchObject({ watts: 122, highest: 122, allowed: true })
    expect(ride.currentActivity()!.entry.workout!.sections.at(-1)!.goal).toEqual(watts(122).goal)
  })

  it('counts from the limit where the goal lies above it', async () => {
    const { ride, step, sent } = await rig({ main: watts(180) }, { cap: 150 })
    expect(wattTarget(ride)!.watts).toBe(150)
    expect(await step(1)).toBe('limit')
    await step(-1)
    expect(sent()).toEqual([149])
    expect(wattTarget(ride)).toMatchObject({ watts: 149, confirmedW: 149 })
  })

  it('stays inside the range of the trainer', async () => {
    const range = { minW: 119, maxW: 121, stepW: 1 }
    const { ride, step } = await rig({ main: watts(120) }, { range })
    await step(1)
    expect(await step(1)).toBe('limit')
    expect(wattTarget(ride)).toMatchObject({ highest: 121, allowed: false })
    await step(-1)
    await step(-1)
    expect(await step(-1)).toBe('limit')
    expect(wattTarget(ride)).toMatchObject({ watts: 119, lowest: 119 })
  })

  it('never switches the control on, neither before nor after it was on', async () => {
    const { ride, step, activate, allow, goal, send } = await rig(
      { main: watts(120) },
      { engage: false },
    )
    expect(wattTarget(ride)).toBeUndefined()
    expect(await step(1)).toBe('not-engaged')
    expect(activate).not.toHaveBeenCalled()
    await allow()
    ride.releaseControl()
    await settle()
    expect(await step(1)).toBe('not-engaged')
    ride.pause()
    expect(await step(1)).toBe('not-engaged')
    expect(goal()).toEqual({ kind: 'power', watts: 120 })
    expect(activate).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
  })

  it.each<[string, Plan]>([
    ['warm-up', { warmup: watts(90, 60), main: watts(120) }],
    [
      'pulse goal',
      { main: { goal: { kind: 'pulse', min: 120, max: 140, startWatts: 110, pacing: slowPacing } } },
    ],
  ])('offers nothing in a %s', async (_, plan) => {
    const { ride, allow, step, send } = await rig(plan, { engage: false })
    ride.receive('heart', { heartRateBpm: 125 })
    await allow()
    expect(ride.drive.view!.control.on).toBe(true)
    expect(wattTarget(ride)).toBeUndefined()
    expect(await step(-1)).toBe('not-engaged')
    expect(send).not.toHaveBeenCalled()
  })
})

describe('a trainer with a coarse grid', () => {
  const range = { minW: 5, maxW: 600, stepW: 5 }

  it('keeps the wish and the confirmed target apart and never rounds up', async () => {
    const { ride, step, sent } = await rig({ main: watts(120) }, { range })
    const seen = []
    for (const by of [1, 1, 1, 1, 1, -1] as const) {
      await step(by)
      const { watts, confirmedW } = wattTarget(ride)!
      seen.push([watts, confirmedW])
    }
    expect(seen).toEqual([
      [121, 120],
      [122, 120],
      [123, 120],
      [124, 120],
      [125, 125],
      [124, 120],
    ])
    expect(sent()).toEqual([125, 120])
  })

  it('does not promise more than the limit where the grid ends below it', async () => {
    const { ride, step, sent } = await rig({ main: watts(120) }, { range, cap: 123 })
    for (let i = 0; i < 5; i++) await step(1)
    expect(wattTarget(ride)).toMatchObject({ watts: 123, confirmedW: 120 })
    expect(sent()).toEqual([])
  })
})

describe('an increase that still waits', () => {
  it('follows quick presses in order once the trainer answers', async () => {
    const { ride, step, sent, mute, answer, go } = await rig({ main: watts(120) })
    mute()
    for (let i = 0; i < 3; i++) await step(1)
    expect(wattTarget(ride)).toMatchObject({ watts: 123, confirmedW: 120 })
    expect(sent()).toEqual([121])
    await answer()
    await go(0.5)
    expect(sent()).toEqual([121, 123])
    expect(wattTarget(ride)).toMatchObject({ watts: 123, confirmedW: 123 })
  })

  it.each([
    ['one less', [1, 1, 1, -1], [121, 122]],
    ['less than the one on its way', [1, 1, -1, -1, -1], [121, 119]],
    ['less and more again', [1, 1, 1, -1, -1, 1], [121, 122]],
  ] as const)('adds up quick presses without an answer: %s', async (_, presses, expected) => {
    const { ride, step, sent, mute, answer, go } = await rig({ main: watts(120) })
    mute()
    for (const by of presses) await step(by)
    const goal = 120 + presses.reduce<number>((sum, by) => sum + by, 0)
    expect(wattTarget(ride)!.watts).toBe(goal)
    await answer()
    await go(1)
    expect([sent()[0], sent().at(-1)]).toEqual(expected)
    expect(wattTarget(ride)).toMatchObject({ watts: goal, confirmedW: goal })
  })

  it('counts a press between the answer and the next frame as well', async () => {
    const { step, sent, mute, answer, go } = await rig({ main: watts(120) })
    mute()
    for (let i = 0; i < 3; i++) await step(1)
    await answer()
    await step(-1)
    await go(1)
    expect(sent()).toEqual([121, 122])
  })

  it('waits for the pedals', async () => {
    const { ride, step, sent, pedal, go } = await rig({ main: watts(120) })
    pedal(20)
    await go(0.5)
    await step(1)
    await step(1)
    expect(wattTarget(ride)).toMatchObject({ watts: 122, confirmedW: 120 })
    expect(sent()).toEqual([])
    pedal(110)
    await go(0.5)
    expect(sent()).toEqual([122])
  })

  it('is given up by less, and more then starts from what applies', async () => {
    const { ride, step, sent, pedal, go } = await rig({ main: watts(120) })
    pedal(20)
    await go(0.5)
    for (let i = 0; i < 5; i++) await step(1)
    await step(-1)
    expect(wattTarget(ride)).toMatchObject({ watts: 120, confirmedW: 120 })
    pedal(110)
    await go(2)
    expect(sent()).toEqual([])
    await step(1)
    expect(sent()).toEqual([121])
  })

  it('does not turn one watt into a jump after a correction in the editor', async () => {
    const { ride, step, sent, pedal, go } = await rig({ main: watts(100, 600) })
    const edit = (to: number) => {
      const { section, remainingSeconds } = ride.drive.view!
      const now = watts(to, remainingSeconds!)
      expect(ride.changeGoal({ type: 'change', at: section, now })).toBeUndefined()
    }
    pedal(20)
    await go(0.5)
    edit(160)
    edit(140)
    pedal(100)
    await go(1)
    expect(ride.drive.view!).toMatchObject({ limitedBy: 'earlier-request', requested: { watts: 100 } })
    expect(wattTarget(ride)!.watts).toBe(100)
    expect(await step(1)).toBeUndefined()
    expect(sent()).toEqual([101])
    expect(wattTarget(ride)).toMatchObject({ watts: 101, confirmedW: 101 })
    // Both changes belong to the same moment and leave one section.
    expect(ride.drive.snapshot()!.sections.filter(({ from, to }) => to === from)).toEqual([])
  })
})

it('keeps 160 corrections in one section, in the ride and in its archive', async () => {
  const plan = { warmup: watts(90, 2), main: watts(120, 600), cooldown: watts(70, 20) }
  const { ride, go, step, end, sent, journal, activate } = await rig(plan)
  await go(3)
  const { section } = ride.drive.view!
  const count = 160
  let goal = 120
  for (let i = 0; i < count; i++) {
    // Twenty up, twenty down. Less has to work after any number of steps.
    const by = Math.floor(i / 20) % 2 ? -1 : 1
    goal += by
    expect(await step(by)).toBeUndefined()
    expect(wattTarget(ride)).toMatchObject({ watts: goal, confirmedW: goal })
    if (i % 4 === 3) await go(0.25)
  }
  expect(ride.drive.view!.section).toEqual(section)
  expect(ride.drive.view!.elapsedSeconds).toBeCloseTo(count / 16 + 1, 9)
  expect(end()).toBeCloseTo(602, 9)
  // The first one is the main part itself.
  expect(sent()).toHaveLength(count + 1)
  expect(await step(-1)).toBeUndefined()
  expect(activate).toHaveBeenCalledOnce()

  const result = await ride.finish()
  const { entry } = await journal.load(result!.entry.id)
  const { sections, requests, cooldown } = entry.workout!
  expect(sections.map(({ phase, goal, seconds }) => [phase, goal, seconds])).toEqual([
    ['warmup', watts(90).goal, 2],
    ['main', watts(119).goal, 600],
  ])
  expect(cooldown).toEqual(watts(70, 20))
  expect(requests.map(({ watts }) => watts)).toEqual([90, ...sent(), null])
  const { blob } = await exportArchive(journal)
  const copy = new Journal('watt-copy-' + crypto.randomUUID())
  await (await previewArchive(copy, blob)).apply()
  expect((await copy.load(entry.id)).entry.workout).toEqual(entry.workout)
})

it('leaves the sections to real changes of the goal', async () => {
  const { ride, go, step, sent, end } = await rig({ main: watts(120, 60) })
  await go(2)
  await step(1)
  await go(2)
  const { section, remainingSeconds } = ride.drive.view!
  // The editor was opened before the last step. It still means the same section.
  await step(1)
  const now = watts(140, remainingSeconds!)
  expect(ride.changeGoal({ type: 'change', at: section, now })).toBeUndefined()
  await settle()
  await go(2)
  await step(-1)
  expect(sent()).toEqual([121, 122, 140, 139])
  expect(end()).toBeCloseTo(60, 9)
  const { sections } = ride.drive.snapshot()!
  expect(sections.map(({ goal, from, to }) => [goal, from, to])).toEqual([
    [watts(122).goal, 0, 4],
    [watts(139).goal, 4, undefined],
  ])
})

it('continues a reopened ride with the corrected goal, without a step before the next permission', async () => {
  const { ride, go, step, journal } = await rig({ main: watts(120, 60) })
  await go(6)
  for (let i = 0; i < 3; i++) await step(1)
  ride.pause()
  await settle()
  const { id } = ride.currentActivity()!.entry
  await vi.waitFor(async () => {
    const { entry } = await journal.load(id)
    expect(entry.workout!.requests.at(-1)!.watts).toBeNull()
  })
  const later = new Workout(journal, { ...defaults }, () => 0)
  later.recover(await journal.load(id))
  expect(later.drive.view!).toMatchObject({
    section: { phase: 'main', from: 0 },
    goal: watts(123).goal,
    remainingSeconds: 54,
    control: { on: false },
  })
  expect(stepWatts(later, 1)).toBe('not-engaged')
  expect(later.drive.view!.goal).toEqual(watts(123).goal)
})

describe('a press just as the control ends', () => {
  it.each<[string, (r: Awaited<ReturnType<typeof rig>>) => Promise<void>, string]>([
    [
      'without an answer from the trainer',
      async ({ go, late }) => {
        await go(9.75)
        late(250)
      },
      'device-silent',
    ],
    ['with a pause for want of readings', async ({ late }) => late(4600), 'paused'],
  ])('changes nothing: %s', async (_, end, reason) => {
    for (const by of [1, -1] as const) {
      const r = await rig({ main: watts(120, 60) })
      r.mute()
      await r.step(1)
      await r.step(1)
      await end(r)
      // As far as the screen knows, the trainer still follows.
      expect(wattTarget(r.ride)).toBeDefined()
      expect(await r.step(by)).toBe('not-engaged')
      expect(r.ride.drive.view!.control).toEqual({ on: false, reason })
      expect(r.goal()).toEqual(watts(122).goal)
      await r.answer()
      expect(await r.step(by)).toBe('not-engaged')
      expect(r.goal()).toEqual(watts(122).goal)
      expect(r.sent()).toEqual([121])
    }
  })
})
