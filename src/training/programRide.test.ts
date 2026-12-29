import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivationOptions, Handback, PowerControl, PowerSession, SensorReading } from '../sensors'
import { interruptedStroke, PowerControlError } from '../sensors'
import { Journal } from '../storage/journal'
import { guidedPacing, type Plan } from '../workout'
import { defaults } from './profile'
import { Workout } from './session'

const watts = (watts: number, seconds: number) => ({ goal: { kind: 'power' as const, watts }, seconds })
const plan: Plan = { warmup: watts(100, 30), main: watts(120, 80), cooldown: watts(40, 60) }
const byPulse: Plan = {
  ...plan,
  main: {
    goal: { kind: 'pulse', min: 135, max: 145, startWatts: 100, pacing: { ...guidedPacing } },
    seconds: 120,
  },
}
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}
const event = new Event('click')
const range = { minW: 5, maxW: 600, stepW: 5 }
async function setup(p: Plan = plan, at = 100) {
  let wall = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => wall + at)
  const ride = new Workout(new Journal('test-' + crypto.randomUUID()), defaults, () => at)
  let send!: (data: SensorReading) => void, lose!: () => void
  let handback: Handback = 'reset'
  const targets: number[] = []
  const release = vi.fn(async () => handback)
  const start = vi.fn(async (options: Omit<ActivationOptions, 'event'>): Promise<PowerSession> => {
    targets.push(options.targetW)
    return {
      status: { phase: 'active', confirmedW: options.targetW },
      range,
      async setTargetPower(targetW) {
        targets.push(targetW)
        return { result: 'confirmed', targetW }
      },
      release,
    }
  })
  const coast = vi.fn(() => true)
  const authorizeWorkout = vi.fn((_event: Event, _w: number, _signal: AbortSignal) => ({ start, coast }))
  const radio: PowerControl = {
    authorizeWorkout,
    activate: vi.fn(),
    inspect: async () => ({ supported: true, range }),
  }
  await ride.pair('trainer', async (data, lost) => {
    send = data
    lose = lost
    return { name: 'trainer', protocol: 'FTMS', disconnect: async () => {}, powerControl: radio }
  })
  await ride.drive.inspect()
  ride.plan(p)
  const approve = (maxW = 150) =>
    ride.start('trainer', { event, plan: ride.plannedWorkout!, radio, maxW, easyMaxBpm: 120 })
  const packet = async (powerW: number, bpm = 110, ms = 1000) => {
    at += ms
    send({ powerW, heartRateBpm: bpm })
    await settle()
  }
  const spin = async (n: number, powerW: number, bpm = 110) => {
    for (let i = 0; i < n; i++) await packet(powerW, bpm)
  }
  return {
    ride,
    approve,
    send,
    lose,
    packet,
    spin,
    start,
    targets,
    release,
    authorizeWorkout,
    coast,
    radio,
    sleep(ms: number) {
      wall += ms
    },
    pass(ms: number) {
      at += ms
      ride.tick()
    },
    handback(value: Handback) {
      handback = value
    },
    get canceled() {
      return authorizeWorkout.mock.calls[0][2].aborted
    },
  }
}
beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('one pre-ride decision on the live link', () => {
  it.each([5, 20, 24])(
    'refuses a %i W cap for a pulse plan before acquiring the trainer',
    async (cap) => {
      const r = await setup(byPulse)
      r.send({ powerW: 0, heartRateBpm: 100 })
      expect(r.approve(cap)).toBe('invalid-limits')
      expect(r.authorizeWorkout).not.toHaveBeenCalled()
      expect(r.ride.session).toBeNull()
    },
  )
  it('keeps low watt-only approvals separate from a pulse plan', async () => {
    const r = await setup(plan)
    r.send({ powerW: 0 })
    expect(r.approve(5)).toBeUndefined()
    await r.spin(2, 55)
    expect(r.targets).toEqual([5])
  })
  it('ignores stored and split packets until a fresh pedal stroke, then finishes on its own', async () => {
    const r = await setup()
    r.send({ powerW: 190 })
    expect(r.approve()).toBeUndefined()
    expect(r.authorizeWorkout).toHaveBeenCalledOnce()
    expect(r.ride.drive.pending).toBe('pedal')
    r.send({ speedKmh: 10 })
    r.send({ cadenceRpm: 80 })
    expect(r.start).not.toHaveBeenCalled()
    await r.packet(0)
    await r.packet(1)
    await r.packet(3)
    expect(r.start).not.toHaveBeenCalled()
    await r.spin(3, 85)
    expect(r.targets).toEqual([100])
    await r.spin(29, 100)
    expect(r.targets).toEqual([100, 120])
    await r.spin(80, 115)
    expect(r.targets.at(-1)).toBeLessThan(120)
    await r.spin(60, 80)
    expect(r.targets.at(-1)).toBe(40)
    expect(r.start).toHaveBeenCalledOnce()
    expect(r.release).toHaveBeenCalledOnce()
    expect(r.radio.activate).not.toHaveBeenCalled()
    expect(r.canceled).toBe(true)
    expect(r.ride.drive.pending).toBeUndefined()
  })
  it('one click runs a pulse warm-up, main and cooldown without another start', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.spin(4, 70, 95)
    expect(r.targets[0]).toBe(60)
    await r.spin(30, 90, 110)
    expect(r.ride.drive.view?.phase).toBe('main')
    await r.spin(70, 105, 104)
    expect(r.targets.at(-1)).toBeGreaterThan(100)
    await r.spin(50, 110, 142)
    expect(r.ride.drive.view?.phase).toBe('cooldown')
    await r.spin(60, 70, 116)
    expect(r.start).toHaveBeenCalledOnce()
    expect(r.release).toHaveBeenCalledOnce()
    expect(Math.max(...r.targets)).toBeLessThanOrEqual(150)
  })
  it('holds a soft restart only on live packets after the previous target was returned', async () => {
    const r = await setup()
    r.send({ powerW: 0 })
    r.approve()
    await r.spin(43, 110)
    await r.spin(13, 0)
    expect(r.release).toHaveBeenCalledOnce()
    expect(r.ride.drive.pending).toBe('restart')
    await r.spin(5, 0)
    expect(r.coast).toHaveBeenCalledOnce()
    await r.spin(2, 70)
    expect(r.start).toHaveBeenCalledTimes(2)
    expect(r.targets[2]).toBeLessThan(100)
    await r.spin(40, 100)
    expect(r.targets.at(-1)).toBe(120)
    expect(r.authorizeWorkout).toHaveBeenCalledOnce()
  })
  it.each(['stop', 'pause', 'link', 'expiry', 'stale', 'uncertain', 'hidden'] as const)(
    'cannot restart after %s',
    async (end) => {
      const r = await setup()
      r.send({ powerW: 0 })
      r.approve()
      await r.spin(19, 100)
      if (end === 'uncertain') r.handback('stopped')
      await r.spin(14, 0)
      if (end === 'stop') r.ride.releaseControl()
      if (end === 'pause') {
        r.ride.pause()
        r.ride.resume()
      }
      if (end === 'link') r.lose()
      if (end === 'expiry') await r.spin(95, 0)
      if (end === 'stale') r.pass(4900)
      if (end === 'hidden') vi.stubGlobal('document', { hidden: true })
      await r.spin(5, 90)
      expect(r.canceled).toBe(true)
      expect(r.ride.drive.pending).toBeUndefined()
      expect(r.start).toHaveBeenCalledOnce()
    },
  )
  it('restarts gently after a flywheel that faded slowly', async () => {
    const r = await setup()
    r.approve()
    await r.spin(20, 100)
    await r.spin(13, 20)
    await r.spin(9, 0)
    expect(r.ride.drive.view?.control).toEqual({ on: false, reason: 'stall' })
    expect(r.ride.drive.pending).toBe('restart')
    await r.spin(3, 70)
    expect(r.start).toHaveBeenCalledTimes(2)
    expect(r.start.mock.calls[1][0].targetW).toBeLessThan(100)
  })
  it('gives control back for good if the pedals still turn far below the target', async () => {
    const r = await setup()
    r.approve()
    await r.spin(20, 100)
    await r.spin(25, 20)
    await r.spin(5, 90)
    expect(r.canceled).toBe(true)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it.each(['reset', 'not-held', 'unconfirmed', 'not-needed'] as const)(
    'aborts an interrupted restart immediately and checks a %s return before two new strokes',
    async (handback) => {
      const r = await setup(byPulse)
      r.send({ powerW: 0, heartRateBpm: 95 })
      r.approve()
      await r.spin(51, 100, 138)
      await r.spin(15, 0, 130)
      const before = r.targets.length
      r.start.mockImplementationOnce(
        ({ signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new PowerControlError('aborted', { handback })),
              { once: true },
            )
          }),
      )
      await r.spin(2, 80, 130)
      expect(r.ride.drive.starting).toBe(true)
      await r.packet(0, 130)
      expect(r.start.mock.calls[1][0].signal.reason).toBe(interruptedStroke)
      expect(r.ride.drive.view?.control).toEqual({ on: false, reason: 'standstill' })
      expect(r.targets).toHaveLength(before)
      const canRetry = handback === 'reset'
      expect(r.ride.drive.pending).toBe(canRetry ? 'restart' : undefined)
      expect(r.canceled).toBe(!canRetry)
      if (canRetry) expect(r.ride.drive.error).toBeUndefined()
      else expect(r.ride.drive.error).toBeTruthy()
      await r.packet(80, 130)
      expect(r.start).toHaveBeenCalledTimes(2)
      await r.packet(80, 130)
      expect(r.start).toHaveBeenCalledTimes(canRetry ? 3 : 2)
      if (canRetry) expect(r.targets.at(-1)).toBeLessThanOrEqual(r.start.mock.calls[1][0].targetW)
    },
  )
  it.each([14999, 15000, 15001])(
    'measures %i ms from the last good pulse before the click, not from the click or the first stroke',
    async (gap) => {
      const r = await setup(byPulse)
      r.send({ heartRateBpm: 120 })
      r.pass(2400)
      expect(r.approve()).toBeUndefined()
      await r.packet(70, 120, gap - 2400)
      await r.packet(70, 120)
      expect(r.canceled).toBe(gap >= 15000)
      expect(r.start).toHaveBeenCalledTimes(gap < 15000 ? 1 : 0)
      if (gap >= 15000) expect(r.ride.drive.waitEnded).toBe('no-pulse')
    },
  )
  // Both ends have the same fractional millisecond. In binary the difference
  // 135000.3 - 120000.3 is slightly *less* than 15000.
  for (const phase of ['before pedalling', 'riding', 'stopped']) {
    it.each([14999.9, 15000, 15000.1])(
      'checks a %s ms pulse gap on a fractional clock · ' + phase,
      async (gap) => {
        const waiting = phase === 'before pedalling'
        const stopped = phase === 'stopped'
        const r = await setup(byPulse, waiting ? 120000.3 : 60000.3)
        r.send({ heartRateBpm: 140 })
        expect(r.approve()).toBeUndefined()
        if (!waiting) {
          await r.spin(45, 100, 140)
          await r.spin(15, stopped ? 0 : 100, 140)
        }
        expect(r.ride.drive.pending).toBe(waiting ? 'pedal' : stopped ? 'restart' : undefined)
        for (let second = 1; second <= 14; second++) {
          r.pass(1000)
          if (!waiting) r.send({ powerW: stopped ? 0 : 100 })
          await settle()
        }
        expect(r.canceled).toBe(false)
        await r.packet(100, 140, gap - 14000)
        await r.packet(100, 140)
        expect(r.canceled).toBe(gap >= 15000)
        const starts = waiting ? 0 : 1
        expect(r.start).toHaveBeenCalledTimes(starts + ((stopped || waiting) && gap < 15000 ? 1 : 0))
      },
    )
  }
  it('disarms before the first stroke even if no more packets arrive', async () => {
    const r = await setup(byPulse)
    r.send({ heartRateBpm: 120 })
    expect(r.approve()).toBeUndefined()
    r.pass(14999)
    expect(r.canceled).toBe(false)
    r.pass(1)
    expect(r.canceled).toBe(true)
    expect(r.ride.drive.waitEnded).toBe('no-pulse')
    expect(r.start).not.toHaveBeenCalled()
  })
  for (const phase of ['warmup', 'main', 'coast']) {
    it.each([14999, 15000, 15001])(
      'checks %i ms without usable pulse before replacing the reading during ' + phase,
      async (gap) => {
        const r = await setup(byPulse)
        r.send({ heartRateBpm: 110 })
        expect(r.approve()).toBeUndefined()
        await r.spin(phase === 'warmup' ? 5 : 45, 100, 110)
        // The pedals stop six seconds into the gap, just before the halt detector takes over.
        for (let second = 1; second <= 14; second++) {
          r.pass(1000)
          r.send({
            powerW: phase === 'coast' && second >= 6 ? 0 : 100,
            heartRateBpm: second === 12 ? 22 : undefined,
          })
          await settle()
        }
        expect(r.canceled).toBe(false)
        await r.packet(phase === 'coast' ? 0 : 100, 110, gap - 14000)
        if (phase === 'coast') await r.spin(6, 0)
        await r.spin(4, 100)
        const valid = gap < 15000
        expect(r.canceled).toBe(!valid)
        expect(r.ride.drive.enabled).toBe(valid)
        expect(r.start).toHaveBeenCalledTimes(valid && phase === 'coast' ? 2 : 1)
        if (!valid) expect(r.release).toHaveBeenCalledOnce()
      },
    )
  }
  it.each([14999, 15000])(
    'checks the previous pulse if auto-pause and a reading coincide at %i ms',
    async (gap) => {
      const r = await setup(byPulse)
      r.send({ heartRateBpm: 120 })
      expect(r.approve()).toBeUndefined()
      await r.spin(45, 100, 120)
      for (let second = 1; second <= 14; second++) {
        r.pass(1000)
        r.send({ powerW: 100 })
        await settle()
      }
      r.ride.drive.measure(
        {
          atMs: r.ride.timeMs + gap - 14000,
          activeSeconds: r.ride.frame.seconds,
          riding: false,
          connected: true,
          powerW: 0,
          heartRateBpm: 120,
          heartRateAgeSeconds: 0,
        },
        false,
        true,
      )
      await settle()
      expect(r.release).toHaveBeenCalledOnce()
      expect(r.canceled).toBe(gap >= 15000)
      expect(r.ride.drive.pending).toBe(gap >= 15000 ? undefined : 'restart')
    },
  )
  it('cancels a queued return to the end watts if the pulse rises before the write', async () => {
    const r = await setup({ main: watts(140, 60), cooldown: watts(80, 300) })
    r.send({ powerW: 0, heartRateBpm: 105 })
    expect(r.approve()).toBeUndefined()
    await r.spin(102, 140, 110)
    await r.spin(14, 0, 110)
    expect(r.ride.drive.pending).toBe('restart')
    await r.spin(2, 75, 110)
    expect(r.start).toHaveBeenCalledTimes(2)
    expect(r.targets.at(-1)).toBe(75)
    const radio = (await r.start.mock.results[1].value) as PowerSession
    const { allowIncrease } = r.start.mock.calls[1][0]
    const before = r.targets.length
    const waiting = vi.spyOn(radio, 'setTargetPower').mockImplementationOnce(async (watts) => {
      expect(allowIncrease!(watts, 75)).toBe(true)
      r.send({ heartRateBpm: 131 })
      expect(allowIncrease!(watts, 75)).toBe(false)
      return { result: 'withheld' }
    })
    await r.spin(3, 75, 131)
    expect(r.targets).toHaveLength(before)
    await r.packet(75, 115)
    expect(waiting).toHaveBeenCalledWith(80)
    expect(r.targets).toHaveLength(before)
    expect(r.ride.drive.view?.requested.watts).toBe(75)
    await r.packet(75, 120)
    expect(r.targets.at(-1)).toBe(80)
  })

  it('leaves fixed watts and the cooldown independent of old pulse samples', async () => {
    for (const program of [plan, byPulse]) {
      const r = await setup(program)
      r.send({ heartRateBpm: 110 })
      expect(r.approve()).toBeUndefined()
      await r.spin(program === byPulse ? 155 : 3, 100)
      r.sleep(1200)
      for (let i = 0; i < 20; i++) {
        r.pass(1000)
        r.send({ powerW: 100 })
        await settle()
      }
      expect(r.canceled).toBe(false)
      expect(r.ride.drive.view?.control.on).toBe(true)
    }
  })
  async function stoppedWithoutPulse(program = byPulse) {
    const r = await setup(program)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.packet(55, 140, 180)
    await r.packet(55, 140, 180)
    await r.packet(0, 140, 180)
    await r.spin(47, 0, 140)
    expect(r.ride.autoPaused).toBe(true)
    for (let i = 0; i < 14; i++) {
      r.pass(1000)
      r.send({ powerW: 0 })
    }
    expect(r.ride.drive.pending).toBe('restart')
    return r
  }

  it.each([14999, 15000, 15001])(
    'counts a short sleep in the %i ms pulse gap before the first stroke',
    async (gap) => {
      const r = await setup(byPulse)
      r.send({ heartRateBpm: 120 })
      r.pass(2400)
      expect(r.approve()).toBeUndefined()
      r.sleep(1200)
      await r.packet(70, 120, gap - 2400 - 1200)
      await r.packet(70, 120)
      expect(r.canceled).toBe(gap >= 15000)
      expect(r.start).toHaveBeenCalledTimes(gap < 15000 ? 1 : 0)
    },
  )

  it.each([14999, 15000, 15001])('counts a short sleep in the %i ms pulse gap at rest', async (gap) => {
    const r = await stoppedWithoutPulse()
    r.sleep(750)
    await r.packet(0, 140, gap - 14000 - 750)
    await r.spin(2, 55, 140)
    expect(r.canceled).toBe(gap >= 15000)
    expect(r.start).toHaveBeenCalledTimes(gap < 15000 ? 2 : 1)
  })

  it.each([14999, 15000, 15001])(
    'counts a short sleep in the %i ms pulse gap in an active warm-up',
    async (gap) => {
      const r = await setup(byPulse)
      r.send({ powerW: 0, heartRateBpm: 100 })
      expect(r.approve()).toBeUndefined()
      await r.spin(2, 60, 100)
      expect(r.start).toHaveBeenCalledTimes(1)
      for (let i = 0; i < 13; i++) {
        r.pass(1000)
        r.send({ powerW: 60 })
        if (i === 6) r.sleep(1200)
      }
      await r.packet(65, 100, gap - 13000 - 1200)
      expect(r.canceled).toBe(gap >= 15000)
      expect(r.release).toHaveBeenCalledTimes(gap >= 15000 ? 1 : 0)
      expect(r.ride.drive.enabled).toBe(gap < 15000)
    },
  )

  it.each([14999, 15000, 15800])(
    'checks the %i ms-old pulse before replacing it with the first reading after a gap at rest',
    async (gap) => {
      const r = await stoppedWithoutPulse()
      await r.packet(0, 140, gap - 14000)
      await r.spin(2, 55, 140)
      expect(r.canceled).toBe(gap >= 15000)
      expect(r.start).toHaveBeenCalledTimes(gap < 15000 ? 2 : 1)
      if (gap >= 15000) expect(r.ride.drive.waitEnded).toBe('no-pulse')
    },
  )
  it('lets the pulse window close even without another packet while stopped', async () => {
    const r = await stoppedWithoutPulse()
    r.pass(999)
    expect(r.ride.drive.pending).toBe('restart')
    r.pass(1)
    expect(r.canceled).toBe(true)
    expect(r.ride.drive.waitEnded).toBe('no-pulse')
  })
  it('keeps waiting for the rider in a watts-only program without a pulse sensor', async () => {
    const r = await stoppedWithoutPulse(plan)
    for (let i = 0; i < 3; i++) {
      r.pass(1000)
      r.send({ powerW: 0 })
    }
    expect(r.ride.drive.pending).toBe('restart')
    for (let i = 0; i < 2; i++) {
      r.pass(1000)
      r.send({ powerW: 55 })
      await settle()
    }
    expect(r.canceled).toBe(false)
    expect(r.start).toHaveBeenCalledTimes(2)
  })
  it.each([5, 13, 14, 15, 16])(
    'measures a %i s pulse gap at rest from the last real sample',
    async (gap) => {
      const r = await setup(byPulse)
      r.send({ powerW: 0, heartRateBpm: 95 })
      r.approve()
      await r.spin(50, 100, 110)
      await r.spin(13, 0, 130)
      for (let i = 0; i < gap; i++) {
        r.pass(1000)
        r.send({ powerW: 0 })
      }
      expect(r.ride.drive.pending).toBe(gap < 15 ? 'restart' : undefined)
      expect(r.canceled).toBe(gap >= 15)
      await r.spin(1, 0, 128)
      await r.spin(3, 80, 128)
      // spin delivers the next pulse one second after the last zero-only packet.
      expect(r.start).toHaveBeenCalledTimes(gap + 1 < 15 ? 2 : 1)
    },
  )
  it('counts a missing pulse even before the trainer returns control at a stop', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.spin(50, 100, 110)
    await r.spin(1, 0, 135)
    for (let i = 0; i < 15; i++) {
      r.pass(1000)
      r.send({ powerW: 0 })
      await settle()
    }
    expect(r.ride.drive.pending).toBeUndefined()
    expect(r.canceled).toBe(true)
    await r.spin(3, 80, 130)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('never waits out a stale pulse once the rider starts pedalling', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.spin(50, 100, 110)
    await r.spin(13, 0, 130)
    r.pass(3100)
    expect(r.ride.drive.pending).toBe('restart')
    r.send({ powerW: 80 })
    expect(r.ride.drive.waitEnded).toBe('no-pulse')
    await r.spin(5, 90, 130)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('requires live zero packets across the end of a stall', async () => {
    const r = await setup()
    r.approve()
    await r.spin(20, 100)
    await r.spin(16, 20)
    await r.packet(0)
    r.pass(3900)
    expect(r.ride.drive.view?.control).toEqual({ on: false, reason: 'stall' })
    expect(r.canceled).toBe(true)
    await r.spin(5, 90)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('waits for a pulse above the zone before a restart, but not beyond the window', async () => {
    for (const falls of [true, false]) {
      const r = await setup(byPulse)
      r.send({ powerW: 0, heartRateBpm: 95 })
      r.approve()
      await r.spin(50, 100, 110)
      await r.spin(13, 0, 147)
      expect(r.ride.drive.pending).toBe('restart')
      await r.spin(10, 90, 147)
      expect(r.start).toHaveBeenCalledOnce()
      if (falls) await r.spin(3, 90, 140)
      else await r.spin(85, 90, 147)
      expect(r.start).toHaveBeenCalledTimes(falls ? 2 : 1)
      expect(r.canceled).toBe(!falls)
    }
  })
  it('does not wait for a pulse that is missing or old', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.spin(50, 100, 110)
    await r.spin(13, 0, 147)
    await r.spin(3, 90, 147)
    expect(r.ride.drive.pending).toBe('restart')
    await r.spin(12, 90, 0)
    expect(r.canceled).toBe(true)
    await r.spin(5, 90, 130)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('distinguishes coasting from a single zero packet at the end of a stall', async () => {
    const r = await setup()
    r.approve()
    await r.spin(20, 100)
    await r.spin(19, 20)
    await r.spin(2, 0)
    expect(r.ride.drive.view?.control).toEqual({ on: false, reason: 'stall' })
    expect(r.ride.drive.pending).toBeUndefined()
    await r.spin(5, 90)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('avoids a second start if only an old high reading is left', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.spin(50, 100, 110)
    await r.spin(13, 0, 147)
    await r.spin(3, 90, 147)
    expect(r.ride.drive.pendingPulse).toBe('above-zone')
    await r.spin(4, 90, 0)
    expect(r.canceled).toBe(true)
    expect(r.ride.drive.waitEnded).toBe('no-pulse')
    await r.spin(3, 80, 140)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('does not renew the time window during a series of high readings', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.spin(50, 100, 110)
    await r.spin(13, 0, 147)
    await r.spin(90, 85, 147)
    expect(r.canceled).toBe(true)
    expect(r.ride.drive.waitEnded).toBe('expired')
    await r.spin(5, 85, 140)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('shows when a pulse recovery is holding or easing up after a restart', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0, heartRateBpm: 95 })
    r.approve()
    await r.spin(50, 100, 110)
    await r.spin(13, 0, 140)
    await r.spin(3, 90, 140)
    expect(r.ride.drive.view?.recovery).toBe('in-zone')
    const low = r.targets.at(-1)!
    await r.spin(3, 90, 120)
    expect(r.ride.drive.view?.recovery).toBe('ramp')
    expect(r.targets.at(-1)).toBe(low)
    await r.spin(4, 90, 120)
    expect(r.targets.at(-1)).toBe(low + 5)
    r.ride.releaseControl()
    expect(r.ride.drive.view?.recovery).toBeUndefined()
  })

  it('lets a silent trainer wait for a rider within the click window', async () => {
    const r = await setup()
    expect(r.approve()).toBeUndefined()
    r.pass(25_000)
    expect(r.ride.phase).toBe('waiting')
    expect(r.ride.drive.pending).toBe('pedal')
    r.send({ speedKmh: 3 })
    r.send({ powerW: Number.NaN })
    r.send({ powerW: 6000 })
    await r.spin(2, 60)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('expires even on a silent trainer and after one interrupted pedal stroke', async () => {
    const r = await setup()
    r.approve()
    r.pass(90_000)
    expect(r.canceled).toBe(true)
    const s = await setup()
    s.approve()
    await s.packet(70)
    s.pass(5000)
    await s.spin(3, 70)
    expect(s.canceled).toBe(true)
    expect(s.start).not.toHaveBeenCalled()
  })
  it('checks a pulse again when the rider arrives after the warm-up was approved', async () => {
    const r = await setup(byPulse)
    r.send({ heartRateBpm: 104 })
    r.approve()
    r.pass(17_000)
    r.send({ powerW: 64 })
    r.pass(400)
    r.send({ powerW: 61 })
    await settle()
    expect(r.start).not.toHaveBeenCalled()
    expect(r.canceled).toBe(true)
  })
  it('cancels the restart before committing a ride, including a failed save', async () => {
    const r = await setup()
    r.approve()
    await r.spin(19, 110)
    await r.spin(14, 0)
    expect(r.ride.drive.pending).toBe('restart')
    vi.spyOn(r.ride.journal, 'append').mockRejectedValue(new Error('full'))
    const saved = r.ride.finish()
    expect(r.canceled).toBe(true)
    expect(await saved).toBeUndefined()
    expect(r.ride.phase).toBe('paused')
    r.ride.resume()
    await r.spin(4, 110)
    expect(r.start).toHaveBeenCalledOnce()
  })
  it('keeps an uncertain target even if a driver reports reset', async () => {
    const r = await setup()
    r.approve()
    await r.spin(19, 110)
    const session = await r.start.mock.results[0].value
    session.status = { phase: 'ended', handback: 'reset', uncertainW: 100 }
    await r.spin(14, 0)
    expect(r.ride.drive.uncertainW).toBe(100)
    expect(r.canceled).toBe(true)
    expect(r.ride.drive.handback).not.toBe('reset')
  })
  it('rejects stale approvals for the same plan after lowering or clearing its limit', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 50, heartRateBpm: 120 })
    const plan = r.ride.plannedWorkout!
    r.ride.setPlannedLimit(plan, 90)
    expect(r.approve(110)).toBe('outdated')
    r.ride.setPlannedLimit(plan, undefined)
    expect(r.approve(90)).toBe('outdated')
    expect(r.authorizeWorkout).not.toHaveBeenCalled()
    expect(r.ride.session).toBeFalsy()
    r.ride.setPlannedLimit(plan, 90)
    expect(r.approve(90)).toBeUndefined()
    expect(r.authorizeWorkout).toHaveBeenCalledOnce()
  })
  it('will not take over a different, hidden, replaced or no longer displayed plan', async () => {
    const r = await setup()
    const old = r.ride.plannedWorkout!
    r.ride.plan(byPulse)
    r.send({ powerW: 50, heartRateBpm: 120 })
    const stale = { event, radio: r.radio, plan: old, maxW: 150 }
    expect(r.ride.start('trainer', stale)).toBe('outdated')
    expect(
      r.ride.start('trainer', { ...stale, plan: r.ride.plannedWorkout!, radio: { ...r.radio } }),
    ).toBe('outdated')
    expect(r.approve(900)).toBe('invalid-limits')
    vi.stubGlobal('document', { hidden: true })
    expect(r.approve()).toBe('not-riding')
    expect(r.ride.session).toBeFalsy()
    expect(r.authorizeWorkout).not.toHaveBeenCalled()
  })
  it('requires a current pulse, consumes no permission until ready and disarms on a lost sensor', async () => {
    const r = await setup(byPulse)
    r.send({ powerW: 0 })
    expect(r.approve()).toBe('no-pulse')
    r.send({ heartRateBpm: 175 })
    expect(r.approve()).toBe('above-zone')
    r.send({ heartRateBpm: 102 })
    expect(r.approve()).toBeUndefined()
    await r.spin(2, 72)
    await r.ride.pair('heart', async () => ({
      name: 'belt',
      protocol: 'Heart Rate',
      disconnect: async () => {},
    }))
    await r.ride.unpair('heart')
    expect(r.release).toHaveBeenCalledOnce()
    expect(r.canceled).toBe(true)
  })
  it('never sends on demo, ordinary monitoring or after an early stop', async () => {
    const r = await setup()
    r.send({ powerW: 0 })
    r.approve()
    r.ride.releaseControl()
    await r.spin(4, 120)
    expect(r.start).not.toHaveBeenCalled()
    expect(r.canceled).toBe(true)
    const monitor = await setup()
    monitor.ride.start('trainer')
    await monitor.spin(4, 120)
    expect(monitor.authorizeWorkout).not.toHaveBeenCalled()
    expect(monitor.start).not.toHaveBeenCalled()
  })
})
