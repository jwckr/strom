import { describe, expect, it, vi } from 'vitest'
import {
  PowerControlError,
  type ActivationOptions,
  type Handback,
  type PowerControl,
  type PowerSession,
  type PowerSessionStatus,
  type PowerSupport,
  type TargetOutcome,
} from '../sensors'
import { slowPacing, type Plan, type Tick } from '../workout'
import { TrainerDrive } from './trainerDrive'

const watts = (watts: number, seconds?: number) => ({ goal: { kind: 'power' as const, watts }, seconds })
const plan = { main: watts(135) }
const range = { minW: 10, maxW: 1200, stepW: 5 }
const tick = (s: number, patch: Partial<Tick> = {}): Tick => ({
  atMs: s * 1000,
  activeSeconds: s,
  connected: true,
  riding: true,
  powerW: 135,
  ...patch,
})
const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (e: unknown) => void
  const p = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { p, resolve, reject }
}
const click = new Event('click')
const settle = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

function stand(what: Plan = plan) {
  const change = vi.fn()
  const drive = new TrainerDrive(change)
  const open = deferred<PowerSession>()
  const returned = deferred<Handback>()
  const targets: { watts: number; reply: ReturnType<typeof deferred<TargetOutcome>> }[] = []
  const setTargetPower = vi.fn((watts: number) => {
    const reply = deferred<TargetOutcome>()
    targets.push({ watts, reply })
    return reply.p
  })
  let options!: ActivationOptions
  const activate = vi.fn((a: ActivationOptions) => {
    options = a
    return open.p
  })
  const inspect = vi.fn(async (): Promise<PowerSupport> => ({ supported: true, range }))
  const radio: PowerControl = { inspect, activate }
  const session: PowerSession = {
    status: { phase: 'active', confirmedW: 135 },
    range,
    setTargetPower,
    release: vi.fn(() => returned.p),
  }
  drive.connect(radio)
  drive.prepare(what)
  drive.measure(tick(0))
  const engage = (ms = 0, cap = 175) => drive.activate(click, drive.view!.section, cap, ms)
  const start = async () => {
    await drive.inspect()
    expect(engage()).toBeUndefined()
    open.resolve(session)
    await settle()
  }
  function report(status: PowerSessionStatus) {
    Object.assign(session.status, status)
    options.onChange?.(status)
  }
  return {
    drive,
    open,
    radio,
    inspect,
    activate,
    session,
    start,
    engage,
    report,
    targets,
    returned,
    options: () => options,
  }
}

describe('one explicit click per interval of trainer control', () => {
  it('only lets the requested shift rise inside the band, and rechecks it at the write', async () => {
    const goal = { kind: 'pulse' as const, min: 115, max: 130, pacing: slowPacing, startWatts: 135 }
    const { drive, start, options, targets } = stand({ main: { goal } })
    const pulse = (s: number, bpm: number) =>
      drive.measure(tick(s, { heartRateBpm: bpm, heartRateAgeSeconds: 0 }))
    pulse(0, 120)
    await start()
    const shift = () => drive.command({ type: 'shift', by: 1, at: drive.view!.section })
    expect(shift()).toBeUndefined()
    pulse(1, 120)
    expect(targets[0].watts).toBe(140)
    const allow = options().allowIncrease!
    expect(allow(140, 135)).toBe(true)
    pulse(2, 130)
    expect(allow(140, 135)).toBe(false)
    pulse(3, 120)
    expect(allow(140, 135)).toBe(false)
    targets[0].reply.resolve({ result: 'withheld' })
    await settle()
    for (let i = 4; i < 70; i++) pulse(i, 100)
    expect(targets[1].watts).toBe(140)
    pulse(70, 120)
    expect(allow(140, 135)).toBe(false)
  })

  it('only reads before the rider confirms. No cadence is necessary. A packet never renews a click', async () => {
    const { drive, inspect, activate, engage, open, session } = stand()
    await drive.inspect()
    expect(inspect).toHaveBeenCalledOnce()
    expect(activate).not.toHaveBeenCalled()
    expect(engage(1250)).toEqual('stale')
    expect(engage(0, 401)).toEqual('invalid-limits')
    expect(engage()).toBeUndefined()
    expect(activate).toHaveBeenCalledWith(expect.objectContaining({ event: click, targetW: 135 }))
    expect(engage()).toBeTruthy()
    expect(drive.view!.requested.answer).toBe('pending')
    open.resolve(session)
    await settle()
    drive.measure(tick(1))
    expect(drive.view!.confirmed?.watts).toBe(135)
    expect(activate).toHaveBeenCalledOnce()
    expect(session.setTargetPower).not.toHaveBeenCalled()
  })

  it('answers the actual first target, sends the latest section after opening and ignores a superseded request', async () => {
    const { drive, open, engage, targets, session } = stand({ warmup: watts(135, 2), main: watts(130) })
    await drive.inspect()
    engage()
    drive.measure(tick(2))
    expect(drive.view!.requested.watts).toBe(130)
    expect(targets).toHaveLength(0)
    open.resolve(session)
    await settle()
    expect(drive.view!.confirmed).toEqual({ seq: 1, watts: 135 })
    expect(targets.map((t) => t.watts)).toEqual([130])
    drive.command({ type: 'limit', acceptedMaxWatts: 128 })
    expect(targets.map((t) => t.watts)).toEqual([130, 125])
    targets[0].reply.resolve({ result: 'superseded' })
    await settle()
    expect(drive.view!.confirmed?.watts).toBe(135)
    targets[1].reply.resolve({ result: 'confirmed', targetW: 125 })
    await settle()
    expect(drive.view!.confirmed?.watts).toBe(125)
    expect(drive.targetChange).toBeUndefined()
  })

  it('shows a trainer-initiated return before the first request settles', async () => {
    const { drive, radio, engage, options, open } = stand()
    await drive.inspect()
    engage()
    expect(drive.starting).toBe(true)
    Object.assign(radio, { activationW: 275 })
    options().onActivationReturn?.()
    expect(drive.enabled).toBe(false)
    expect(drive.releasing).toBe(true)
    expect(drive.uncertainW).toBe(275)
    open.reject(new PowerControlError('overridden', { handback: 'not-held', uncertainW: 275 }))
    await settle()
    expect(drive.releasing).toBe(false)
    expect(drive.uncertainW).toBe(275)
  })

  it('aborts while waiting for permission and will not arm after pause, recovery, reconnect or another ride', async () => {
    const { drive, open, session, options, activate, engage, radio } = stand()
    await drive.inspect()
    engage()
    drive.measure(tick(1, { riding: false }))
    expect(options().signal.aborted).toBe(true)
    const snapshot = drive.snapshot()!
    drive.prepare()
    expect(drive.view).toBeUndefined()
    expect(drive.restore(snapshot, 1)).toBe(true)
    drive.connect(undefined)
    drive.connect(radio)
    drive.measure(tick(2))
    expect(engage(2000)).toBeTruthy()
    open.resolve(session)
    await settle()
    expect(session.release).toHaveBeenCalled()
    expect(drive.view!.control.on).toBe(false)
    expect(activate).toHaveBeenCalledOnce()
    expect(session.setTargetPower).not.toHaveBeenCalled()
  })

  it.each(['busy', 'denied', 'expired', 'needs-gesture', 'invalid-target'] as const)(
    'settles an unused release on %s',
    async (code) => {
      const { drive, engage, open } = stand()
      await drive.inspect()
      engage()
      open.reject(new PowerControlError(code))
      await settle()
      expect(drive.view!.requested).toMatchObject({ watts: null, answer: 'confirmed' })
      expect(drive.error).toBeTruthy()
      expect(drive.releasing).toBe(false)
    },
  )

  it('keeps warning about an older wattage across workouts and failed activations', async () => {
    const { drive, report, start, radio } = stand()
    await start()
    report({ phase: 'ended', reason: 'permission-lost', handback: 'not-held', uncertainW: 135 })
    expect(drive.view!.control.on).toBe(false)
    expect(drive.uncertainW).toBe(135)
    drive.prepare(plan)
    const activate = vi.fn().mockRejectedValue(new PowerControlError('busy'))
    drive.connect({ ...radio, activate })
    await drive.inspect()
    drive.measure(tick(0))
    drive.activate(click, drive.view!.section, 160, 0)
    await settle()
    expect(activate).toHaveBeenCalled()
    expect(drive.uncertainW).toBe(135)
  })

  it('does not confuse yesterday’s link or its range with the new trainer', async () => {
    const { drive, radio } = stand()
    const old = deferred<PowerSupport>()
    drive.connect({ ...radio, inspect: () => old.p })
    const first = drive.inspect()
    drive.connect({ ...radio, inspect: async () => ({ supported: false, reason: 'no-status' }) })
    await drive.inspect()
    old.resolve({ supported: true, range })
    await first
    expect(drive.support).toEqual({ supported: false, reason: 'no-status' })
    expect(drive.activate(click, drive.view!.section, 135, 0)).toBeTruthy()
    expect(radio.activate).not.toHaveBeenCalled()
  })

  it('requires a new link when Stop was the only command acknowledged', async () => {
    const { drive, start, returned, session } = stand()
    await start()
    drive.stop()
    expect(drive.releasing).toBe(true)
    expect(session.release).toHaveBeenCalled()
    Object.assign(session.status, { phase: 'ended', handback: 'stopped', uncertainW: 135 })
    returned.resolve('stopped')
    await settle()
    expect(drive.uncertainW).toBe(135)
    expect(drive.view!.requested.answer).toBe('refused')
    expect(drive.activate(click, drive.view!.section, 170, 0)).toBe('needs-reconnect')
  })

  it('releases immediately on a rejected target and ignores a delayed confirmation at a stop', async () => {
    const { drive, start, session, targets, returned, options } = stand()
    await start()
    drive.command({ type: 'limit', acceptedMaxWatts: 120 })
    targets[0].reply.resolve({ result: 'rejected', cause: 'operation-failed' })
    await settle()
    expect(options().signal.aborted).toBe(true)
    expect(drive.view!.control).toEqual({ on: false, reason: 'device-refused' })
    expect(session.release).toHaveBeenCalledOnce()
    returned.resolve('reset')
    await settle()
    expect(drive.view!.requested).toMatchObject({ watts: null, answer: 'confirmed' })
    expect(drive.uncertainW).toBeUndefined()
  })

  it('shows an arrow only after an acknowledged automatic adjustment, for six seconds at most', async () => {
    const { drive, start, targets } = stand({
      warmup: watts(135, 1),
      main: { goal: { kind: 'pulse', min: 118, max: 129, startWatts: 135, pacing: slowPacing } },
    })
    await start()
    for (let s = 1; s <= 65; s++) drive.measure(tick(s, { heartRateBpm: 105, heartRateAgeSeconds: 0.1 }))
    expect(targets.map((t) => t.watts)).toEqual([140])
    expect(drive.targetChange).toBeUndefined()
    targets[0].reply.resolve({ result: 'confirmed', targetW: 140 })
    await settle()
    expect(drive.targetChange).toMatchObject({ watts: 140, previousWatts: 135 })
    for (let s = 66; s <= 71; s++)
      drive.measure(tick(s, { heartRateBpm: 122, heartRateAgeSeconds: 0.1 }))
    expect(drive.targetChange).toBeUndefined()
  })

  it.each([
    { name: 'a fixed target', watts: 60 },
    { name: 'a lower limit', watts: 70 },
  ])('drops the automatic change as soon as the rider picks $name', async ({ watts: chosen }) => {
    const { drive, start, targets } = stand({
      warmup: watts(135, 1),
      main: { goal: { kind: 'pulse', min: 118, max: 129, startWatts: 135, pacing: slowPacing } },
    })
    await start()
    for (let s = 1; s <= 65; s++) drive.measure(tick(s, { heartRateBpm: 105, heartRateAgeSeconds: 0.1 }))
    targets[0].reply.resolve({ result: 'confirmed', targetW: 140 })
    await settle()
    expect(drive.targetChange).toMatchObject({ watts: 140, previousWatts: 135 })
    // Without a new request, the change is still the latest news.
    drive.command({ type: 'limit', acceptedMaxWatts: 150 })
    expect(drive.targetChange).toBeDefined()
    if (chosen === 60) drive.command({ type: 'change', at: drive.view!.section, now: watts(chosen) })
    else drive.command({ type: 'limit', acceptedMaxWatts: chosen })
    drive.measure(tick(65, { heartRateBpm: 122, heartRateAgeSeconds: 0.1 })) // As the session does.
    expect(targets.map((t) => t.watts)).toEqual([140, chosen])
    expect(drive.targetChange).toBeUndefined()
    targets[1].reply.resolve({ result: 'confirmed', targetW: chosen })
    await settle()
    expect(drive.view!.confirmed?.watts).toBe(chosen)
    expect(drive.targetChange).toBeUndefined()
  })

  it('keeps the advice to reconnect on the same link, and drops it only on a new one', async () => {
    const { drive, start, returned, session, radio } = stand()
    await start()
    drive.stop()
    Object.assign(session.status, { phase: 'ended', handback: 'stopped', uncertainW: 135 })
    returned.resolve('stopped')
    await settle()
    expect(drive.error).toContain('Trenne und verbinde')
    drive.connect(undefined) // A demo ride detaches the trainer without ending the link.
    expect(drive.uncertainTargets).toEqual([{ watts: 135, connected: false, latest: true }])
    drive.connect(radio)
    expect(drive.uncertainTargets).toEqual([{ watts: 135, connected: true, latest: true }])
    drive.prepare(plan)
    expect(drive.error).toContain('Trenne und verbinde')
    expect(drive.handback).toBe('stopped')
    drive.connect({ ...radio })
    expect(drive.error).toBeUndefined()
    expect(drive.handback).toBeUndefined()
    expect(drive.uncertainW).toBe(135)
  })

  it('does not blame a new link for the late answer of the old one', async () => {
    const { drive, start, returned, session, radio } = stand()
    await start()
    drive.connect({ ...radio })
    expect(drive.releasing).toBe(true)
    Object.assign(session.status, { phase: 'ended', handback: 'unconfirmed', uncertainW: 135 })
    returned.resolve('unconfirmed')
    await settle()
    expect(drive.releasing).toBe(false)
    expect(drive.error).toBeUndefined()
    expect(drive.handback).toBeUndefined()
    expect(drive.uncertainTargets).toEqual([{ watts: 135, connected: false, latest: false }])
  })
})

describe('pairing a trainer without power control', () => {
  const advice = 'Trenne und verbinde'
  const neutral = 'Eine zuvor gesteuerte Rolle hat die Freigabe nicht bestätigt. Prüfe den Widerstand.'
  /** `toEqual` would not tell an unknown trainer from a missing field. */
  const unknown = (watts: number) => [{ watts, connected: false, latest: undefined }]

  it('keeps the warning after a failed return, but not the advice to reconnect', async () => {
    const { drive, start, returned, session, radio } = stand()
    await start()
    drive.stop()
    Object.assign(session.status, { phase: 'ended', handback: 'stopped', uncertainW: 135 })
    returned.resolve('stopped')
    await settle()
    drive.connect(undefined)
    expect(drive.error).toContain(advice)
    expect(drive.uncertainTargets).toStrictEqual([{ watts: 135, connected: false, latest: true }])
    drive.pair(undefined)
    expect(drive.error).toBeUndefined()
    expect(drive.handback).toBe('stopped')
    expect(drive.uncertainTargets).toStrictEqual(unknown(135))
    // Neither a ride, a demo nor the loss of the reading link says anything about the old trainer.
    drive.prepare(plan)
    drive.connect(undefined)
    drive.pair(undefined)
    expect(drive.uncertainTargets).toStrictEqual(unknown(135))
    drive.pair({ ...radio })
    expect(drive.uncertainTargets).toStrictEqual([{ watts: 135, connected: false, latest: false }])
  })

  it('keeps an open return without known watts as a neutral warning', async () => {
    const { drive, start, report } = stand()
    await start()
    report({ phase: 'ended', reason: 'disconnected', handback: 'unconfirmed' })
    drive.connect(undefined)
    expect(drive.uncertainTargets).toEqual([])
    expect(drive.error).toBe('Die Verbindung zur Rolle ist beendet.')
    for (let i = 0; i < 2; i++) {
      drive.pair(undefined)
      drive.prepare(plan)
      expect(drive.error).toBe(neutral)
      expect(drive.handback).toBe('unconfirmed')
      drive.connect(undefined)
    }
  })

  it('keeps a confirmed return and shows no warning', async () => {
    const { drive, start, returned } = stand()
    await start()
    drive.stop()
    returned.resolve('reset')
    await settle()
    drive.connect(undefined)
    drive.pair(undefined)
    expect(drive.handback).toBe('reset')
    expect(drive.error).toBeUndefined()
    expect(drive.uncertainTargets).toEqual([])
  })

  it.each([
    { handback: 'reset', watts: undefined, error: undefined },
    { handback: 'unconfirmed', watts: 135, error: undefined },
    { handback: 'unconfirmed', watts: undefined, error: neutral },
  ] as const)('takes the late answer $handback ($watts W) of the old trainer', async (late) => {
    const { drive, start, returned, session } = stand()
    await start()
    drive.pair(undefined)
    expect(drive.releasing).toBe(true)
    Object.assign(session.status, { phase: 'ended', handback: late.handback, uncertainW: late.watts })
    returned.resolve(late.handback)
    await settle()
    expect(drive.releasing).toBe(false)
    expect(drive.handback).toBe(late.handback)
    expect(drive.error).toBe(late.error)
    expect(drive.uncertainTargets).toStrictEqual(late.watts ? unknown(late.watts) : [])
  })

  it('names every trainer neutrally and tells them apart again on a known link', async () => {
    const { drive, start, report, radio } = stand()
    const hold = async (trainer: symbol, uncertainW: number) => {
      const activate = vi
        .fn()
        .mockRejectedValue(
          new PowerControlError('disconnected', { handback: 'unconfirmed', uncertainW }),
        )
      drive.pair({ ...radio, trainer, activate })
      await drive.inspect()
      drive.measure(tick(0))
      expect(drive.activate(click, drive.view!.section, 175, 0)).toBeUndefined()
      await settle()
      drive.connect(undefined)
      drive.prepare(plan)
    }
    await start()
    report({ phase: 'ended', reason: 'released', handback: 'reset' })
    const [a, c] = [Symbol('A'), Symbol('C')]
    await hold(a, 150)
    drive.pair(undefined)
    drive.connect(undefined)
    await hold(c, 120)
    expect(drive.uncertainTargets).toStrictEqual([
      { watts: 150, connected: false, latest: false },
      { watts: 120, connected: false, latest: true },
    ])
    drive.pair(undefined)
    expect(drive.uncertainTargets).toStrictEqual([...unknown(150), ...unknown(120)])
    drive.connect(undefined)
    drive.pair({ ...radio, trainer: a })
    expect(drive.uncertainTargets).toStrictEqual([
      { watts: 150, connected: true, latest: true },
      { watts: 120, connected: false, latest: false },
    ])
  })
})
