import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SensorReading } from '../sensors'
import { RideEngine } from '../ride'
import { exportArchive, previewArchive } from '../storage/archive'
import { Journal, restoreEngine } from '../storage/journal'
import { circuits } from '../world/course'
import { defaults } from './profile'
import { run } from './runtime'
import { Workout } from './session'

const epoch = Date.UTC(2026, 0, 10, 8)
let wall = epoch

/** Monotonic and wall clock advance separately: macOS can stop the former during sleep. */
function rig(journal = new Journal('interrupt-' + crypto.randomUUID())) {
  let mono = 0
  const ride = new Workout(journal, defaults, () => mono)
  let send: (data: SensorReading) => void = () => {}
  let drop = () => {}
  const connect = () =>
    ride.pair('trainer', async (data, lost) => {
      send = data
      drop = lost
      return { name: 'Simulation', protocol: 'FTMS', disconnect: async () => {} }
    })
  const pass = (ms: number) => {
    mono += ms
    wall += ms
  }
  return {
    ride,
    journal,
    connect,
    pass,
    step: (ms: number) => {
      pass(ms)
      ride.tick()
    },
    sleep: (ms: number) => {
      wall += ms
    },
    watts: (powerW: number, rest: SensorReading = {}) => send({ powerW, ...rest }),
    drop: () => drop(),
  }
}

beforeEach(() => {
  wall = epoch
  vi.spyOn(Date, 'now').mockImplementation(() => wall)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('rolling into an automatic pause', () => {
  async function shortTurn() {
    const r = rig()
    await r.connect()
    r.ride.plan({ main: { goal: { kind: 'power', watts: 80 }, seconds: 15 } })
    r.watts(2)
    r.ride.start('trainer')
    r.step(100)
    r.watts(0)
    return r
  }

  it('distinguishes a split starting packet from a pause on a ride in progress', async () => {
    const { ride, connect, watts, step } = rig()
    await connect()
    watts(0)
    ride.start('trainer')
    watts(5)
    watts(0)
    step(20)
    expect(ride.frame.seconds).toBe(0)
    expect(ride.phase).toBe('waiting')
    expect(ride.autoPaused).toBe(false)
    watts(60)
    step(100)
    expect(ride.running).toBe(true)
  })

  it('keeps waiting for a deliberate restart if saving at rest failed', async () => {
    const { ride, watts, step, journal } = await shortTurn()
    step(3800)
    expect(ride.autoPaused).toBe(true)
    vi.spyOn(journal, 'append').mockRejectedValue(new Error('full'))
    expect(await ride.finish()).toBeUndefined()
    expect(ride.phase).toBe('paused')
    watts(0)
    ride.resume()
    expect(ride.phase).toBe('waiting')
    expect(ride.autoPaused).toBe(false)
  })

  it('backs up and reloads thousands of real stops without advancing the clock at rest', async () => {
    for (const c of Object.values(circuits)) vi.spyOn(c, 'gradeAt').mockReturnValue(3)
    const { ride, journal, connect, pass, watts } = rig()
    await connect()
    watts(5)
    ride.start('trainer')
    // The test drives 35 minutes of packets in a single task. Do not queue 2,101
    // redundant writes before IndexedDB has a chance to process the first one.
    const writes = vi.spyOn(ride, 'checkpoint').mockImplementation(() => undefined)
    const packet = (power: number) => {
      pass(250)
      watts(power)
    }
    for (let i = 0; i < 2101; i++) {
      packet(0)
      packet(0)
      packet(0)
      packet(5)
    }
    writes.mockRestore()
    await ride.checkpoint()
    const saved = await ride.finish()
    expect(saved?.entry.pauses).toHaveLength(2101)
    const entry = saved!.entry
    const elapsed = entry.pauses.reduce((t, p) => t + p.duration, entry.state.frame.seconds)
    expect(elapsed).toBeCloseTo(2101, 2)
    const dst = new Journal('rest-' + crypto.randomUUID())
    const { blob } = await exportArchive(journal)
    await (await previewArchive(dst, blob)).apply()
    const { entry: copy } = await dst.load(entry.id)
    expect(copy.pauses).toEqual(entry.pauses)
    expect(copy.state.frame.seconds).toBe(entry.state.frame.seconds)
  }, 30000)

  it('counts coasting up to the physical stop, including a stop within a long tick', async () => {
    const { ride, step, watts, journal } = await shortTurn()
    step(350)
    expect(ride.running).toBe(true)
    expect(ride.frame.seconds).toBeCloseTo(0.45)
    expect(ride.frame.speedMps).toBeGreaterThan(0)
    const earlier = ride.frame.distanceM
    step(3600)
    const stopped = ride.frame
    expect(stopped.speedMps).toBe(0)
    expect(stopped.distanceM).toBeGreaterThan(earlier)
    expect(ride.autoPaused).toBe(true)
    expect(ride.phase).toBe('waiting')
    expect(stopped.seconds).toBeLessThan(3.9)
    expect(ride.drive.view?.remainingSeconds).toBeCloseTo(15 - stopped.seconds, 7)
    for (let i = 0; i < 41; ++i) {
      watts(0, { heartRateBpm: 120 })
      step(1000)
    }
    expect(ride.frame).toBe(stopped)
    expect(ride.running).toBe(false)
    expect(ride.drive.view?.remainingSeconds).toBeCloseTo(15 - stopped.seconds, 7)
    watts(3)
    expect(ride.phase).toBe('riding')
    expect(ride.autoPaused).toBe(false)
    step(560)
    expect(ride.frame.seconds).toBeCloseTo(stopped.seconds + 0.56, 7)
    expect(ride.frame.workKj).toBeCloseTo(0.00188, 8)
    const saved = (await ride.finish())!
    const entry = saved.entry
    expect(entry.pauses).toHaveLength(1)
    expect(entry.pauses[0]!.at).toBe(stopped.seconds)
    expect(entry.pauses[0]!.duration + stopped.seconds).toBeCloseTo(45.05, 2)
    expect(saved.samples).toHaveLength(Math.floor(stopped.seconds + 0.56))
    expect(restoreEngine(await journal.load(entry.id)).frame).toEqual(entry.state.frame)
  })

  it('agrees across sensor and animation clocks, and resumes twice on small new readings', async () => {
    const fine = await shortTurn()
    for (let i = 0; i < 400; i++) fine.step(10)
    const coarse = await shortTurn()
    coarse.step(4000)
    expect(fine.ride.autoPaused && coarse.ride.autoPaused).toBe(true)
    expect(fine.ride.frame.seconds).toBeCloseTo(coarse.ride.frame.seconds, 3)
    for (const r of [fine, coarse]) {
      r.watts(4)
      r.step(60)
      r.watts(0)
      r.step(3800)
      expect(r.ride.autoPaused).toBe(true)
      r.watts(3)
      expect(r.ride.running).toBe(true)
      expect(r.ride.session?.session.pauses).toHaveLength(2)
      await r.ride.finish()
    }
  })

  it.each(['manual', 'dropout', 'sleep', 'disconnect'])('does not wake after %s', async (why) => {
    const { ride, step, watts, sleep, drop } = await shortTurn()
    step(3900)
    expect(ride.autoPaused).toBe(true)
    if (why === 'manual') ride.pause()
    if (why === 'dropout') step(610)
    if (why === 'sleep') {
      sleep(60_000)
      ride.tick()
    }
    if (why === 'disconnect') drop()
    expect(ride.autoPaused).toBe(false)
    expect(ride.phase).toBe('paused')
    watts(155)
    expect(ride.running).toBe(false)
    expect(ride.session?.session.pauses).toHaveLength(0)
    await ride.finish()
  })

  it('lets a turning crank at zero power keep the workout active, but never invents cadence', async () => {
    const { ride, step, watts } = await shortTurn()
    watts(0, { cadenceRpm: 20 })
    step(4100)
    expect(ride.running).toBe(true)
    expect(ride.frame.speedMps).toBe(0)
    watts(0, { cadenceRpm: 0 })
    step(300)
    expect(ride.autoPaused).toBe(true)
    expect(ride.frame.seconds).toBeCloseTo(4.2)
    ride.receive('cadence', { cadenceRpm: 24 })
    expect(ride.running).toBe(true)
    expect(ride.watts).toBe(0)
    await ride.finish()
  })

  it('preserves the first packet after a delayed tick without adding time spent at rest', async () => {
    const { ride, pass, watts, step } = await shortTurn()
    pass(4200)
    watts(24)
    expect(ride.running).toBe(true)
    expect(ride.frame.seconds).toBeLessThan(3.9)
    expect(ride.session?.session.pauses).toHaveLength(1)
    step(500)
    expect(ride.frame.powerW).toBe(24)
    await ride.finish()
  })
})

describe('computer sleep', () => {
  it('keeps real watts across a brief backward wall adjustment that is promptly undone', async () => {
    const { ride, connect, watts, step } = rig()
    await connect()
    watts(100)
    ride.start('trainer')
    step(500)
    wall -= 60_000
    watts(200)
    step(500)
    wall += 60_000
    step(1000)
    expect(ride.phase).toBe('riding')
    expect(ride.frame.seconds).toBeCloseTo(2)
    expect(ride.frame.workKj).toBeCloseTo(0.35)
    expect(ride.watts).toBe(200)
  })

  it('still recognizes a sleep gap after a clock reversal', async () => {
    const { ride, connect, watts, step, sleep } = rig()
    await connect()
    watts(140)
    ride.start('trainer')
    step(1000)
    wall -= 60_000
    step(500)
    sleep(8_000)
    step(40)
    expect(ride.phase).toBe('paused')
    expect(ride.frame.seconds).toBeCloseTo(1.5)
    expect(ride.watts).toBeUndefined()
  })

  it('pauses at the last measured moment when the monotonic clock stood still', async () => {
    const { ride, connect, watts, step, sleep } = rig()
    await connect()
    watts(200, { heartRateBpm: 130 })
    ride.start('trainer')
    step(1000)
    watts(200)
    step(1000)
    sleep(30 * 60_000)
    step(16)
    expect(ride.phase).toBe('paused')
    expect(ride.frame.seconds).toBe(2)
    expect(ride.watts).toBeUndefined()
    expect(ride.pulse).toBeUndefined()
    watts(150)
    expect(ride.phase).toBe('paused')
    ride.resume()
    step(1000)
    const { entry } = (await ride.finish())!
    expect(entry.state.frame.seconds).toBeCloseTo(3)
    expect(entry.state.frame.workKj).toBeCloseTo(0.55)
    expect(entry.pauses).toEqual([{ at: 2, duration: 1800.016 }])
  })
  it('does not credit a queued packet for the time asleep', async () => {
    const { ride, connect, watts, step, sleep, pass } = rig()
    await connect()
    watts(200)
    ride.start('trainer')
    step(1000)
    sleep(3600_000)
    pass(300)
    watts(320)
    expect(ride.phase).toBe('paused')
    expect(ride.frame.seconds).toBe(1)
  })
  it('never resumes a manual pause with a reading from before the sleep', async () => {
    const { ride, connect, watts, step, sleep } = rig()
    await connect()
    watts(200)
    ride.start('trainer')
    step(1000)
    ride.pause()
    sleep(3600_000)
    ride.resume()
    expect(ride.phase).toBe('waiting')
    step(3000)
    expect(ride.frame.seconds).toBe(1)
    watts(100)
    step(1000)
    expect(ride.frame.seconds).toBe(2)
    expect(ride.frame.workKj).toBeCloseTo(0.3)
  })
  it('never starts a new ride with a reading from before the sleep', async () => {
    const { ride, connect, watts, sleep } = rig()
    await connect()
    watts(200)
    sleep(3600_000)
    ride.start('trainer')
    expect(ride.phase).toBe('waiting')
  })
})

describe('a long hung tab', () => {
  it('credits only the lifetime of the last packet before a burst of queued packets', async () => {
    const { ride, connect, watts, step, pass } = rig()
    await connect()
    watts(100)
    ride.start('trainer')
    step(1000)
    pass(600_000)
    for (let i = 0; i < 600; i++) watts(900)
    expect(ride.phase).toBe('paused')
    expect(ride.frame.seconds).toBe(4.5)
    expect(ride.frame.workKj).toBeCloseTo(0.45)
    ride.resume()
    step(1000)
    expect(ride.currentActivity()!.entry.pauses).toEqual([{ at: 4.5, duration: 596.5 }])
    expect(ride.frame.seconds).toBe(5.5)
  })
  it('leaves a ride finished in another window untouched', async () => {
    const a = rig()
    await a.connect()
    a.watts(100)
    a.ride.start('trainer')
    a.step(1000)
    await a.ride.checkpoint()
    const id = a.ride.session!.session.id
    const b = rig(a.journal)
    b.ride.recover(await a.journal.load(id))
    await b.connect()
    b.watts(150)
    b.ride.resume()
    b.step(2000)
    const saved = await b.ride.finish()
    a.pass(900_000)
    a.watts(400)
    await a.ride.checkpoint()
    expect(await a.ride.finish()).toBeUndefined()
    expect(a.ride.phase).toBe('paused')
    await expect(a.ride.discard()).rejects.toThrow('zwischenzeitlich')
    expect(a.ride.phase).toBe('paused')
    expect(await a.journal.load(id)).toEqual(saved)
  })
})

describe('saving', () => {
  it('locks the ride while it is being discarded', async () => {
    const { ride, connect, watts, step, journal } = rig()
    await connect()
    watts(100)
    ride.start('trainer')
    step(2000)
    const first = ride.discard()
    ride.resume()
    const second = ride.discard()
    const finish = ride.finish()
    await Promise.all([first, second, finish])
    expect(ride.phase).toBe('ready')
    expect(ride.session).toBeNull()
    expect(ride.warning).toBe('')
    expect(await journal.list()).toEqual([])
  })
  it('keeps a paused ride when its recording could not be deleted', async () => {
    const { ride, connect, watts, step, journal } = rig()
    await connect()
    watts(100)
    ride.start('trainer')
    step(2000)
    vi.spyOn(journal, 'remove').mockRejectedValueOnce(new Error('closing'))
    await expect(ride.discard()).rejects.toThrow('closing')
    expect(ride.phase).toBe('paused')
    expect((await ride.finish())?.entry.state.frame.seconds).toBe(2)
  })
  it('retries a failed checkpoint while paused and then withdraws its warning', async () => {
    const { ride, connect, watts, step, journal } = rig()
    await connect()
    watts(100)
    ride.start('trainer')
    step(3000)
    vi.spyOn(journal, 'append').mockRejectedValueOnce(new Error('closing'))
    ride.pause()
    await vi.waitFor(() => expect(ride.warning).toContain('closing'))
    step(6000)
    await vi.waitFor(async () => expect((await journal.list())[0]?.state.frame.seconds).toBe(3))
    await vi.waitFor(() => expect(ride.warning).toBe(''))
    const append = vi.spyOn(journal, 'append').mockClear()
    step(60_000)
    expect(append).not.toHaveBeenCalled()
  })
})

describe('a two-hour ride with interruptions', () => {
  it.each([1, 2, 3])(
    'matches an independent account of time, work and distance (seed %i)',
    async (seed) => {
      const random = () => {
        seed = (seed * 48271) % 2147483647
        return seed / 2147483647
      }
      let r = rig()
      // Reference: a packet counts until the next one, for at most 4.5 s, and only while riding.
      let riding = false
      let watts = 0
      let left = 0
      let seconds = 0
      let joules = 0
      const model = new RideEngine(defaults, (d) => circuits[defaults.route].gradeAt(d))
      const pass = (ms: number) => {
        const credit = riding ? Math.min(ms, left) : 0
        seconds += credit / 1000
        joules += (watts * credit) / 1000
        model.advance(credit / 1000, { powerW: watts })
        left = Math.max(0, left - ms)
        if (!left) riding = false
        r.pass(ms)
      }
      const packet = () => {
        watts = random() < 0.05 ? 0 : Math.round(120 + 160 * random())
        left = 4500
        r.watts(watts)
      }
      const pedal = (packets: number) => {
        for (let i = 0; i < packets; i++) {
          const interval = Math.round(700 + 600 * random())
          for (let t = 0; t < 4; t++) {
            pass(interval / 4)
            r.ride.tick()
          }
          packet()
        }
      }
      const resume = () => {
        watts = 180
        left = 4500
        r.watts(watts)
        r.ride.resume()
        riding = true
      }
      await r.connect()
      watts = 180
      left = 4500
      r.watts(watts)
      r.ride.start('trainer')
      riding = true
      const events = [
        // Radio silence, sometimes shorter than the lifetime of a reading.
        () => {
          pass(Math.round(2000 + 9000 * random()))
          r.ride.tick()
        },
        async () => {
          pass(400)
          r.drop()
          riding = false
          left = 0
          pass(20_000)
          await r.connect()
        },
        () => {
          r.ride.pause()
          riding = false
          for (let i = 0; i < 30; i++) {
            pass(1000)
            packet()
            r.ride.tick()
          }
        },
        // A hung tab, then the queued packets at once.
        () => {
          pass(90_000)
          for (let i = 0; i < 90; i++) packet()
        },
        () => {
          r.sleep(600_000)
          r.ride.tick()
          riding = false
          left = 0
        },
        async () => {
          await Promise.all([r.ride.checkpoint(), r.ride.checkpoint(), r.ride.checkpoint()])
        },
        // The browser ends right after a checkpoint and the ride is recovered.
        async () => {
          await r.ride.checkpoint()
          const id = r.ride.session!.session.id
          riding = false
          left = 0
          const next = rig(r.journal)
          next.ride.recover(await r.journal.load(id))
          r = next
          pass(45_000)
          await r.connect()
        },
      ]
      for (let n = 0; seconds < 7200; n++) {
        pedal(100)
        await events[n % events.length]()
        expect(r.ride.running).toBe(riding)
        if (!riding) resume()
        expect(r.ride.frame.seconds).toBeCloseTo(seconds, 6)
      }
      pedal(1)
      const saved = (await r.ride.finish())!
      const { startedAt, pauses, state } = saved.entry
      expect(state.frame.seconds).toBeCloseTo(seconds, 6)
      expect(state.frame.workKj).toBeCloseTo(joules / 1000, 6)
      expect(state.frame.distanceM / model.frame.distanceM).toBeCloseTo(1, 4)
      const breaks = pauses.reduce((sum, { duration }) => sum + duration, 0)
      expect(Math.abs(startedAt + (seconds + breaks) * 1000 - wall)).toBeLessThan(pauses.length + 1)
      const loaded = await r.journal.load(saved.entry.id)
      expect(loaded).toEqual(saved)
      expect(loaded.samples).toHaveLength(Math.floor(seconds))
      expect(restoreEngine(loaded).frame).toEqual(state.frame)
      expect(
        loaded.samples.every((s) => s.heartRateBpm === undefined && s.cadenceRpm === undefined),
      ).toBe(true)
    },
  )
})

describe('wake lock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  function screen() {
    const events = new Map<string, () => void>()
    const doc = {
      hidden: false,
      addEventListener: (k: string, f: () => void) => events.set(k, f),
      removeEventListener: () => {},
    }
    vi.stubGlobal('document', doc)
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const held = new Set<object>()
    const gates: (() => void)[] = []
    const request = vi.fn(async () => {
      let released = () => {}
      const lock = {
        addEventListener: (_: string, f: () => void) => (released = f),
        release: () =>
          new Promise<void>((resolve) =>
            gates.push(() => {
              held.delete(lock)
              released()
              resolve()
            }),
          ),
      }
      held.add(lock)
      return lock
    })
    vi.stubGlobal('navigator', { wakeLock: { request } })
    function visible(value: boolean) {
      doc.hidden = !value
      events.get('visibilitychange')!()
    }
    return { held, gates, request, visible }
  }
  it('only asks for display frames while actually riding in a visible window', async () => {
    const { visible } = screen()
    const { ride, connect, watts, pass, drop } = rig()
    const queue = new Map<number, FrameRequestCallback>()
    let index = 0
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      queue.set(index, callback)
      return index++
    })
    vi.stubGlobal('cancelAnimationFrame', (n: number) => void queue.delete(n))
    const stop = run(ride)
    expect(queue.size).toBe(0)
    await connect()
    watts(0)
    ride.start('trainer')
    expect(queue.size).toBe(0)
    watts(158)
    expect(queue.size).toBe(1)
    visible(false)
    expect(queue.size).toBe(0)
    pass(800)
    vi.advanceTimersByTime(800)
    expect(ride.frame.seconds).toBeCloseTo(0.8)
    visible(true)
    visible(true)
    expect(queue.size).toBe(1)
    const [[handle, next]] = queue
    queue.delete(handle)
    pass(125)
    next(925)
    expect(ride.frame.seconds).toBeCloseTo(0.925)
    expect(queue.size).toBe(1)
    ride.pause()
    expect(queue.size).toBe(0)
    ride.resume()
    watts(152)
    expect(queue.size).toBe(1)
    drop()
    expect(queue.size).toBe(0)
    stop()
    expect(queue.size).toBe(0)
  })
  it('still expires stale watts in the hardware menu without a display loop', async () => {
    screen()
    const { ride, connect, watts, pass } = rig()
    const stop = run(ride)
    await connect()
    watts(155)
    pass(4000)
    vi.advanceTimersByTime(4000)
    expect(ride.signalsNow.powerW).toBe(155)
    const revision = ride.getRevision()
    pass(800)
    vi.advanceTimersByTime(800)
    expect(ride.getRevision()).toBeGreaterThan(revision)
    expect(ride.signalsNow.powerW).toBeUndefined()
    stop()
  })
  it('is held after a quick pause and resume during the request', async () => {
    const { held, gates } = screen()
    const { ride } = rig()
    const stop = run(ride)
    ride.start('demo')
    ride.pause()
    await Promise.resolve()
    await Promise.resolve()
    ride.start('demo')
    ride.resume()
    for (const open of gates.splice(0)) open()
    await vi.advanceTimersByTimeAsync(2000)
    expect(ride.running).toBe(true)
    expect(held.size).toBe(1)
    stop()
  })
  it('keeps the screen awake through a short automatic stop, but releases it during a manual pause', async () => {
    const { held, gates, request } = screen()
    const { ride, connect, watts, step } = rig()
    const stop = run(ride)
    try {
      await connect()
      watts(2)
      ride.start('trainer')
      await vi.advanceTimersByTimeAsync(100)
      expect(held.size).toBe(1)
      step(100)
      watts(0)
      step(3700)
      expect(ride.autoPaused).toBe(true)
      await vi.advanceTimersByTimeAsync(500)
      expect(gates).toHaveLength(0)
      watts(50)
      step(100)
      await vi.advanceTimersByTimeAsync(500)
      expect(request).toHaveBeenCalledOnce()
      ride.pause()
      expect(gates).toHaveLength(1)
      gates.pop()!()
      expect(held.size).toBe(0)
    } finally {
      stop()
    }
  })
  it('is renewed when the system withdraws it from a visible ride', async () => {
    const { held, gates, request } = screen()
    const { ride } = rig()
    const stop = run(ride)
    ride.start('demo')
    await vi.advanceTimersByTimeAsync(100)
    const [lock] = held as Set<{ release: () => Promise<void> }>
    void lock.release()
    gates.pop()!()
    await vi.advanceTimersByTimeAsync(5000)
    expect(held.size).toBe(1)
    expect(request).toHaveBeenCalledTimes(2)
    stop()
  })
  it('is requested again after a refusal while the ride is visible', async () => {
    const { held, gates, request } = screen()
    request.mockRejectedValueOnce(new Error('NotAllowedError'))
    const { ride } = rig()
    const stop = run(ride)
    ride.start('demo')
    await vi.advanceTimersByTimeAsync(2000)
    expect(held.size).toBe(1)
    stop()
    for (const open of gates) open()
    await vi.advanceTimersByTimeAsync(2000)
    expect(held.size).toBe(0)
  })
})
