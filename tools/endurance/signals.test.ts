import { expect, it, vi } from 'vitest'
import { recordedPulseZone } from '../../src/training/analysis'
import { verifyDownloads } from './download'
import { connect, d100, ftms, isolate, target, TestRide } from './rig'

isolate()

it('uses monotonic active time through a reversed clock and a reset FTMS timer', async () => {
  const ride = new TestRide()
  const { channel } = await connect(ride)
  ride.start('trainer')
  // Power + elapsed/remaining time. The trainer's clock resets mid-second.
  channel.send(0x40, 0x18, 0xc4, 9, 100, 0, 0xff, 0xfe, 60, 0)
  for (let i = 0; i < 10; i++) {
    for (const ms of [17, 16, 17]) ride.step(ms)
  }
  const wall = Date.now()
  vi.setSystemTime(wall - 60000)
  channel.send(0x40, 0x18, 0x20, 10, 200, 0, 0, 0, 120, 0)
  ride.step(500)
  vi.setSystemTime(wall + 500)
  expect(ride.frame.seconds).toBe(1)
  expect(ride.frame.workKj).toBeCloseTo(0.15)
  // A throttled tab next wakes well past the 4.5-second power lifetime.
  ride.step(18000)
  await ride.write
  expect(ride.phase).toBe('paused')
  expect(ride.watts).toBeUndefined()
  const saved = (await ride.finish())!
  expect(saved.samples.map((s) => s.powerW)).toEqual([expect.closeTo(150, 10), 200, 200, 200, 200])
  expect(saved.entry.state.frame.workKj).toBeCloseTo(0.95)
  await verifyDownloads(saved)
})

it('keeps FTMS channels, negative power, stale ticks, HRS fallback and disconnects distinct', async () => {
  const ride = new TestRide()
  ride.start('trainer')
  expect(ride.phase).toBe('ready')
  const trainer = await connect(ride)
  const bike = trainer.channel
  const { channel: belt } = await connect(ride, 'heart')
  ride.start('trainer')
  bike.send(...ftms(-8, 2))
  ride.step(1000)
  bike.send(...ftms(0, 3))
  ride.step(1000)
  expect(ride.phase).toBe('waiting')
  expect(ride.frame.seconds).toBe(0)

  const start = Date.now()
  belt.send(0x06, 119)
  bike.send(...ftms(200, 30, 80, 155))
  ride.step(1000)
  const first = ride.frame
  ride.tick(performance.now() - 1500)
  ride.tick(performance.now())
  expect(ride.frame).toEqual(first)
  bike.send(...ftms(-12, 27, 0))
  ride.step(1000)
  expect(ride.watts).toBe(0)
  expect(ride.cadence).toBe(0)
  expect(ride.frame.distanceM).toBeGreaterThan(first.distanceM)
  bike.send(...ftms(160, 28, undefined, 130))
  ride.step(3500) // t = 5.5, last cadence at 1
  await ride.write
  expect(ride.cadence).toBeUndefined()
  expect(ride.pulse).toBe(119)
  bike.send(...ftms(160, 29))
  ride.step(1500) // t = 7, HRS expires, trainer pulse still live
  belt.send(0x04, 135) // no contact
  expect(ride.pulse).toBe(130)
  bike.send(...ftms(0x7fff, 28)) // unavailable power
  ride.step(2000)
  expect(ride.pulse).toBeUndefined()
  bike.send(0x44, 0, 10, 4) // truncated
  bike.send(0x05, 0, 161, 0) // split cadence notification
  ride.step(1000)
  expect(ride.phase).toBe('paused')
  expect(ride.frame.seconds).toBe(10)
  expect(ride.frame.workKj).toBeCloseTo(1.48)
  expect(ride.watts).toBeUndefined()
  expect(ride.cadence).toBe(80.5)
  await ride.write

  ride.step(2000)
  ride.resume()
  expect(ride.phase).toBe('waiting')
  ride.step(1000)
  bike.send(...ftms(0, 3))
  expect(ride.phase).toBe('waiting')
  bike.send(...ftms(220, 30, 87, 125))
  ride.step(750)
  trainer.drop()
  await ride.write
  bike.send(...ftms(900, 50, 120, 180))
  ride.resume()
  expect(ride.phase).toBe('paused')
  expect(ride.watts).toBeUndefined()
  expect(ride.pulse).toBeUndefined()
  ride.step(2000)
  const next = await connect(ride)
  next.channel.send(...ftms(140, 32))
  ride.resume()
  ride.step(500)
  const saved = (await ride.finish())!
  expect(saved.entry.startedAt).toBe(start)
  expect(saved.entry.pauses).toEqual([
    { at: 10, duration: 3 },
    { at: 10.75, duration: 2 },
  ])
  expect(saved.entry.state.frame.seconds).toBe(11.25)
  expect(saved.entry.state.frame.workKj).toBeCloseTo(1.715)
  expect(saved.entry.state.frame.zoneSeconds[0]).toBe(1)
  expect(saved.samples[5].cadenceRpm).toBeUndefined()
  expect(saved.samples[9].heartRateBpm).toBeUndefined()
  expect(saved.samples[10].powerW).toBe(200)
  expect(saved.samples[10].cadenceRpm).toBeUndefined()
  expect(saved.samples[10].heartRateBpm).toBeUndefined()
  expect(recordedPulseZone(saved.entry)).toEqual({ target, measuredSeconds: 9.75, inZoneSeconds: 2.75 })
  await verifyDownloads(await ride.journal.load(saved.entry.id))
})

it.each([
  ['city', 2330],
  ['north', 2330],
  ['long', 17655],
  ['havel', 10550],
] as const)(
  'coasts to a stop on the %s climb without rolling backwards or recording estimated rpm',
  async (route, startM) => {
    const ride = new TestRide({ route })
    ride.previewAt(startM)
    const { channel } = await connect(ride, 'trainer', 'VANRYSEL-HT-QA')
    ride.start('trainer')
    let stoppedAt: number | undefined
    for (let second = 0; second < 45; second++) {
      channel.send(...(second < 10 ? d100(260, 25) : d100(0, Math.max(0, 35 - second))))
      expect(ride.cadence).toBeUndefined()
      if (second < 10) expect(ride.motion.cadenceRpm).toBeGreaterThan(0)
      else expect(ride.motion.cadenceRpm).toBe(0)
      const previous = ride.frame
      ride.step(1000)
      await ride.write
      expect(ride.frame.gradePercent).toBeGreaterThan(1)
      expect(ride.frame.distanceM).toBeGreaterThanOrEqual(previous.distanceM)
      if (second === 10) {
        expect(ride.frame.speedMps).toBeLessThan(previous.speedMps)
        expect(ride.frame.speedMps).toBeGreaterThan(0)
      }
      if (ride.frame.speedMps === 0) stoppedAt ??= ride.frame.seconds
      expect(ride.autoPaused).toBe(stoppedAt !== undefined)
      expect(ride.frame.seconds).toBeCloseTo(stoppedAt ?? second + 1, 8)
      if (previous.speedMps === 0 && second > 0) expect(ride.frame).toEqual(previous)
    }
    expect(ride.running).toBe(false)
    expect(ride.frame.speedMps).toBe(0)
    expect(ride.frame.workKj).toBeCloseTo(2.6)
    const active = ride.frame.seconds
    expect(active).toBeGreaterThan(11)
    expect(active).toBeLessThan(44)
    expect(ride.frame.zoneSeconds[0]).toBeCloseTo(active - 10, 8)
    const stop = ride.distance
    channel.send(...d100(240, 14))
    ride.step(1000)
    expect(ride.running).toBe(true)
    expect(ride.distance).toBeGreaterThan(stop)
    expect(ride.frame.seconds).toBeCloseTo(active + 1, 8)
    const activity = (await ride.finish())!
    expect(activity.entry.pauses).toHaveLength(1)
    expect(activity.entry.pauses[0].at).toBe(active)
    expect(activity.entry.pauses[0].duration).toBeCloseTo(45 - active, 3)
    expect(
      activity.samples.every((s) => s.cadenceRpm === undefined && s.heartRateBpm === undefined),
    ).toBe(true)
    expect(recordedPulseZone(activity.entry)).toBeUndefined()
    await verifyDownloads(activity)
  },
)
