import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SensorReading } from '../sensors'
import { Journal } from '../storage/journal'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import {
  createWorkout,
  dispatch,
  slowPacing,
  view,
  type Event,
  type Limits,
  type Plan,
  type WorkoutState,
} from '.'

// Entirely synthetic riders, no training advice.
const epoch = Date.UTC(2026, 0, 10, 8)
let now = 0
beforeEach(() => {
  now = 0
  vi.spyOn(Date, 'now').mockImplementation(() => epoch + now)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const limits: Limits = { acceptedMaxWatts: 190, device: { minWatts: 30, maxWatts: 600, stepWatts: 1 } }
const zone = { kind: 'pulse', min: 125, max: 135, startWatts: 110, pacing: slowPacing } as const
const plan: Plan = {
  warmup: { goal: { kind: 'power', watts: 80 }, seconds: 600 },
  main: { goal: zone },
  cooldown: { goal: { kind: 'power', watts: 70 }, seconds: 300 },
}

type Rider = { rest: number; perWatt: number; lagSeconds: number; driftPerHour: number }

/** The adapter from README.md around the real session, telemetry and physics of the app. */
async function rig(rider: Rider, own: Plan = plan) {
  const ride = new Workout(new Journal('workout-' + crypto.randomUUID()), defaults, () => now)
  let power: (data: SensorReading) => void = () => {}
  let heart: (data: SensorReading) => void = () => {}
  let drop = () => {}
  const connect = async () => {
    await ride.pair('trainer', async (data, lost) => {
      power = data
      drop = lost
      return { name: 'Simulation', protocol: 'FTMS', disconnect: async () => {} }
    })
  }
  await connect()
  await ride.pair('heart', async (data) => {
    heart = data
    return { name: 'Gurt', protocol: 'HRS', disconnect: async () => {} }
  })
  let state: WorkoutState | undefined
  let beatAt = 0
  const send = (event: Event) => {
    const { state: next, refused } = dispatch(state!, event)
    state = next
    return refused
  }
  const observe = () => {
    if (!state) return
    const { powerW, heartRateBpm } = ride.signalsNow
    send({
      type: 'tick',
      atMs: now,
      activeSeconds: ride.frame.seconds,
      riding: ride.running,
      connected: ride.source === 'trainer' && ride.devices.trainer !== null,
      powerW,
      heartRateBpm,
      heartRateAgeSeconds: (now - beatAt) / 1000,
    })
    const { seq, answer } = view(state).requested
    if (answer === 'pending') send({ type: 'answer', seq, ok: true })
  }
  ride.subscribe(observe)

  let seed = 7
  const noise = () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5
  let bpm = rider.rest + 20
  let watts = 80
  let pulse = true
  let turning = true
  let zoneSeconds = 0
  power({ powerW: 80 })
  ride.start('trainer')
  state = createWorkout(own, ride.frame.seconds)
  observe()
  return {
    ride,
    send,
    connect,
    /** As from a click: a tick right before the command. */
    engage() {
      observe()
      return send({ type: 'engage', at: view(state!).section, atMs: now, ...limits })
    },
    drop: () => drop(),
    strap: (on: boolean) => void (pulse = on),
    pedal: (on: boolean) => void (turning = on),
    get state() {
      return state!
    },
    get view() {
      return view(state!)
    },
    get bpm() {
      return bpm
    },
    get zoneSeconds() {
      return zoneSeconds
    },
    /** Four watt packets and one beat packet per second. The heart follows the real watts late. */
    pass(seconds: number, watch?: () => void) {
      for (let i = 0; i < seconds * 4; i++) {
        now += 250
        const target = view(state!).requested.watts ?? 80
        watts += ((turning ? target : 0) - watts) / 8
        const hours = ride.frame.seconds / 3600
        const goal = rider.rest + rider.perWatt * watts + rider.driftPerHour * hours
        bpm += (goal - bpm) / (4 * rider.lagSeconds)
        if (bpm >= zone.min && bpm <= zone.max) zoneSeconds += 0.25
        if (pulse && i % 4 === 0) {
          beatAt = now
          heart({ heartRateBpm: Math.round(bpm + 2 * noise()) })
        }
        power({ powerW: watts < 1 ? 0 : Math.round(watts * (1 + 0.1 * noise())) })
        watch?.()
      }
    },
  }
}

it.each<Rider>([
  { rest: 62, perWatt: 0.48, lagSeconds: 50, driftPerHour: 5 },
  { rest: 70, perWatt: 0.6, lagSeconds: 100, driftPerHour: 9 },
])(
  'holds the zone for three hours with a slow heart: %o',
  async (rider) => {
    const r = await rig(rider)
    expect(r.engage()).toBeUndefined()
    r.pass(600)
    expect(r.view.phase).toBe('main')
    r.pass(1800)
    const settled = r.zoneSeconds
    let highest = 0
    r.pass(3 * 3600, () => (highest = Math.max(highest, r.bpm)))
    expect((r.zoneSeconds - settled) / (3 * 3600)).toBeGreaterThan(0.95)
    expect(highest).toBeLessThan(zone.max + 3)

    // An open main part has no idea when to stop.
    expect(r.view).toMatchObject({ phase: 'main', endsManually: true, control: { on: true } })
    r.send({ type: 'cooldown', at: r.view.section })
    r.pass(301)
    expect(r.view).toMatchObject({ phase: 'free', requested: { watts: null, answer: 'confirmed' } })

    const steps = r.state.requests.filter(({ reason }) => reason.startsWith('pulse'))
    expect(steps.length).toBeGreaterThan(3)
    let before = 600
    for (const { watts, previousWatts, reason, activeSeconds, measured } of steps) {
      expect(Math.abs(watts! - previousWatts!)).toBeLessThanOrEqual(5)
      expect(activeSeconds - before).toBeGreaterThanOrEqual(reason === 'pulse-low' ? 60 : 30)
      expect(measured.heartRateBpm).toBeDefined()
      before = activeSeconds
    }
    for (const { watts } of r.state.requests)
      expect(watts ?? 0).toBeLessThanOrEqual(limits.acceptedMaxWatts)
    // Sections cover the ride completely and match the recorded active time.
    const { sections } = r.state
    sections.slice(1).forEach(({ from }, i) => expect(from).toBe(sections[i].to))
    expect(r.state.clock).toBe(r.ride.frame.seconds)
  },
  60_000,
)

it('gives up at the accepted watts with a pulse that never arrives in the zone', async () => {
  const r = await rig({ rest: 50, perWatt: 0.2, lagSeconds: 60, driftPerHour: 0 })
  r.engage()
  r.pass(2.5 * 3600)
  expect(r.view).toMatchObject({
    requested: { watts: 190 },
    hold: 'at-limit',
    limitedBy: 'accepted',
    pulse: 'raising',
  })
}, 60_000)

it('stays off after every interruption the app can report', async () => {
  const r = await rig({ rest: 62, perWatt: 0.48, lagSeconds: 50, driftPerHour: 0 })
  const engage = () => {
    expect(r.engage()).toBeUndefined()
    r.pass(30)
    expect(r.view.requested.watts).toBeGreaterThan(0)
  }
  const staysOff = (reason: string) => {
    const { length } = r.state.requests
    expect(r.view.control).toEqual({ on: false, reason })
    r.strap(true)
    r.pedal(true)
    r.pass(120)
    expect(r.ride.phase).toBe('riding')
    expect(r.view.requested.watts).toBeNull()
    expect(r.state.requests).toHaveLength(length)
  }
  engage()
  r.pass(600)

  r.ride.pause()
  expect(r.view.requested.watts).toBeNull()
  now += 60_000
  r.ride.tick()
  r.pass(1)
  r.ride.resume()
  staysOff('paused')

  engage()
  r.drop()
  now += 20_000
  await r.connect()
  r.pass(1)
  r.ride.resume()
  staysOff('disconnected')

  // The radio falls silent without a disconnect. The app pauses exactly at the expiry.
  engage()
  now += 4600
  r.ride.tick()
  expect(r.ride.phase).toBe('paused')
  r.pass(1)
  r.ride.resume()
  staysOff('paused')

  // The last beat came 0.75 s ago. The seven seconds of display time count towards the 15 s gap.
  engage()
  const { length } = r.state.requests
  r.strap(false)
  r.pass(14)
  expect(r.view.control.on).toBe(true)
  expect(r.state.requests).toHaveLength(length)
  r.pass(0.25)
  staysOff('pulse-lost')

  // Coasting is real riding time for the app, but no reason to keep a target.
  engage()
  r.pedal(false)
  r.pass(35)
  staysOff('standstill')
}, 60_000)

it('changes neither the physics nor the recording', async () => {
  const totals: unknown[] = []
  for (const observed of [true, false]) {
    now = 0
    const ride = new Workout(new Journal('physics-' + crypto.randomUUID()), defaults, () => now)
    ride.devices.trainer = { name: 'Simulation', protocol: 'FTMS', disconnect: async () => {} }
    ride.receive('trainer', { powerW: 150 })
    ride.start('trainer')
    let state = createWorkout({ main: { goal: { kind: 'power', watts: 150 } } })
    for (let i = 0; i < 2400; i++) {
      now += 250
      ride.receive('trainer', { powerW: 150 })
      if (!observed) continue
      const { powerW } = ride.signalsNow
      const tick = {
        atMs: now,
        activeSeconds: ride.frame.seconds,
        riding: true,
        connected: true,
        powerW,
      }
      state = dispatch(state, { type: 'tick', ...tick }).state
      if (!i) {
        const at = view(state).section
        state = dispatch(state, { type: 'engage', at, atMs: now, ...limits }).state
      }
      const { seq } = view(state).requested
      state = dispatch(state, { type: 'answer', seq, ok: true }).state
    }
    if (observed) expect(view(state).requested.watts).toBe(150)
    totals.push(ride.frame)
  }
  expect(totals[0]).toEqual(totals[1])
})
