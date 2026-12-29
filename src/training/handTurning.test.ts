import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALT_IN_S, LiveHalt, TOUCHDOWN, pausedAtRest } from '../rider/halt'
import type { SensorReading } from '../sensors'
import { Journal } from '../storage/journal'
import type { Motion } from '../world/renderer'
import { defaults } from './profile'
import { review } from './replay'
import { Workout } from './session'

beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const frameMs = 20
const possible = (speedMps: number) => (60 * speedMps) / 2.6

/** The real ride with invented packets, drawn like world/renderer.ts. */
function rig(grade = 0, journal = new Journal('hand-' + crypto.randomUUID())) {
  let ms = 0
  const ride = new Workout(journal, defaults, () => ms)
  // The course itself, but with one slope throughout.
  vi.spyOn(ride.course, 'gradeAt').mockReturnValue(grade)
  let halt = new LiveHalt()
  const show = (mode: 'ride' | 'home' = 'ride') => {
    const motion: Motion = ride.motion
    halt.step(
      ms,
      motion.distanceM,
      motion.moving ? motion.speedMps : 0,
      mode === 'ride' && motion.stance
        ? { ...motion.stance, gradePercent: grade, atRest: pausedAtRest(motion) }
        : undefined,
    )
    return { ...motion, grounded: halt.grounded }
  }
  return {
    ride,
    journal,
    show,
    connect(reading: SensorReading) {
      ride.devices.trainer = { name: 'Test', protocol: 'FTMS', disconnect: async () => {} }
      ride.receive('trainer', reading)
      ride.start('trainer')
    },
    /** Four packets a second. Stops early once `until` holds. */
    go(
      seconds: number,
      reading?: (at: number) => SensorReading,
      until?: (shown: ReturnType<typeof show>) => boolean,
    ) {
      const frames: ReturnType<typeof show>[] = []
      for (let i = 0; i < (seconds * 1000) / frameMs; i++) {
        if (reading && (i * frameMs) % 250 < frameMs)
          ride.receive('trainer', reading((i * frameMs) / 1000))
        ms += frameMs
        ride.tick()
        frames.push(show())
        if (until?.(frames.at(-1)!)) break
      }
      return frames
    },
    reopen() {
      halt = new LiveHalt()
    },
  }
}

describe('turning the trainer by hand', () => {
  it.each([
    [1, 1],
    [5, 3],
    [12, 6],
  ])(
    'does not race the pedals at %i W in a second ending at rest on a grade of %i percent',
    async (powerW, grade) => {
      const { ride, journal, connect } = rig(grade)
      connect({ powerW, speedKmh: 45 })
      // An older recording includes the rest of the second after a complete stop.
      // Keep testing that format alongside the new live clock below.
      const { engine } = ride.session!
      for (let second = 0; second < 16; second++) {
        engine.advance(0.26, { powerW, trainerSpeedKmh: 45 })
        engine.advance(0.74, { powerW: 0, trainerSpeedKmh: 45 })
      }
      const saved = (await ride.finish())!
      const { playback } = review(await journal.load(saved.entry.id), defaults)
      let stops = 0
      for (const [i, row] of saved.samples.entries()) {
        if (row.speedMps !== 0 || !row.powerW) continue
        stops++
        const metres = row.distanceM - (saved.samples[i - 1]?.distanceM ?? 0)
        playback.seek(row.seconds)
        const { motion } = playback.point()
        expect(motion.cadenceRpm).toBeLessThanOrEqual(possible(metres) + 1e-5)
        expect(row.cadenceRpm).toBeUndefined()
      }
      expect(stops).toBeGreaterThan(5)
    },
  )

  it.each([
    [1, 1],
    [5, 3],
    [12, 6],
  ])(
    'records every short push at %i W on a grade of %i percent even across automatic rests',
    async (powerW, grade) => {
      const { ride, connect, go } = rig(grade)
      const reading = { powerW, speedKmh: 45 }
      connect(reading)
      const frames = go(16, (at) => (at % 1 < 0.25 ? reading : { powerW: 0, speedKmh: 45 }))
      const stops = frames.filter((motion, i) => !motion.moving && frames[i - 1]?.moving)
      expect(stops).toHaveLength(16)
      const saved = (await ride.finish())!
      expect(saved.entry.pauses).toHaveLength(15)
      const last = saved.entry.state.frame
      expect(last.seconds).toBeLessThan(16)
      expect(last.workKj).toBeCloseTo((16 * 0.26 * powerW) / 1000, 9)
      expect(last.speedMps).toBe(0)
      for (const motion of frames)
        expect(motion.cadenceRpm).toBeLessThanOrEqual(possible(motion.speedMps) + 1e-9)
      const { playback } = review(saved, defaults)
      for (const row of saved.samples) {
        expect(row.cadenceRpm).toBeUndefined()
        playback.seek(row.seconds)
        const { motion } = playback.point()
        expect(motion.cadenceRpm).toBeLessThan(12)
      }
    },
  )

  it.each([1, 3, 5, 12])('never sprints at %i W, live and in the replay', async (powerW) => {
    const { ride, journal, connect, go } = rig()
    const reading = { powerW, speedKmh: 20 }
    connect(reading)
    const frames = go(40, () => reading)
    let slow = 0
    for (const { speedMps, cadenceRpm } of frames) {
      expect(cadenceRpm).toBeLessThanOrEqual(possible(speedMps) + 1e-9)
      expect(cadenceRpm).toBeGreaterThan(0)
      if (cadenceRpm < 50) slow++
    }
    expect(slow).toBeGreaterThan(100)
    const saved = (await ride.finish())!
    // Neither the limit nor the estimate reaches the recording.
    for (const sample of saved.samples) {
      expect(sample.cadenceRpm).toBeUndefined()
      expect(sample.trainerSpeedKmh).toBeCloseTo(20)
    }
    const { playback } = review(await journal.load(saved.entry.id), defaults)
    for (let second = 1; second <= 40; second++) {
      playback.seek(second)
      const { motion } = playback.point()
      expect(motion.cadenceRpm).toBeCloseTo(frames[second * 50 - 1].cadenceRpm, 1)
    }
  })

  it('shows a reported cadence unchanged at any power, live and in the replay', async () => {
    const { ride, journal, connect, go } = rig()
    const reading = (at: number) => ({
      powerW: Math.floor(at) % 2 ? 0 : 2,
      cadenceRpm: 55,
      speedKmh: 20,
    })
    connect(reading(0))
    for (const { cadenceRpm } of go(20, reading)) expect(cadenceRpm).toBe(55)
    const saved = (await ride.finish())!
    for (const sample of saved.samples) expect(sample.cadenceRpm).toBe(55)
    const { playback } = review(await journal.load(saved.entry.id), defaults)
    for (let second = 0; second <= 20; second += 0.25) {
      playback.seek(second)
      expect(playback.point().motion.cadenceRpm).toBe(55)
    }
  })
})

describe('pausing', () => {
  const push = () => ({ powerW: 180, speedKmh: 25 })
  const none = () => ({ powerW: 0, speedKmh: 0 })

  /** Up a climb, then no more watts until the wheels stand. */
  function stopped(more = 0) {
    const all = rig(6)
    all.connect(push())
    all.go(8, push)
    const last = all.go(20, none, ({ speedMps }) => speedMps === 0).at(-1)!
    expect(last.speedMps).toBe(0)
    expect(last.grounded).toBeLessThan(TOUCHDOWN)
    if (more) all.go(more, none)
    return all
  }

  it.each([0, 0.1, 0.2, 0.3, 3])('brings the foot down in a pause %f s after the stop', (after) => {
    const { ride, show, go } = stopped(after)
    let { grounded } = show()
    ride.pause()
    for (const shown of go(HALT_IN_S)) {
      expect(shown.grounded).toBeGreaterThanOrEqual(grounded)
      expect(shown.grounded - grounded).toBeLessThan(frameMs / 1000 / HALT_IN_S + 1e-9)
      grounded = shown.grounded
    }
    expect(grounded).toBe(1)
  })

  it('stands with the first frame after a reload, also by way of the menu', async () => {
    const { ride, journal } = stopped(3)
    ride.pause()
    const open = await vi.waitFor(async () => {
      const activity = await journal.load(ride.session!.session.id)
      expect(activity.entry.state.frame.seconds).toBe(ride.frame.seconds)
      return activity
    })
    for (const menu of [false, true]) {
      const next = rig(6, journal)
      if (menu) expect(next.show('home').grounded).toBe(0)
      next.ride.recover(open)
      expect(next.ride.phase).toBe('paused')
      expect(next.show().grounded).toBe(1)
      for (const { grounded } of next.go(2)) expect(grounded).toBe(1)
    }
  })

  it.each([6, 0, -3])('puts no foot down if the bike still rolled on %f %%', (grade) => {
    const { ride, connect, go, reopen } = rig(grade)
    connect(push())
    go(8, push)
    go(0.5, none)
    ride.pause()
    expect(ride.motion.speedMps).toBeGreaterThan(1)
    for (const { grounded } of go(4)) expect(grounded).toBe(0)
    reopen()
    for (const { grounded } of go(1)) expect(grounded).toBe(0)
  })

  it('coasts downhill at zero watts and takes a lost trainer for no stop while rolling', () => {
    const { ride, connect, go } = rig(-3)
    connect(push())
    go(4, push)
    for (const { grounded } of go(20, none)) expect(grounded).toBe(0)
    for (const { grounded } of go(8)) expect(grounded).toBe(0)
    expect(ride.phase).toBe('paused')
    expect(ride.motion.stance?.powerW).toBeUndefined()
  })
})
