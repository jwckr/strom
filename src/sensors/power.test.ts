import 'fake-indexeddb/auto'
import { Journal } from '../storage/journal'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import { guidedPacing } from '../workout'
import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TrainerDrive } from '../training/trainerDrive'
import { connectTrainer, controlLog, FIRST_TARGET_LIMIT_W, type PowerSessionStatus } from './index'
import { fitTargetPower, interruptedStroke, parsePowerRange, PowerControlError } from './power'

const REQUEST = [0x00]
const RESET = [0x01]
const START = [0x07]
const STOP = [0x08, 0x01]
const LOST = -1
const target = (watts: number) => [0x05, watts & 0xff, watts >> 8]
/** Clears what an earlier link may have left before Start can bring it back. */
const CLEAR = [REQUEST, RESET, REQUEST]
/** No wind, no grade, no rolling or air resistance. */
const FLAT = [0x11, 0, 0, 0, 0, 0, 0]
/** The whole hand-back of a trainer from 0 W that also simulates grades. */
const RETURN = [target(0), FLAT, RESET]
const turnedOn = (watts: number) => [...CLEAR, START, target(watts)]
const bytes = (...values: number[]) => new DataView(Uint8Array.from(values).buffer)
const flush = () => vi.advanceTimersByTimeAsync(0)
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/** What the browser dispatches for a real click. A script cannot set `isTrusted`. */
function click(init: { type?: string; isTrusted?: boolean; timeStamp?: number } = {}): Event {
  vi.advanceTimersByTime(1) // Two events never share a time stamp here.
  const facts = { type: 'click', isTrusted: true, timeStamp: performance.now(), ...init }
  return Object.create(
    Event.prototype,
    Object.fromEntries(Object.entries(facts).map(([key, value]) => [key, { value }])),
  )
}
const press = () => ({ event: click(), signal: new AbortController().signal })

class Characteristic extends EventTarget {
  value?: DataView
  subscribed = false
  properties: { write?: boolean; indicate?: boolean; notify?: boolean }
  constructor(properties = {}) {
    super()
    this.properties = properties
  }
  startNotifications = vi.fn(async () => {
    this.subscribed = true
    return this
  })
  readValue = vi.fn(async (): Promise<DataView> => bytes())
  writeValueWithResponse = vi.fn(async (_: Uint8Array): Promise<void> => {})
  notify(...values: number[]) {
    this.value = bytes(...values)
    this.dispatchEvent(new Event('characteristicvaluechanged'))
  }
}

/** A trainer that enforces §4.16: indications on, permission first, one procedure at a time. */
function trainer({ features = 0x2008, range = [0, 0, 0x58, 2, 1, 0], without = [] as number[] } = {}) {
  const bike = new Characteristic({ notify: true })
  const feature = new Characteristic()
  feature.readValue.mockResolvedValue(bytes(2, 64, 0, 0, features & 0xff, features >> 8, 0, 0))
  const limits = new Characteristic()
  limits.readValue.mockResolvedValue(bytes(...range))
  const point = new Characteristic({ write: true, indicate: true })
  const status = new Characteristic({ notify: true })
  const power = new Characteristic({ notify: true })
  const log: number[][] = []
  const machine = {
    log,
    permitted: false,
    running: false,
    targetW: undefined as number | undefined,
    /** Confirms Reset and returns the permission, but goes on holding its target. */
    keepsTarget: false,
    // Some trainers report the opening Reset with its answer, others later or never.
    echoOpeningReset: true,
    busy: false,
    /** Overrides the next answer to an op code. `null` stays silent, `LOST` also takes effect. */
    replies: new Map<number, (number | null)[]>(),
    delay: 0,
    answer(op: number, code: number) {
      machine.busy = false
      point.notify(0x80, op, code)
      if (op === 1 && code === 1 && machine.echoOpeningReset && log.at(-2)?.[0] === 0) status.notify(1)
    },
    writes: () => log.map((entry) => [...entry]),
  }
  point.writeValueWithResponse.mockImplementation(async (value) => {
    const command = [...value]
    if (!point.subscribed) throw new DOMException('CCCD improperly configured', 'NotSupportedError')
    if (machine.busy) throw new DOMException('Procedure already in progress', 'NotSupportedError')
    log.push(command)
    machine.busy = true
    const [op] = command
    const forced = machine.replies.get(op)?.shift()
    if (forced === null) return
    let code = forced ?? 1
    if (forced === undefined || forced === LOST) {
      if (op === 0) machine.permitted = true
      else if (!machine.permitted) code = 5
      else if (op === 7) {
        code = machine.running ? 4 : 1
        machine.running = true
      } else if (op === 5) machine.targetW = new DataView(value.buffer).getInt16(1, true)
      else if (op === 1) {
        machine.permitted = false
        if (!machine.keepsTarget) machine.targetW = undefined
      } else if (op === 0x11) {
        // §4.16.2.22: a contradicting procedure replaces the earlier one.
        if (features & 0x2000) machine.targetW = undefined
        else code = 2
      } else if (op === 8) machine.running = false
    }
    if (forced === LOST) return
    if (machine.delay) setTimeout(() => machine.answer(op, code), machine.delay)
    else machine.answer(op, code) // Before the write settles, as Chrome may do it.
  })
  const table = new Map<number, Characteristic>([
    [0x2ad2, bike],
    [0x2acc, feature],
    [0x2ad8, limits],
    [0x2ad9, point],
    [0x2ada, status],
  ])
  for (const id of without) table.delete(id)
  const device = Object.assign(new EventTarget(), { name: 'Testrolle' })
  const drop = () => {
    gatt.connected = false
    device.dispatchEvent(new Event('gattserverdisconnected'))
  }
  const gatt = {
    connected: false,
    connect: vi.fn(async () => {
      // CCCDs and permission belong to the link.
      machine.busy = machine.permitted = point.subscribed = false
      gatt.connected = true
    }),
    disconnect: vi.fn(drop),
    getPrimaryService: vi.fn(async (service: number) => ({
      getCharacteristic: async (id: number) => {
        const found = service === 0x1818 ? power : table.get(id)
        if (!found) throw new DOMException('Missing characteristic', 'NotFoundError')
        return found
      },
    })),
  }
  const userActivation = { isActive: true }
  vi.stubGlobal('navigator', {
    bluetooth: { requestDevice: async () => Object.assign(device, { gatt }) },
    userActivation,
  })
  return { machine, bike, feature, limits, point, status, power, gatt, drop, userActivation }
}

async function active(options: Parameters<typeof trainer>[0] = {}, targetW = 150) {
  const rig = trainer(options)
  const data = vi.fn()
  const lost = vi.fn()
  const connection = await connectTrainer(data, lost)
  const changes: PowerSessionStatus[] = []
  const caller = new AbortController()
  const session = await connection.powerControl!.activate({
    ...press(),
    targetW,
    signal: caller.signal,
    onChange: (status) => changes.push(status),
  })
  rig.machine.log.length = 0
  return { ...rig, connection, session, changes, caller, data, lost }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('isSecureContext', true)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('measurements between the decision in the ride and the write to the trainer', () => {
  async function pairedRide() {
    // A real workout, with an FTMS link whose indications can beat the
    // resolution of writeValueWithResponse. Reset alone does not clear watts.
    const ride = new Workout(new Journal(crypto.randomUUID()), defaults)
    const { machine, bike, point, status } = trainer({ range: [25, 0, 0x58, 2, 5, 0] })
    machine.keepsTarget = true
    expect(await ride.pair('trainer', connectTrainer)).toBe(true)
    await ride.drive.inspect()
    const sample = (watts: number, bpm?: number) =>
      bike.notify(0x40, bpm ? 2 : 0, 0, 0, watts, 0, ...(bpm ? [bpm] : []))
    const spin = async (ms: number, watts: number, bpm?: number) => {
      await wait(ms)
      sample(watts, bpm)
      await flush()
    }
    return { ride, machine, spin, point, bike, sample, status }
  }

  it.each([
    [450, 100],
    [550, 100],
    [1500, 100],
    [2100, 300],
  ])(
    'keeps pulse control when Reset status trails its answer (%i ms, %i ms replies)',
    async (ms, delay) => {
      const { ride, machine, spin, sample, status } = await pairedRide()
      machine.echoOpeningReset = false
      machine.delay = delay
      const goal = { kind: 'pulse' as const, min: 135, max: 145, startWatts: 100, pacing: guidedPacing }
      ride.plan({ main: { goal } }, 160)
      sample(110, 140)
      ride.start('trainer')
      await spin(500, 110, 140)
      expect(ride.takeControl(click(), ride.drive.view!.section, 160, 100)).toBeUndefined()
      await spin(ms, 110, 140)
      status.notify(1)
      await spin(2 * delay + 50, 110, 140)
      expect(ride.drive.error).toBeUndefined()
      expect(ride.drive.view!.confirmed?.watts).toBe(100)
      expect(machine.writes()).toEqual(turnedOn(100))
      status.notify(1)
      await spin(200, 110, 140)
      expect(ride.drive.enabled).toBe(false)
      expect(ride.running).toBe(true)
      ride.dispose()
    },
  )

  it.each([
    [200, 'acknowledged', 120],
    [350, 'sent', 120],
    [450, 'waiting', 120],
    [200, 'acknowledged', 100],
    [350, 'sent', 100],
  ] as const)(
    'hands over after %i ms replies (%s first target, now %i W)',
    async (delay, stage, watts) => {
      const { ride, machine, spin, sample } = await pairedRide()
      const goal = { kind: 'pulse' as const, min: 135, max: 145, startWatts: 60, pacing: guidedPacing }
      ride.plan({ warmup: { goal: { kind: 'power', watts: 200 }, seconds: 60 }, main: { goal } }, 350)
      sample(0, 140)
      expect(
        ride.start('trainer', {
          event: click(),
          radio: ride.devices.trainer!.powerControl!,
          maxW: 350,
          plan: ride.plannedWorkout!,
        }),
      ).toBeUndefined()
      await spin(500, 80, 140)
      machine.delay = delay
      await spin(500, 100, 140)
      await spin(1550, 120, 140)
      machine.delay = 0
      // Start can already be on the wire while the first target is still waiting.
      expect(machine.log).toContainEqual([7])
      expect(machine.targetW).toBe(stage === 'waiting' ? undefined : 120)
      expect(ride.drive.view!.confirmed?.watts).toBe(stage === 'acknowledged' ? 120 : undefined)
      if (watts < 120) {
        expect(
          ride.changeGoal({
            type: 'change',
            at: ride.drive.view!.section,
            now: { goal: { kind: 'power', watts }, seconds: 60 },
          }),
        ).toBeUndefined()
        expect(ride.drive.view!.requested.watts).toBe(watts)
        if (stage === 'sent') expect(machine.log).toEqual(turnedOn(120))
      }
      expect(ride.changeGoal({ type: 'next', at: ride.drive.view!.section })).toBeUndefined()
      await spin(1000, 120, 140)
      expect(ride.drive.view!.phase).toBe('main')
      if (stage === 'waiting') {
        expect(machine.log).not.toContainEqual(target(120))
        expect(ride.drive.enabled).toBe(false)
      } else {
        expect(machine.log).toEqual(watts < 120 ? [...turnedOn(120), target(watts)] : turnedOn(120))
        expect(ride.drive.view!.confirmed?.watts).toBe(watts)
      }
      ride.dispose()
      await flush()
    },
  )

  async function restart() {
    const { ride, machine, spin, point, bike, sample, status } = await pairedRide()
    const goal = { kind: 'pulse' as const, min: 135, max: 145, startWatts: 180, pacing: guidedPacing }
    ride.plan({ main: { goal } }, 350)
    sample(0, 140)
    expect(
      ride.start('trainer', {
        event: click(),
        radio: ride.devices.trainer!.powerControl!,
        maxW: 350,
        plan: ride.plannedWorkout!,
      }),
    ).toBeUndefined()
    await spin(500, 80, 140)
    await spin(500, 85, 140)
    for (let i = 0; i < 45; i++) await spin(1000, 180, 140)
    expect(machine.log).toEqual(turnedOn(180))
    for (let i = 0; i < 15; i++) await spin(1000, 0, 140 - i)
    expect(ride.drive.pending).toBe('restart')
    expect(machine.log.slice(-3)).toEqual([target(25), FLAT, RESET])
    machine.log.length = 0
    await spin(500, 80, 134)
    expect(machine.log).toEqual([])
    return { ride, machine, spin, point, bike, status }
  }

  it.each([134, 148])('rechecks pulse after a delayed Reset on restart (%i bpm)', async (bpm) => {
    const { ride, machine, spin, status } = await restart()
    machine.echoOpeningReset = false
    await spin(500, 90, 134)
    await spin(700, 90, bpm)
    expect(machine.writes()).toEqual(CLEAR)
    status.notify(1)
    await flush()
    expect(machine.writes()).toEqual(bpm === 134 ? turnedOn(110) : [...CLEAR, RESET])
    expect(ride.drive.enabled).toBe(bpm === 134)
    ride.dispose()
    await flush()
  })

  it.each([
    [250, 31, 'no-pulse'],
    [250, 146, 'above-zone'],
    [1150, 34, 'no-pulse'],
    [1150, 148, 'above-zone'],
  ] as const)(
    'checks a changed pulse at +%i ms (%i bpm) before Start and the first target',
    async (ms, bpm, why) => {
      const { ride, machine, spin } = await restart()
      machine.delay = 350
      await spin(500, 90, 134)
      await spin(ms, 90, bpm)
      await wait(4000)
      expect(machine.log.filter(([op]) => op === 7)).toHaveLength(ms < 1050 ? 0 : 1)
      expect(machine.log).not.toContainEqual(target(110))
      expect(ride.drive.waitEnded).toBe(why)
      expect(ride.drive.enabled).toBe(false)
      expect(machine.targetW).toBeUndefined()
      expect(machine.permitted).toBe(false)
      ride.dispose()
    },
  )

  it.each([2999, 3000, 3001])(
    'uses the actual age of the pulse at the first target (%i ms)',
    async (age) => {
      const { ride, machine, spin, bike } = await restart()
      // Four 750 ms procedures separate the second stroke from the first target.
      machine.delay = 750
      const stroke = performance.now() + 500
      if (age > 3000) {
        await wait(stroke + 3000 - age - performance.now())
        bike.notify(0, 2, 0, 0, 134)
      }
      await spin(stroke - performance.now(), 90, age === 3000 ? 134 : undefined)
      if (age < 3000) {
        await wait(3000 - age)
        bike.notify(0, 2, 0, 0, 134)
      }
      for (let i = 0; i < 5; i++) await spin(500, 100)
      await wait(1500)
      expect(machine.log).toContainEqual(START)
      expect(machine.log.some(([op, w]) => op === 5 && w === 110)).toBe(age <= 3000)
      ride.dispose()
    },
  )

  it.each(['tick', 'watts', 'strap', 'fresh'] as const)(
    'keeps the original age between Start and a delayed first target (%s)',
    async (source) => {
      const { ride, machine, spin } = await restart()
      machine.delay = 350
      await spin(500, 90, 134)
      if (source === 'strap') ride.receive('heart', { heartRateBpm: 134 })
      await wait(1250)
      expect(machine.log).toContainEqual(START)
      expect(machine.log).not.toContainEqual(target(110))
      // At the first target the pulse will be 3001 ms old. A newer
      // integrated pulse must not take precedence over a selected strap.
      vi.setSystemTime(Date.now() + 1601)
      if (source === 'tick') ride.tick()
      else await spin(0, 100, source === 'watts' ? undefined : 134)
      await wait(1500)
      expect(machine.log.some(([op, w]) => op === 5 && w === 110)).toBe(source === 'fresh')
      if (source !== 'fresh') {
        expect(ride.drive.enabled).toBe(false)
        expect(machine.targetW).toBeUndefined()
      }
      ride.dispose()
    },
  )

  it.each([2500, 2501])('uses both clocks to pair strokes %i ms apart', async (gap) => {
    const { ride, machine, spin } = await restart()
    await wait(500)
    vi.setSystemTime(Date.now() + gap - 500)
    await spin(0, 90, 134)
    expect(machine.log.some(([op]) => op === 7)).toBe(gap === 2500)
    await spin(150, 90, 134)
    expect(machine.log).toEqual(turnedOn(110))
    ride.dispose()
  })

  it.each([3000, 3001])(
    'does not refresh the original age on the two strokes after a clock gap (%i ms)',
    async (age) => {
      const { ride, machine, spin } = await restart()
      await wait(2200)
      vi.setSystemTime(Date.now() + age - 2450)
      await spin(100, 85)
      await spin(150, 90)
      expect(machine.log.some(([op]) => op === 7)).toBe(age === 3000)
      ride.dispose()
    },
  )

  async function waitingRise(confirmed = 115) {
    const { ride, machine, point, spin } = await restart()
    await spin(500, 90, 134)
    expect(machine.log).toEqual(turnedOn(110))
    // Each step is 5 W after two seconds. Include the last step back
    // to the previously confirmed level as well as an intermediate one.
    for (let i = 0; i < ((confirmed - 115) / 5) * 4; i++) await spin(500, machine.targetW!, 134)
    machine.log.length = 0
    machine.delay = 50
    const write = point.writeValueWithResponse.getMockImplementation()!
    let resume!: () => void
    const blocked = new Promise<void>((resolve) => (resume = resolve))
    point.writeValueWithResponse.mockImplementationOnce(async (bytes) => {
      await write(bytes)
      await blocked
    })
    for (let i = 0; i < 8; i++) await spin(500, machine.targetW!, 134)
    // The trainer acknowledged the first rise 50 ms after its write.
    // The next rise must still be absent 1,999 ms into that level.
    await spin(49, machine.targetW!, 134)
    expect(ride.drive.view?.requested).toMatchObject({ watts: confirmed, answer: 'confirmed' })
    await spin(1, machine.targetW!, 134)
    expect(ride.drive.view?.requested.watts).toBe(confirmed + 5)
    expect(machine.log).toEqual([target(confirmed)])
    return { ride, machine, spin, resume }
  }

  it.each([
    [115, 135],
    [115, 145],
    [115, 146],
    [175, 140],
  ])('restarts the full wait above %i W even if %i bpm was brief', async (watts, bpm) => {
    const { ride, machine, spin, resume } = await waitingRise(watts)
    await spin(250, watts, bpm)
    await spin(250, watts, 134)
    await wait(100)
    resume()
    await flush()
    expect(machine.log).toEqual([target(watts)])
    expect(ride.drive.view?.requested).toMatchObject({ watts, answer: 'confirmed' })
    await spin(400, watts, 134)
    for (let i = 0; i < 8; i++) await spin(500, watts, 134)
    await spin(499, watts, 134)
    expect(machine.log).toEqual([target(watts)])
    await spin(1, watts, 134)
    expect(machine.log).toEqual([target(watts), target(watts + 5)])
    await wait(100)
    expect(ride.drive.view?.requested).toMatchObject({ watts: watts + 5, answer: 'confirmed' })
    ride.dispose()
  })

  it('keeps the real answer when the pulse reaches the band after the write', async () => {
    const { ride, machine, spin, resume } = await waitingRise()
    machine.delay = 500
    resume()
    await flush()
    expect(machine.log).toEqual([target(115), target(120)])
    await spin(150, 120, 135)
    await spin(150, 120, 134)
    await wait(250)
    expect(ride.drive.view?.requested).toMatchObject({ watts: 120, answer: 'confirmed' })
    expect(machine.log).toEqual([target(115), target(120)])
    ride.dispose()
  })

  it.each(['lower limit', 'in zone', 'weak pulse', 'weak stroke', 'stopped', 'unchanged'] as const)(
    'sends only the justified load when GATT is finally ready (%s)',
    async (condition) => {
      const { ride, machine, spin, resume } = await waitingRise()
      if (condition === 'lower limit')
        expect(ride.changeGoal({ type: 'limit', acceptedMaxWatts: 90 })).toBeUndefined()
      const bpm = condition === 'in zone' ? 135 : condition === 'weak pulse' ? 34 : 134
      const watts = condition === 'weak stroke' ? 40 : condition === 'stopped' ? 0 : 115
      await spin(250, watts, bpm)
      resume()
      await wait(300)
      const expected = condition === 'lower limit' ? 90 : condition === 'unchanged' ? 120 : 115
      expect(machine.log).toEqual(expected === 115 ? [target(115)] : [target(115), target(expected)])
      expect(ride.drive.view?.requested).toMatchObject({ watts: expected, answer: 'confirmed' })
      expect(ride.drive.snapshot()?.requests.at(-1)?.watts).toBe(expected)
      if (condition === 'in zone') {
        for (let i = 0; i < 6; i++) await spin(500, 115, 145)
        expect(machine.log).toEqual([target(115)])
        for (let i = 0; i < 12; i++) await spin(500, machine.targetW!, 125)
        await wait(100)
        expect(machine.log[1]).toEqual(target(120))
        expect(ride.drive.view?.requested.answer).toBe('confirmed')
        const copy = new TrainerDrive(() => {})
        expect(copy.restore(ride.drive.snapshot(), ride.frame.seconds)).toBe(true)
        expect(copy.enabled).toBe(false)
      }
      ride.dispose()
    },
  )
})

describe('pre-ride workout approval', () => {
  async function ready(stepW = 1, minW = 0) {
    const rig = trainer({ range: [minW, 0, 0x58, 2, stepW, 0] })
    const link = await connectTrainer(vi.fn(), vi.fn())
    const control = link.powerControl!
    const lifetime = new AbortController()
    await control.inspect()
    const grant = (event: Event, maxW = 135) => control.authorizeWorkout!(event, maxW, lifetime.signal)
    const intent = (targetW = 80) => ({ signal: new AbortController().signal, targetW })
    return { ...rig, link, control, lifetime, grant, intent }
  }
  it.each([1, 2])('rechecks the live workout before activation write %i', async (refuse) => {
    const { machine, grant, intent } = await ready(5, 25)
    let calls = 0
    const attempt = grant(click(), 200).start({
      ...intent(110),
      allowIncrease: () => ++calls !== refuse,
    })
    await expect(attempt).rejects.toMatchObject({ code: 'aborted', handback: 'reset' })
    expect(calls).toBe(refuse)
    expect(machine.writes().filter(([op]) => op === 7 || op === 5)).toEqual(refuse === 1 ? [] : [START])
    expect(machine.writes().at(-1)).toEqual(RESET)
  })

  it('lets a newer, lower target replace an increase before the first GATT write', async () => {
    const { machine, grant, intent } = await ready(5, 25)
    const session = await grant(click(), 200).start(intent(115))
    machine.log.length = 0
    const rise = session.setTargetPower(120)
    const drop = session.setTargetPower(90)
    expect(await rise).toEqual({ result: 'superseded' })
    expect(await drop).toEqual({ result: 'confirmed', targetW: 90 })
    expect(machine.writes()).toEqual([target(90)])
    await session.release()
  })

  it('holds a step on a new measurement without restricting reductions or handback', async () => {
    const { machine, grant, intent } = await ready(5, 25)
    let valid = true
    const session = await grant(click(), 200).start({ ...intent(115), allowIncrease: () => valid })
    machine.log.length = 0
    const rise = session.setTargetPower(120)
    valid = false
    expect(await rise).toEqual({ result: 'withheld' })
    expect(machine.writes()).toEqual([])
    expect(session.status).toMatchObject({ phase: 'active', confirmedW: 115, requestedW: undefined })
    expect(await session.setTargetPower(100)).toEqual({ result: 'confirmed', targetW: 100 })
    expect(await session.release()).toBe('reset')
    expect(machine.writes()).toEqual([target(100), target(25), FLAT, RESET])
  })

  // A fresh FTMS response allows the *next step*, but is not a status
  // report from the trainer. Two controllers can both be receiving success.
  async function rampAgainst(reports: number[], delay = 50, advance = 0) {
    const { machine, status, grant, intent } = await ready(5, 25)
    const approval = grant(click(), 200)
    const session = await approval.start(intent(110))
    machine.keepsTarget = true
    machine.log.length = 0
    machine.delay = delay
    if (advance) vi.setSystemTime(Date.now() + advance)
    const since = performance.now()
    const to = (ms: number) => wait(ms - (performance.now() - since))
    const actions = [
      ...reports.map((ms) => ({ ms, external: true })),
      ...[2000, 4000, 6000, 8000, 10000].map((ms) => ({ ms, external: false })),
    ].sort((a, b) => a.ms - b.ms)
    for (const { ms, external } of actions) {
      await to(ms)
      if (external) {
        machine.targetW = 320
        status.notify(8, 64, 1)
      } else {
        void session.setTargetPower(110 + 5 * (ms / 2000))
        await flush()
      }
    }
    return { machine, status, approval, intent, session, to }
  }

  it.each([50, 300])(
    'keeps the original deadline across ramp acknowledgements (%i ms)',
    async (delay) => {
      const { machine, approval, intent, session, to } = await rampAgainst(
        [100, 2500, 4900, 7300, 9700],
        delay,
      )
      await to(10_099)
      expect(session.status.phase).toBe('active')
      await to(10_100)
      expect(session.status.reason).toBe('overridden')
      expect(await session.setTargetPower(140)).toEqual({ result: 'ended', reason: 'overridden' })
      await to(12_000)
      expect(session.status).toMatchObject({ phase: 'ended', handback: 'not-held', uncertainW: 320 })
      await expect(approval.start(intent(110))).rejects.toBeDefined()
      expect(machine.writes()).toEqual([115, 120, 125, 130, 135].map(target).concat([RESET]))
    },
  )

  it('checks a competing ramp just before writing even when timers are throttled', async () => {
    const { machine, session, to } = await rampAgainst([100, 2500, 4900, 7300, 9700])
    await to(10_090)
    machine.delay = 0
    const now = performance.now.bind(performance)
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 11)
    try {
      expect(await session.setTargetPower(140)).toEqual({ result: 'ended', reason: 'overridden' })
    } finally {
      clock.mockRestore()
    }
    await flush()
    expect(machine.writes().slice(-2)).toEqual([target(135), RESET])
  })

  it.each([[100, 2500, 4900], [9700]].map((reports) => ({ reports })))(
    'lets an uncontested ramp settle after $reports ms',
    async ({ reports }) => {
      const { machine, session, to } = await rampAgainst(reports)
      await to(12_100)
      machine.delay = 0
      expect(await session.setTargetPower(140)).toEqual({ result: 'confirmed', targetW: 140 })
      expect(await session.release()).toBe('reset')
      expect(machine.writes().slice(-3)).toEqual([target(25), FLAT, RESET])
    },
  )

  it.each([false, true])(
    'checks the %s series deadline after sleep with performance.now frozen',
    async (series) => {
      const { machine, status, session, to } = await rampAgainst(
        series ? [100, 2500, 4900, 7300, 9700] : [],
      )
      await to(10_090)
      machine.delay = 0
      if (!series) {
        machine.targetW = 320
        status.notify(8, 64, 1)
        await wait(2990)
      }
      const now = Date.now.bind(Date)
      const wall = vi.spyOn(Date, 'now').mockImplementation(() => now() + 10)
      try {
        expect(await session.setTargetPower(140)).toEqual({ result: 'ended', reason: 'overridden' })
        await flush()
        expect(session.status.uncertainW).toBe(320)
        expect(machine.writes().slice(-2)).toEqual([target(135), RESET])
      } finally {
        wall.mockRestore()
      }
    },
  )

  it.each([false, true])(
    'keeps the %s series deadline after a clock correction before the timer runs',
    async (series) => {
      const advance = 100
      const { machine, status, session, to } = await rampAgainst(
        series ? [100, 2500, 4900, 7300, 9700] : [],
        50,
        advance,
      )
      await to(10_099)
      if (!series) {
        machine.targetW = 320
        status.notify(8, 64, 1)
        await wait(2999)
      }
      vi.setSystemTime(Date.now() - advance)
      expect(session.status.phase).toBe('active')
      // The write resumes exactly on the steady-clock deadline, before timers.
      machine.delay = 0
      const now = performance.now.bind(performance)
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 1)
      try {
        expect(await session.setTargetPower(140)).toEqual({ result: 'ended', reason: 'overridden' })
        await flush()
        expect(session.status.uncertainW).toBe(320)
        expect(machine.writes().slice(-2)).toEqual([target(135), RESET])
      } finally {
        clock.mockRestore()
      }
    },
  )

  it.each([400, 2900])(
    'does not restart a conflicting report window when a preceding write answers at %i ms',
    async (delay) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 200).start(intent(110))
      machine.log.length = 0
      machine.replies.set(5, [null])
      const rise = session.setTargetPower(115)
      await wait(100)
      status.notify(8, 64, 1)
      await wait(delay - 100)
      machine.answer(5, 1)
      expect(await rise).toEqual({ result: 'confirmed', targetW: 115 })
      await wait(3099 - delay)
      expect(session.status.phase).toBe('active')
      await wait(1)
      await flush()
      expect(session.status).toMatchObject({ reason: 'overridden', uncertainW: 320 })
      expect(machine.writes()).toEqual([target(115), RESET])
    },
  )

  it.each([0, 1, 2].flatMap((ahead) => [110, 115, 380].map((reported) => ({ ahead, reported }))))(
    'checks the previous report deadline before $reported W at 2999 + $ahead ms replaces it',
    async ({ ahead, reported }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 200).start(intent(110))
      machine.log.length = 0
      status.notify(8, 64, 1)
      await wait(2999)
      vi.setSystemTime(Date.now() + ahead)
      status.notify(8, reported & 255, reported >> 8)
      await flush()
      if (ahead) {
        expect(session.status).toMatchObject({
          reason: 'overridden',
          uncertainW: Math.max(reported, 320),
        })
        expect(machine.writes()).toEqual([RESET])
      } else {
        expect(session.status.phase).toBe('active')
        await session.release()
      }
    },
  )

  it.each([0, 200].flatMap((offset) => [7100, 7150, 7300, 7301].map((echo) => ({ offset, echo }))))(
    'ends a settled series even without a second matching status (clock -$offset, own status at $echo)',
    async ({ offset, echo }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 200).start(intent(110))
      machine.log.length = 0
      const start = performance.now()
      const to = (ms: number) => wait(ms - (performance.now() - start))
      let watt = 110
      for (const report of [100, 2500, 4900, 6800]) {
        await to(report)
        status.notify(8, report === 2500 ? 79 : 64, 1)
        if (report < 6800) {
          await to(report + 150)
          expect(await session.setTargetPower((watt += 5))).toMatchObject({ result: 'confirmed' })
        }
      }
      await to(6900)
      vi.setSystemTime(Date.now() - offset)
      await to(echo)
      status.notify(8, 125, 0)
      await to(9900)
      vi.setSystemTime(Date.now() + offset)
      await to(10101)
      const settled = echo - offset <= 7100
      expect(session.status.phase).toBe(settled ? 'active' : 'ended')
      if (settled) await session.release()
      else expect(session.status).toMatchObject({ reason: 'overridden', uncertainW: 335 })
    },
  )

  it.each([1, 3, 4])(
    'counts the original conflict until the newer write actually succeeds (reply %i)',
    async (reply) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 200).start(intent(110))
      machine.log.length = 0
      status.notify(8, 64, 1)
      await wait(2900)
      machine.replies.set(5, [null])
      const hold = session.setTargetPower(120)
      await wait(500)
      expect(session.status.phase).toBe('active')
      machine.answer(5, reply)
      await hold
      await flush()
      if (reply === 1) {
        expect(session.status).toMatchObject({ phase: 'active', confirmedW: 120 })
        await session.release()
      } else {
        expect(session.status).toMatchObject({ reason: 'overridden', uncertainW: 320 })
        expect(machine.writes()).toEqual([target(120), RESET])
      }
    },
  )

  it.each([
    'previous',
    'two steps',
    'while releasing',
    'before',
    'later write',
    'new then old',
    'old then new',
    'clean',
  ])('keeps one higher echo across a downshift for a failed handback only (%s)', async (variant) => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const session = await grant(click(), 210).start(intent(180))
    if (variant === 'two steps') await session.setTargetPower(120)
    machine.replies.set(5, [null])
    if (variant === 'before') status.notify(8, 180, 0)
    const down = session.setTargetPower(90)
    await wait(120)
    const early = variant === 'while releasing' ? session.release() : undefined
    if (variant === 'new then old') status.notify(8, 90, 0)
    if (variant !== 'before') status.notify(8, 180, 0)
    if (variant === 'old then new') status.notify(8, 90, 0)
    machine.answer(5, 1)
    if (!early) await down
    if (variant === 'clean') {
      expect(session.status.uncertainW).toBeUndefined()
      expect(await session.release()).toBe('reset')
      expect(session.status.uncertainW).toBeUndefined()
      return
    }
    if (variant === 'later write') await session.setTargetPower(115)
    status.notify(0xff)
    await down
    expect(await (early ?? session.release())).toBe('not-held')
    expect(session.status.uncertainW).toBe(
      variant === 'before' ? 90 : variant === 'later write' ? 115 : 180,
    )
  })

  it.each([175, 180, 185, 186])(
    'checks %i W reported after the downshift write against the new goal from arrival',
    async (reported) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 210).start(intent(180))
      await wait(4000)
      machine.keepsTarget = true
      machine.log.length = 0
      machine.replies.set(5, [null])
      const down = session.setTargetPower(90)
      await wait(100)
      machine.targetW = reported
      status.notify(8, reported, 0)
      await wait(299)
      status.notify(8, reported, 0)
      await wait(1)
      machine.answer(5, 1)
      expect(await down).toEqual({ result: 'confirmed', targetW: 90 })
      await wait(2699)
      expect(session.status.phase).toBe('active')
      await wait(1)
      await flush()
      expect(session.status).toMatchObject({
        phase: 'ended',
        reason: 'overridden',
        uncertainW: reported,
      })
      expect(machine.writes()).toEqual([target(90), RESET])
    },
  )

  it.each(['permission', 'off', 'early off', 'coast'])(
    'remembers the previous goal reported between write and success on %s',
    async (exit) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const approval = grant(click(), 210)
      const session = await approval.start(intent(180))
      await wait(4000)
      machine.log.length = 0
      machine.keepsTarget = true
      machine.replies.set(5, [null])
      const down = session.setTargetPower(90)
      await wait(399)
      machine.targetW = 180
      status.notify(8, 180, 0)
      const early = exit === 'early off' ? session.release() : undefined
      await wait(1)
      machine.answer(5, 1)
      if (exit === 'permission') status.notify(0xff)
      if (exit === 'coast') approval.coast()
      const done = early ?? session.release()
      await down
      expect(await done).toBe('not-held')
      expect(session.status.uncertainW).toBe(180)
      if (exit === 'coast') await expect(approval.start(intent(55))).rejects.toBeDefined()
      expect(machine.writes()).toEqual(exit === 'permission' ? [target(90)] : [target(90), RESET])
    },
  )

  it.each(['echo', 'before', 'refused', 'resolved'])(
    'distinguishes an unexplained old load from a matching report (%s)',
    async (variant) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 210).start(intent(180))
      if (variant !== 'echo') await wait(4000)
      machine.log.length = 0
      machine.replies.set(5, [null])
      if (variant === 'before') status.notify(8, 180, 0)
      const down = session.setTargetPower(90)
      await wait(120)
      if (variant !== 'before') status.notify(8, 180, 0)
      if (variant === 'resolved') status.notify(8, 90, 0)
      machine.answer(5, variant === 'refused' ? 4 : 1)
      await down
      await wait(4000)
      expect(session.status).toMatchObject({
        phase: 'active',
        confirmedW: variant === 'refused' ? 180 : 90,
      })
      expect(await session.release()).toBe('reset')
      expect(machine.writes()).toEqual([target(90), target(25), FLAT, RESET])
    },
  )

  it('keeps a quiet period completed on dispatch even if the wall clock changes again', async () => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const session = await grant(click(), 210).start(intent(110))
    machine.log.length = 0
    status.notify(8, 64, 1)
    await wait(2000)
    await session.setTargetPower(115)
    await wait(100)
    status.notify(8, 79, 1)
    await wait(2000)
    await session.setTargetPower(120)
    await wait(100)
    status.notify(8, 64, 1)
    await wait(2900)
    vi.setSystemTime(Date.now() - 200)
    status.notify(8, 120, 0)
    await wait(2800)
    vi.setSystemTime(Date.now() + 200)
    machine.replies.set(5, [null])
    const up = session.setTargetPower(125)
    await flush()
    vi.setSystemTime(Date.now() - 200)
    await wait(200)
    machine.answer(5, 1)
    expect(await up).toEqual({ result: 'confirmed', targetW: 125 })
    expect(session.status.phase).toBe('active')
    expect(await session.release()).toBe('reset')
  })

  it('distinguishes a new status arriving in the turn of a successful reply', async () => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const session = await grant(click(), 200).start(intent(110))
    machine.log.length = 0
    status.notify(8, 64, 1)
    await wait(2800)
    machine.replies.set(5, [null])
    const change = session.setTargetPower(120)
    await wait(100)
    machine.answer(5, 1)
    status.notify(8, 79, 1)
    expect(await change).toEqual({ result: 'confirmed', targetW: 120 })
    await wait(2999)
    expect(session.status.phase).toBe('active')
    await wait(1)
    await flush()
    expect(session.status).toMatchObject({ reason: 'overridden', uncertainW: 335 })
    expect(machine.writes()).toEqual([target(120), RESET])
  })

  it.each([1, 3, 4])(
    'counts a new mismatch after the write from the packet, unless the write is rejected (reply %i)',
    async (reply) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 200).start(intent(110))
      machine.log.length = 0
      status.notify(8, 64, 1)
      await wait(2800)
      machine.replies.set(5, [null])
      const change = session.setTargetPower(120)
      await wait(50)
      status.notify(8, 79, 1)
      await wait(50)
      machine.answer(5, reply)
      await change
      await wait(100)
      if (reply === 1) {
        expect(session.status.phase).toBe('active')
        await wait(2849)
        expect(session.status.phase).toBe('active')
        await wait(1)
      }
      await flush()
      expect(session.status).toMatchObject({ reason: 'overridden', uncertainW: 335 })
      expect(machine.writes()).toEqual([target(120), RESET])
    },
  )

  it('counts sleep from the conflicting report even after an earlier wall-clock setback', async () => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const session = await grant(click(), 200).start(intent(110))
    machine.log.length = 0
    vi.setSystemTime(Date.now() - 200)
    status.notify(8, 64, 1)
    await wait(2900)
    vi.setSystemTime(Date.now() + 100)
    expect(await session.setTargetPower(120)).toEqual({ result: 'ended', reason: 'overridden' })
    await flush()
    expect(machine.writes()).toEqual([RESET])
  })

  it('checks a single unresolved report at the write even if the timer is late', async () => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const session = await grant(click(), 200).start(intent(110))
    machine.log.length = 0
    status.notify(8, 64, 1)
    await wait(2999)
    const now = performance.now.bind(performance)
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 1)
    try {
      expect(await session.setTargetPower(120)).toEqual({ result: 'ended', reason: 'overridden' })
    } finally {
      clock.mockRestore()
    }
    await flush()
    expect(machine.writes()).toEqual([RESET])
  })

  it('counts a repeated target arriving at the deadline during a long write', async () => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const session = await grant(click(), 200).start(intent(110))
    machine.log.length = 0
    status.notify(8, 64, 1)
    await wait(2900)
    machine.replies.set(5, [null])
    const up = session.setTargetPower(120)
    await wait(7100)
    status.notify(8, 64, 1)
    expect(session.status.reason).toBe('overridden')
    machine.answer(5, 1)
    expect(await up).toEqual({ result: 'ended', reason: 'overridden' })
    await flush()
    expect(machine.writes()).toEqual([target(120), RESET])
    expect(session.status.uncertainW).toBe(320)
  })

  it('does not rearm on a coast at the deadline before the timer callback', async () => {
    const { machine, approval, session, intent, to } = await rampAgainst([100, 2500, 4900, 7300, 9700])
    await to(10_090)
    machine.delay = 0
    const now = performance.now.bind(performance)
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now() + 11)
    try {
      approval.coast()
      expect(await session.release()).toBe('not-held')
    } finally {
      clock.mockRestore()
    }
    expect(session.status.uncertainW).toBe(320)
    await expect(approval.start(intent(110))).rejects.toBeDefined()
    expect(machine.writes().slice(-2)).toEqual([target(135), RESET])
  })

  it.each([
    { step: 5, reported: 30 },
    { step: 1, reported: 26 },
    { step: 1, reported: 30 },
    { step: 5, reported: 180 }, // The old target again, outside its echo window.
  ])(
    'does not rearm after $reported W and a matching minimum at step $step',
    async ({ step, reported }) => {
      const { machine, status, grant, intent } = await ready(step, 25)
      const approval = grant(click(), 200)
      const session = await approval.start(intent(180))
      await wait(16_000)
      expect(approval.coast()).toBe(true)
      machine.log.length = 0
      machine.replies.set(5, [null])
      const returned = session.release()
      await flush()
      expect(machine.writes()).toEqual([target(25)])
      status.notify(0x08, reported, 0)
      status.notify(0x08, 25, 0)
      machine.answer(5, 1)
      expect(await returned).toBe('not-held')
      expect(machine.writes()).toEqual([target(25), RESET])
      // The minimum and the answer resolve the old load, not the intervention.
      expect(session.status.uncertainW).toBeUndefined()
      machine.log.length = 0
      await expect(approval.start(intent(110))).rejects.toBeDefined()
      expect(machine.writes()).toEqual([])
    },
  )

  it.each(['before', 'after', 'at-indication'])(
    'tries the minimum on a single reported rise when the write is rejected and X comes %s',
    async (timing) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click()).start(intent(25))
      await wait(12_000)
      machine.keepsTarget = true
      machine.log.length = 0
      machine.replies.set(5, [null])
      const change = session.setTargetPower(30)
      await flush()
      const early = timing === 'before' ? session.release() : undefined
      machine.targetW = 30
      status.notify(0x08, 30, 0)
      const mid = timing === 'after' ? session.release() : undefined
      machine.answer(5, 4)
      const handback = early ?? mid ?? session.release()
      await change
      expect(await handback).toBe('reset')
      expect(machine.writes()).toEqual([target(30), target(25), FLAT, RESET])
      expect(session.status.uncertainW).toBeUndefined()
      expect(machine.targetW).toBeUndefined()
    },
  )

  it.each([
    { order: 'before', answer: 1, lowered: true },
    { order: 'before', answer: 4, lowered: false },
    { order: 'during', answer: 1, lowered: false },
    { order: 'before release', answer: 1, lowered: true },
    { order: 'before release', answer: 4, lowered: false },
  ])(
    'dates a nearby report against the actual write ($order, answer $answer)',
    async ({ order, answer, lowered }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const approval = grant(click(), 200)
      const session = await approval.start(intent(180))
      await wait(12_000)
      machine.log.length = 0
      machine.replies.set(5, [null])
      if (order !== 'during') status.notify(0x08, 185, 0)
      const command = session.setTargetPower(120)
      await flush()
      expect(machine.writes()).toEqual([target(120)])
      if (order === 'during') status.notify(0x08, 185, 0)
      const early = order === 'before release' ? session.release() : undefined
      machine.answer(5, answer)
      await command
      expect(await (early ?? session.release())).toBe(lowered ? 'reset' : 'not-held')
      expect(machine.writes()).toEqual(
        lowered ? [target(120), target(25), FLAT, RESET] : [target(120), RESET],
      )
      expect(session.status.uncertainW).toBe(lowered ? undefined : 185)
    },
  )

  it.each([
    { answer: 3, echoes: 1, minimum: 4 },
    { answer: 4, echoes: 2, minimum: 4 },
    { answer: 4, echoes: 1, minimum: 1 },
    { answer: 5, echoes: 1, minimum: 4 },
    { answer: 4, echoes: 0, minimum: 4 },
  ])(
    'accounts for a reported rise even if the answer refuses it ($answer, $echoes reports, minimum $minimum)',
    async ({ answer, echoes, minimum }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click()).start(intent(25))
      await wait(12_000)
      machine.log.length = 0
      machine.replies.set(5, [null, minimum])
      const command = session.setTargetPower(30)
      await flush()
      for (let i = 0; i < echoes; ++i) status.notify(0x08, 30, 0)
      machine.answer(5, answer)
      await command
      const uncertain = echoes > 0 && minimum !== 1
      expect(await session.release()).toBe(uncertain ? 'not-held' : 'reset')
      expect(session.status.uncertainW).toBe(uncertain ? 30 : undefined)
      if (answer === 5) expect(machine.writes()).toEqual([target(30)])
      else if (!echoes) expect(machine.writes()).not.toContainEqual(target(25))
      else if (minimum === 1) expect(machine.writes()).toContainEqual(target(25))
    },
  )

  it.each([175, 179, 185, 190])(
    'checks a neighbouring %i W report just before the return, even after a 5 W step',
    async (watts) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const approval = grant(click(), 200)
      const session = await approval.start(intent(175))
      expect(await session.setTargetPower(180)).toMatchObject({ result: 'confirmed' })
      await wait(12_000)
      machine.log.length = 0
      status.notify(0x08, watts, 0)
      await wait(1)
      expect(session.status.phase).toBe('active')
      expect(approval.coast()).toBe(true)
      expect(await session.release()).toBe('not-held')
      expect(machine.writes()).toEqual([RESET])
      expect(session.status.uncertainW).toBe(Math.max(180, watts))
      await expect(approval.start(intent(110))).rejects.toBeDefined()
      expect(machine.writes()).toEqual([RESET])
    },
  )

  it.each([
    { when: 'before', reply: 1, fresh: false },
    { when: 'synchronous', reply: 1, fresh: false },
    { when: 'after', reply: 1, fresh: false },
    { when: 'before', reply: 4, fresh: false },
    { when: 'synchronous', reply: 4, fresh: false },
    { when: 'before', reply: 1, fresh: true },
  ])(
    'resolves a reported goal at the actual write when released $when its reply ($reply, new conflict $fresh)',
    async ({ when, reply, fresh }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 300).start(intent(180))
      await wait(12_000)
      machine.log.length = 0
      status.notify(8, 24, 1) // 280 W from outside. Strom has not sent it yet.
      await wait(120)
      machine.replies.set(5, [null])
      const change = session.setTargetPower(280)
      await flush()
      expect(machine.writes()).toEqual([target(280)])
      await wait(70)
      if (fresh) status.notify(8, 64, 1)
      let end = when === 'before' ? session.release() : undefined
      await wait(100)
      machine.answer(5, reply)
      if (when === 'synchronous') end = session.release()
      await change
      const replaced = reply === 1 && !fresh
      expect(await (end ?? session.release())).toBe(replaced ? 'reset' : 'not-held')
      expect(machine.writes()).toEqual(
        replaced ? [target(280), target(25), FLAT, RESET] : [target(280), RESET],
      )
      expect(session.status.uncertainW).toBe(replaced ? undefined : fresh ? 320 : 280)
    },
  )

  it.each([
    { reports: [185], ok: true },
    { reports: [185, 180], ok: true },
    { reports: [180, 185], ok: true },
    { reports: [280], ok: true },
    { reports: [185, 185], ok: false },
  ])(
    'reserves the next pedal start across an old echo only after a clean return ($reports)',
    async ({ reports, ok }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const ticket = grant(click(), 300)
      const session = await ticket.start(intent(60))
      await session.setTargetPower(Math.max(...reports))
      await session.setTargetPower(180)
      machine.log.length = 0
      for (const w of reports) {
        await wait(35)
        status.notify(8, w & 255, w >> 8)
      }
      const waiting = ticket.coast()
      expect(await session.release()).toBe(ok ? 'reset' : 'not-held')
      expect(machine.writes()).toEqual(ok ? [target(25), FLAT, RESET] : [RESET])
      if (ok) {
        expect(waiting).toBe(true)
        const next = await ticket.start(intent(110))
        expect(next.status.confirmedW).toBe(110)
        await next.release()
      } else {
        expect(session.status.uncertainW).toBe(185)
        await expect(ticket.start(intent(110))).rejects.toBeDefined()
        expect(machine.writes()).toEqual([RESET])
      }
    },
  )

  it.each([
    { reply: 3, lag: 150, other: false },
    { reply: 4, lag: 150, other: false },
    { reply: 4, lag: 2_900, other: false },
    { reply: 4, lag: 150, other: true },
  ])(
    'expires only current conflicts after a refused command (code $reply, $lag ms, new report $other)',
    async ({ reply, lag, other }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 300).start(intent(100))
      await wait(4100)
      machine.replies.set(5, [null])
      const up = session.setTargetPower(280)
      await flush()
      status.notify(8, 24, 1)
      machine.answer(5, reply)
      expect(await up).toMatchObject({ result: 'rejected' })
      await wait(lag)
      machine.log.length = 0
      machine.replies.set(5, [null])
      const following = session.setTargetPower(120)
      await flush()
      // A second report of exactly the same number is fresh evidence.
      if (other) status.notify(8, 24, 1)
      await wait(170)
      machine.answer(5, 1)
      expect(await following).toEqual({ result: 'confirmed', targetW: 120 })
      await wait(12_000)
      if (other) {
        expect(session.status).toMatchObject({ phase: 'ended', reason: 'overridden', uncertainW: 280 })
        expect(machine.writes()).toEqual([target(120), RESET])
      } else {
        expect(session.status).toMatchObject({ phase: 'active', confirmedW: 120 })
        expect(await session.release()).toBe('reset')
        expect(machine.writes()).toEqual([target(120), target(25), FLAT, RESET])
      }
    },
  )

  it.each([
    { foreign: 320, echo: 'fresh', last: 320 },
    { foreign: 320, echo: 'used', last: 320 },
    { foreign: 175, echo: 'fresh', last: 180 },
    { foreign: 25, echo: 'fresh', last: 180 },
  ])(
    'does not rearm on a $echo 120 W echo after $foreign W from outside',
    async ({ foreign, echo, last }) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const approval = grant(click(), 200)
      const session = await approval.start(intent(60))
      await wait(12_000)
      await session.setTargetPower(120)
      if (echo === 'used') status.notify(8, 120, 0)
      await session.setTargetPower(180)
      machine.log.length = 0
      await wait(50)
      status.notify(8, foreign & 255, foreign >> 8)
      await wait(50)
      status.notify(8, 120, 0)
      expect(session.status.deviceW).toBe(120)
      approval.coast()
      expect(await session.release()).toBe('not-held')
      expect(session.status.uncertainW).toBe(last)
      expect(machine.writes()).toEqual([RESET])
      await expect(approval.start(intent(110))).rejects.toBeDefined()
      expect(machine.writes()).toEqual([RESET])
    },
  )

  it.each(['before', 'after'])(
    'can lower after an old single echo two steps back %s release',
    async (when) => {
      const { machine, status, grant, point, intent } = await ready(5, 25)
      const session = await grant(click(), 300).start(intent(60))
      await session.setTargetPower(120)
      let free!: () => void
      point.writeValueWithResponse.mockImplementationOnce(
        () => new Promise((resolve) => (free = resolve)),
      )
      const change = session.setTargetPower(280)
      await flush()
      point.notify(0x80, 5, 1)
      expect(await change).toMatchObject({ result: 'confirmed' })
      machine.log.length = 0
      const early = when === 'after' ? session.release() : undefined
      await wait(400)
      status.notify(8, 60, 0)
      const end = early ?? session.release()
      free()
      expect(await end).toBe('reset')
      expect(machine.writes()).toEqual([target(25), FLAT, RESET])
    },
  )

  it.each([3, 4, 5])(
    'remembers a reported 280 W after a pending 300 W fails with code %i',
    async (code) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click(), 300).start(intent(100))
      await session.setTargetPower(280)
      await session.setTargetPower(60)
      machine.log.length = 0
      machine.replies.set(5, [null, 4])
      const change = session.setTargetPower(300)
      await flush()
      const end = session.release()
      status.notify(8, 24, 1)
      machine.answer(5, code)
      await change
      expect(await end).toBe('not-held')
      expect(session.status.uncertainW).toBe(280)
      expect(machine.writes()).toEqual(
        code === 5 ? [target(300)] : [target(300), target(25), FLAT, RESET],
      )
    },
  )

  it.each(['twice', 'expired', 'just refused'])(
    'does not claim the pending value as an echo when reported %s',
    async (kind) => {
      const { machine, status, grant, intent } = await ready(5, 25)
      const session = await grant(click()).start(intent(25))
      await wait(12_000)
      machine.log.length = 0
      machine.replies.set(5, [null])
      const change = session.setTargetPower(30)
      await flush()
      if (kind === 'twice') status.notify(8, 30, 0)
      if (kind === 'expired') await wait(3_000)
      if (kind === 'just refused') machine.answer(5, 4)
      status.notify(8, 30, 0)
      if (kind !== 'just refused') machine.answer(5, 4)
      await change
      expect(await session.release()).toBe('not-held')
      expect(session.status.uncertainW).toBe(30)
      expect(machine.writes()).toEqual([target(30), RESET])
    },
  )

  it('accepts a matching report after a neighbouring value has settled while riding', async () => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const approval = grant(click(), 200)
    const session = await approval.start(intent(180))
    status.notify(0x08, 175, 0)
    status.notify(0x08, 180, 0)
    await wait(5_000)
    machine.log.length = 0
    expect(approval.coast()).toBe(true)
    expect(await session.release()).toBe('reset')
    expect(machine.writes()).toEqual([target(25), FLAT, RESET])
    machine.log.length = 0
    await approval.start(intent(110))
    expect(machine.writes()).toEqual(turnedOn(110))
  })

  it.each([170, 175, 179, 180, 185])(
    'checks %i W while the write of 180 W still occupies GATT',
    async (watts) => {
      const { machine, status, point, grant, intent } = await ready(5, 25)
      const approval = grant(click(), 200)
      const session = await approval.start(intent(60))
      await wait(12_000)
      const write = point.writeValueWithResponse.getMockImplementation()!
      let free!: () => void
      const blocked = new Promise<void>((resolve) => (free = resolve))
      point.writeValueWithResponse.mockImplementationOnce(async (bytes) => {
        await write(bytes)
        await blocked
      })
      expect(await session.setTargetPower(180)).toMatchObject({ result: 'confirmed' })
      machine.log.length = 0
      await wait(800)
      expect(approval.coast()).toBe(true)
      const returned = session.release()
      await wait(100)
      expect(machine.log).toEqual([])
      status.notify(0x08, watts, 0)
      free()
      const own = watts === 180
      expect(await returned).toBe(own ? 'reset' : 'not-held')
      expect(machine.writes()).toEqual(own ? [target(25), FLAT, RESET] : [RESET])
      expect(session.status.uncertainW).toBe(own ? undefined : Math.max(180, watts))
      machine.log.length = 0
      if (own) await approval.start(intent(110))
      else await expect(approval.start(intent(110))).rejects.toBeDefined()
      expect(machine.writes()).toEqual(own ? turnedOn(110) : [])
    },
  )

  it('only a new, explicit click can approve the workout, and it writes nothing', async () => {
    const stale = click()
    const { machine, control, grant, lifetime, userActivation, intent } = await ready()
    for (const ev of [stale, new Event('click'), click({ type: 'keydown' })])
      expect(() => grant(ev)).toThrow(expect.objectContaining({ code: 'needs-gesture' }))
    for (const n of [0, -5, Infinity, NaN, 401, 61.2])
      expect(() => grant(click(), n)).toThrow(expect.objectContaining({ code: 'invalid-target' }))
    userActivation.isActive = false
    expect(() => grant(click())).toThrow(expect.objectContaining({ code: 'needs-gesture' }))
    userActivation.isActive = true
    const event = click()
    const approval = grant(event)
    expect(() => grant(event)).toThrow(expect.objectContaining({ code: 'needs-gesture' }))
    await expect(control.activate({ ...intent(), event })).rejects.toMatchObject({
      code: 'needs-gesture',
    })
    lifetime.abort()
    await expect(approval.start(intent())).rejects.toMatchObject({ code: 'aborted' })
    expect(machine.writes()).toEqual([])
  })
  it('limits even rounded targets and never starts twice on the same permission', async () => {
    const { grant, machine, intent, userActivation } = await ready(5)
    let approval = grant(click(), 103)
    await expect(approval.start(intent(103))).rejects.toMatchObject({ code: 'invalid-target' })
    expect(machine.writes()).toEqual([])
    approval = grant(click(), 103)
    userActivation.isActive = false
    await wait(12_000)
    const session = await approval.start(intent(70))
    expect(machine.targetW).toBe(70)
    for (const w of [103, 105, 999])
      await expect(session.setTargetPower(w)).resolves.toMatchObject({ result: 'rejected' })
    await session.setTargetPower(100)
    expect(machine.targetW).toBe(100)
    await session.release()
    await expect(approval.start(intent())).rejects.toMatchObject({ code: 'aborted' })
  })
  it('invalidates an old plan, hides the grant on disconnect, and expires while waiting for pedals', async () => {
    const { grant, intent, link, machine } = await ready()
    const first = grant(click())
    const next = grant(click())
    await expect(first.start(intent())).rejects.toMatchObject({ code: 'aborted' })
    await wait(121_000)
    await expect(next.start(intent())).rejects.toMatchObject({ code: 'expired' })
    const lost = grant(click())
    await link.disconnect()
    await expect(lost.start(intent())).rejects.toMatchObject({ code: 'disconnected' })
    expect(machine.writes()).toEqual([])
  })
  it.each([100, 300, 500, 700, 900])(
    'keeps only the original coast after an interrupted restart at %i ms',
    async (delay) => {
      const { machine, grant, intent } = await ready()
      const approval = grant(click())
      const session = await approval.start(intent())
      expect(approval.coast()).toBe(true)
      expect(await session.release()).toBe('reset')
      const controller = new AbortController()
      machine.delay = 200
      const interrupted = expect(
        approval.start({ signal: controller.signal, targetW: 55 }),
      ).rejects.toMatchObject({ code: 'aborted', handback: 'reset' })
      await wait(delay)
      controller.abort(interruptedStroke)
      await wait(1600)
      await interrupted
      expect(machine.permitted).toBe(false)
      expect(machine.targetW).toBeUndefined()
      expect(approval.coast()).toBe(false)
      machine.delay = 0
      const next = await approval.start(intent(45))
      expect(machine.targetW).toBe(45)
      await next.release()
    },
  )
  it.each([
    ['safety key', [0x03]],
    ['pause', [0x02, 0x01]],
    ['permission loss', [0xff]],
    ['manual reset', [0x01]],
    ['110 W', [0x08, 110, 0]],
    ['a new minimum', [0x08, 25, 0]],
    ['a new zero', [0x08, 0, 0]],
    ['resistance', [0x07, 40, 0]],
    ['slope', [0x12, 0, 0, 244, 1, 0, 0]],
  ] as const)('hears %s while returning an interrupted restart before the grant', async (_, message) => {
    const { machine, status, grant, intent } = await ready(5, 25)
    const approval = grant(click())
    const session = await approval.start(intent())
    expect(approval.coast()).toBe(true)
    expect(await session.release()).toBe('reset')
    // A new stop well after the 3 s window for the echo of our own Reset.
    await wait(4000)
    const controller = new AbortController()
    machine.delay = 300
    const interrupted = expect(
      approval.start({ signal: controller.signal, targetW: 55 }),
    ).rejects.toMatchObject({
      code: 'aborted',
      handback: 'not-held',
      ...(message[0] === 8 && { uncertainW: message[1] > 25 ? message[1] : undefined }),
    })
    await wait(50)
    controller.abort(interruptedStroke)
    await wait(40)
    status.notify(...message)
    await wait(1700)
    await interrupted
    const before = machine.writes()
    await expect(approval.start(intent())).rejects.toBeInstanceOf(PowerControlError)
    expect(machine.writes()).toEqual(before)
  })
  it('keeps a returning load reported during the first request of a restart', async () => {
    const { machine, status, grant, intent } = await ready()
    const approval = grant(click())
    const session = await approval.start(intent(110))
    expect(approval.coast()).toBe(true)
    expect(await session.release()).toBe('reset')
    await wait(4100)
    const before = machine.writes().length
    machine.delay = 300
    const restart = expect(approval.start(intent(55))).rejects.toMatchObject({
      handback: 'not-held',
      uncertainW: 110,
    })
    await wait(75)
    status.notify(0x08, 110, 0)
    await wait(900)
    await restart
    expect(machine.writes().slice(before)).toEqual([[0], [1]])
    await expect(approval.start(intent(55))).rejects.toBeInstanceOf(PowerControlError)
    expect(machine.writes().length).toBe(before + 2)
  })
  it.each([350, 1250])(
    'retains a load reported at %i ms when X preempts the first Start',
    async (delay) => {
      const { machine, status, grant } = await ready()
      const controller = new AbortController()
      const residual = vi.fn()
      machine.delay = 300
      const result = grant(click())
        .start({ signal: controller.signal, targetW: 55, onResidual: residual })
        .catch((error: PowerControlError) => error)
      setTimeout(() => controller.abort(), 450)
      await wait(delay)
      status.notify(0x08, 110, 0)
      await wait(1800)
      const error = await result
      expect(error).toBeInstanceOf(PowerControlError)
      if (delay < 600) expect(error).toMatchObject({ uncertainW: 110 })
      else expect(residual).toHaveBeenCalledWith(110)
      expect(machine.log.some(([op]) => op === 5 || op === 7)).toBe(false)
    },
  )
  it.each([
    {
      order: '110 then 0',
      reports: [
        [110, 0],
        [0, 0],
      ],
      residual: undefined,
    },
    {
      order: '0 then 110',
      reports: [
        [0, 0],
        [110, 0],
      ],
      residual: 110,
    },
    { order: '110 then a truncated zero', reports: [[110, 0], [0]], residual: 110 },
    {
      order: '110 then 0 then 125',
      reports: [
        [110, 0],
        [0, 0],
        [125, 0],
      ],
      residual: 125,
    },
  ])(
    'uses the last complete report during Reset ($order) on a second stop',
    async ({ reports, residual }) => {
      const { machine, status, grant, intent } = await ready()
      const approval = grant(click())
      const session = await approval.start(intent(110))
      expect(approval.coast()).toBe(true)
      expect(await session.release()).toBe('reset')
      await wait(4100)
      const controller = new AbortController()
      machine.delay = 300
      const interrupted = expect(
        approval.start({ signal: controller.signal, targetW: 55 }),
      ).rejects.toMatchObject({
        code: 'aborted',
        handback: residual === undefined ? 'reset' : 'not-held',
        uncertainW: residual,
      })
      await wait(350)
      for (const watts of reports) {
        status.notify(0x08, ...watts)
        await wait(50)
      }
      controller.abort(interruptedStroke)
      await wait(2000)
      await interrupted
      machine.delay = 0
      if (residual !== undefined) {
        const sent = machine.writes()
        await expect(approval.start(intent(55))).rejects.toBeInstanceOf(PowerControlError)
        expect(machine.writes()).toEqual(sent)
        return
      }
      const again = await approval.start(intent(55))
      expect(again.status.confirmedW).toBe(55)
      await again.release()
    },
  )
  it.each(['late', 'canceled', 'first', 'manual', 'revoked'])(
    'never extends a coast after a %s start',
    async (why) => {
      const { machine, lifetime, status, grant, intent } = await ready()
      const approval = grant(click())
      if (why !== 'first') {
        const session = await approval.start(intent())
        expect(approval.coast()).toBe(true)
        await session.release()
      }
      if (why === 'late') await wait(89_500)
      machine.delay = 200
      const controller = new AbortController()
      const interrupted = expect(
        approval.start({ signal: controller.signal, targetW: 55 }),
      ).rejects.toMatchObject({ code: 'aborted' })
      await wait(700)
      controller.abort(why === 'manual' ? undefined : interruptedStroke)
      if (why === 'canceled') lifetime.abort()
      await wait(1600)
      await interrupted
      if (why === 'revoked') status.notify(0x02, 0x01)
      const count = machine.writes().length
      await expect(approval.start(intent())).rejects.toBeInstanceOf(PowerControlError)
      expect(machine.writes()).toHaveLength(count)
    },
  )
  it('allows a short coast after confirmation and reset, then tears down on cancellation', async () => {
    const { machine, grant, lifetime, intent } = await ready()
    const approval = grant(click())
    const first = await approval.start(intent(90))
    expect(approval.coast()).toBe(true)
    expect(approval.coast()).toBe(false)
    expect(await first.release()).toBe('reset')
    await wait(15_000)
    const second = await approval.start(intent(55))
    expect(machine.targetW).toBe(55)
    lifetime.abort()
    await second.release()
    expect(second.status.phase).toBe('ended')
    expect(approval.coast()).toBe(false)
    await expect(approval.start(intent())).rejects.toMatchObject({ code: 'aborted' })
  })
  it('refuses a second interval after the device changed the target or reset itself', async () => {
    const { status, grant, intent } = await ready()
    const approval = grant(click())
    const session = await approval.start(intent())
    expect(approval.coast()).toBe(true)
    status.notify(0x01)
    await session.release()
    await expect(approval.start(intent())).rejects.toMatchObject({ code: 'needs-reconnect' })
  })
  it('rejects a stale click and a hidden page both before and after consent', async () => {
    const { grant, intent, machine } = await ready()
    const event = click()
    await wait(8_050)
    expect(() => grant(event)).toThrow(expect.objectContaining({ code: 'expired' }))
    const approval = grant(click())
    vi.stubGlobal('document', { hidden: true })
    expect(() => grant(click())).toThrow(expect.objectContaining({ code: 'needs-gesture' }))
    await expect(approval.start(intent())).rejects.toMatchObject({ code: 'aborted' })
    expect(machine.writes()).toEqual([])
  })
  it('does not rearm with a pending response or after a long break', async () => {
    const { machine, grant, intent } = await ready()
    const approval = grant(click())
    const first = await approval.start(intent())
    machine.delay = 30
    const pending = first.setTargetPower(95)
    expect(approval.coast()).toBe(false)
    await wait(100)
    await pending
    expect(approval.coast()).toBe(true)
    const releasing = first.release()
    await wait(600)
    await releasing
    await wait(121_000)
    await expect(approval.start(intent())).rejects.toMatchObject({ code: 'expired' })
  })
})

describe('supported power range', () => {
  it('reads signed little-endian watts and keeps the limits on the step grid', () => {
    expect(parsePowerRange(bytes(0, 0, 0x58, 2, 1, 0))).toEqual({ minW: 0, maxW: 600, stepW: 1 })
    expect(parsePowerRange(bytes(25, 0, 0xf4, 1, 10, 0))).toEqual({ minW: 25, maxW: 495, stepW: 10 })
    expect(parsePowerRange(bytes(0xfc, 0xff, 100, 0, 10, 0))).toEqual({ minW: 6, maxW: 96, stepW: 10 })
    expect(parsePowerRange(bytes(0, 0, 200, 0, 0, 0))).toEqual({ minW: 0, maxW: 200, stepW: 1 })
    for (const broken of [[], [0, 0, 1, 0], [0, 0, 0, 0, 1, 0], [200, 0, 100, 0, 1, 0]])
      expect(parsePowerRange(bytes(...broken))).toBeUndefined()
  })
  it('fits targets and refuses nonsense', () => {
    const range = { minW: 25, maxW: 495, stepW: 10 }
    const fit = (watts: number) => fitTargetPower(range, watts)
    expect([0, 29, 31, 200, 494, 495].map(fit)).toEqual([25, 25, 35, 205, 495, 495])
    for (const watts of [-1, 496, 1e9, NaN, Infinity]) expect(fit(watts)).toBeUndefined()
  })
})

describe('reading only', () => {
  it('neither writes nor subscribes on connect, inspect, telemetry or reconnect', async () => {
    const { machine, point, status, bike, drop } = trainer()
    const data = vi.fn()
    const first = await connectTrainer(data, vi.fn())
    const range = { minW: 0, maxW: 600, stepW: 1 }
    expect(await first.powerControl!.inspect()).toEqual({ supported: true, range })
    bike.notify(0x41, 0, 200, 0)
    await vi.advanceTimersByTimeAsync(60_000)
    drop()
    const second = await first.reconnect!(data, vi.fn())
    await second.powerControl!.inspect()
    await second.disconnect()
    expect(data).toHaveBeenCalledOnce()
    expect(machine.log).toEqual([])
    expect(status.startNotifications).not.toHaveBeenCalled()
    expect(point.startNotifications).not.toHaveBeenCalled()
    expect(await first.powerControl!.inspect()).toEqual({ supported: false, reason: 'disconnected' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    { reason: 'not-declared', options: { features: 0x2000 } },
    { reason: 'no-control-point', options: { without: [0x2ad9] } },
    { reason: 'no-status', options: { without: [0x2ada] } },
    { reason: 'no-power-range', options: { without: [0x2ad8] } },
    { reason: 'no-power-range', options: { range: [0, 0, 0, 0, 1, 0] } },
    { reason: 'no-answer', options: { without: [0x2acc] } },
  ])('stays read-only: $reason', async ({ reason, options }) => {
    const { machine, bike, point } = trainer(options)
    const data = vi.fn()
    const connection = await connectTrainer(data, vi.fn())
    const control = connection.powerControl!
    expect(await control.inspect()).toEqual({ supported: false, reason })
    await expect(control.activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      name: 'PowerControlError',
      code: 'unsupported',
      readOnly: reason,
      handback: 'not-needed',
    })
    expect(machine.log).toEqual([])
    expect(point.startNotifications).not.toHaveBeenCalled()
    bike.notify(0x41, 0, 90, 0)
    expect(data).toHaveBeenCalledWith({ powerW: 90 })
    await connection.disconnect()
  })

  it('refuses a control point that cannot indicate', async () => {
    const { point } = trainer()
    point.properties = { write: true, notify: true }
    const { powerControl, disconnect } = await connectTrainer(vi.fn(), vi.fn())
    expect(await powerControl!.inspect()).toEqual({ supported: false, reason: 'no-control-point' })
    await disconnect()
  })

  it('does not keep a transient lookup failure', async () => {
    const { limits } = trainer()
    limits.readValue.mockRejectedValueOnce(new DOMException('GATT busy', 'NetworkError'))
    const { powerControl, disconnect } = await connectTrainer(vi.fn(), vi.fn())
    expect(await powerControl!.inspect()).toEqual({ supported: false, reason: 'no-answer' })
    expect(await powerControl!.inspect()).toMatchObject({ supported: true })
    await disconnect()
  })
})

describe('activation', () => {
  it('needs a fresh gesture, a usable target and a free slot', async () => {
    const { machine, userActivation } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const { activate } = connection.powerControl!
    userActivation.isActive = false
    await expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({ code: 'needs-gesture' })
    userActivation.isActive = true
    await expect(activate({ ...press(), targetW: NaN })).rejects.toMatchObject({
      code: 'invalid-target',
    })
    await expect(
      activate({ ...press(), targetW: 100, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({
      code: 'aborted',
    })
    expect(machine.log).toEqual([])
    const first = activate({ ...press(), targetW: 100 })
    await expect(activate({ ...press(), targetW: 300 })).rejects.toMatchObject({ code: 'busy' })
    await first
    await expect(activate({ ...press(), targetW: 300 })).rejects.toMatchObject({ code: 'busy' })
    expect(machine.writes()).toEqual(turnedOn(100))
    await connection.disconnect()
  })

  it('enables status and indications first, then requests, starts and sets the fitted target', async () => {
    const { machine, point, status } = trainer({ range: [50, 0, 0x58, 2, 5, 0] })
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const session = await connection.powerControl!.activate({ ...press(), targetW: 258 })
    expect(machine.writes()).toEqual(turnedOn(260))
    expect(machine.targetW).toBe(260)
    expect(session.status).toMatchObject({ phase: 'active', confirmedW: 260 })
    const order = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder[0]
    expect(order(status.startNotifications)).toBeLessThan(order(point.startNotifications))
    expect(order(point.startNotifications)).toBeLessThan(order(point.writeValueWithResponse))
    await connection.disconnect()
  })

  it.each([4, 2])('treats answer %i to Start as already running', async (code) => {
    const { machine } = trainer()
    machine.replies.set(7, [code])
    const connection = await connectTrainer(vi.fn(), vi.fn())
    await connection.powerControl!.activate({ ...press(), targetW: 120 })
    expect(machine.targetW).toBe(120)
    await connection.disconnect()
  })

  it.each([
    { name: 'a refused permission', op: 0, code: 5, error: 'denied', handback: 'not-held', after: [] },
    { name: 'a failed start', op: 7, code: 3, error: 'failed', handback: 'reset', after: [FLAT, RESET] },
    {
      name: 'a refused target',
      op: 5,
      code: 4,
      error: 'failed',
      handback: 'reset',
      after: [FLAT, RESET],
    },
    {
      name: 'a lost permission',
      op: 5,
      code: 5,
      error: 'permission-lost',
      handback: 'not-held',
      after: [],
    },
  ])('cleans up after $name', async ({ op, code, error, handback, after }) => {
    const { machine } = trainer()
    machine.replies.set(op, [code])
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const { activate } = connection.powerControl!
    const onChange = vi.fn()
    await expect(activate({ ...press(), targetW: 120, onChange })).rejects.toMatchObject({
      code: error,
      handback,
    })
    const sent = machine.writes()
    expect(sent.slice(sent.findIndex(([o]) => o === op) + 1)).toEqual(after)
    expect(onChange).not.toHaveBeenCalled()
    await activate({ ...press(), targetW: 100 }) // A second deliberate attempt is possible.
    await connection.disconnect()
  })

  it('ignores status messages of an earlier session until it holds the permission itself', async () => {
    const { machine, status, session, connection } = await active()
    await session.release()
    machine.delay = 200
    const attempt = connection.powerControl!.activate({ ...press(), targetW: 130 })
    await vi.advanceTimersByTimeAsync(100)
    status.notify(0x01)
    status.notify(0xff)
    await vi.advanceTimersByTimeAsync(1000)
    expect((await attempt).status).toMatchObject({ phase: 'active', confirmedW: 130 })
    machine.delay = 0
    await connection.disconnect()
  })

  it('writes nothing if aborted while the pairing dialog is open', async () => {
    const { machine, point } = trainer()
    let confirm!: () => void
    point.startNotifications.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          confirm = () => resolve(point)
        }),
    )
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const attempt = connection.powerControl!.activate({
      ...press(),
      targetW: 100,
      signal: caller.signal,
    })
    const rejected = expect(attempt).rejects.toMatchObject({ code: 'aborted', handback: 'not-needed' })
    await vi.advanceTimersByTimeAsync(2000)
    caller.abort()
    confirm()
    await rejected
    await vi.advanceTimersByTimeAsync(60_000)
    expect(machine.log).toEqual([])
    await connection.disconnect()
  })

  it('lets the next click join a pairing dialog that is still open', async () => {
    const { machine, point } = trainer()
    let confirm!: () => void
    point.startNotifications.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          confirm = () => {
            point.subscribed = true
            resolve(point)
          }
        }),
    )
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const { activate } = connection.powerControl!
    const first = expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      code: 'expired',
      handback: 'not-needed',
    })
    await wait(8_000)
    await first // Without waiting for the dialog.
    const second = activate({ ...press(), targetW: 110 })
    await wait(1_000)
    expect(machine.log).toEqual([])
    confirm()
    await second
    expect(point.startNotifications).toHaveBeenCalledOnce()
    expect(machine.writes()).toEqual(turnedOn(110))
    await connection.disconnect()
  })

  it('accepts one new, real click per activation', async () => {
    const early = click()
    const { machine } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const { activate } = connection.powerControl!
    const { signal } = new AbortController()
    const refused = (event: Event) =>
      expect(activate({ event, signal, targetW: 100 })).rejects.toMatchObject({ code: 'needs-gesture' })
    await refused(early) // For instance the click on "connect".
    await refused(new Event('click')) // element.click() and dispatchEvent are not trusted.
    await refused(click({ type: 'pointermove' }))
    await refused({ nativeEvent: click(), type: 'click', isTrusted: true } as unknown as Event)
    await refused(undefined as unknown as Event)
    expect(machine.log).toEqual([])
    const event = click()
    const session = await activate({ event, signal, targetW: 100 })
    const off = click()
    await wait(10)
    await session.release()
    machine.log.length = 0
    await refused(event)
    await refused(off)
    expect(machine.log).toEqual([])
    await (await activate({ event: click(), signal, targetW: 100 })).release()
    await connection.disconnect()
    const next = await connection.reconnect!(vi.fn(), vi.fn())
    await expect(next.powerControl!.activate({ event, signal, targetW: 100 })).rejects.toMatchObject({
      code: 'needs-gesture',
    })
    await next.disconnect()
  })

  it('counts the time limit from the click, not from the call', async () => {
    const { machine } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const options = press()
    await wait(8_000)
    await expect(connection.powerControl!.activate({ ...options, targetW: 100 })).rejects.toMatchObject({
      code: 'expired',
    })
    expect(machine.log).toEqual([])
    await connection.disconnect()
  })

  it('checks the time right before a write, even if the timer is late', async () => {
    const { machine, point } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const start = performance.now()
    point.startNotifications.mockImplementationOnce(async () => {
      point.subscribed = true
      vi.spyOn(performance, 'now').mockReturnValue(start + 60_000)
      return point
    })
    await expect(connection.powerControl!.activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      code: 'expired',
      handback: 'not-needed',
    })
    expect(machine.log).toEqual([])
    vi.mocked(performance.now).mockRestore()
    await connection.disconnect()
  })

  it.each([
    { op: 0, sent: [REQUEST, RESET] },
    { op: 7, sent: [...CLEAR, START, FLAT, RESET] },
    { op: 5, sent: [...turnedOn(100), ...RETURN] },
  ])('hands back after an abort while op code $op is in flight', async ({ op, sent }) => {
    const { machine, gatt } = trainer()
    machine.delay = 200
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const onChange = vi.fn()
    const options = { event: click(), targetW: 100, signal: caller.signal, onChange }
    const rejected = expect(connection.powerControl!.activate(options)).rejects.toMatchObject({
      code: 'aborted',
      handback: 'reset',
      uncertainW: undefined,
    })
    await wait([0, 1, 0, 7, 5].indexOf(op) * 200 + 100)
    expect(machine.log.at(-1)![0]).toBe(op)
    caller.abort()
    await wait(1_500)
    await rejected
    expect(machine.writes()).toEqual(sent)
    expect(machine).toMatchObject({ permitted: false, targetW: undefined })
    expect(onChange).not.toHaveBeenCalled()
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it.each([7, 5])('cuts the link if op code %i hangs and the caller aborts', async (op) => {
    const { machine, gatt } = trainer()
    machine.replies.set(op, [null])
    const lost = vi.fn()
    const connection = await connectTrainer(vi.fn(), lost)
    const caller = new AbortController()
    const options = { event: click(), targetW: 100, signal: caller.signal }
    const rejected = expect(connection.powerControl!.activate(options)).rejects.toMatchObject({
      code: 'aborted',
      handback: 'unconfirmed',
      uncertainW: op === 5 ? 100 : undefined,
      message: expect.stringContaining('Die Verbindung wurde getrennt.'),
    })
    await wait(100)
    caller.abort()
    await wait(3_000)
    await rejected
    expect(machine.log.at(-1)![0]).toBe(op)
    expect(gatt.connected).toBe(false)
    expect(lost).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses up a click even if the attempt is refused at once', async () => {
    const { machine } = trainer() // Its maximum of 600 W is above the limit for the first target.
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const { activate } = connection.powerControl!
    const options = press()
    await expect(activate({ ...options, targetW: FIRST_TARGET_LIMIT_W + 1 })).rejects.toMatchObject({
      code: 'invalid-target',
    })
    await expect(activate({ ...options, targetW: 100 })).rejects.toMatchObject({ code: 'needs-gesture' })
    expect(machine.log).toEqual([])
    await connection.disconnect()
  })

  it('refuses a first target that the minimum of the trainer would raise above the limit', async () => {
    const { machine } = trainer({ range: [0xf4, 1, 0x58, 2, 1, 0] }) // 500 to 600 W
    const connection = await connectTrainer(vi.fn(), vi.fn())
    await expect(connection.powerControl!.activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      code: 'invalid-target',
      handback: 'not-needed',
    })
    expect(machine.log).toEqual([])
    await connection.disconnect()
  })

  it('refuses a first target above the limits instead of capping it', async () => {
    const { machine } = trainer({ range: [0, 0, 200, 0, 1, 0] })
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const { activate } = connection.powerControl!
    for (const targetW of [201, FIRST_TARGET_LIMIT_W + 1, 1e9])
      await expect(activate({ ...press(), targetW })).rejects.toMatchObject({ code: 'invalid-target' })
    expect(machine.log).toEqual([])
    const session = await activate({ ...press(), targetW: 200 })
    expect(await session.setTargetPower(201)).toEqual({ result: 'rejected', cause: 'invalid-target' })
    expect(session.status.confirmedW).toBe(200)
    await connection.disconnect()
  })

  it('returns a permission that arrives after the abort', async () => {
    const { machine } = trainer()
    machine.delay = 400
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const attempt = connection.powerControl!.activate({
      ...press(),
      targetW: 100,
      signal: caller.signal,
    })
    const rejected = expect(attempt).rejects.toMatchObject({ code: 'aborted', handback: 'reset' })
    await vi.advanceTimersByTimeAsync(100)
    caller.abort()
    await vi.advanceTimersByTimeAsync(1000)
    await rejected
    expect(machine.writes()).toEqual([REQUEST, RESET])
    await connection.disconnect()
  })
})

describe('targets', () => {
  it('keeps one command in flight and sends only the newest waiting target', async () => {
    const { machine, session, changes, connection } = await active()
    machine.delay = 200
    const first = session.setTargetPower(160)
    await flush()
    expect(machine.writes()).toEqual([target(160)])
    const outcomes = [first, ...[170, 180, 190].map((watts) => session.setTargetPower(watts))]
    expect(session.status).toMatchObject({ confirmedW: 150, requestedW: 190 })
    await vi.advanceTimersByTimeAsync(400)
    expect(await Promise.all(outcomes)).toEqual([
      { result: 'confirmed', targetW: 160 },
      { result: 'superseded' },
      { result: 'superseded' },
      { result: 'confirmed', targetW: 190 },
    ])
    expect(machine.writes()).toEqual([target(160), target(190)])
    expect(changes.at(-1)).toMatchObject({ phase: 'active', confirmedW: 190, requestedW: undefined })
    machine.delay = 0
    await connection.disconnect()
  })

  it('keeps the session and the previous target after a rejected one', async () => {
    const { machine, session, connection } = await active()
    machine.replies.set(5, [3, 4])
    expect(await session.setTargetPower(200)).toEqual({ result: 'rejected', cause: 'invalid-parameter' })
    expect(await session.setTargetPower(200)).toEqual({ result: 'rejected', cause: 'operation-failed' })
    expect(await session.setTargetPower(-5)).toEqual({ result: 'rejected', cause: 'invalid-target' })
    expect(machine.log).toHaveLength(2)
    expect(session.status).toMatchObject({ phase: 'active', confirmedW: 150, requestedW: undefined })
    expect(await session.setTargetPower(210)).toEqual({ result: 'confirmed', targetW: 210 })
    await connection.disconnect()
  })

  it.each(['wall', 'steady'])(
    'drops an old queued load even before wake-up timers run, %s time',
    async (clock) => {
      const { machine, connection, session } = await active()
      machine.replies.set(5, [null])
      const pending = session.setTargetPower(100)
      await flush()
      expect(machine.writes()).toEqual([target(100)])
      const later = session.setTargetPower(140)
      await flush()
      const now = performance.now()
      if (clock === 'wall') vi.setSystemTime(Date.now() + 3600_000)
      else vi.spyOn(performance, 'now').mockImplementation(() => now + 3600_000)
      machine.answer(5, 1)
      await flush()
      vi.restoreAllMocks()
      expect(await pending).toEqual({ result: 'confirmed', targetW: 100 })
      expect(await later).toEqual({ result: 'ended', reason: 'timeout' })
      expect(machine.writes()).not.toContainEqual([5, 140, 0])
      expect(machine.writes().at(-1)).toEqual(RESET)
      await connection.disconnect()
    },
  )

  it('ignores indications that are malformed or answer another command', async () => {
    const { machine, point, session, connection } = await active()
    machine.replies.set(5, [null])
    const settled = vi.fn()
    void session.setTargetPower(200).then(settled)
    await flush()
    point.notify(0x80, 0x05)
    point.notify(0x80, 0x05, 1, 0) // No response parameter for Set Target Power.
    point.notify(0x80, 0x00, 1)
    point.notify(0x05, 0x05, 1)
    await flush()
    expect(settled).not.toHaveBeenCalled()
    machine.answer(5, 1)
    await flush()
    expect(settled).toHaveBeenCalledWith({ result: 'confirmed', targetW: 200 })
    machine.answer(5, 4) // Nobody is waiting anymore.
    expect(session.status.confirmedW).toBe(200)
    await connection.disconnect()
  })

  it('returns control if a target is already stale on leaving the browser GATT queue', async () => {
    const { machine, point, session, connection } = await active()
    point.writeValueWithResponse.mockImplementationOnce(() => {
      point.notify(0x80, 5, 1)
      return new Promise(() => {})
    })
    expect(await session.setTargetPower(175)).toEqual({ result: 'confirmed', targetW: 175 })
    const next = session.setTargetPower(180)
    await wait(5_000)
    expect(await next).toEqual({ result: 'ended', reason: 'timeout' })
    expect(machine.writes()).toEqual(RETURN)
    await connection.disconnect()
  })

  it('takes the indication as proof even if the browser never settles the write', async () => {
    const { machine, point, session, connection } = await active()
    point.writeValueWithResponse.mockImplementationOnce(() => {
      point.notify(0x80, 5, 1)
      return new Promise(() => {})
    })
    expect(await session.setTargetPower(175)).toEqual({ result: 'confirmed', targetW: 175 })
    expect(session.status).toMatchObject({ confirmedW: 175, uncertainW: undefined })
    await wait(1_000) // The next target will wait for four more seconds on the GATT queue.
    const next = session.setTargetPower(180)
    await wait(5_000)
    expect(await next).toEqual({ result: 'confirmed', targetW: 180 })
    await wait(60_000)
    expect(session.status.phase).toBe('active')
    expect(machine.writes()).toEqual([target(180)])
    await connection.disconnect()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('optional GATT accesses', () => {
  it('keeps the CPS probe away while control is on, and catches up afterwards', async () => {
    const { machine, power, gatt, session, connection } = await active()
    power.startNotifications.mockImplementation(() => new Promise(() => {}))
    gatt.getPrimaryService.mockClear()
    await wait(30_000)
    expect(gatt.getPrimaryService).not.toHaveBeenCalled()
    const handback = session.release()
    await flush()
    expect(await handback).toBe('reset') // Not held up by the probe.
    expect(machine.writes()).toEqual(RETURN)
    await wait(4_000)
    expect(power.startNotifications).toHaveBeenCalledOnce()
    await connection.disconnect()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['lookup', 'subscription'])('turns on and off despite a hanging CPS %s', async (kind) => {
    const { machine, power, gatt } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const hang = () => new Promise<never>(() => {})
    if (kind === 'lookup') gatt.getPrimaryService.mockImplementationOnce(hang)
    else power.startNotifications.mockImplementationOnce(hang)
    await wait(4_000)
    const attempt = connection.powerControl!.activate({ ...press(), targetW: 100 })
    await wait(5_000) // The probe loses its turn.
    const session = await attempt
    expect(machine.writes()).toEqual(turnedOn(100))
    const handback = session.release()
    await flush()
    expect(await handback).toBe('reset')
    await connection.disconnect()
  })

  it('does not let a late CPS lookup go on between two commands', async () => {
    const { power, gatt } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    let found!: () => void
    const service = { getCharacteristic: vi.fn(async () => power) }
    gatt.getPrimaryService.mockImplementationOnce(
      () => new Promise((resolve) => (found = () => resolve(service))),
    )
    await wait(4_000)
    const attempt = connection.powerControl!.activate({ ...press(), targetW: 100 })
    await wait(5_000)
    const session = await attempt
    found()
    await wait(20_000)
    expect(service.getCharacteristic).not.toHaveBeenCalled()
    await session.release()
    await wait(4_000)
    expect(power.startNotifications).toHaveBeenCalledOnce()
    await connection.disconnect()
  })

  it('gives up a hanging feature lookup for good', async () => {
    const { gatt, point } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    let found!: () => void
    const service = { getCharacteristic: vi.fn(async () => point) }
    gatt.getPrimaryService.mockImplementationOnce(
      () => new Promise((resolve) => (found = () => resolve(service))),
    )
    const support = connection.powerControl!.inspect()
    await wait(2_400)
    expect(await support).toEqual({ supported: false, reason: 'no-answer' })
    found()
    await flush()
    expect(service.getCharacteristic).not.toHaveBeenCalled()
    await connection.disconnect()
  })
})

describe('turning on without a grant', () => {
  it.each([2, 4, 5])('writes nothing more after answer %i to Request Control', async (code) => {
    const { machine, bike, gatt } = trainer()
    // The permission belongs to someone else, whom Reset or Stop could hit.
    machine.replies.set(0, [code]).set(1, [2]).set(8, [2])
    const data = vi.fn()
    const lost = vi.fn()
    const connection = await connectTrainer(data, lost)
    const { activate } = connection.powerControl!
    await expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      code: code === 5 ? 'denied' : 'failed',
      handback: 'not-held',
      uncertainW: undefined,
    })
    await wait(60_000)
    expect(machine.writes()).toEqual([REQUEST])
    expect(gatt.connected).toBe(true)
    expect(lost).not.toHaveBeenCalled()
    bike.notify(0x41, 0, 90, 0)
    expect(data).toHaveBeenCalledWith({ powerW: 90 })
    machine.replies.clear()
    await activate({ ...press(), targetW: 100 })
    await connection.disconnect()
  })

  it('keeps measuring if the browser rejects the write, as after a refused pairing', async () => {
    const { machine, point, gatt } = trainer()
    point.writeValueWithResponse.mockRejectedValue(new DOMException('Not paired', 'NetworkError'))
    const connection = await connectTrainer(vi.fn(), vi.fn())
    await expect(connection.powerControl!.activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      code: 'failed',
      handback: 'not-needed',
    })
    await wait(60_000)
    expect(point.writeValueWithResponse).toHaveBeenCalledOnce() // No second pairing dialog.
    expect(machine.log).toEqual([])
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it('survives a pairing dialog on the first write and takes the next click', async () => {
    const { machine, point, gatt } = trainer()
    let confirm!: () => void
    const write = point.writeValueWithResponse.getMockImplementation()!
    point.writeValueWithResponse.mockImplementationOnce(
      (value) => new Promise((resolve) => (confirm = () => resolve(write(value)))),
    )
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const { activate } = connection.powerControl!
    const first = expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      code: 'expired',
      handback: 'not-needed',
    })
    await wait(11_000)
    await first
    await expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({ code: 'busy' })
    await wait(4_000)
    confirm()
    await wait(10_000)
    expect(machine.writes()).toEqual([REQUEST]) // A late grant alone starts nothing.
    expect(gatt.connected).toBe(true)
    await activate({ ...press(), targetW: 110 })
    expect(machine.writes()).toEqual([REQUEST, ...turnedOn(110)])
    await connection.disconnect()
  })

  it.each([0, 1])(
    'keeps measuring if op code %i stays unanswered, but asks for a new link',
    async (op) => {
      const { machine, gatt } = trainer()
      machine.replies.set(op, [null])
      const connection = await connectTrainer(vi.fn(), vi.fn())
      const { activate } = connection.powerControl!
      const rejected = expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
        code: 'expired',
        handback: 'not-needed',
      })
      await wait(11_000)
      await rejected
      const sent = machine.writes()
      await wait(60_000)
      expect(gatt.connected).toBe(true)
      await expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
        code: 'needs-reconnect',
      })
      expect(machine.writes()).toEqual(sent)
      await connection.disconnect()
      expect(vi.getTimerCount()).toBe(0)
    },
  )
})

describe('targets left behind', () => {
  /** 350 W that the trainer keeps, although the link is gone. */
  async function left() {
    const rig = await active({}, 350)
    rig.machine.replies.set(5, [null]) // The lowest target gets lost, and nothing may follow it.
    const handback = rig.session.release()
    await wait(3_000)
    expect(await handback).toBe('unconfirmed')
    expect(rig.machine).toMatchObject({ running: true, targetW: 350 })
    const next = await rig.connection.reconnect!(vi.fn(), vi.fn())
    rig.machine.log.length = 0
    return { ...rig, next }
  }

  it('clears the old target before Start, even if the new one stays unanswered', async () => {
    const { machine, next, gatt } = await left()
    expect(machine.log).toEqual([]) // Reconnecting alone writes nothing.
    machine.replies.set(5, [null])
    const rejected = expect(
      next.powerControl!.activate({ ...press(), targetW: 80 }),
    ).rejects.toMatchObject({ handback: 'unconfirmed', uncertainW: 350 }) // Only Reset was confirmed.
    await flush()
    expect(machine.writes()).toEqual(turnedOn(80))
    expect(machine.targetW).toBeUndefined()
    await wait(11_000)
    await rejected
    expect(gatt.connected).toBe(false)
  })

  it.each([2, 3, 4])(
    'does not start if Reset is answered with %i, and names the old target',
    async (code) => {
      const { machine, next, gatt } = await left()
      machine.replies.set(1, [code])
      await expect(next.powerControl!.activate({ ...press(), targetW: 80 })).rejects.toMatchObject({
        code: 'failed',
        handback: 'not-needed',
        uncertainW: 350,
      })
      await wait(60_000)
      expect(machine.writes()).toEqual([REQUEST, RESET])
      expect(gatt.connected).toBe(true)
      await next.disconnect()
    },
  )

  it('names the old target despite a Reset, and forgets it with a newer confirmed one', async () => {
    const { machine, next } = await left()
    const { activate } = next.powerControl!
    machine.replies.set(0, [5, 1, 5])
    const attempt = () => activate({ ...press(), targetW: 80 })
    await expect(attempt()).rejects.toMatchObject({ code: 'denied', uncertainW: 350 })
    machine.permitted = true
    await expect(attempt()).rejects.toMatchObject({ code: 'denied', uncertainW: 350 })
    expect(machine.writes()).toEqual([REQUEST, ...CLEAR])
    const session = await attempt()
    machine.replies.set(1, [4])
    expect(await session.release()).toBe('stopped')
    expect(session.status.uncertainW).toBe(80)
    await next.disconnect()
  })

  it.each([
    { name: 'and Reset is refused', replies: [1], handback: 'stopped', uncertainW: 350 },
    { name: 'and Reset is confirmed', replies: [], handback: 'reset', uncertainW: undefined },
    {
      name: 'but nothing replaces the old one',
      replies: [5, 0x11],
      handback: 'not-held',
      uncertainW: 350,
    },
  ])('hands back after a refused first target, $name', async ({ replies, handback, uncertainW }) => {
    const { machine, next } = await left()
    machine.replies.set(5, [4])
    for (const op of replies)
      machine.replies.set(op, op === 5 ? [4, 4] : op === 1 ? [undefined!, 4] : [4])
    await expect(next.powerControl!.activate({ ...press(), targetW: 80 })).rejects.toMatchObject({
      code: 'failed',
      handback,
      uncertainW,
    })
    expect(machine.writes()).toEqual([...turnedOn(80), ...RETURN, ...(replies[0] === 1 ? [STOP] : [])])
    await next.disconnect()
  })

  it('starts without a status echo and still stops on the first Reset after the target', async () => {
    const { machine, status } = trainer()
    machine.echoOpeningReset = false
    const link = await connectTrainer(vi.fn(), vi.fn())
    const attempt = link.powerControl!.activate({ ...press(), targetW: 90 })
    await wait(500)
    expect(machine.writes()).toEqual(CLEAR)
    await wait(1500)
    const session = await attempt
    expect(session.status.confirmedW).toBe(90)
    status.notify(1)
    await flush()
    expect(session.status).toMatchObject({ phase: 'ended', reason: 'reset-on-device' })
    await link.disconnect()
  })

  it('returns control immediately on cancellation while waiting for Reset status', async () => {
    const { machine } = trainer()
    machine.echoOpeningReset = false
    const link = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const attempt = link.powerControl!.activate({ event: click(), signal: caller.signal, targetW: 90 })
    await wait(300)
    caller.abort()
    await expect(attempt).rejects.toMatchObject({ code: 'aborted', handback: 'reset' })
    await wait(2000)
    expect(machine.writes()).toEqual([...CLEAR, RESET])
    await link.disconnect()
  })

  it('ignores the echo of its own Reset until the first target is written', async () => {
    const { machine, status } = trainer()
    machine.echoOpeningReset = false
    machine.delay = 600
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const attempt = connection.powerControl!.activate({ ...press(), targetW: 100 })
    await wait(3300)
    expect(machine.writes().at(-1)).toEqual(START)
    status.notify(0x01)
    status.notify(0x07, 0)
    status.notify(0x08, 0, 0)
    await wait(1100)
    expect((await attempt).status).toMatchObject({ phase: 'active', confirmedW: 100 })
    machine.delay = 0
    await connection.disconnect()
  })
})

describe('ending control', () => {
  it('releases once and ends with Reset, keeps measuring and needs a new activation', async () => {
    const { machine, session, changes, connection, bike, data, userActivation } = await active()
    const first = session.release()
    expect(session.status).toMatchObject({ phase: 'releasing', reason: 'released' })
    expect(await session.setTargetPower(300)).toEqual({ result: 'ended', reason: 'released' })
    expect([await first, await session.release()]).toEqual(['reset', 'reset'])
    expect(machine.writes()).toEqual(RETURN)
    expect(changes.map(({ phase }) => phase)).toEqual(['releasing', 'ended'])
    bike.notify(0x41, 0, 130, 0)
    expect(data).toHaveBeenLastCalledWith({ powerW: 130 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(machine.writes()).toEqual(RETURN)
    userActivation.isActive = false
    const again = () => connection.powerControl!.activate({ ...press(), targetW: 110 })
    await expect(again()).rejects.toMatchObject({ code: 'needs-gesture' })
    userActivation.isActive = true
    const next = await again()
    expect(await session.setTargetPower(400)).toMatchObject({ result: 'ended' })
    expect(machine.targetW).toBe(110)
    expect(next.status.phase).toBe('active')
    await connection.disconnect()
  })

  it('waits for the command in flight, then resets and drops the waiting target', async () => {
    const { machine, session, connection } = await active()
    machine.delay = 300
    const first = session.setTargetPower(200)
    await flush()
    expect(machine.writes()).toEqual([target(200)])
    const outcomes = [first, session.setTargetPower(250)]
    await vi.advanceTimersByTimeAsync(100)
    const handback = session.release()
    const ended = { result: 'ended', reason: 'released' }
    expect(await Promise.all(outcomes)).toEqual([ended, ended])
    await vi.advanceTimersByTimeAsync(1200)
    expect(await handback).toBe('reset')
    expect(machine.writes()).toEqual([target(200), ...RETURN])
    await connection.disconnect()
  })

  it.each([
    {
      name: 'Stop after a refused Reset',
      reset: 4,
      stop: 1,
      handback: 'stopped',
      sent: [...RETURN, STOP],
    },
    {
      name: 'nothing after two refusals',
      reset: 4,
      stop: 4,
      handback: 'unconfirmed',
      sent: [...RETURN, STOP],
    },
    { name: 'a permission already gone', reset: 5, stop: 1, handback: 'not-held', sent: RETURN },
  ])('reports $name', async ({ reset, stop, handback, sent }) => {
    const { machine, session, connection, gatt } = await active()
    machine.replies.set(1, [reset]).set(8, [stop])
    expect(await session.release()).toBe(handback)
    expect(machine.writes()).toEqual(sent)
    expect(session.status).toMatchObject({ confirmedW: undefined, uncertainW: 150 })
    expect(gatt.connected).toBe(handback !== 'unconfirmed')
    const again = connection.powerControl!.activate({ ...press(), targetW: 80 })
    if (handback === 'not-held') await again
    else {
      const code = handback === 'stopped' ? 'needs-reconnect' : 'disconnected'
      await expect(again).rejects.toMatchObject({ code })
      expect(machine.writes()).toEqual(sent)
      await connection.disconnect()
      const next = await connection.reconnect!(vi.fn(), vi.fn())
      await next.powerControl!.activate({ ...press(), targetW: 80 })
      expect(machine.targetW).toBe(80)
      await next.disconnect()
    }
    await connection.disconnect()
  })

  it.each([
    {
      name: 'permission lost',
      packet: [0xff],
      reason: 'permission-lost',
      handback: 'not-held',
      sent: [],
    },
    {
      name: 'a reset',
      packet: [0x01],
      reason: 'reset-on-device',
      handback: 'not-held',
      sent: [RESET],
    },
    ...[0x05, 0x06, 0x07, 0x09].map((op) => ({
      name: `target type ${op}`,
      packet: [op, 50, 0],
      reason: 'overridden',
      handback: 'not-held',
      sent: [RESET],
    })),
    {
      name: 'grade simulation',
      packet: [0x12, 0, 0, 0, 0, 0, 0],
      reason: 'overridden',
      handback: 'not-held',
      sent: [RESET],
    },
    {
      name: 'a pause',
      packet: [0x02, 2],
      reason: 'stopped-on-device',
      handback: 'reset',
      sent: RETURN,
    },
    {
      name: 'the safety key',
      packet: [0x03],
      reason: 'stopped-on-device',
      handback: 'not-held',
      sent: [RESET],
    },
  ])('ends on $name reported by the trainer and never resumes', async (row) => {
    const { machine, status, session, changes, connection } = await active()
    machine.replies.set(5, [null])
    const outcome = session.setTargetPower(220)
    await flush()
    status.notify(...row.packet)
    expect(await outcome).toEqual({ result: 'ended', reason: row.reason })
    machine.targetW = 220
    machine.answer(5, 1)
    status.notify(0x04) // "Started by user" is no consent for us.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(machine.writes()).toEqual([target(220), ...row.sent])
    const uncertainW = row.handback === 'reset' ? undefined : 220
    const last = { phase: 'ended', reason: row.reason, handback: row.handback, uncertainW }
    expect(changes.at(-1)).toMatchObject({ ...last, confirmedW: undefined })
    if (row.sent.length) expect(machine).toMatchObject({ permitted: false, targetW: undefined })
    expect(changes.filter(({ phase }) => phase === 'ended')).toHaveLength(1)
    await connection.disconnect()
  })

  it('reports device targets without mistaking a late echo for a loss', async () => {
    const { status, session, changes, connection } = await active()
    status.notify(0x04)
    status.notify(0x08, 140, 0)
    status.notify(0x08)
    expect(changes).toHaveLength(1)
    expect(session.status).toMatchObject({ phase: 'active', confirmedW: 150, deviceW: 140 })
    await wait(2_900)
    status.notify(0x08, 153, 0) // Rounded by the trainer.
    await wait(60_000)
    expect(session.status).toMatchObject({ phase: 'active', deviceW: 153 })
    await connection.disconnect()
  })

  it('ends when the trainer keeps following another power', async () => {
    const { machine, status, session, connection } = await active()
    status.notify(0x08, 0x90, 1)
    await wait(2_000)
    status.notify(0x08, 0x90, 1) // Repeating it does not extend the time.
    await wait(999)
    expect(session.status).toMatchObject({ phase: 'active', deviceW: 400 })
    await wait(1)
    const last = { reason: 'overridden', handback: 'not-held', uncertainW: 400 }
    expect(session.status).toMatchObject({ phase: 'ended', ...last })
    expect(machine.writes()).toEqual([RESET])
    await connection.disconnect()
  })

  it('gives every new target time for its echo', async () => {
    const { machine, status, session, connection } = await active()
    await session.setTargetPower(200)
    status.notify(0x08, 150, 0)
    await wait(2_000)
    machine.delay = 2_000
    const outcome = session.setTargetPower(250)
    await wait(500)
    status.notify(0x08, 250, 0) // The echo comes before the answer.
    await wait(1_500)
    expect(await outcome).toEqual({ result: 'confirmed', targetW: 250 })
    await wait(10_000)
    expect(session.status).toMatchObject({ phase: 'active', confirmedW: 250 })
    machine.delay = 0
    await connection.disconnect()
  })

  it('ends when a target is no longer permitted', async () => {
    const { machine, session, connection } = await active()
    machine.permitted = false
    expect(await session.setTargetPower(180)).toEqual({ result: 'ended', reason: 'permission-lost' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(machine.log).toHaveLength(1)
    await connection.disconnect()
  })

  it('resets after a failed write, because the target may have arrived', async () => {
    const { machine, point, session, connection } = await active()
    point.writeValueWithResponse.mockRejectedValueOnce(
      new DOMException('GATT error', 'NotSupportedError'),
    )
    expect(await session.setTargetPower(180)).toEqual({ result: 'ended', reason: 'failed' })
    expect(await session.release()).toBe('not-held')
    expect(session.status.uncertainW).toBe(180)
    // No second target: a late answer to the first one could be taken for its own.
    expect(machine.writes()).toEqual([FLAT, RESET])
    await connection.disconnect()
  })

  it.each(['indication', 'write'])('cuts the link after a missing %s', async (kind) => {
    const { machine, point, session, changes, connection, gatt, lost } = await active()
    if (kind === 'write')
      point.writeValueWithResponse.mockImplementationOnce(() => new Promise(() => {}))
    else machine.replies.set(5, [null])
    const outcome = session.setTargetPower(230)
    await flush()
    expect(session.status).toMatchObject({ confirmedW: 150, requestedW: 230, uncertainW: 230 })
    lost.mockImplementation(() => expect(session.status.phase).toBe('ended'))
    await wait(kind === 'write' ? 30_000 : 10_000)
    expect(await outcome).toEqual({ result: 'ended', reason: 'timeout' })
    const last = { phase: 'ended', reason: 'timeout', handback: 'unconfirmed', uncertainW: 230 }
    expect(session.status).toMatchObject({ ...last, confirmedW: undefined })
    expect(changes.at(-1)).toEqual(session.status)
    expect(gatt.connected).toBe(false)
    expect(lost).toHaveBeenCalledOnce()
    machine.answer(5, 1)
    expect(session.status).toMatchObject(last)
    expect(machine.writes()).toEqual(kind === 'write' ? [] : [target(230)])
    const { activate } = connection.powerControl!
    await expect(activate({ ...press(), targetW: 100 })).rejects.toMatchObject({ code: 'disconnected' })
    const next = await connection.reconnect!(vi.fn(), vi.fn())
    machine.log.length = 0
    await wait(60_000)
    expect(machine.log).toEqual([])
    await next.powerControl!.activate({ ...press(), targetW: 100 })
    expect(machine.targetW).toBe(100)
    await next.disconnect()
  })

  it.each(['indication', 'write', 'answer to Reset'])(
    'turns off within three seconds without %s',
    async (kind) => {
      const { machine, point, session, gatt, lost } = await active()
      if (kind === 'write')
        point.writeValueWithResponse.mockImplementationOnce(() => new Promise(() => {}))
      else machine.replies.set(kind === 'indication' ? 5 : 1, [null])
      void session.setTargetPower(230)
      await wait(100)
      const handback = vi.fn()
      void session.release().then(handback)
      await wait(2_999)
      expect(handback).not.toHaveBeenCalled()
      expect(gatt.connected).toBe(true)
      await wait(1)
      expect(handback).toHaveBeenCalledWith('unconfirmed')
      expect(gatt.connected).toBe(false)
      expect(lost).toHaveBeenCalledOnce()
      expect(session.status).toMatchObject({ reason: 'released', uncertainW: 230 })
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('does not start Reset after the command in flight has timed out', async () => {
    const { machine, session, gatt } = await active()
    machine.replies.set(5, [null])
    void session.setTargetPower(230)
    await wait(9_000)
    const handback = session.release()
    await wait(1_000)
    expect(await handback).toBe('unconfirmed')
    expect(machine.writes()).toEqual([target(230)])
    expect(gatt.connected).toBe(false)
  })

  it('takes an acknowledgement during the hand-back into account', async () => {
    const { machine, session, connection } = await active()
    machine.replies.set(1, [4])
    machine.delay = 200
    void session.setTargetPower(230)
    await wait(100)
    const handback = session.release()
    await wait(1_000)
    expect(await handback).toBe('stopped')
    expect(session.status).toMatchObject({ confirmedW: undefined, uncertainW: 230 })
    await connection.disconnect()
  })

  it('releases through the caller signal and tolerates callbacks that release or throw', async () => {
    const { machine } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = await connection.powerControl!.activate({
      ...press(),
      targetW: 100,
      signal: caller.signal,
      onChange: () => {
        void session.release()
        throw new Error('broken display')
      },
    })
    caller.abort()
    expect(await session.release()).toBe('reset')
    expect(session.status).toMatchObject({ phase: 'ended', reason: 'aborted' })
    expect(machine.writes()).toEqual([...turnedOn(100), ...RETURN])
    quiet.mockRestore()
    await connection.disconnect()
  })
})

describe('a trainer that holds its target despite a confirmed Reset', () => {
  /** Bit 3 only: no grade simulation. */
  const ERG_ONLY = { features: 0x0008 }
  const stubborn = async (options: Parameters<typeof trainer>[0] = {}, watts = 150) => {
    const rig = await active(options, watts)
    rig.machine.keepsTarget = true
    return rig
  }

  it.each([2, 6, 0x7f])(
    'tries the minimum after the target received an inconclusive answer (%i)',
    async (code) => {
      const { machine, session, connection } = await stubborn(ERG_ONLY, 100)
      machine.replies.set(5, [code])
      machine.delay = 100
      const request = session.setTargetPower(105)
      await flush()
      machine.targetW = 105 // The trainer kept the target despite reporting an error.
      await wait(100)
      expect(await request).toEqual({ result: 'ended', reason: 'failed' })
      const done = session.release()
      await wait(300)
      expect(await done).toBe('reset')
      expect(machine.targetW).toBe(0)
      expect(session.status.uncertainW).toBeUndefined()
      expect(machine.writes()).toEqual([target(105), target(0), RESET])
      await connection.disconnect()
    },
  )

  it('prefers neutral simulation if the trainer just rejected the power command itself', async () => {
    const { machine, session, connection } = await stubborn({}, 100)
    machine.replies.set(5, [2, 2])
    await session.setTargetPower(105)
    // On this link a second power request can only delay the switch out of ERG mode.
    expect(await session.release()).toBe('not-held')
    expect(machine.writes()).toEqual([target(105), FLAT, RESET])
    expect(machine.targetW).toBeUndefined()
    expect(session.status.uncertainW).toBe(105) // Accepting a simulation is not proof of no load.
    await connection.disconnect()
  })

  it('warns about the higher target when an ambiguous reply is followed by a refused minimum', async () => {
    const { machine, session, connection } = await stubborn(ERG_ONLY, 100)
    machine.replies.set(5, [2, 2])
    await session.setTargetPower(105)
    expect(await session.release()).toBe('not-held')
    expect(machine.writes()).toEqual([target(105), target(0), RESET])
    expect(session.status.uncertainW).toBe(105)
    await connection.disconnect()
  })

  it('never retries the target when its reply is still possible after a failed write', async () => {
    const { point, session, machine, connection } = await stubborn(ERG_ONLY, 100)
    await session.setTargetPower(105)
    point.writeValueWithResponse.mockRejectedValueOnce(new DOMException('GATT error'))
    await session.setTargetPower(110)
    expect(await session.release()).toBe('not-held')
    expect(machine.writes()).toEqual([target(105), RESET])
    expect(session.status.uncertainW).toBe(110)
    await connection.disconnect()
  })

  it('leaves target power for a flat ride without any load before Reset', async () => {
    const { machine, session, changes, connection, gatt, bike, data } = await stubborn()
    expect(await session.release()).toBe('reset')
    expect(machine.targetW).toBeUndefined()
    expect(machine.writes()).toEqual(RETURN)
    expect(changes.map(({ phase }) => phase)).toEqual(['releasing', 'ended'])
    expect(gatt.connected).toBe(true)
    bike.notify(0x41, 0, 60, 0)
    expect(data).toHaveBeenLastCalledWith({ powerW: 60 })
    await wait(60_000)
    expect(machine.writes()).toEqual(RETURN) // Nothing is repeated, nothing starts again.
    await connection.disconnect()
  })

  it('leaves only the minimum behind if the trainer does not declare the simulation', async () => {
    const { machine, session, connection } = await stubborn({
      ...ERG_ONLY,
      range: [25, 0, 0x58, 2, 5, 0],
    })
    expect(await session.release()).toBe('reset')
    expect(machine.writes()).toEqual([target(25), RESET])
    expect(machine.targetW).toBe(25)
    await connection.disconnect()
  })

  it('does not write the minimum again if it already is the target', async () => {
    const { machine, session, connection } = await stubborn({ range: [50, 0, 0x58, 2, 1, 0] }, 50)
    expect(await session.release()).toBe('reset')
    expect(machine.writes()).toEqual([FLAT, RESET])
    await connection.disconnect()
  })

  it.each([2, 3, 4])('goes on to Reset if both steps before it are refused with %i', async (code) => {
    const { machine, session, connection, gatt } = await active()
    machine.replies.set(5, [code]).set(0x11, [code])
    expect(await session.release()).toBe('not-held')
    expect(session.status.uncertainW).toBe(150) // Reset alone proves nothing about it.
    expect(machine.writes()).toEqual(RETURN) // Each of them once.
    expect(machine.targetW).toBeUndefined()
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it('still names the old target if Reset is refused, whatever was confirmed before', async () => {
    const { machine, session, connection } = await active()
    machine.replies.set(1, [4])
    expect(await session.release()).toBe('stopped')
    expect(machine.writes()).toEqual([...RETURN, STOP])
    expect(session.status.uncertainW).toBe(150)
    await connection.disconnect()
  })

  it('comes back with the new target only, after a new click', async () => {
    const { machine, session, connection } = await stubborn({}, 350)
    await session.release()
    machine.log.length = 0
    machine.replies.set(5, [null])
    const attempt = connection.powerControl!.activate({ ...press(), targetW: 80 })
    await flush()
    expect(machine.writes()).toEqual(turnedOn(80))
    expect(machine.targetW).toBeUndefined() // Start had nothing left to bring back.
    machine.targetW = 80
    machine.answer(5, 1)
    expect((await attempt).status.confirmedW).toBe(80)
    await connection.disconnect()
    expect(machine.targetW).toBeUndefined()
  })

  it('also lets go when the rider stops it at the trainer, without starting it', async () => {
    const { machine, status, session, connection } = await stubborn()
    status.notify(0x02, 1)
    await flush()
    expect(session.status).toMatchObject({ reason: 'stopped-on-device', handback: 'reset' })
    expect(machine.writes()).toEqual(RETURN)
    expect(machine.targetW).toBeUndefined()
    await connection.disconnect()
  })

  it.each([
    { name: 'the safety key', packet: [0x03] },
    { name: 'a reset', packet: [0x01] },
    { name: 'a foreign simulation', packet: [0x12, 0, 0, 0, 0, 0, 0] },
  ])('adds no target of its own after $name', async ({ packet }) => {
    const { machine, status, connection } = await active()
    status.notify(...packet)
    await flush()
    expect(machine.writes()).toEqual([RESET])
    await connection.disconnect()
  })

  it.each([5, 0x11])('stops writing once op code %i is no longer permitted', async (op) => {
    const { machine, session, connection, gatt } = await active()
    machine.replies.set(op, [5])
    expect(await session.release()).toBe('not-held')
    expect(machine.writes().at(-1)![0]).toBe(op)
    expect(session.status.uncertainW).toBe(150)
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it.each([5, 0x11])('stops writing if the permission is lost during op code %i', async (op) => {
    const { machine, status, session, connection, gatt, changes } = await active()
    machine.replies.set(op, [null])
    const handback = session.release()
    await flush()
    status.notify(0xff)
    expect(await handback).toBe('not-held')
    const sent = machine.writes()
    expect(sent.at(-1)![0]).toBe(op)
    machine.answer(op, 1) // Late. Must not set the rest in motion.
    await wait(60_000)
    expect(machine.writes()).toEqual(sent)
    expect(gatt.connected).toBe(true)
    expect(changes.filter(({ phase }) => phase === 'ended')).toHaveLength(1)
    await connection.disconnect()
  })

  it('keeps the link if the answer never comes after a lost permission', async () => {
    const { machine, status, session, connection, gatt } = await active()
    machine.replies.set(0x11, [null])
    const handback = session.release()
    await flush()
    status.notify(0xff)
    expect(await handback).toBe('not-held')
    await wait(60_000)
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it('sends no Stop after a refused Reset if the permission is gone by then', async () => {
    const { machine, status, session, connection } = await active()
    machine.replies.set(1, [null])
    const handback = session.release()
    await flush()
    status.notify(0xff)
    machine.answer(1, 4)
    expect(await handback).toBe('not-held')
    expect(machine.writes()).toEqual(RETURN)
    await connection.disconnect()
  })

  it('sends no Stop if the write of Reset fails and the permission is gone', async () => {
    const { machine, point, status, session, connection, gatt } = await active()
    const write = point.writeValueWithResponse.getMockImplementation()!
    point.writeValueWithResponse.mockImplementation(async (value) => {
      if (value[0] !== 1) return write(value)
      status.notify(0xff)
      throw new DOMException('GATT error', 'NetworkError')
    })
    expect(await session.release()).toBe('not-held')
    expect(machine.writes()).toEqual([target(0), FLAT])
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it('takes a lost permission as part of its own Reset', async () => {
    const { machine, status, session, connection } = await active()
    machine.replies.set(1, [LOST])
    const handback = session.release()
    await flush()
    status.notify(0xff)
    machine.answer(1, 1)
    expect(await handback).toBe('reset')
    await connection.disconnect()
  })

  it.each([5, 0x11])('cuts the link after three seconds if op code %i hangs', async (op) => {
    const { machine, session, gatt, lost } = await active()
    machine.replies.set(op, [null])
    const handback = session.release()
    await wait(2_999)
    expect(gatt.connected).toBe(true)
    await wait(1)
    expect(await handback).toBe('unconfirmed')
    expect(machine.writes().at(-1)![0]).toBe(op) // No second procedure next to an open one.
    expect(session.status.uncertainW).toBe(150)
    expect(gatt.connected).toBe(false)
    expect(lost).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([5, 0x11])('ends at once if the radio drops during op code %i', async (op) => {
    const { machine, session, drop, connection } = await active()
    machine.replies.set(op, [null])
    const handback = session.release()
    await flush()
    drop()
    expect(await handback).toBe('unconfirmed')
    const next = await connection.reconnect!(vi.fn(), vi.fn())
    const sent = machine.writes()
    await wait(60_000)
    expect(sent.at(-1)![0]).toBe(op)
    expect(machine.writes()).toEqual(sent)
    await next.disconnect()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([5, 0x11])('goes straight to Reset if the write of op code %i fails', async (op) => {
    const { machine, point, session, connection } = await active()
    const write = point.writeValueWithResponse.getMockImplementation()!
    point.writeValueWithResponse.mockImplementation(async (value) => {
      if (value[0] === op) throw new DOMException('GATT error', 'NetworkError')
      return write(value)
    })
    expect(await session.release()).toBe(op === 5 ? 'not-held' : 'reset')
    expect(session.status.uncertainW).toBe(op === 5 ? 150 : undefined)
    expect(machine.writes()).toEqual(op === 5 ? [RESET] : [target(0), RESET])
    await connection.disconnect()
  })

  it.each([
    { delay: 700, sent: RETURN, held: undefined },
    // Time for one step: the lowest target, which this trainer has proven to obey.
    { delay: 1_000, sent: [target(0), RESET], held: 0 },
    { delay: 1_400, sent: [target(0), RESET], held: 0 },
    { delay: 1_600, sent: [target(0), RESET], held: 0 },
  ])('leaves a slow trainer ($delay ms) time for Reset', async ({ delay, sent, held }) => {
    const { machine, session, connection, gatt } = await stubborn()
    machine.delay = delay
    const change = session.setTargetPower(140)
    await wait(delay)
    await change
    machine.log.length = 0
    const handback = session.release()
    await wait(Math.max(3_000, delay * 2))
    expect(await handback).toBe('reset')
    expect(session.status.uncertainW).toBe(held || undefined)
    expect(machine.targetW).toBe(held)
    expect(machine.writes()).toEqual(sent)
    expect(gatt.connected).toBe(true)
    machine.delay = 0
    await connection.disconnect()
  })

  it.each([0, 5, 25])(
    'waits for the last Reset after a delayed %i W confirmation without starting a second procedure',
    async (minW) => {
      const { machine, session, connection, gatt } = await stubborn(
        { ...ERG_ONLY, range: [minW, 0, 0x58, 2, 5, 0] },
        100,
      )
      machine.delay = 1_450
      const change = session.setTargetPower(105)
      await wait(50)
      const end = session.release()
      await wait(3_001)
      expect((await change).result).toBe('ended')
      expect(machine.writes()).toEqual([target(105), target(minW), RESET])
      expect(session.status.phase).toBe('releasing')
      expect(gatt.connected).toBe(true)
      await wait(1_300)
      expect(await end).toBe('reset')
      expect(session.status.uncertainW).toBeUndefined()
      expect(machine.targetW).toBe(minW)
      expect(gatt.connected).toBe(true)
      machine.delay = 0
      await connection.disconnect()
    },
  )

  it.each(['silent', 'rejected', 'lost link'] as const)(
    'stops waiting for a late Reset (%s) and never sends Stop after the write deadline',
    async (outcome) => {
      const { machine, session, gatt, lost, drop } = await stubborn(ERG_ONLY, 105)
      machine.delay = 1_750
      machine.replies.set(1, [outcome === 'rejected' ? 4 : null])
      const end = session.release()
      await wait(3_001)
      expect(machine.writes()).toEqual([target(0), RESET])
      expect(gatt.connected).toBe(true)
      if (outcome === 'lost link') drop()
      if (outcome === 'silent') {
        await wait(748)
        expect(gatt.connected).toBe(true)
        await wait(1)
      }
      if (outcome === 'rejected') await wait(499)
      expect(gatt.connected).toBe(false)
      expect(await end).toBe('unconfirmed')
      expect(session.status.uncertainW).toBe(105)
      expect(lost).toHaveBeenCalledOnce()
      await wait(30_000)
      expect(machine.writes()).toEqual([target(0), RESET])
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('keeps the original disconnect deadline if the minimum was refused', async () => {
    const { machine, session, gatt } = await stubborn(ERG_ONLY, 105)
    machine.delay = 1_750
    machine.replies.set(5, [4])
    const end = session.release()
    await wait(3_000)
    expect(gatt.connected).toBe(false)
    expect(await end).toBe('unconfirmed')
    expect(session.status.uncertainW).toBe(105)
    await wait(20_000)
    expect(machine.writes()).toEqual([target(0), RESET])
  })

  it('keeps the deadline when a third party changed the load before the minimum was accepted', async () => {
    const { machine, session, gatt, status } = await stubborn(ERG_ONLY, 105)
    machine.delay = 1_720
    const end = session.release()
    await wait(500)
    status.notify(0x08, 190, 0)
    await wait(2_500)
    expect(gatt.connected).toBe(false)
    expect(await end).toBe('unconfirmed')
    expect(session.status.uncertainW).toBe(190)
    await wait(20_000)
    expect(machine.writes()).toEqual([target(0), RESET])
  })

  it('keeps waiting for Reset if the trainer only reports a pause meanwhile', async () => {
    const { machine, session, connection, gatt, status } = await stubborn(ERG_ONLY, 100)
    machine.delay = 1_100
    void session.setTargetPower(105)
    await wait(50)
    const end = session.release()
    await wait(1_500)
    status.notify(0x02, 0x02)
    await wait(2_000)
    expect(await end).toBe('not-held') // No automatic restart after it.
    expect(session.status.uncertainW).toBeUndefined()
    expect(gatt.connected).toBe(true)
    expect(machine.writes()).toEqual([target(105), target(0), RESET])
    machine.delay = 0
    await connection.disconnect()
  })

  it('keeps waiting for Reset if the late target already was the minimum', async () => {
    const { machine, session, connection, gatt } = await stubborn(
      { ...ERG_ONLY, range: [50, 0, 0x58, 2, 1, 0] },
      105,
    )
    machine.delay = 1_600
    void session.setTargetPower(50)
    await wait(50)
    const end = session.release()
    await wait(3_200)
    expect(await end).toBe('reset')
    expect(session.status.uncertainW).toBeUndefined()
    expect(gatt.connected).toBe(true)
    expect(machine.writes()).toEqual([target(50), RESET])
    machine.delay = 0
    await connection.disconnect()
  })

  it.each([false, true])('hears a late minimum out, then cuts the link (silent: %s)', async (silent) => {
    const { machine, session, gatt } = await stubborn(ERG_ONLY, 100)
    machine.delay = 1_600
    void session.setTargetPower(105)
    await wait(50)
    if (silent) machine.replies.set(5, [null])
    const end = session.release()
    await wait(silent ? 3_549 : 3_149)
    expect(gatt.connected).toBe(true)
    await wait(1)
    expect(gatt.connected).toBe(false)
    expect(await end).toBe('unconfirmed')
    await wait(20_000)
    expect(machine.writes()).toEqual([target(105), target(0)])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not lend the minimum reply window to Reset when the minimum was refused', async () => {
    const { machine, session, gatt } = await stubborn(ERG_ONLY, 100)
    machine.delay = 1_300
    void session.setTargetPower(105)
    await wait(50)
    machine.replies.set(5, [4])
    machine.replies.set(1, [null])
    const end = session.release()
    await wait(2_999)
    expect(gatt.connected).toBe(true)
    expect(machine.writes()).toEqual([target(105), target(0), RESET])
    await wait(1)
    expect(gatt.connected).toBe(false)
    expect(await end).toBe('unconfirmed')
    expect(session.status.uncertainW).toBe(105)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('caps the additional wait for an unanswered minimum at one second', async () => {
    const { machine, session, gatt } = await stubborn(ERG_ONLY, 100)
    machine.delay = 2_800
    void session.setTargetPower(105)
    await wait(50)
    machine.replies.set(5, [null])
    const end = session.release()
    await wait(3_999)
    expect(gatt.connected).toBe(true)
    expect(machine.writes()).toEqual([target(105), target(0)])
    await wait(1)
    expect(gatt.connected).toBe(false)
    expect(await end).toBe('unconfirmed')
    expect(session.status.uncertainW).toBe(105)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not lend the Reset reply window to a fallback Stop', async () => {
    const { machine, session, gatt } = await stubborn(ERG_ONLY, 105)
    machine.delay = 1_750
    machine.replies.set(1, [4])
    machine.replies.set(8, [null])
    const end = session.release()
    await wait(1_500)
    machine.delay = 250
    await wait(1_499)
    expect(gatt.connected).toBe(true)
    expect(machine.writes()).toEqual([target(0), RESET, [8, 1]])
    await wait(1)
    expect(gatt.connected).toBe(false)
    expect(await end).toBe('unconfirmed')
    expect(session.status.uncertainW).toBe(105)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([0, 5, 25])(
    'replaces an in-flight 105 W by the minimum (%d W) before Reset on a slow trainer',
    async (minW) => {
      const { machine, session, connection, gatt } = await stubborn(
        {
          ...ERG_ONLY,
          range: [minW, 0, 0x58, 2, 5, 0],
        },
        100,
      )
      machine.delay = 900
      const change = session.setTargetPower(105)
      await wait(50)
      expect(machine.writes()).toEqual([target(105)])
      const end = session.release()
      await wait(2_900)
      expect((await change).result).toBe('ended')
      expect(await end).toBe('reset')
      expect(machine.writes()).toEqual([target(105), target(minW), RESET])
      expect(machine.targetW).toBe(minW)
      expect(session.status.uncertainW).toBeUndefined()
      expect(gatt.connected).toBe(true)
      machine.delay = 0
      await connection.disconnect()
    },
  )

  it.each([
    [800, 50],
    [900, 50],
    [900, 400],
  ])(
    'still replaces a target confirmed only while returning (%i ms, open for %i ms)',
    async (delay, open) => {
      const { machine, session, connection } = await stubborn()
      machine.delay = delay
      const change = session.setTargetPower(105)
      await wait(open)
      const handback = session.release()
      await wait(3_000)
      await change
      expect(await handback).toBe('reset')
      expect(machine.writes()).toEqual([target(105), target(0), RESET])
      expect(machine.targetW).toBe(0)
      expect(session.status.uncertainW).toBeUndefined()
      machine.delay = 0
      await connection.disconnect()
    },
  )

  it('lets go before an intended disconnect', async () => {
    const { machine, connection, gatt } = await stubborn()
    await connection.disconnect()
    expect(machine.writes()).toEqual(RETURN)
    expect(machine.targetW).toBeUndefined()
    expect(gatt.connected).toBe(false)
  })

  it('lets go after an abort while the first target is in flight', async () => {
    const { machine } = trainer()
    machine.keepsTarget = true
    machine.delay = 100
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const options = { event: click(), targetW: 100, signal: caller.signal }
    const rejected = expect(connection.powerControl!.activate(options)).rejects.toMatchObject({
      code: 'aborted',
      handback: 'reset',
    })
    await wait(450)
    expect(machine.log.at(-1)).toEqual(target(100))
    caller.abort()
    await wait(1_000)
    await rejected
    expect(machine.writes()).toEqual([...turnedOn(100), ...RETURN])
    expect(machine.targetW).toBeUndefined()
    await connection.disconnect()
  })
})

describe('interventions around the hand-back', () => {
  /** The first command of the hand-back is on its way and will be answered by hand. */
  async function returning(first = 5) {
    const rig = await active()
    rig.machine.keepsTarget = true
    rig.machine.replies.set(first, [null])
    const handback = rig.session.release()
    await flush()
    expect(rig.machine.writes().at(-1)![0]).toBe(first)
    return { ...rig, handback }
  }

  it.each([
    { name: 'the safety key', packet: [0x03] },
    { name: 'a reset', packet: [0x01] },
    { name: 'a pause', packet: [0x02, 2] },
    { name: 'a resistance level', packet: [0x07, 50] },
    { name: 'a foreign simulation', packet: [0x12, 0, 0, 0xf4, 1, 40, 51] },
    { name: 'a simulation just like ours', packet: [0x12, 0, 0, 0, 0, 0, 0] },
    { name: 'a foreign target', packet: [0x08, 200, 0], uncertainW: 200 },
  ])('skips the simulation after $name, and claims no clean return', async (row) => {
    const { machine, status, session, connection, handback } = await returning()
    status.notify(...row.packet)
    machine.targetW = 0
    machine.answer(5, 1)
    expect(await handback).toBe('not-held')
    expect(machine.writes()).toEqual([target(0), RESET])
    // The lowest target is confirmed, so only a foreign one can be left.
    expect(session.status).toMatchObject({ reason: 'released', uncertainW: row.uncertainW })
    await connection.disconnect()
  })

  it('names our target if the lowest one is refused after an intervention', async () => {
    const { machine, status, session, connection, handback } = await returning()
    status.notify(0x03)
    machine.answer(5, 4)
    expect(await handback).toBe('not-held')
    expect(machine.writes()).toEqual([target(0), RESET])
    expect(session.status.uncertainW).toBe(150)
    await connection.disconnect()
  })

  it('adds nothing of its own if the intervention comes while a command is in flight', async () => {
    const { machine, status, session, connection } = await active()
    machine.replies.set(5, [null])
    void session.setTargetPower(180)
    await flush()
    const handback = session.release()
    status.notify(0x07, 50)
    machine.answer(5, 1)
    expect(await handback).toBe('not-held')
    expect(machine.writes()).toEqual([target(180), RESET])
    expect(session.status.uncertainW).toBe(180)
    await connection.disconnect()
  })

  it('asks again right before a write that had to wait for its turn', async () => {
    const { machine, point, status, session, connection } = await active()
    let free!: () => void
    point.writeValueWithResponse.mockImplementationOnce(() => new Promise((resolve) => (free = resolve)))
    const change = session.setTargetPower(180)
    await flush()
    point.notify(0x80, 5, 1) // Confirmed, but the browser still holds the GATT lane.
    expect(await change).toMatchObject({ result: 'confirmed' })
    const handback = session.release()
    await flush()
    expect(machine.writes()).toEqual([])
    status.notify(0x03)
    free()
    expect(await handback).toBe('not-held')
    expect(machine.writes()).toEqual([RESET])
    expect(session.status.uncertainW).toBe(180)
    await connection.disconnect()
  })

  it.each([
    { watts: 0, delay: 3_000, echo: false },
    { watts: 60, delay: 2_999, echo: true },
    { watts: 65, delay: 2_999, echo: false },
    { watts: 60, delay: 3_000, echo: false },
  ])('checks $watts W at $delay ms before the first return write', async ({ watts, delay, echo }) => {
    const { machine, point, status, session, connection } = await active({}, 60)
    await wait(delay)
    let free!: () => void
    point.writeValueWithResponse.mockImplementationOnce(() => new Promise((resolve) => (free = resolve)))
    const change = session.setTargetPower(180)
    await flush()
    point.notify(0x80, 5, 1)
    expect(await change).toMatchObject({ result: 'confirmed' })
    const returned = session.release()
    await flush()
    // Power is already confirmed but the browser still holds the GATT write.
    status.notify(0x08, watts, 0)
    free()
    expect(await returned).toBe(echo ? 'reset' : 'not-held')
    expect(machine.writes()).toEqual(echo ? RETURN : [RESET])
    expect(session.status.uncertainW).toBe(echo ? undefined : 180)
    await connection.disconnect()
  })

  it('retains the reported load when a higher pending command is refused during return', async () => {
    const { machine, status, session, connection } = await active({}, 280)
    await session.setTargetPower(60)
    await wait(12_000)
    machine.log.length = 0
    machine.replies.set(5, [null, 4])
    void session.setTargetPower(300)
    await flush()
    const returned = session.release()
    status.notify(0x08, 19, 1) // 275 W, close to the superseded 280 W but never sent.
    machine.answer(5, 4)
    expect(await returned).toBe('not-held')
    expect(session.status.uncertainW).toBe(275)
    expect(machine.writes()).toEqual([target(300), RESET])
    await connection.disconnect()
  })

  it.each([1, 2])('matches %i minimum reports to only one return write', async (count) => {
    const { machine, status, session, connection } = await active({ range: [25, 0, 88, 2, 5, 0] })
    await wait(3000)
    machine.replies.set(5, [null])
    const handback = session.release()
    await flush()
    expect(machine.writes()).toEqual([target(25)])
    for (let i = 0; i < count; i++) status.notify(0x08, 25, 0)
    machine.answer(5, 1)
    expect(await handback).toBe(count === 1 ? 'reset' : 'not-held')
    expect(machine.writes()).toEqual(count === 1 ? [target(25), FLAT, RESET] : [target(25), RESET])
    expect(session.status.uncertainW).toBeUndefined()
    await connection.disconnect()
  })

  it('takes the echoes of its own commands for what they are', async () => {
    const { machine, status, session, connection } = await active()
    await session.setTargetPower(105)
    machine.log.length = 0
    machine.replies.set(5, [null]).set(0x11, [null]).set(1, [null])
    const handback = session.release()
    await flush()
    status.notify(0x08, 150, 0) // The target before, late.
    status.notify(0x08, 105, 0)
    status.notify(0x08, 0, 0)
    machine.answer(5, 1)
    await flush()
    status.notify(0x12, 0, 0, 0, 0, 0, 0)
    machine.answer(0x11, 1)
    await flush()
    status.notify(0x01)
    status.notify(0x08, 0, 0)
    status.notify(0x07, 0)
    machine.answer(1, 1)
    expect(await handback).toBe('reset')
    expect(machine.writes()).toEqual(RETURN)
    expect(session.status.uncertainW).toBeUndefined()
    await connection.disconnect()
  })

  it.each([
    { name: 'the safety key', packet: [0x03], uncertainW: undefined },
    { name: 'a target the trainer goes on with', packet: [0x08, 200, 0], uncertainW: 200 },
  ])('does not take $name for an echo of Reset', async ({ packet, uncertainW }) => {
    const { machine, status, session, connection, handback } = await returning(1)
    status.notify(...packet)
    machine.answer(1, 1)
    expect(await handback).toBe('not-held')
    expect(session.status.uncertainW).toBe(uncertainW)
    await connection.disconnect()
  })

  it.each([275, 280, 285])(
    'treats a new %i W report near an old load as an intervention before releasing',
    async (watts) => {
      const { connection, session, machine, status, changes } = await active({}, 280)
      await session.setTargetPower(60)
      await wait(12_000)
      machine.replies.set(1, [null])
      machine.log.length = 0
      status.notify(0x08, watts & 255, watts >> 8)
      await wait(100)
      const returned = session.release()
      await flush()
      expect(changes.at(-1)).toMatchObject({ phase: 'releasing', uncertainW: watts })
      expect(machine.writes()).toEqual([RESET])
      status.notify(0x08, 60, 0)
      machine.answer(1, 1)
      expect(await returned).toBe('not-held')
      expect(session.status.uncertainW).toBe(watts)
      await connection.disconnect()
    },
  )

  it.each([1, 4])(
    'skips simulation after an intervention during the minimum (answer %i)',
    async (code) => {
      const { connection, session, machine, status } = await active({}, 280)
      await session.setTargetPower(60)
      await wait(12_000)
      machine.replies.set(5, [null])
      machine.log.length = 0
      const returned = session.release()
      await flush()
      status.notify(0x08, 24, 1) // 280 W again
      status.notify(0x08, 0, 0) // The minimum report alone cannot prove replacement.
      expect(session.status.uncertainW).toBe(280)
      machine.answer(5, code)
      expect(await returned).toBe('not-held')
      expect(machine.writes()).toEqual([target(0), RESET])
      expect(session.status.uncertainW).toBe(code === 1 ? undefined : 280)
      await connection.disconnect()
    },
  )

  it.each(['before', 'during'])(
    'also leaves a lower new target alone when it matches a stale command (%s return)',
    async (when) => {
      const { connection, session, machine, status } = await active({}, 60)
      await session.setTargetPower(150)
      await wait(12_000)
      machine.replies.set(5, [null])
      machine.log.length = 0
      if (when === 'before') status.notify(0x08, 60, 0)
      const returned = session.release()
      await flush()
      // Answer any pending minimum so an incorrect extra write cannot stall the test.
      if (machine.writes()[0]?.[0] === 5) {
        if (when === 'during') status.notify(0x08, 60, 0)
        machine.answer(5, 4)
      }
      expect(await returned).toBe('not-held')
      expect(machine.writes()).toEqual(when === 'before' ? [RESET] : [target(0), RESET])
      expect(session.status.uncertainW).toBe(150)
      await connection.disconnect()
    },
  )

  it('distinguishes a new load after Reset from a short-lived target before it', async () => {
    const { connection, session, status, machine } = await active({ features: 8 }, 280)
    await session.setTargetPower(60)
    machine.replies.set(5, [4])
    expect(await session.release()).toBe('not-held')
    expect(session.status.uncertainW).toBe(60)
    status.notify(0x08, 24, 1)
    expect(connection.powerControl!.activationW).toBeUndefined()
    const caller = new AbortController()
    machine.replies.set(0, [5])
    await expect(
      connection.powerControl!.activate({ event: click(), signal: caller.signal, targetW: 60 }),
    ).rejects.toMatchObject({ uncertainW: 280 })
    await connection.disconnect()
  })

  it('respects a foreign target reported just before turning off', async () => {
    const { machine, status, session, connection } = await active()
    status.notify(0x08, 200, 0)
    await wait(1_000)
    expect(await session.release()).toBe('not-held')
    expect(machine.writes()).toEqual([RESET])
    expect(session.status).toMatchObject({ reason: 'released', uncertainW: 200 })
    await connection.disconnect()
  })

  it.each([
    { name: 'the target before', packets: [[0x08, 150, 0]] },
    {
      name: 'a foreign target that is already gone',
      packets: [
        [0x08, 200, 0],
        [0x08, 120, 0],
      ],
    },
  ])('lets go completely after $name', async ({ packets }) => {
    const { machine, status, session, connection } = await active()
    await session.setTargetPower(120)
    machine.log.length = 0
    for (const packet of packets) status.notify(...packet)
    expect(await session.release()).toBe('reset')
    expect(machine.writes()).toEqual(RETURN)
    await connection.disconnect()
  })

  it.each([true, false])(
    'keeps a reported load on an aborted Start, even before our first write (abort first %s)',
    async (abortFirst) => {
      const { machine, status } = trainer()
      machine.replies.set(7, [null])
      const link = await connectTrainer(vi.fn(), vi.fn())
      const caller = new AbortController()
      const rejected = expect(
        link.powerControl!.activate({ event: click(), targetW: 90, signal: caller.signal }),
      ).rejects.toMatchObject({ code: 'aborted', handback: 'not-held', uncertainW: 110 })
      await flush()
      if (abortFirst) caller.abort()
      status.notify(0x08, 110, 0)
      if (!abortFirst) caller.abort()
      machine.answer(7, 1)
      await rejected
      expect(machine.writes()).toEqual([...CLEAR, START, RESET])
      await link.disconnect()
    },
  )

  it.each([true, false])(
    'does not dismiss a reported old load between writing the minimum and its answer (lower report %s)',
    async (lower) => {
      const { machine, status, session, connection } = await active()
      await vi.advanceTimersByTimeAsync(20_000)
      machine.replies.set(5, [null])
      const returned = session.release()
      await flush()
      status.notify(0x08, 150, 0)
      if (lower) status.notify(0x08, 0, 0)
      machine.answer(5, 1)
      // A late second controller can set the same power. A later low reading
      // settles the warning, but cannot turn that report into our own echo.
      expect(await returned).toBe('not-held')
      expect(session.status.uncertainW).toBe(lower ? undefined : 150)
      await connection.disconnect()
    },
  )

  it.each([
    { targetW: 25, elapsed: 0, report: 280, next: undefined },
    { targetW: 25, elapsed: 12_000, report: 280, next: undefined },
    { targetW: 60, elapsed: 0, report: 280, next: 60 },
    { targetW: 60, elapsed: 12_000, report: 280, next: 279 },
    { targetW: 60, elapsed: 12_000, report: 279, next: undefined },
  ])(
    'reports a previous $report W load returning after $elapsed ms at $targetW W, even before Reset answers',
    async ({ targetW, elapsed, report, next }) => {
      const { machine, session, status, changes, connection } = await active(
        { features: 8, range: [25, 0, 88, 2, 1, 0] },
        280,
      )
      machine.keepsTarget = true
      await session.setTargetPower(targetW)
      await wait(elapsed)
      machine.replies.set(1, [null])
      if (targetW > 25) machine.replies.set(5, [null])
      const end = session.release()
      await flush()
      machine.targetW = report
      status.notify(0x08, report & 255, report >> 8)
      if (next !== undefined) status.notify(0x08, next & 255, next >> 8)
      expect(changes.at(-1)).toMatchObject({ phase: 'releasing', uncertainW: report })
      if (targetW > 25) {
        machine.answer(5, 4)
        await flush()
      }
      machine.answer(1, 1)
      expect(await end).toBe('not-held')
      expect(session.status.uncertainW).toBe(machine.targetW)
      await connection.disconnect()
    },
  )

  it('does not rearm the pedals at minimum after a higher target returns during Reset', async () => {
    const { machine, status } = trainer({ features: 8, range: [25, 0, 88, 2, 5, 0] })
    const link = await connectTrainer(vi.fn(), vi.fn())
    await link.powerControl!.inspect()
    const approval = link.powerControl!.authorizeWorkout!(click(), 300, new AbortController().signal)
    const intent = (targetW: number) => ({ targetW, signal: new AbortController().signal })
    const session = await approval.start(intent(280))
    await session.setTargetPower(25)
    await wait(12_000)
    expect(approval.coast()).toBe(true)
    machine.replies.set(1, [null])
    const end = session.release()
    await flush()
    status.notify(0x08, 24, 1)
    machine.answer(1, 1)
    expect(await end).toBe('not-held')
    const sent = machine.writes()
    await expect(approval.start(intent(25))).rejects.toBeInstanceOf(PowerControlError)
    expect(machine.writes()).toEqual(sent)
    await link.disconnect()
  })

  it.each([0, 3_001])(
    'keeps listening for a replaced load %i ms after Reset at minimum',
    async (after) => {
      const { machine, status } = trainer({ features: 8, range: [25, 0, 88, 2, 5, 0] })
      const link = await connectTrainer(vi.fn(), vi.fn())
      await link.powerControl!.inspect()
      const approval = link.powerControl!.authorizeWorkout!(click(), 300, new AbortController().signal)
      const onResidual = vi.fn()
      const intent = (targetW: number) => ({ targetW, signal: new AbortController().signal, onResidual })
      const session = await approval.start(intent(280))
      await session.setTargetPower(25)
      expect(approval.coast()).toBe(true)
      expect(await session.release()).toBe('reset')
      const sent = machine.writes()
      await wait(after)
      status.notify(0x08, 24, 1)
      expect(onResidual).toHaveBeenCalledWith(280)
      await expect(approval.start(intent(25))).rejects.toMatchObject({ code: 'overridden' })
      expect(machine.writes()).toEqual(sent)
      await link.disconnect()
    },
  )

  it.each([25, 60])(
    'keeps a reported increase beyond %i W even if its answer is a refusal',
    async (low) => {
      const { machine, status, session, connection } = await active(
        { features: 8, range: [25, 0, 88, 2, 5, 0] },
        low,
      )
      machine.replies.set(5, [null, 4])
      const pending = session.setTargetPower(280)
      await flush()
      const end = session.release()
      status.notify(0x08, 24, 1)
      machine.answer(5, 4)
      await pending
      expect(await end).toBe('not-held')
      expect(session.status.uncertainW).toBe(280)
      await connection.disconnect()
    },
  )

  it('retains the old target reported during the first Reset if Start is interrupted', async () => {
    const { machine, status } = trainer()
    machine.replies.set(1, [null]).set(7, [null])
    const link = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const rejected = expect(
      link.powerControl!.activate({ event: click(), targetW: 90, signal: caller.signal }),
    ).rejects.toMatchObject({ code: 'aborted', handback: 'not-held', uncertainW: 110 })
    await flush()
    status.notify(0x08, 110, 0)
    machine.answer(1, 1)
    await flush()
    expect(machine.writes().at(-1)).toEqual(START)
    caller.abort()
    machine.answer(7, 1)
    await rejected
    expect(machine.writes()).toEqual([...CLEAR, START, RESET])
    await link.disconnect()
  })

  it('accepts a reset to zero if no target has been written yet', async () => {
    const { machine, status } = trainer()
    machine.replies.set(7, [null]).set(0x11, [4])
    const connection = await connectTrainer(vi.fn(), vi.fn())
    const caller = new AbortController()
    const onReset = vi.fn()
    const options = { event: click(), targetW: 100, signal: caller.signal, onReset }
    const rejected = expect(connection.powerControl!.activate(options)).rejects.toMatchObject({
      code: 'aborted',
      handback: 'reset',
      uncertainW: undefined,
    })
    await flush()
    caller.abort()
    status.notify(0x01) // Late echoes of the Reset before Start, with its defaults.
    status.notify(0x08, 0, 0)
    machine.answer(7, 1)
    await rejected
    expect(machine.writes()).toEqual([...CLEAR, START, FLAT, RESET])
    expect(onReset).toHaveBeenCalledTimes(2)
    await connection.disconnect()
  })

  it('does not count a repeated pause as another intervention', async () => {
    const { machine, status, session, connection } = await active()
    machine.replies.set(5, [null])
    status.notify(0x02, 2)
    await flush()
    status.notify(0x02, 2)
    machine.answer(5, 1)
    await flush()
    expect(machine.writes()).toEqual(RETURN)
    expect(session.status).toMatchObject({ reason: 'stopped-on-device', handback: 'reset' })
    await connection.disconnect()
  })
})

describe('late echo of our own ride without load', () => {
  const ECHO = [0x12, 0, 0, 0, 0, 0, 0]
  async function again(pauseMs = 0) {
    const rig = await active()
    await rig.session.release()
    await wait(pauseMs)
    const next = await rig.connection.powerControl!.activate({ ...press(), targetW: 120 })
    return { ...rig, next }
  }

  it('does not end the next session, but only once', async () => {
    const { status, next, connection } = await again()
    status.notify(...ECHO)
    await flush()
    expect(next.status).toMatchObject({ phase: 'active', confirmedW: 120 })
    status.notify(...ECHO)
    await flush()
    expect(next.status).toMatchObject({ phase: 'ended', reason: 'overridden' })
    await connection.disconnect()
  })

  it.each([
    { name: 'with a grade', pauseMs: 0, packet: [0x12, 0, 0, 100, 0, 0, 0] },
    { name: 'without its values', pauseMs: 0, packet: [0x12] },
    { name: 'after more than three seconds', pauseMs: 3_000, packet: ECHO },
  ])('is a foreign one $name', async ({ pauseMs, packet }) => {
    const { status, next, connection } = await again(pauseMs)
    status.notify(...packet)
    await flush()
    expect(next.status).toMatchObject({ phase: 'ended', reason: 'overridden' })
    await connection.disconnect()
  })
})

describe('time limit of the hand-back across a sleep of the computer', () => {
  /** Wakes with the answer to `op` as the first event, before any timer. */
  async function wake(op: number, clock: 'both' | 'wall' | 'steady') {
    const rig = await active()
    rig.machine.replies.set(op, [null])
    const handback = rig.session.release()
    await flush()
    const sent = rig.machine.writes()
    const now = performance.now()
    if (clock !== 'steady') vi.setSystemTime(Date.now() + 600_000)
    if (clock !== 'wall') vi.spyOn(performance, 'now').mockImplementation(() => now + 600_000)
    rig.machine.answer(op, op === 1 ? 4 : 1)
    await flush()
    vi.restoreAllMocks()
    return { ...rig, handback, sent }
  }

  it.each(
    [5, 0x11, 1].flatMap((op) => (['both', 'wall', 'steady'] as const).map((clock) => ({ op, clock }))),
  )('writes nothing after op code $op if $clock went on', async ({ op, clock }) => {
    const { machine, session, gatt, handback, sent } = await wake(op, clock)
    expect(sent.at(-1)![0]).toBe(op)
    expect(await handback).toBe('unconfirmed')
    expect(gatt.connected).toBe(false)
    expect(session.status.uncertainW).toBe(150)
    await wait(60_000)
    expect(machine.writes()).toEqual(sent)
  })

  it('is not extended by a wall clock that is set back', async () => {
    const { machine, session, gatt } = await active()
    machine.replies.set(5, [null])
    const handback = session.release()
    vi.setSystemTime(Date.now() - 3_600_000)
    await wait(3_000)
    expect(await handback).toBe('unconfirmed')
    expect(gatt.connected).toBe(false)
    expect(machine.writes()).toEqual([target(0)])
  })
})

/** Assumed from the FTMS wording and the report that 105 W stayed after turning off. The real
 * messages of a D1000 have not been recorded. */
describe('workout approval on a trainer that echoes everything and holds its target', () => {
  async function ride() {
    const rig = trainer()
    rig.machine.keepsTarget = true
    rig.machine.echoOpeningReset = false // This rig sends every echo itself.
    const write = rig.point.writeValueWithResponse.getMockImplementation()!
    const echo = { on: true }
    rig.point.writeValueWithResponse.mockImplementation(async (value) => {
      const reports: Record<number, number[]> = { 1: [1], 5: [8, ...value.slice(1)], 7: [4] }
      reports[0x11] = [0x12, ...value.slice(1)]
      await write(value)
      if (echo.on && reports[value[0]]) rig.status.notify(...reports[value[0]])
    })
    const link = await connectTrainer(vi.fn(), vi.fn())
    const lifetime = new AbortController()
    await link.powerControl!.inspect()
    const approval = link.powerControl!.authorizeWorkout!(click(), 135, lifetime.signal)
    const start = (targetW: number) => approval.start({ targetW, signal: new AbortController().signal })
    const session = await start(105)
    expect(approval.coast()).toBe(true)
    rig.machine.log.length = 0
    return { ...rig, link, approval, start, session, echo }
  }

  it.each([0x11, 1])('does not trust a replaced target reported during op %i', async (op) => {
    const { machine, status, session, start, link } = await ride()
    await wait(20_000)
    machine.replies.set(op, [null])
    const handback = session.release()
    await flush()
    expect(machine.writes().at(-1)?.[0]).toBe(op)
    status.notify(0x08, 105, 0)
    machine.answer(op, 1)
    expect(await handback).toBe('not-held')
    expect(session.status.uncertainW).toBe(105)
    machine.log.length = 0
    await expect(start(95)).rejects.toMatchObject({ code: 'needs-reconnect' })
    expect(machine.writes()).toEqual([])
    await link.disconnect()
  })

  it.each([0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x13])(
    'respects status %i while relieving',
    async (op) => {
      const { machine, status, session, start, link } = await ride()
      machine.replies.set(0x11, [null])
      const handback = session.release()
      await flush()
      status.notify(op, 80, 0)
      machine.answer(0x11, 1)
      expect(await handback).toBe('not-held')
      await expect(start(95)).rejects.toMatchObject({ code: 'needs-reconnect' })
      await link.disconnect()
    },
  )

  it.each([
    [0x07, 40, 0],
    [0x12, 0, 0, 0xf4, 1, 40, 51],
  ])('does not rearm after a load is reported during Reset (%i)', async (...packet) => {
    const { machine, status, session, start, link } = await ride()
    machine.replies.set(1, [null])
    const handback = session.release()
    await flush()
    status.notify(...packet)
    machine.answer(1, 1)
    expect(await handback).toBe('not-held')
    await expect(start(95)).rejects.toMatchObject({ code: 'needs-reconnect' })
    await link.disconnect()
  })

  it('releases 105 W, and starts again once after coasting', async () => {
    const { machine, session, start, link } = await ride()
    expect(await session.release()).toBe('reset')
    expect(machine.writes()).toEqual(RETURN)
    expect(machine.targetW).toBeUndefined()
    await wait(10_000)
    const second = await start(110)
    expect(machine.targetW).toBe(110)
    expect(second.status).toMatchObject({ phase: 'active', confirmedW: 110 })
    expect(await second.release()).toBe('reset')
    await expect(start(110)).rejects.toMatchObject({ code: 'aborted' })
    await link.disconnect()
  })

  it.each([
    { name: 'both steps are refused', replies: [5, 0x11], heldW: 105, uncertainW: 105 },
    { name: 'only the lowest target is refused', replies: [5], heldW: undefined, uncertainW: 105 },
    { name: 'only the simulation is refused', replies: [0x11], heldW: 0 },
  ])('decides about the restart if $name', async ({ replies, heldW, uncertainW }) => {
    const { machine, session, start, link } = await ride()
    for (const op of replies) machine.replies.set(op, [4])
    await session.release()
    expect(machine.writes()).toEqual(RETURN)
    expect(machine.targetW).toBe(heldW)
    expect(session.status.uncertainW).toBe(uncertainW)
    machine.log.length = 0
    if (uncertainW) {
      await expect(start(110)).rejects.toMatchObject({ code: 'needs-reconnect' })
      expect(machine.writes()).toEqual([])
      // Only a new click takes over again.
      const next = await link.powerControl!.activate({ ...press(), targetW: 110 })
      expect(machine.targetW).toBe(110)
      expect(await next.release()).toBe('reset')
    } else expect((await start(110)).status.confirmedW).toBe(110)
    await link.disconnect()
  })

  it.each([
    { name: 'the safety key', packet: [0x03] },
    { name: 'a pause', packet: [0x02, 2] },
    { name: 'a foreign target', packet: [0x08, 200, 0] },
    { name: 'a foreign resistance level', packet: [0x07, 50] },
  ])('does not start again on its own after $name while handing back', async ({ packet }) => {
    const { machine, status, session, start, link } = await ride()
    machine.replies.set(5, [null])
    const handback = session.release()
    await flush()
    status.notify(...packet)
    machine.answer(5, 1)
    expect(await handback).toBe('not-held')
    machine.log.length = 0
    await expect(start(110)).rejects.toMatchObject({ code: 'needs-reconnect' })
    expect(machine.writes()).toEqual([])
    await link.disconnect()
  })

  it('cuts the link after a missing answer and does not try again', async () => {
    const { machine, session, start, link, gatt } = await ride()
    machine.replies.set(5, [null])
    const handback = session.release()
    await wait(3_000)
    expect(await handback).toBe('unconfirmed')
    expect(gatt.connected).toBe(false)
    await expect(start(110)).rejects.toMatchObject({ code: 'disconnected' })
    await expect(link.powerControl!.activate({ ...press(), targetW: 110 })).rejects.toMatchObject({
      code: 'disconnected',
    })
    await wait(60_000)
    expect(machine.writes()).toEqual([target(0)])
  })
})

describe('workout approval while nobody is pedalling', () => {
  type Wait = 'before the first start' | 'while coasting'
  const waits: Wait[] = ['before the first start', 'while coasting']

  async function linked() {
    const rig = trainer()
    const link = await connectTrainer(vi.fn(), vi.fn())
    const control = link.powerControl!
    const lifetime = new AbortController()
    await control.inspect()
    const approve = () => control.authorizeWorkout!(click(), 135, lifetime.signal)
    const intent = (targetW: number) => ({ targetW, signal: new AbortController().signal })
    return { ...rig, link, control, lifetime, approve, intent }
  }

  /** Waits for the pedals with a live status subscription, and has written nothing yet. */
  async function waiting(during: Wait) {
    const rig = await linked()
    let approval: ReturnType<typeof rig.approve>
    if (during === 'while coasting') {
      approval = rig.approve()
      const session = await approval.start(rig.intent(105))
      expect(approval.coast()).toBe(true)
      expect(await session.release()).toBe('reset')
    } else {
      // Only an earlier session on this link can have subscribed to the status.
      const earlier = await rig.control.activate({ ...press(), targetW: 105 })
      expect(await earlier.release()).toBe('reset')
      approval = rig.approve()
    }
    rig.machine.log.length = 0
    return { ...rig, approval, start: (targetW = 110) => approval.start(rig.intent(targetW)) }
  }

  const foreign = [
    { name: 'the safety key', packet: [0x03], code: 'stopped-on-device' },
    { name: 'a pause', packet: [0x02, 2], code: 'stopped-on-device' },
    { name: 'a stop', packet: [0x02, 1], code: 'stopped-on-device' },
    { name: 'a lost permission', packet: [0xff], code: 'permission-lost' },
    { name: 'a foreign target', packet: [0x08, 200, 0], code: 'overridden' },
    { name: 'a resistance level', packet: [0x07, 50], code: 'overridden' },
    { name: 'a foreign simulation', packet: [0x12, 0, 0, 0xf4, 1, 40, 51], code: 'overridden' },
    { name: 'a spin-down', packet: [0x14, 1], code: 'overridden' },
    { name: 'a cadence target', packet: [0x15, 180, 0], code: 'overridden' },
    { name: 'a distance target', packet: [0x0d, 0x10, 0x27, 0], code: 'overridden' },
  ]
  const late = [
    { name: 'a reset', packet: [0x01], code: 'reset-on-device' },
    { name: 'the old target', packet: [0x08, 105, 0], code: 'overridden' },
    { name: 'the lowest target', packet: [0x08, 0, 0], code: 'overridden' },
    { name: 'a simulation just like ours', packet: [0x12, 0, 0, 0, 0, 0, 0], code: 'overridden' },
  ]
  it.each(
    waits.flatMap((during) => [
      ...foreign.map((row) => ({ ...row, during, pauseMs: 0 })),
      ...[...foreign, ...late].map((row) => ({ ...row, during, pauseMs: 3_000 })),
    ]),
  )('needs a new click after $name $during, $pauseMs ms on', async (row) => {
    const { machine, status, control, start, link } = await waiting(row.during)
    await wait(row.pauseMs)
    status.notify(...row.packet)
    await wait(1_000)
    await expect(start()).rejects.toMatchObject({ code: row.code, handback: undefined })
    await expect(start()).rejects.toMatchObject({ code: 'aborted' })
    expect(machine.writes()).toEqual([])
    await control.activate({ ...press(), targetW: 90 })
    expect(machine.targetW).toBe(90)
    await link.disconnect()
  })

  it('stays revoked although the trainer goes on as if nothing had happened', async () => {
    const { machine, status, start, link } = await waiting('while coasting')
    status.notify(0x03)
    status.notify(0x04)
    status.notify(0x08, 0, 0)
    await expect(start()).rejects.toMatchObject({ code: 'stopped-on-device' })
    expect(machine.writes()).toEqual([])
    await link.disconnect()
  })

  it.each(waits)('does not rearm on hearing even a recent replaced target, %s', async (during) => {
    const { machine, status, start, link } = await waiting(during)
    status.notify(0x08, 105, 0)
    await expect(start()).rejects.toMatchObject({ code: 'overridden' })
    expect(machine.writes()).toEqual([])
    await link.disconnect()
  })

  it.each(waits)('takes late echoes of its own return for what they are, %s', async (during) => {
    const { machine, status, start, link } = await waiting(during)
    status.notify(0x08, 0, 0)
    status.notify(0x12, 0, 0, 0, 0, 0, 0)
    status.notify(0x01)
    status.notify(0x07, 0) // A default restored by Reset.
    status.notify(0x04) // Many trainers report this as soon as the pedals turn.
    await wait(10_000)
    expect((await start()).status).toMatchObject({ phase: 'active', confirmedW: 110 })
    expect(machine.writes()).toEqual(turnedOn(110))
    await link.disconnect()
  })

  it.each([
    { name: 'Reset', packet: [0x01], code: 'reset-on-device' },
    { name: 'the old target', packet: [0x08, 105, 0], code: 'overridden' },
    { name: 'the ride without load', packet: [0x12, 0, 0, 0, 0, 0, 0], code: 'overridden' },
  ])('counts the echo of $name only once', async ({ packet, code }) => {
    const { machine, status, start, link } = await waiting('while coasting')
    status.notify(...packet)
    status.notify(...packet)
    await expect(start()).rejects.toMatchObject({ code })
    expect(machine.writes()).toEqual([])
    await link.disconnect()
  })

  it.each([
    { when: 'first request', op: 0, after: 0, echo: false },
    { when: 'Reset', op: 1, after: 0, echo: true },
    { when: 'second request', op: 0, after: 0, echo: true },
    { when: 'Start', op: 7, after: 0, echo: true },
    { when: 'just in time', op: 7, after: 2999, echo: false, allowed: true },
    { when: 'at the deadline', op: 7, after: 3000, echo: false },
    { when: 'late during Reset', op: 1, after: 3001, echo: false },
  ])(
    'recognises only one timely Reset echo on restart ($when)',
    async ({ when, op, after, echo, allowed }) => {
      const { machine, status, start, link } = await waiting('while coasting')
      machine.echoOpeningReset = false
      await wait(4000)
      if (when === 'second request') machine.replies.set(1, [LOST])
      else machine.replies.set(op, [LOST])
      const result = start().then(
        () => 'active',
        (e: PowerControlError) => e.code,
      )
      await flush()
      if (echo) status.notify(1)
      if (when === 'second request') {
        machine.replies.set(0, [LOST])
        machine.answer(1, 1)
        await flush()
      }
      const beforeStart = op === 7 && !echo ? 2000 : 0
      await wait(beforeStart)
      expect(machine.log.at(-1)).toEqual([op])
      await wait(after - beforeStart)
      const before = machine.log.length
      status.notify(1)
      machine.answer(op, 1)
      expect(await result).toBe(allowed ? 'active' : 'reset-on-device')
      if (allowed) expect(machine.writes()).toEqual(turnedOn(110))
      else {
        await expect(start()).rejects.toBeInstanceOf(PowerControlError)
        expect(machine.log.slice(before).every(([command]) => command === 1)).toBe(true)
      }
      await link.disconnect()
    },
  )

  it.each([
    [8, 24, 1],
    [7, 40, 0],
    [0x12, 0, 0, 20, 0, 0, 0],
    [0x14, 1],
  ])('does not add a target after a new device setting during restart Start (%i)', async (...packet) => {
    const { machine, status, start, link } = await waiting('while coasting')
    machine.replies.set(7, [LOST])
    const result = expect(start()).rejects.toMatchObject({
      code: 'overridden',
      ...(packet[0] === 8 && { uncertainW: 280 }),
    })
    await flush()
    status.notify(...packet)
    machine.answer(7, 1)
    await result
    expect(machine.writes()).toEqual([...CLEAR, START, RESET])
    await link.disconnect()
  })

  it.each(['before', 'after', 'duplicate', 'pause after', 'pause before'])(
    'orders the final Reset echo and pause at the indication itself (%s)',
    async (when) => {
      const { machine, status, approve, intent, link } = await linked()
      const ticket = approve()
      const session = await ticket.start(intent(110))
      expect(ticket.coast()).toBe(true)
      machine.replies.set(1, [LOST])
      const end = session.release()
      await flush()
      const notify = () => (when.startsWith('pause') ? status.notify(2, 2) : status.notify(1))
      if (!when.includes('after')) notify()
      machine.answer(1, 1)
      if (!when.includes('before')) notify()
      await end
      machine.log.length = 0
      if (when === 'duplicate' || when === 'pause after') {
        await expect(ticket.start(intent(110))).rejects.toBeInstanceOf(PowerControlError)
        expect(machine.log).toEqual([])
      } else expect((await ticket.start(intent(110))).status.confirmedW).toBe(110)
      await link.disconnect()
    },
  )

  it.each([
    { packet: [7, 40, 0], ms: 10, count: 1 },
    { packet: [7, 40], ms: 2999, count: 2 },
    { packet: [7, 40], ms: 3000, count: 1 },
    { packet: [8, 24, 1], ms: 10, count: 1 },
    { packet: [2, 2], ms: 10, count: 2 },
    { packet: [255], ms: 3000, count: 1 },
  ])(
    'refuses another setting during restart Reset ($packet, $count at $ms ms)',
    async ({ packet, ms, count }) => {
      const { machine, status, start, link } = await waiting('while coasting')
      machine.replies.set(1, [LOST])
      const result = expect(start()).rejects.toBeInstanceOf(PowerControlError)
      await wait(ms)
      expect(machine.log).toEqual([REQUEST, RESET])
      for (let i = 0; i < count; i++) status.notify(...packet)
      machine.answer(1, 1)
      await result
      expect(machine.log).toEqual([REQUEST, RESET])
      await link.disconnect()
    },
  )

  it('does not wait for an echo that came during the return', async () => {
    const { machine, status, approve, intent, link } = await linked()
    const approval = approve()
    const session = await approval.start(intent(105))
    approval.coast()
    machine.replies.set(1, [null])
    const handback = session.release()
    await flush()
    status.notify(0x01)
    machine.answer(1, 1)
    expect(await handback).toBe('reset')
    status.notify(0x01)
    await expect(approval.start(intent(110))).rejects.toMatchObject({ code: 'reset-on-device' })
    await link.disconnect()
  })

  it.each(
    waits.flatMap((during) =>
      [
        { name: 'the safety key', packet: [0x03], code: 'stopped-on-device' },
        { name: 'a pause', packet: [0x02, 2], code: 'stopped-on-device' },
        { name: 'a foreign target', packet: [0x08, 200, 0], code: 'overridden' },
        { name: 'a lost permission', packet: [0xff], code: 'permission-lost' },
      ].map((row) => ({ ...row, during })),
    ),
  )('gives up a start already on its way after $name, $during', async ({ during, packet, code }) => {
    const { machine, status, start, link } = await waiting(during)
    machine.delay = 100
    const rejected = expect(start()).rejects.toMatchObject({ code })
    await wait(50)
    expect(machine.writes()).toEqual([REQUEST])
    status.notify(...packet)
    await wait(5_000)
    await rejected
    expect(machine.writes()).toEqual([REQUEST, RESET])
    machine.delay = 0
    await link.disconnect()
  })

  it.each([
    { name: 'the safety key', packet: [0x03], starts: false },
    { name: 'a pause', packet: [0x02, 2], starts: false },
    { name: 'the echo of Reset', packet: [0x01], starts: true },
    { name: 'a restored default', packet: [0x07, 50], starts: true },
  ])('tells $name from the Reset before Start', async ({ packet, starts }) => {
    const { machine, status, start, link } = await waiting('while coasting')
    machine.echoOpeningReset = false
    machine.delay = 100
    const outcome = start().then(
      () => 'active',
      (error) => error.code,
    )
    await wait(250) // The second Request Control is on its way.
    expect(machine.writes()).toEqual(CLEAR)
    status.notify(...packet)
    await wait(5_000)
    expect(await outcome).toBe(starts ? 'active' : 'stopped-on-device')
    expect(machine.writes()).toEqual(starts ? turnedOn(110) : [...CLEAR, RESET])
    machine.delay = 0
    await link.disconnect()
  })

  it.each(waits.flatMap((during) => (['wall', 'steady'] as const).map((clock) => ({ during, clock }))))(
    'expires after 90 s $during if only the $clock clock went on',
    async ({ during, clock }) => {
      for (const [ms, code] of [
        [89_000, undefined],
        [90_000, 'expired'],
      ] as const) {
        const { machine, start, link } = await waiting(during)
        const now = performance.now()
        if (clock === 'wall') vi.setSystemTime(Date.now() + ms)
        else vi.spyOn(performance, 'now').mockImplementation(() => now + ms)
        const outcome = start().then(
          () => undefined,
          (error) => error.code,
        )
        await flush()
        expect(await outcome).toBe(code)
        expect(machine.writes()).toEqual(code ? [] : turnedOn(110))
        vi.restoreAllMocks()
        await link.disconnect()
      }
    },
  )

  it.each(waits)('is not extended by a wall clock that is set back, %s', async (during) => {
    const { machine, start, link } = await waiting(during)
    vi.setSystemTime(Date.now() - 3_600_000)
    await wait(90_000)
    await expect(start()).rejects.toMatchObject({ code: 'expired' })
    expect(machine.writes()).toEqual([])
    await link.disconnect()
  })

  it('starts nothing after a sleep in the middle of turning on', async () => {
    const { machine, start, link } = await waiting('while coasting')
    machine.replies.set(0, [null])
    const rejected = expect(start()).rejects.toMatchObject({ code: 'expired', handback: 'reset' })
    await flush()
    vi.setSystemTime(Date.now() + 600_000)
    machine.permitted = true
    machine.answer(0, 1)
    await flush()
    await rejected
    expect(machine.writes()).toEqual([REQUEST, RESET])
    await link.disconnect()
  })

  it('neither writes nor subscribes for a first approval, so it cannot hear the trainer yet', async () => {
    const { machine, point, status, approve, intent, link } = await linked()
    const approval = approve()
    await wait(60_000)
    for (const characteristic of [status, point]) {
      expect(characteristic.startNotifications).not.toHaveBeenCalled()
      expect(getEventListeners(characteristic, 'characteristicvaluechanged')).toHaveLength(0)
    }
    expect(machine.writes()).toEqual([])
    await approval.start(intent(80))
    expect(machine.writes()).toEqual(turnedOn(80))
    await link.disconnect()
  })

  it('has no permission left once the link was lost, not even on the next one', async () => {
    const { machine, status, start, drop, link } = await waiting('while coasting')
    drop()
    const next = await link.reconnect!(vi.fn(), vi.fn())
    await expect(start()).rejects.toMatchObject({ code: 'disconnected' })
    await wait(1_000)
    expect(machine.writes()).toEqual([])
    expect(getEventListeners(status, 'characteristicvaluechanged')).toHaveLength(0)
    await next.disconnect()
  })

  it('leaves no listeners behind, whether it starts, fails or is cancelled', async () => {
    const { status, point, approve, lifetime, intent, link } = await linked()
    const listeners = () =>
      [status, point].map((c) => getEventListeners(c, 'characteristicvaluechanged').length)
    status.startNotifications.mockRejectedValueOnce(new DOMException('Denied', 'NetworkError'))
    await expect(approve().start(intent(80))).rejects.toMatchObject({ code: 'failed' })
    expect(listeners()).toEqual([0, 0])
    for (let round = 0; round < 3; round++) {
      const approval = approve()
      const session = await approval.start(intent(80))
      approval.coast()
      await session.release()
      if (round) status.notify(0x03)
      await approval.start(intent(80)).then(
        (next) => next.release(),
        () => {},
      )
      expect(listeners()).toEqual([1, 1])
    }
    approve()
    lifetime.abort()
    expect(getEventListeners(lifetime.signal, 'abort')).toHaveLength(0)
    await link.disconnect()
    expect(listeners()).toEqual([0, 0])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('highest possible target', () => {
  it.each([
    'abort before target',
    'GATT',
    'loss',
    'denied',
    'timeout',
    'ambiguous',
    'dropped after echo',
    'reported during write',
    'confirmed',
    'minimum confirmed',
  ])('tracks 280 W until the first replacement is proven (%s)', async (variant) => {
    const { machine, status, point, drop } = trainer({ features: 8 })
    machine.keepsTarget = true
    machine.targetW = 280
    machine.replies.set(7, [LOST])
    const link = await connectTrainer(vi.fn(), vi.fn())
    const ticket = link.powerControl!.authorizeWorkout!(click(), 100, new AbortController().signal)
    const caller = new AbortController()
    const result = ticket.start({ signal: caller.signal, targetW: 60 }).then(
      (session) => session.status,
      (error: PowerControlError) => error,
    )
    await flush()
    expect(machine.writes()).toEqual([...CLEAR, START])
    if (variant !== 'reported during write') status.notify(8, 24, 1)
    if (variant === 'abort before target') caller.abort()
    else if (variant === 'GATT')
      point.writeValueWithResponse.mockRejectedValueOnce(new DOMException('GATT error'))
    else if (variant === 'denied') machine.replies.set(5, [5])
    else if (variant === 'ambiguous') machine.replies.set(5, [2, 4])
    else if (variant === 'minimum confirmed') machine.replies.set(5, [2])
    else if (variant !== 'confirmed') machine.replies.set(5, [null])
    machine.answer(7, 1)
    await flush()
    if (variant === 'reported during write') status.notify(8, 24, 1)
    if (variant === 'dropped after echo' || variant === 'reported during write') {
      status.notify(8, 60, 0)
      drop()
    }
    if (variant === 'loss') status.notify(0xff)
    if (variant === 'timeout') await wait(14_000)
    if (variant === 'confirmed')
      expect(await result).toMatchObject({ confirmedW: 60, uncertainW: undefined })
    else if (variant === 'minimum confirmed') {
      expect(machine.targetW).toBe(0)
      expect(await result).toMatchObject({ handback: 'reset', uncertainW: undefined })
    } else {
      expect(machine.targetW).toBe(280)
      expect(await result).toMatchObject({ uncertainW: 280 })
    }
    await link.disconnect()
  })

  it('names the old target while a lower one is unanswered, and afterwards', async () => {
    const { machine, session, connection } = await active({}, 350)
    machine.replies.set(5, [null])
    void session.setTargetPower(80)
    await flush()
    expect(session.status).toMatchObject({ confirmedW: 350, requestedW: 80, uncertainW: 350 })
    await wait(10_000)
    expect(session.status).toMatchObject({ handback: 'unconfirmed', uncertainW: 350 })
    await connection.disconnect()
  })

  it('names the lower one once the trainer has confirmed it', async () => {
    const { machine, session, connection } = await active({}, 350)
    await session.setTargetPower(80)
    machine.replies.set(1, [4])
    expect(await session.release()).toBe('stopped')
    expect(session.status.uncertainW).toBe(80)
    await connection.disconnect()
  })

  it('includes a higher target that the trainer reports', async () => {
    const { machine, status, session, connection } = await active()
    machine.replies.set(1, [4])
    status.notify(0x08, 0x90, 1)
    await wait(3_000)
    expect(session.status).toMatchObject({ reason: 'overridden', handback: 'stopped', uncertainW: 400 })
    await connection.disconnect()
  })
})

describe('foreign targets', () => {
  it.each(['steady', 'alternating'])(
    'does not let frequent own targets hide %s foreign ones',
    async (kind) => {
      const { status, session, connection } = await active()
      const start = performance.now()
      let watts = 150
      while (session.status.phase === 'active' && performance.now() - start < 60_000) {
        status.notify(0x08, 0x90, 1)
        await wait(1_000)
        watts = 310 - watts
        await session.setTargetPower(watts)
        if (kind === 'alternating') status.notify(0x08, watts, 0)
        await wait(1_000)
      }
      expect(session.status).toMatchObject({ phase: 'ended', reason: 'overridden' })
      expect(performance.now() - start).toBeLessThanOrEqual(12_000)
      await connection.disconnect()
    },
  )

  it('tolerates a trainer that always reports the target before', async () => {
    const { status, session, connection } = await active()
    let before = 150
    for (let watts = 160; watts <= 400; watts += 10) {
      await session.setTargetPower(watts)
      status.notify(0x08, before & 0xff, before >> 8)
      before = watts
      await wait(2_000)
    }
    expect(session.status).toMatchObject({ phase: 'active', confirmedW: 400 })
    await connection.disconnect()
  })

  it.each([0x14, 0x15])('ends on status %i, a spin-down or a cadence target', async (op) => {
    const { machine, status, session, connection } = await active()
    status.notify(op, 1, 0)
    await flush()
    const last = { reason: 'overridden', handback: 'not-held', uncertainW: 150 }
    expect(session.status).toMatchObject(last)
    expect(machine.writes()).toEqual([RESET])
    await connection.disconnect()
  })
})

describe('control point answers across attempts', () => {
  it.each([
    { lost: 220, nextW: 80, residual: 220 },
    { lost: 140, nextW: 90, residual: 150 },
  ])(
    'never credits a delayed $lost W answer to a new $nextW W attempt after a write error',
    async ({ lost, nextW, residual }) => {
      const { machine, point, connection, session } = await active({
        features: 8,
        range: [5, 0, 0x58, 2, 5, 0],
      })
      machine.keepsTarget = true
      // The trainer processes the command. The browser reports a write error and delivers
      // its indication only after Reset and a new click. The new target gets no reply.
      const write = point.writeValueWithResponse.getMockImplementation()!
      machine.replies.set(5, [LOST, null])
      point.writeValueWithResponse.mockImplementationOnce(async (value) => {
        await write(value)
        machine.busy = false
        throw new DOMException('GATT error', 'NetworkError')
      })
      expect(await session.setTargetPower(lost)).toEqual({ result: 'ended', reason: 'failed' })
      expect(await session.release()).toBe('not-held')
      expect(session.status.uncertainW).toBe(residual)
      expect(machine.writes()).toEqual([target(lost), RESET])

      const control = connection.powerControl!
      const attempt = control.activate({ ...press(), targetW: nextW }).then(
        (next) => next.status,
        (error: PowerControlError) => error,
      )
      await flush()
      point.notify(0x80, 5, 1)
      expect(machine.targetW).toBe(lost)
      expect(await attempt).toMatchObject({ code: 'needs-reconnect', uncertainW: residual })
      expect(machine.writes()).toEqual([target(lost), RESET])
      await connection.disconnect()
      const next = await connection.reconnect!(vi.fn(), vi.fn())
      expect(machine.writes()).toEqual([target(lost), RESET])
      machine.replies.clear()
      machine.replies.set(0, [5])
      const activate = () => next.powerControl!.activate({ ...press(), targetW: nextW })
      await expect(activate()).rejects.toMatchObject({ code: 'denied', uncertainW: residual })
      expect((await activate()).status.confirmedW).toBe(nextW)
      expect(machine.targetW).toBe(nextW)
      await next.disconnect()
    },
  )

  it.each([
    { step: 1, sent: [REQUEST], handback: 'not-needed' },
    { step: 2, sent: [REQUEST, RESET], handback: 'not-needed' },
    { step: 3, sent: CLEAR, handback: 'not-needed' },
    { step: 4, sent: [...CLEAR, START, FLAT, RESET], handback: 'reset' },
    { step: 5, sent: [...turnedOn(120), FLAT, RESET], handback: 'not-held' },
    { step: 6, sent: [...turnedOn(120), target(0), RESET], handback: 'not-held' },
    { step: 7, sent: [...turnedOn(120), ...RETURN], handback: 'reset' },
    { step: 8, sent: [...turnedOn(120), ...RETURN, STOP], handback: 'stopped' },
  ])(
    'limits writes to the remaining hand-back after GATT error at step $step',
    async ({ step, sent, handback }) => {
      const { point, gatt } = trainer()
      const connection = await connectTrainer(vi.fn(), vi.fn())
      const control = connection.powerControl!
      const approval = control.authorizeWorkout!(click(), 150, new AbortController().signal)
      const start = () => approval.start({ signal: new AbortController().signal, targetW: 120 })
      const write = point.writeValueWithResponse.getMockImplementation()!
      const attempts: number[][] = []
      point.writeValueWithResponse.mockImplementation(async (value) => {
        attempts.push([...value])
        if (attempts.length === step) throw new DOMException('GATT error', 'NetworkError')
        await write(value)
      })
      if (step <= 5) await expect(start()).rejects.toMatchObject({ code: 'failed', handback })
      else {
        const session = await start()
        expect(approval.coast()).toBe(true)
        expect(await session.release()).toBe(handback)
        await expect(start()).rejects.toMatchObject({ code: 'needs-reconnect' })
      }
      expect(attempts).toEqual(sent)
      point.notify(0x80, sent[step - 1][0], 1)
      await wait(60_000)
      expect(() => control.authorizeWorkout!(click(), 120, new AbortController().signal)).toThrow(
        expect.objectContaining({ code: 'needs-reconnect' }),
      )
      await expect(control.activate({ ...press(), targetW: 120 })).rejects.toMatchObject({
        code: 'needs-reconnect',
      })
      expect(attempts).toEqual(sent)
      expect(gatt.connected).toBe(true)
      await connection.disconnect()
    },
  )

  it('does not repeat a refused initial Reset on an abort while it is outstanding', async () => {
    const { machine } = trainer()
    const connection = await connectTrainer(vi.fn(), vi.fn())
    machine.replies.set(1, [null])
    const caller = new AbortController()
    const attempt = connection.powerControl!.activate({
      event: click(),
      signal: caller.signal,
      targetW: 80,
    })
    await flush()
    caller.abort()
    machine.answer(1, 4)
    await expect(attempt).rejects.toMatchObject({ code: 'aborted', handback: 'not-needed' })
    expect(machine.writes()).toEqual([REQUEST, RESET])
    expect(
      (await connection.powerControl!.activate({ ...press(), targetW: 90 })).status.confirmedW,
    ).toBe(90)
    await connection.disconnect()
  })

  it.each([true, false])(
    'honours late Control Not Permitted during the simulation (silent %s)',
    async (silent) => {
      const { machine, point, session, connection } = await active()
      machine.replies.set(0x11, [null])
      point.writeValueWithResponse.mockRejectedValueOnce(new DOMException('GATT error'))
      await session.setTargetPower(200)
      await flush()
      expect(machine.writes()).toEqual([FLAT])
      point.notify(0x80, 5, 5)
      if (!silent) machine.answer(0x11, 1)
      await wait(3000)
      expect(await session.release()).toBe('not-held')
      expect(session.status.uncertainW).toBe(200)
      expect(machine.writes()).toEqual([FLAT])
      await connection.disconnect()
    },
  )

  it('keeps measuring if the fallback Stop itself is refused for lack of permission', async () => {
    const { machine, session, connection, gatt } = await active()
    machine.replies.set(1, [4]).set(8, [5])
    expect(await session.release()).toBe('not-held')
    expect(machine.writes()).toEqual([...RETURN, STOP])
    expect(session.status.uncertainW).toBe(150)
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it.each([true, false])(
    'only tolerates permission loss before the Reset reply (before %s)',
    async (before) => {
      const { machine, status } = trainer()
      const link = await connectTrainer(vi.fn(), vi.fn())
      const approval = link.powerControl!.authorizeWorkout!(click(), 150, new AbortController().signal)
      const start = () => approval.start({ signal: new AbortController().signal, targetW: 90 })
      const session = await start()
      expect(approval.coast()).toBe(true)
      machine.replies.set(1, [LOST])
      const end = session.release()
      await wait(500)
      if (before) status.notify(0xff)
      machine.answer(1, 1)
      if (!before) status.notify(0xff)
      expect(await end).toBe('reset')
      if (before) expect((await start()).status.confirmedW).toBe(90)
      else {
        await expect(start()).rejects.toMatchObject({ code: 'permission-lost' })
        expect(machine.writes()).toEqual([...turnedOn(90), ...RETURN])
      }
      await link.disconnect()
    },
  )

  it.each([true, false])(
    'orders a recent target echo around the minimum reply (before %s)',
    async (before) => {
      const { machine, status, connection, session } = await active()
      machine.replies.set(5, [LOST])
      const end = session.release()
      await wait(400)
      if (before) status.notify(8, 150, 0)
      machine.answer(5, 1)
      if (!before) status.notify(8, 150, 0)
      expect(await end).toBe(before ? 'reset' : 'not-held')
      expect(session.status.uncertainW).toBe(before ? undefined : 150)
      expect(machine.writes()).toEqual(before ? RETURN : [target(0), RESET])
      await connection.disconnect()
    },
  )

  it.each([
    { grant: 1, packet: [0xff], code: 'permission-lost', sent: [REQUEST] },
    { grant: 2, packet: [0xff], code: 'permission-lost', sent: CLEAR },
    { grant: 1, packet: [0x03], code: 'stopped-on-device', sent: [REQUEST, RESET] },
    { grant: 2, packet: [0x03], code: 'stopped-on-device', sent: [...CLEAR, RESET] },
  ])('hears $packet immediately following grant $grant', async ({ grant, packet, code, sent }) => {
    const { machine, status } = trainer()
    const link = await connectTrainer(vi.fn(), vi.fn())
    machine.replies.set(0, grant === 1 ? [LOST] : [undefined!, LOST])
    const attempt = link.powerControl!.activate({ ...press(), targetW: 120 })
    await wait(250)
    machine.answer(0, 1)
    if (packet[0] === 0xff) machine.permitted = false
    status.notify(...packet)
    await expect(attempt).rejects.toMatchObject({ code, handback: 'not-held' })
    expect(machine.writes()).toEqual(sent)
    await link.disconnect()
  })

  it('does not arm control on a first target reply after the activation window during sleep', async () => {
    const { machine } = trainer()
    const link = await connectTrainer(vi.fn(), vi.fn())
    machine.replies.set(5, [LOST])
    const attempt = link.powerControl!.activate({ ...press(), targetW: 120 })
    await flush()
    vi.setSystemTime(Date.now() + 8_100)
    machine.answer(5, 1)
    await expect(attempt).rejects.toMatchObject({ code: 'expired', handback: 'reset' })
    expect(machine.writes()).toEqual([...turnedOn(120), ...RETURN])
    await link.disconnect()
  })

  it('keeps clean coasts after an indication beats a write rejection and after an explicit refusal', async () => {
    const { point, machine } = trainer()
    const link = await connectTrainer(vi.fn(), vi.fn())
    const approval = link.powerControl!.authorizeWorkout!(click(), 150, new AbortController().signal)
    const start = () => approval.start({ signal: new AbortController().signal, targetW: 90 })
    const write = point.writeValueWithResponse.getMockImplementation()!
    for (let i = 0; i < 3; i++) {
      const session = await start()
      point.writeValueWithResponse.mockImplementationOnce(async (value) => {
        await write(value)
        throw new DOMException('GATT error', 'NetworkError')
      })
      expect(await session.setTargetPower(120)).toEqual({ result: 'confirmed', targetW: 120 })
      machine.replies.set(5, [3])
      expect(await session.setTargetPower(130)).toEqual({
        result: 'rejected',
        cause: 'invalid-parameter',
      })
      expect(approval.coast()).toBe(true)
      expect(await session.release()).toBe('reset')
      expect(machine.writes()).toEqual([...turnedOn(90), target(120), target(130), ...RETURN])
      expect(machine.targetW).toBeUndefined()
      machine.log.length = 0
    }
    await link.disconnect()
  })
})

describe('permission lost with an open target', () => {
  it('takes a new click once the old answer has arrived', async () => {
    const { machine, status, session, connection, gatt } = await active()
    machine.replies.set(5, [null])
    void session.setTargetPower(220)
    await flush()
    status.notify(0xff)
    const again = () => connection.powerControl!.activate({ ...press(), targetW: 100 })
    await expect(again()).rejects.toMatchObject({ code: 'busy' })
    machine.answer(5, 1)
    await flush()
    expect((await again()).status.confirmedW).toBe(100)
    expect(gatt.connected).toBe(true)
    await connection.disconnect()
  })

  it('asks for a new link if the answer never arrives', async () => {
    const { machine, status, session, connection } = await active()
    machine.replies.set(5, [null])
    void session.setTargetPower(220)
    await flush()
    status.notify(0xff)
    await wait(10_000)
    await expect(connection.powerControl!.activate({ ...press(), targetW: 100 })).rejects.toMatchObject({
      code: 'needs-reconnect',
    })
    expect(machine.writes()).toEqual([target(220)])
    await connection.disconnect()
  })
})

describe('random sequences', () => {
  /** Small seeded generator, so a failure can be repeated. */
  const dice = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }

  it('keeps its promises for 600 mixtures of delays, refusals, silence and aborts', async () => {
    const seen = new Set<string>()
    for (let seed = 1; seed <= 600; seed++) {
      const random = dice(seed)
      const pick = <T>(...options: T[]) => options[Math.floor(random() * options.length)]
      const { machine, gatt, drop } = trainer()
      // What an earlier page load has left. Nobody here can know of it.
      Object.assign(machine, { targetW: 390, delay: pick(0, 50, 700), keepsTarget: seed % 3 === 0 })
      const lost = vi.fn()
      const connection = await connectTrainer(vi.fn(), lost)
      const answers = () =>
        Array.from({ length: 4 }, () => pick(1, 1, 1, 1, 1, 1, 1, 1, 2, 4, 5, null, LOST))
      // An honest trainer: Success only for what it has done, so Success is left to the machine.
      for (const op of [0, 1, 5, 7, 8, 0x11])
        machine.replies.set(
          op,
          answers().map((code) => (code === 1 ? undefined! : code)),
        )
      const caller = new AbortController()
      setTimeout(() => caller.abort(), pick(20, 300, 2_500, 20_000))
      if (random() < 0.1) setTimeout(drop, pick(100, 3_000))
      const changes: PowerSessionStatus[] = []
      const end = {
        handback: undefined as string | undefined,
        uncertainW: undefined as number | undefined,
      }
      const attempt = connection
        .powerControl!.activate({
          ...press(),
          targetW: 300,
          signal: caller.signal,
          onChange: (status) => changes.push(status),
        })
        .then(
          async (session) => {
            for (const watts of [80, 250, 120]) await session.setTargetPower(watts)
            await session.release()
            Object.assign(end, session.status)
          },
          (error) => Object.assign(end, error),
        )
      await wait(60_000)
      await attempt
      const context = `seed ${seed}, ${end.handback}, ${JSON.stringify(machine.writes())}`
      const sent = machine.writes()
      const started = sent.findIndex(([op]) => op === 7)
      expect(sent.filter(([op]) => op === 7).length, context).toBeLessThanOrEqual(1)
      const flat = sent.findIndex(([op]) => op === 0x11)
      if (flat >= 0) {
        expect(sent[flat], context).toEqual(FLAT)
        // Only Reset and Stop may follow it, each once.
        const rest = sent.slice(flat + 1).map(([op]) => op)
        expect([[], [1], [1, 8]], context).toContainEqual(rest)
      }
      seen.add(end.handback!)
      if (started >= 0) expect(sent.slice(0, started), context).toEqual(CLEAR)
      else expect(sent, context).not.toContainEqual(STOP)
      // A trainer that lies about Reset may keep what an earlier page load has left, but none of
      // our targets without a warning.
      if (machine.keepsTarget && machine.targetW === 390) seen.add('unknown')
      else if (end.handback === 'reset') expect(machine.targetW || undefined, context).toBeUndefined()
      else if (started >= 0 && machine.targetW)
        expect(end.uncertainW, context).toBeGreaterThanOrEqual(machine.targetW)
      if (end.handback === 'unconfirmed') expect(gatt.connected, context).toBe(false)
      expect(changes.filter(({ phase }) => phase === 'ended').length, context).toBeLessThanOrEqual(1)
      await wait(60_000)
      expect(machine.writes(), context).toEqual(sent)
      await connection.disconnect()
      expect(lost, context).toHaveBeenCalledOnce()
      expect(vi.getTimerCount(), context).toBe(0)
    }
    expect([...seen].sort()).toEqual([
      'not-held',
      'not-needed',
      'reset',
      'stopped',
      'unconfirmed',
      'unknown',
    ])
  })
})

describe('end of the link', () => {
  it('drops everything on a loss and stays off after a reconnect', async () => {
    const { machine, session, connection, changes, lost, drop, status, point } = await active()
    machine.delay = 300
    const first = session.setTargetPower(200)
    await flush()
    expect(machine.writes()).toEqual([target(200)])
    const outcomes = [first, session.setTargetPower(210)]
    await vi.advanceTimersByTimeAsync(100)
    lost.mockImplementation(() => expect(session.status.phase).toBe('ended'))
    drop()
    const ended = { result: 'ended', reason: 'disconnected' }
    expect(await Promise.all(outcomes)).toEqual([ended, ended])
    expect(changes.at(-1)).toMatchObject({ phase: 'ended', handback: 'unconfirmed' })
    expect(lost).toHaveBeenCalledOnce()
    const next = await connection.reconnect!(vi.fn(), vi.fn())
    status.notify(0x08, 1, 0)
    point.notify(0x80, 5, 1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(machine.writes()).toEqual([target(200)])
    expect(session.status).toMatchObject({ uncertainW: 200, deviceW: undefined })
    await next.disconnect()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('returns control before an intended disconnect and mutes late measurements', async () => {
    const { machine, connection, session, gatt, bike, data, lost } = await active()
    machine.delay = 200
    const done = connection.disconnect()
    bike.notify(0x41, 0, 99, 0)
    expect(gatt.connected).toBe(true)
    await vi.advanceTimersByTimeAsync(600)
    await done
    expect(machine.writes()).toEqual(RETURN)
    expect(gatt.connected).toBe(false)
    expect(session.status).toMatchObject({ reason: 'disconnected', handback: 'reset' })
    expect(data).not.toHaveBeenCalled()
    expect(lost).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('disconnects after three seconds even if the trainer does not answer', async () => {
    const { machine, connection, session, gatt } = await active()
    machine.replies.set(1, [null])
    const done = connection.disconnect()
    await vi.advanceTimersByTimeAsync(2900)
    expect(gatt.connected).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    await done
    expect(gatt.connected).toBe(false)
    expect(session.status).toMatchObject({ phase: 'ended', handback: 'unconfirmed' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['a loss', 'the time limit'])(
    'ends the session before onDisconnect, with %s during the hand-back',
    async (cause) => {
      const { machine, session, lost, drop, connection } = await active()
      machine.replies.set(1, [null])
      const phases: string[] = []
      lost.mockImplementation(() => phases.push(session.status.phase))
      const handback = session.release()
      await wait(100)
      expect(session.status.phase).toBe('releasing')
      if (cause === 'a loss') drop()
      else {
        const done = connection.disconnect()
        await wait(2_900) // The time already spent counts.
        await done
      }
      expect(await handback).toBe('unconfirmed')
      expect(phases).toEqual(['ended'])
      expect(session.status).toMatchObject({ reason: 'released', uncertainW: 150 })
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('ends everything once when all ways out are taken together', async () => {
    const { machine, session, connection, caller, changes, lost } = await active()
    machine.delay = 100
    void session.setTargetPower(200)
    void session.setTargetPower(210)
    caller.abort()
    void session.release()
    const done = [connection.disconnect(), connection.disconnect()]
    await wait(5_000)
    await Promise.all(done)
    expect(machine.writes()).toEqual(RETURN)
    expect(changes.filter(({ phase }) => phase === 'ended')).toHaveLength(1)
    expect(lost).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('offers no control for a plain power meter', async () => {
    const { bike } = trainer()
    bike.startNotifications.mockRejectedValueOnce(new DOMException('Denied', 'NotSupportedError'))
    const connection = await connectTrainer(vi.fn(), vi.fn())
    expect(connection.protocol).toBe('CPS')
    expect(connection.powerControl).toBeUndefined()
    await connection.disconnect()
  })
})

describe('proof of a Reset', () => {
  it('labels a trainer the same on every link, and differently from another one', async () => {
    const { drop } = trainer()
    const first = await connectTrainer(vi.fn(), vi.fn())
    drop()
    const again = await first.reconnect!(vi.fn(), vi.fn())
    trainer()
    const other = await connectTrainer(vi.fn(), vi.fn())
    expect(first.powerControl!.trainer).toBeTypeOf('symbol')
    expect(again.powerControl!.trainer).toBe(first.powerControl!.trainer)
    expect(other.powerControl!.trainer).not.toBe(first.powerControl!.trainer)
    await again.disconnect()
    await other.disconnect()
  })

  it('reports only a confirmed Reset, even if the attempt ended before the answer', async () => {
    const { machine } = trainer()
    const { powerControl, disconnect } = await connectTrainer(vi.fn(), vi.fn())
    const onReset = vi.fn()
    machine.replies.set(1, [2, null])
    const attempt = () => powerControl!.activate({ ...press(), targetW: 80, onReset })
    await expect(attempt()).rejects.toMatchObject({ code: 'failed' })
    expect(onReset).not.toHaveBeenCalled()
    const caller = new AbortController()
    const late = expect(
      powerControl!.activate({ ...press(), signal: caller.signal, targetW: 80, onReset }),
    ).rejects.toMatchObject({ code: 'aborted', handback: 'not-needed' })
    await flush()
    caller.abort()
    await wait(3_000)
    await late
    expect(onReset).not.toHaveBeenCalled()
    machine.answer(1, 1)
    await flush()
    expect(onReset).toHaveBeenCalledOnce()
    await disconnect()
  })
})

/** The bridge of the app on top of the simulated trainer, without any mock in between. */
describe('warning about a target left behind, per trainer', () => {
  const engage = async (drive: TrainerDrive, cap = 200) => {
    await drive.inspect()
    const event = click()
    const atMs = performance.now()
    drive.measure({ atMs, activeSeconds: 0, connected: true, riding: true, powerW: 120 })
    expect(drive.activate(event, drive.view!.section, cap, atMs)).toBeUndefined()
    await flush()
  }
  const plan = (watts: number) => ({ main: { goal: { kind: 'power' as const, watts } } })
  /** The app attaches every link like this. */
  const attach = async (drive: TrainerDrive, open: () => ReturnType<typeof connectTrainer>) => {
    const connection = await open()
    drive.connect(connection.powerControl)
    return connection
  }
  /** Trainer A holds 150 W after a radio loss. */
  async function lostAt150() {
    const rig = trainer()
    const drive = new TrainerDrive(vi.fn())
    const lost = () => drive.connect(undefined)
    const connection = await attach(drive, () => connectTrainer(vi.fn(), lost))
    drive.prepare(plan(150))
    await engage(drive)
    expect(drive.view!.confirmed?.watts).toBe(150)
    rig.drop()
    await flush()
    expect(rig.machine.targetW).toBe(150)
    return { ...rig, drive, again: () => attach(drive, () => connection.reconnect!(vi.fn(), lost)) }
  }

  it.each([[3], [8, 220, 0], [7, 40, 0]])(
    'shows the withdrawal of the approval while waiting (%i)',
    async (...packet) => {
      const rig = trainer()
      const drive = new TrainerDrive(vi.fn())
      const { powerControl: radio, disconnect } = await attach(drive, () =>
        connectTrainer(vi.fn(), vi.fn()),
      )
      drive.prepare(plan(150))
      await engage(drive)
      drive.stop()
      await flush()
      const targetPlan = plan(90)
      drive.prepare(targetPlan)
      const event = click()
      expect(
        drive.authorize({ event, plan: targetPlan, radio: radio!, maxW: 110 }, performance.now()),
      ).toBeUndefined()
      expect(drive.pending).toBe('pedal')
      rig.machine.log.length = 0
      rig.status.notify(...packet)
      drive.watch(performance.now())
      expect(drive.pending).toBeUndefined()
      expect(drive.error).toBeTruthy()
      expect(rig.machine.writes()).toEqual([])
      await disconnect()
    },
  )

  it.each([5, 0x11, 1])('blocks both offers on the old link after GATT error at %i', async (op) => {
    const { machine, point } = trainer()
    machine.keepsTarget = true
    let ride = 'A'
    const drive = new TrainerDrive(vi.fn(), () => ride)
    const lost = () => drive.connect(undefined)
    const link = await attach(drive, () => connectTrainer(vi.fn(), lost))
    drive.prepare(plan(150))
    await engage(drive)
    const write = point.writeValueWithResponse.getMockImplementation()!
    point.writeValueWithResponse.mockImplementation(async (value) => {
      if (value[0] === op) throw new DOMException('GATT error', 'NetworkError')
      return write(value)
    })
    drive.stop()
    await flush()
    const previous = op === 0x11 ? undefined : 150
    expect(drive.handback).toBe(op === 0x11 ? 'reset' : op === 1 ? 'stopped' : 'not-held')
    expect(drive.needsReconnect).toBe(true)
    machine.log.length = 0
    ride = 'B'
    const next = plan(100)
    drive.prepare(next)
    const at = drive.view!.section
    expect(drive.offer(at, 150, 0)).toEqual({ refused: 'needs-reconnect' })
    expect(drive.activate(click(), at, 150, 0)).toBe('needs-reconnect')
    expect(
      drive.authorize({ event: click(), plan: next, radio: link.powerControl!, maxW: 150 }, 0),
    ).toBe('needs-reconnect')
    point.notify(0x80, op, 1)
    await flush()
    expect(drive.leftover('A')).toBe(previous)
    expect(drive.leftover('B')).toBeUndefined()
    expect(drive.needsReconnect).toBe(true)
    await link.disconnect()
    point.writeValueWithResponse.mockImplementation(write)
    const fresh = await attach(drive, () => link.reconnect!(vi.fn(), lost))
    await drive.inspect()
    expect(drive.needsReconnect).toBe(false)
    expect(machine.log).toEqual([])
    machine.replies.set(5, [LOST])
    await engage(drive)
    expect(machine.log).toEqual(turnedOn(100))
    expect(drive.leftover('A')).toBe(previous)
    machine.answer(5, 1)
    await flush()
    expect(drive.view!.confirmed?.watts).toBe(100)
    expect(drive.leftover('A')).toBeUndefined()
    await fresh.disconnect()
  })

  it.each(['cancelled', 'denied', 'reset refused'])(
    'keeps A separate when B ends before Start (%s)',
    async (why) => {
      const { machine, drop } = trainer()
      let ride = 'A'
      const drive = new TrainerDrive(vi.fn(), () => ride)
      const lost = () => drive.connect(undefined)
      const link = await attach(drive, () => connectTrainer(vi.fn(), lost))
      drive.prepare(plan(150))
      await engage(drive)
      drop()
      await flush()
      ride = 'B'
      const next = await attach(drive, () => link.reconnect!(vi.fn(), lost))
      machine.log.length = 0
      drive.prepare(plan(100))
      await drive.inspect()
      drive.measure({ atMs: 0, activeSeconds: 0, connected: true, riding: true, powerW: 120 })
      if (why === 'denied') machine.replies.set(0, [5])
      if (why === 'reset refused') machine.replies.set(1, [4])
      expect(drive.activate(click(), drive.view!.section, 150, 0)).toBeUndefined()
      if (why === 'cancelled') drive.stop()
      await flush()
      expect(machine.log).toEqual(
        why === 'cancelled' ? [] : why === 'denied' ? [REQUEST] : [REQUEST, RESET],
      )
      expect(drive.leftover('A')).toBe(150)
      expect(drive.leftover('B')).toBeUndefined()
      await next.disconnect()
    },
  )

  it('saves the higher report immediately if the page leaves during activation', async () => {
    const { machine, status } = trainer({ features: 8 })
    const drive = new TrainerDrive(vi.fn(), () => 'A')
    const link = await attach(drive, () => connectTrainer(vi.fn(), vi.fn()))
    drive.prepare(plan(60))
    machine.replies.set(7, [LOST]).set(5, [null])
    await engage(drive)
    status.notify(8, 24, 1)
    machine.answer(7, 1)
    await flush()
    expect(machine.writes()).toEqual(turnedOn(60))
    status.notify(8, 60, 0)
    drive.stop('clock-gap')
    expect(drive.leftover('A')).toBe(280)
    await wait(3000)
    expect(drive.leftover('A')).toBe(280)
    await link.disconnect()
  })

  it('still sends a late report to A after B cancels before writing on the same link', async () => {
    const { machine, status } = trainer()
    let ride = 'A'
    const drive = new TrainerDrive(vi.fn(), () => ride)
    const link = await attach(drive, () => connectTrainer(vi.fn(), vi.fn()))
    drive.prepare(plan(150))
    await engage(drive)
    drive.stop()
    await flush()
    expect(drive.handback).toBe('reset')
    machine.log.length = 0
    ride = 'B'
    drive.prepare(plan(100))
    drive.measure({ atMs: 0, activeSeconds: 0, connected: true, riding: true, powerW: 120 })
    expect(drive.activate(click(), drive.view!.section, 150, 0)).toBeUndefined()
    drive.stop()
    await flush()
    status.notify(8, 175, 0)
    expect(machine.log).toEqual([])
    expect(drive.leftover('A')).toBe(175)
    expect(drive.leftover('B')).toBeUndefined()
    await link.disconnect()
  })

  it('lets the rider explicitly approve the same trainer after reconnecting, keeping the warning', async () => {
    const { drive, again, machine } = await lostAt150()
    const link = await again()
    await drive.inspect()
    const targetPlan = plan(100)
    drive.prepare(targetPlan)
    const event = click()
    machine.log.length = 0
    expect(drive.needsReconnect).toBe(false)
    expect(
      drive.authorize(
        { event, plan: targetPlan, radio: link.powerControl!, maxW: 110 },
        performance.now(),
      ),
    ).toBeUndefined()
    expect(drive.pending).toBe('pedal')
    expect(drive.uncertainTargets).toEqual([{ watts: 150, connected: true, latest: true }])
    expect(machine.log).toEqual([])
    drive.stop()
    await link.disconnect()
  })

  it('names the lost link as the reason and drops the message on the new one', async () => {
    const { drive, again, machine } = await lostAt150()
    expect(drive.view!.control).toEqual({ on: false, reason: 'disconnected' })
    expect(drive.error).toBe('Die Verbindung zur Rolle ist beendet.')
    expect(drive.uncertainTargets).toEqual([{ watts: 150, connected: false, latest: true }])
    machine.log.length = 0
    const connection = await again()
    await drive.inspect()
    expect(drive.error).toBeUndefined()
    expect(drive.handback).toBeUndefined()
    expect(drive.uncertainTargets).toEqual([{ watts: 150, connected: true, latest: true }])
    expect(drive.view!.control.on).toBe(false)
    expect(machine.log).toEqual([]) // Only a new click may write.
    await engage(drive)
    expect(drive.view!.confirmed?.watts).toBe(150)
    expect(drive.uncertainW).toBeUndefined()
    await connection.disconnect()
  })

  it('keeps the warning of trainer A while B is controlled and released', async () => {
    const { drive, again, machine: a } = await lostAt150()
    const { machine: b } = trainer()
    const other = await attach(drive, () => connectTrainer(vi.fn(), () => drive.connect(undefined)))
    drive.prepare(plan(120))
    await engage(drive)
    expect(b.targetW).toBe(120)
    expect(a.targetW).toBe(150)
    expect(drive.uncertainW).toBe(150)
    expect(drive.uncertainTargets).toEqual([{ watts: 150, connected: false, latest: false }])
    drive.stop()
    await flush()
    expect(drive.handback).toBe('reset')
    expect(drive.uncertainW).toBe(150)
    await other.disconnect()
    const back = await again()
    await engage(drive)
    expect(a.targetW).toBe(120)
    expect(drive.uncertainW).toBeUndefined()
    await back.disconnect()
  })

  it('does not claim to know the trainer behind a paired CPS link, until its own link is back', async () => {
    const { drive, again, machine: a, bike } = await lostAt150()
    a.log.length = 0
    // The very same trainer, this time without FTMS.
    bike.startNotifications.mockRejectedValueOnce(new DOMException('Denied', 'NotSupportedError'))
    const reading = await connectTrainer(vi.fn(), () => drive.connect(undefined))
    expect(reading.protocol).toBe('CPS')
    drive.pair(reading.powerControl)
    expect(drive.error).toBeUndefined()
    expect(drive.handback).toBe('unconfirmed')
    expect(drive.uncertainTargets).toStrictEqual([{ watts: 150, connected: false, latest: undefined }])
    await reading.disconnect()
    expect(drive.uncertainTargets).toStrictEqual([{ watts: 150, connected: false, latest: undefined }])
    expect(a.log).toEqual([])
    const back = await again()
    expect(drive.uncertainTargets).toStrictEqual([{ watts: 150, connected: true, latest: true }])
    await engage(drive)
    expect(drive.uncertainTargets).toEqual([])
    await back.disconnect()
  })

  it('warns despite a confirmed Reset, until the trainer has taken a newer target', async () => {
    const { machine, status } = trainer()
    const drive = new TrainerDrive(vi.fn())
    const connection = await attach(drive, () => connectTrainer(vi.fn(), vi.fn()))
    drive.prepare(plan(150))
    await engage(drive)
    status.notify(0xff)
    await flush()
    expect(drive.uncertainW).toBe(150)

    machine.replies.set(1, [2]) // Refused: nothing is proven.
    await engage(drive)
    expect(drive.uncertainW).toBe(150)

    machine.replies.set(1, [null]) // Pending, then confirmed. The second request is refused.
    machine.replies.set(0, [LOST, 5])
    await engage(drive)
    machine.answer(0, 1)
    await flush()
    expect(machine.writes().at(-1)).toEqual(RESET)
    expect(drive.uncertainW).toBe(150)
    machine.targetW = undefined
    machine.answer(1, 1)
    await flush()
    expect(drive.view!.control.on).toBe(false)
    expect(drive.handback).toBe('not-held')
    expect(drive.uncertainW).toBe(150)

    await engage(drive)
    expect(drive.view!.confirmed?.watts).toBe(150)
    expect(drive.uncertainW).toBeUndefined()
    await connection.disconnect()
  })

  it.each([100, 10_000])('keeps listening after a clean return, even after %i ms', async (delay) => {
    const { machine, status } = trainer({ range: [5, 0, 0x58, 2, 5, 0] })
    const drive = new TrainerDrive(vi.fn())
    const connection = await attach(drive, () => connectTrainer(vi.fn(), vi.fn()))
    drive.prepare(plan(110))
    await engage(drive)
    drive.stop()
    await flush()
    expect(drive.handback).toBe('reset')
    expect(drive.uncertainW).toBeUndefined()
    const before = machine.log.length
    await vi.advanceTimersByTimeAsync(delay)
    status.notify(0x08, 110) // Truncated.
    status.notify(0x08, 5, 0)
    status.notify(0x08, 0, 0)
    expect(drive.uncertainW).toBeUndefined()
    status.notify(0x08, 110, 0)
    expect(drive.uncertainTargets).toEqual([{ watts: 110, connected: true, latest: true }])
    status.notify(0x08, 60, 0) // Neither a new command nor proof of a release.
    expect(drive.uncertainW).toBe(110)
    expect(machine.log).toHaveLength(before)
    expect(drive.enabled).toBe(false)
    await engage(drive)
    expect(drive.view!.confirmed?.watts).toBe(110)
    expect(drive.uncertainW).toBeUndefined()
    drive.stop()
    await flush()
    await connection.disconnect()
    status.notify(0x08, 135, 0)
    expect(drive.uncertainW).toBeUndefined()
  })

  it.each([[0x03], [0x07, 40, 0], [0x12, 0, 0, 0, 0, 40, 51]])(
    'explains a reported intervention even without a remaining power target (status %i)',
    async (...packet) => {
      const { machine, status } = trainer()
      const drive = new TrainerDrive(vi.fn())
      const connection = await attach(drive, () => connectTrainer(vi.fn(), vi.fn()))
      drive.prepare(plan(110))
      await engage(drive)
      machine.replies.set(1, [null])
      drive.stop()
      await flush()
      expect(machine.writes().at(-1)).toEqual(RESET)
      status.notify(...packet)
      machine.answer(1, 1)
      await flush()
      expect(drive.handback).toBe('not-held')
      expect(drive.uncertainW).toBeUndefined()
      expect(drive.error).toContain('Widerstand')
      expect(drive.enabled).toBe(false)
      await connection.disconnect()
    },
  )

  it('advises a reconnect for a new plan after a silent request, with no second write', async () => {
    const { machine } = trainer()
    const drive = new TrainerDrive(vi.fn())
    const connection = await attach(drive, () => connectTrainer(vi.fn(), vi.fn()))
    machine.replies.set(0, [null])
    drive.prepare(plan(100))
    await engage(drive)
    await vi.advanceTimersByTimeAsync(20_000)
    drive.prepare(plan(100))
    const refusal = drive.authorize(
      { event: click(), plan: plan(100), radio: connection.powerControl!, maxW: 130 },
      performance.now(),
    )
    expect(refusal).toBe('needs-reconnect')
    expect(machine.writes()).toEqual([[0]])
    await connection.disconnect()
  })

  it('shows a target that only Reset was confirmed for, without offering a clean return', async () => {
    const { machine } = trainer()
    machine.keepsTarget = true
    const drive = new TrainerDrive(vi.fn())
    const connection = await attach(drive, () => connectTrainer(vi.fn(), vi.fn()))
    drive.prepare(plan(105))
    await engage(drive)
    machine.replies.set(5, [4]).set(0x11, [4])
    drive.stop()
    await flush()
    expect(machine.targetW).toBe(105)
    expect(drive.handback).toBe('not-held')
    expect(drive.uncertainTargets).toEqual([{ watts: 105, connected: true, latest: true }])
    await engage(drive)
    drive.stop()
    await flush()
    expect(machine.targetW).toBeUndefined()
    expect(drive.handback).toBe('reset')
    expect(drive.uncertainTargets).toEqual([])
    await connection.disconnect()
  })
})

describe('the control log', () => {
  /** The entries without the explanation above them. */
  const entries = () => controlLog.text().split('\n\n')[1].trimEnd().split('\n')
  const texts = () => entries().map((line) => line.replace(/^\S+ {2}R\d+ V\d+ {2}/, ''))
  afterEach(() => {
    vi.restoreAllMocks()
    controlLog.start() // Empties it.
    controlLog.stop()
  })

  /** One ride with everything that can happen on a link, and what the trainer and the app saw. */
  async function ride() {
    const { machine, status, session, connection, changes, gatt, point } = await active({}, 150)
    machine.keepsTarget = true
    machine.delay = 40
    const started = performance.now()
    const times: number[] = []
    const write = point.writeValueWithResponse.getMockImplementation()!
    point.writeValueWithResponse.mockImplementation((value) => {
      times.push(performance.now() - started)
      return write(value)
    })
    machine.replies.set(5, [3])
    const refused = session.setTargetPower(170)
    await wait(100)
    const accepted = session.setTargetPower(160)
    await wait(100)
    status.notify(0x08, 160, 0)
    const back = session.release()
    await wait(500)
    status.notify(0x08, 160, 0)
    const results = [await refused, await accepted, await back]
    await connection.disconnect()
    const calls = [gatt.connect, gatt.disconnect, gatt.getPrimaryService, status.startNotifications]
    return {
      writes: machine.writes(),
      times,
      results,
      changes,
      calls: calls.map((call) => call.mock.calls.length),
    }
  }

  it('is off until it is started, and changes neither commands, timing nor results', async () => {
    const silent = await ride()
    expect(controlLog.filled).toBe(false)
    controlLog.start()
    const logged = await ride()
    expect(controlLog.filled).toBe(true)
    expect(logged).toEqual(silent)
  })

  it('does not disturb control when every single entry fails', async () => {
    const silent = await ride()
    controlLog.start()
    const now = performance.now.bind(performance)
    let failures = 0
    vi.spyOn(performance, 'now').mockImplementation(() => {
      if (!new Error().stack?.includes('controlLog.ts')) return now()
      failures++
      throw new Error('broken')
    })
    expect(await ride()).toEqual(silent)
    expect(failures).toBeGreaterThan(20)
    expect(controlLog.text()).toContain('Nicht aufgezeichnet: ' + failures)
    expect(entries()).toEqual(['Keine Einträge'])
  })

  it('shows a target that comes back after a confirmed Reset, with the time of each step', async () => {
    controlLog.start()
    const { machine, status, session, connection } = await active({}, 150)
    status.notify(0x08, 150, 0)
    machine.delay = 25
    machine.keepsTarget = true
    const back = session.release()
    await wait(100)
    expect(await back).toBe('reset')
    await wait(1_400)
    status.notify(0x08, 150, 0)
    await connection.disconnect()
    expect(texts()).toEqual([
      'Funk     Verbunden',
      'Strom    Steuerung anfordern (0x00)',
      'Antwort  Steuerung anfordern (0x00): OK',
      'Strom    Reset (0x01)',
      'Antwort  Reset (0x01): OK',
      'Status   Reset (0x01)',
      'Strom    Steuerung anfordern (0x00)',
      'Antwort  Steuerung anfordern (0x00): OK',
      'Strom    Start (0x07)',
      'Antwort  Start (0x07): OK',
      'Strom    Zielleistung 150 W (0x05)',
      'Antwort  Zielleistung (0x05): OK',
      'Status   Zielleistung 150 W (0x08)',
      'Strom    Zielleistung 0 W (0x05)',
      'Antwort  Zielleistung (0x05): OK',
      'Strom    Simulation ohne Last (0x11)',
      'Antwort  Simulation (0x11): OK',
      'Strom    Reset (0x01)',
      'Antwort  Reset (0x01): OK',
      'Status   Zielleistung 150 W (0x08)',
      'Funk     Strom trennt',
      'Funk     Verbindung beendet',
    ])
    const at = entries().map((line) => line.slice(0, 10))
    // The click of the rig takes 1 ms. Every answer to the hand-back takes 25 ms.
    expect(at.slice(13, 20)).toEqual([
      '000:00.001',
      '000:00.026',
      '000:00.026',
      '000:00.051',
      '000:00.051',
      '000:00.076',
      '000:01.501',
    ])
  })

  it('names refusals, a stop, a missing answer and a late one', async () => {
    controlLog.start()
    const { machine, session, gatt } = await active()
    machine.replies.set(5, [3, 1]).set(1, [4]).set(8, [null])
    await session.setTargetPower(170)
    const back = session.release()
    await wait(3_000)
    expect(await back).toBe('unconfirmed')
    expect(gatt.connected).toBe(false)
    expect(texts().slice(12)).toEqual([
      'Strom    Zielleistung 170 W (0x05)',
      'Antwort  Zielleistung (0x05): abgelehnt, ungültiger Wert',
      'Strom    Zielleistung 0 W (0x05)',
      'Antwort  Zielleistung (0x05): OK',
      'Strom    Simulation ohne Last (0x11)',
      'Antwort  Simulation (0x11): OK',
      'Strom    Reset (0x01)',
      'Antwort  Reset (0x01): abgelehnt, fehlgeschlagen',
      'Strom    Stopp (0x08)',
      'Funk     Strom trennt',
      'Funk     Verbindung beendet',
      'Fehler   Keine Antwort auf Stopp (0x08)',
    ])
  })

  it('logs a failed write without the text of the browser, and an answer nobody waits for', async () => {
    controlLog.start()
    const { point, session, connection } = await active()
    point.writeValueWithResponse.mockRejectedValueOnce(new Error('Testrolle is out of range'))
    await session.setTargetPower(170)
    await flush()
    point.notify(0x80, 5, 1)
    expect(texts()).toContain('Fehler   Senden nicht bestätigt: Zielleistung (0x05)')
    expect(texts().at(-1)).toBe('Antwort  Zielleistung (0x05): OK · ohne offenen Befehl')
    expect(controlLog.text()).not.toMatch(/Testrolle|range/)
    await connection.disconnect()
  })

  it('goes on across a lost link and another trainer, without naming either', async () => {
    controlLog.start()
    const first = await active()
    first.drop()
    const again = await first.connection.reconnect!(vi.fn(), vi.fn())
    await again.disconnect()
    const other = await active()
    await other.connection.disconnect()
    const links = entries().filter((line) => line.includes('Funk'))
    expect(links.map((line) => line.slice(12))).toEqual([
      'R1 V1  Funk     Verbunden',
      'R1 V1  Funk     Verbindung beendet',
      'R1 V2  Funk     Verbunden',
      'R1 V2  Funk     Strom trennt',
      'R1 V2  Funk     Verbindung beendet',
      'R2 V3  Funk     Verbunden',
      'R2 V3  Funk     Strom trennt',
      'R2 V3  Funk     Verbindung beendet',
    ])
    expect(controlLog.text()).not.toContain('Testrolle')
  })

  it('does not log a target that was replaced before it was sent, or any reading', async () => {
    controlLog.start()
    const { machine, bike, session, connection } = await active()
    machine.delay = 50
    const first = session.setTargetPower(160)
    await flush()
    expect(machine.writes()).toEqual([target(160)])
    const targets = [first, session.setTargetPower(170), session.setTargetPower(180)]
    bike.notify(0x40, 2, 0, 0, 211, 0, 143) // 211 W and 143 bpm.
    await wait(200)
    await Promise.all(targets)
    const log = controlLog.text()
    expect(log).toContain('160 W')
    expect(log).toContain('180 W')
    expect(log).not.toMatch(/170 W|211|143/)
    machine.delay = 0
    await connection.disconnect()
  })
})
