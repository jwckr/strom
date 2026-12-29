import { describe, expect, it } from 'vitest'
import { powerZone, RideEngine, zone2 } from './index'
import type { RideConfig, RideSnapshot } from './index'

const config: RideConfig = { weightKg: 72, bikeKg: 8, ftp: 200 }
const flat = () => 0
const route = (distanceM: number) => 5 * Math.sin(distanceM / 50)
const coast = { powerW: 0 }

describe('FTP zones', () => {
  it('uses inclusive upper bounds and a separate zero bin', () => {
    expect(powerZone(0, 200)).toBe(0)
    expect(powerZone(0.01, 200)).toBe(1)
    const upperWatts = [110, 150, 180, 210, 240, 300]
    upperWatts.forEach((watts, i) => {
      expect(powerZone(watts, 200)).toBe(i + 1)
      expect(powerZone(watts + 0.01, 200)).toBe(i + 2)
    })
  })

  it('returns exactly the whole watts classified as zone two', () => {
    expect(zone2(200)).toEqual({ min: 111, max: 150 })
    for (const ftp of [155, 201, 230.5, 250, 400]) {
      const { min, max } = zone2(ftp)
      expect([min - 1, min, max, max + 1].map((w) => powerZone(w, ftp))).toEqual([1, 2, 2, 3])
    }
  })

  it('rejects invalid measurements and FTP', () => {
    expect(() => powerZone(-1, config.ftp)).toThrow(RangeError)
    expect(() => powerZone(NaN, config.ftp)).toThrow(RangeError)
    expect(() => powerZone(0, 0)).toThrow(RangeError)
    expect(() => zone2(Infinity)).toThrow(RangeError)
  })
})

describe('road physics', () => {
  it('starts under bounded force and never gains more kinetic energy than delivered', () => {
    const ride = new RideEngine(config, flat)
    expect(ride.frame).toMatchObject({ speedMps: 0, distanceM: 0, seconds: 0 })
    expect(ride.samples).toHaveLength(0)
    const first = ride.advance(0.1, { powerW: 1000 })
    expect(first.speedMps).toBeGreaterThan(0)
    expect(first.speedMps).toBeLessThan(0.3)
    expect(first.distanceM).toBeCloseTo(first.speedMps * 0.05, 5)
    const frame = ride.advance(5, { powerW: 250 })
    expect(0.5 * 80 * frame.speedMps ** 2).toBeLessThan(frame.workKj * 1000 * 0.97)
  })

  it.each([0, 5, -4])('converges to the power balance on a %i%% grade', (grade) => {
    // Independent steady-state check: crank watts required to hold 10 m/s.
    const angle = Math.atan(grade / 100)
    const roadN = 80 * 9.81 * (Math.sin(angle) + 0.004 * Math.cos(angle))
    const dragN = 0.5 * 1.225 * 0.32 * 10 ** 2
    const powerW = Math.max(0, (roadN + dragN) * 10 / 0.97)
    const speed = powerW === 0 ? Math.sqrt(-roadN / (0.5 * 1.225 * 0.32)) : 10
    const ride = new RideEngine(config, () => grade)
    const frame = ride.advance(300, { powerW })
    expect(frame.speedMps).toBeCloseTo(speed, 5)
    expect(frame.ascentM).toBeCloseTo(frame.distanceM * Math.max(0, Math.sin(angle)), 7)
    expect(frame.gradePercent).toBe(grade)
  })

  it('responds to rider and bike mass alike', () => {
    const climb = () => 8
    const speed = (cfg: RideConfig) => new RideEngine(cfg, climb).advance(60, { powerW: 200 }).speedMps
    const heavierRider = speed({ ...config, weightKg: 82 })
    expect(heavierRider).toBe(speed({ ...config, bikeKg: 18 }))
    expect(heavierRider).toBeLessThan(speed(config))
  })

  it.each([
    { grade: 0, kg: 55, tick: 0.813 },
    { grade: 0.2, kg: 83, tick: 0.017 },
    { grade: 4, kg: 115, tick: 2.5 },
    { grade: 16, kg: 83, tick: 0.947 },
  ])('stops the clock inside a $tick s tick on a $grade% grade', ({ grade, kg, tick }) => {
    const ride = new RideEngine({ ...config, weightKg: kg - config.bikeKg }, () => grade)
    const start = ride.advance(2.24, { powerW: 180 })
    // For constant slope and zero power, dv/dt = -a - b v². Integrate
    // analytically so the reference never calls the engine's stop callback.
    const slope = grade / 100
    const a = (9.81 * (slope + 0.004)) / Math.hypot(1, slope)
    const b = (0.5 * 1.225 * 0.32) / kg
    const time = Math.atan(start.speedMps * Math.sqrt(b / a)) / Math.sqrt(a * b)
    const distance = Math.log1p((start.speedMps ** 2 * b) / a) / (2 * b)
    const ticks = Math.ceil(time / tick)
    for (let i = 0; i < ticks; i++) ride.advance(tick, coast, 'moving')
    const stop = ride.frame
    expect(stop.speedMps).toBe(0)
    expect(stop.seconds - start.seconds).toBeCloseTo(time, 3)
    expect(stop.zoneSeconds[0]).toBeCloseTo(time, 3)
    expect(Math.abs(stop.distanceM - start.distanceM - distance)).toBeLessThan(0.002)
    expect(ride.advance(tick, coast, 'moving')).toBe(stop)
  })

  it('coasts to a stop, stays still uphill and can start again', () => {
    const ride = new RideEngine(config, () => 3)
    expect(ride.advance(2, coast).distanceM).toBe(0)
    const moving = ride.advance(20, { powerW: 180 })
    const rolling = ride.advance(1, coast)
    expect(rolling.speedMps).toBeGreaterThan(0)
    expect(rolling.speedMps).toBeLessThan(moving.speedMps)
    expect(rolling.distanceM).toBeGreaterThan(moving.distanceM)
    const stopped = ride.advance(60, coast)
    expect(stopped.speedMps).toBe(0)
    expect(stopped.workKj).toBe(moving.workKj)
    expect(ride.advance(10, coast).distanceM).toBe(stopped.distanceM)
    expect(ride.advance(1, { powerW: 150 }).speedMps).toBeGreaterThan(0)
    expect(ride.samples.every((s) => s.speedMps >= 0)).toBe(true)
  })

  it('uses local grade and is stable across input frequencies', () => {
    const slow = new RideEngine(config, route)
    const fast = new RideEngine(config, route)
    const reading = { powerW: 210 }
    const frame = slow.advance(120, reading)
    for (let i = 0; i < 120 * 60; i++) fast.advance(1 / 60, reading)
    expect(frame.gradePercent).toBe(route(frame.distanceM))
    expect(frame.ascentM).toBeGreaterThan(0)
    expect(fast.frame.seconds).toBe(120)
    expect(fast.samples).toHaveLength(120)
    expect(fast.frame.zoneSeconds[4]).toBe(120)
    expect(fast.frame.avgPowerW).toBe(210)
    expect(fast.frame.workKj).toBeCloseTo(25.2, 9)
    expect(fast.frame.distanceM).toBeCloseTo(frame.distanceM, 1)
    expect(fast.frame.speedMps).toBeCloseTo(frame.speedMps, 2)
    expect(fast.frame.ascentM).toBeCloseTo(frame.ascentM, 2)
  })
})

describe('active time and recording', () => {
  it('records each crossed second at its own position, retaining the fractional tail', () => {
    const ride = new RideEngine(config, flat)
    ride.advance(0.75, { powerW: 200, cadenceRpm: 80, heartRateBpm: 120 })
    const frame = ride.advance(2.5, { powerW: 0, cadenceRpm: 0, heartRateBpm: 124 })
    expect(ride.samples.map((s) => s.seconds)).toEqual([1, 2, 3])
    expect(ride.samples[0]).toMatchObject({
      powerW: 150, cadenceRpm: 60, heartRateBpm: 121, avgPowerW: 150, maxPowerW: 200,
      workKj: 0.15, zoneSeconds: [0.25, 0, 0, 0, 0.75, 0, 0, 0],
    })
    expect(ride.samples[1]).toMatchObject({ powerW: 0, cadenceRpm: 0, avgPowerW: 75 })
    expect(frame).toMatchObject({
      seconds: 3.25, powerW: 0, maxPowerW: 200, workKj: 0.15,
      zoneSeconds: [2.5, 0, 0, 0, 0.75, 0, 0, 0],
    })
    expect(frame.avgPowerW).toBeCloseTo(150 / 3.25)
    expect(ride.samples[0]!.distanceM).toBeLessThan(ride.samples[1]!.distanceM)
    expect(ride.samples[2]!.distanceM).toBeLessThan(frame.distanceM)
  })

  it('keeps the newest live reading separate from full-second means and sensor gaps', () => {
    const ride = new RideEngine(config, flat)
    ride.advance(0.6, { powerW: 50, heartRateBpm: 130 })
    const frame = ride.advance(0.4, { powerW: 300, cadenceRpm: 90 })
    expect(frame.powerW).toBe(300)
    expect(frame.cadenceRpm).toBe(90)
    expect(frame).not.toHaveProperty('heartRateBpm')
    expect(ride.samples[0]).toMatchObject({ powerW: 150, maxPowerW: 300 })
    expect(ride.samples[0]).not.toHaveProperty('heartRateBpm')
    expect(ride.samples[0]).not.toHaveProperty('cadenceRpm')
    expect(ride.advance(1, coast)).not.toHaveProperty('cadenceRpm')
  })

  it('restores a partial wheel measurement, averages by duration, and leaves virtual physics unchanged', () => {
    const ride = new RideEngine(config, route)
    ride.advance(0.25, { powerW: 3, trainerSpeedKmh: 2.03 })
    const resumed = RideEngine.restore(ride.snapshot(), route)
    resumed.advance(0.75, { powerW: 7, trainerSpeedKmh: 5.23 })
    expect(resumed.samples[0]?.trainerSpeedKmh).toBeCloseTo(4.43)
    expect(resumed.frame.trainerSpeedKmh).toBe(5.23)
    expect(resumed.samples[0]).not.toHaveProperty('cadenceRpm')
    resumed.advance(0.7, { powerW: 0 })
    resumed.advance(0.3, { powerW: 0, trainerSpeedKmh: 0 })
    expect(resumed.samples[1]).not.toHaveProperty('trainerSpeedKmh')
    expect(resumed.frame.trainerSpeedKmh).toBe(0)
    const control = new RideEngine(config, route)
    control.advance(0.25, { powerW: 3 })
    control.advance(0.75, { powerW: 7 })
    control.advance(0.7, coast)
    control.advance(0.3, coast)
    expect(resumed.samples.map(({ trainerSpeedKmh: _, ...row }) => row)).toEqual(control.samples)
    const snapshot = ride.snapshot()
    for (const trainerSpeedKmh of [-1, 200.01, NaN, Infinity]) {
      expect(() => ride.advance(1, { powerW: 3, trainerSpeedKmh })).toThrow()
      expect(() => RideEngine.restore({ ...snapshot, partial: { seconds: 0.25,
        mean: { powerW: 3, trainerSpeedKmh } } }, route)).toThrow()
    }
    expect(ride.snapshot()).toEqual(snapshot)
  })

  it('distinguishes pausing from coasting and accounts for every zone', () => {
    const ride = new RideEngine(config, flat)
    const watts = [0, 50, 130, 170, 200, 230, 270, 350]
    for (const powerW of watts) ride.advance(0.25, { powerW })
    const before = ride.snapshot()
    expect(ride.advance(0, { powerW: 2000 })).toEqual(before.frame)
    expect(ride.snapshot()).toEqual(before)
    expect(ride.frame.zoneSeconds).toEqual(Array(8).fill(0.25))
    expect(ride.frame.maxPowerW).toBe(350)
    expect(ride.frame.avgPowerW).toBeCloseTo(watts.reduce((a, b) => a + b) / 8)
  })

  it('conserves work across irregular intervals and does not infer extra readings', () => {
    const ride = new RideEngine(config, route)
    let activeSeconds = 0
    let joules = 0
    for (let i = 0; i < 200; i++) {
      const dt = [0.03, 0.47, 1.21, 0.008, 2.013][i % 5]!
      const powerW = (i * 13) % 400
      activeSeconds += dt
      joules += powerW * dt
      ride.advance(dt, { powerW })
    }
    expect(ride.frame.seconds).toBeCloseTo(activeSeconds, 10)
    expect(ride.frame.workKj).toBeCloseTo(joules / 1000, 10)
    expect(ride.frame.avgPowerW).toBeCloseTo(joules / activeSeconds, 10)
    expect(ride.frame.zoneSeconds.reduce((a, b) => a + b)).toBeCloseTo(activeSeconds, 10)
    let previousWork = 0
    for (const sample of ride.samples) {
      expect(sample.powerW).toBeCloseTo((sample.workKj - previousWork) * 1000, 8)
      previousWork = sample.workKj
    }
  })

  it('keeps totals and history unchanged on bad input or a late route error', () => {
    expect(() => new RideEngine({ ...config, weightKg: 0 }, flat)).toThrow(RangeError)
    expect(() => new RideEngine({ ...config, bikeKg: -1 }, flat)).toThrow(RangeError)
    expect(() => new RideEngine({ ...config, ftp: NaN }, flat)).toThrow(RangeError)
    const ride = new RideEngine(config, (distance) => distance > 10 ? NaN : 0)
    ride.advance(0.5, { powerW: 100 })
    const before = ride.snapshot()
    for (const dt of [-1, NaN, Infinity, 1_700_000_000]) {
      expect(() => ride.advance(dt, coast)).toThrow(RangeError)
    }
    expect(() => ride.advance(1, { powerW: NaN })).toThrow(RangeError)
    expect(() => ride.advance(1, { powerW: 0, cadenceRpm: -2 })).toThrow(RangeError)
    expect(() => ride.advance(1, { powerW: 0, heartRateBpm: 0 })).toThrow(RangeError)
    expect(() => ride.advance(10, { powerW: 200 })).toThrow(RangeError)
    expect(ride.snapshot()).toEqual(before)
  })
})

describe('recovery', () => {
  it('continues a mixed second bit for bit after a JSON round trip', () => {
    const ride = new RideEngine(config, route)
    ride.advance(3.2, { powerW: 120, cadenceRpm: 80, heartRateBpm: 120 })
    ride.advance(0.15, { powerW: 420, cadenceRpm: 100 })
    const snapshot: RideSnapshot = JSON.parse(JSON.stringify(ride.snapshot()))
    const restored = RideEngine.restore(snapshot, route)
    expect(restored.snapshot()).toEqual(ride.snapshot())
    snapshot.config.weightKg = 200
    snapshot.frame.zoneSeconds[2] = 999
    snapshot.samples[0]!.distanceM = 999
    snapshot.partial!.mean.powerW = 999
    for (const engine of [ride, restored]) {
      engine.advance(0.65, { powerW: 100, cadenceRpm: 60, heartRateBpm: 150 })
      engine.advance(1.25, coast)
    }
    expect(restored.snapshot()).toEqual(ride.snapshot())
    expect(restored.samples.map((sample) => sample.seconds)).toEqual([1, 2, 3, 4, 5])
    expect(restored.samples[3]!.powerW).toBeCloseTo(152)
    expect(restored.samples[3]).not.toHaveProperty('heartRateBpm')
  })

  it('resumes empty and complete seconds without duplicate samples', () => {
    const start = new RideEngine(config, route)
    const ride = RideEngine.restore(start.snapshot(), route)
    const input = { powerW: 100 }
    ride.advance(1, input)
    const saved = ride.snapshot()
    input.powerW = 250
    const restored = RideEngine.restore(saved, route)
    ride.advance(1, input)
    restored.advance(1, input)
    expect(saved.samples).toHaveLength(1)
    expect(restored.samples.map((sample) => sample.powerW)).toEqual([100, 250])
    expect(restored.snapshot()).toEqual(ride.snapshot())
  })

  it('can persist only new samples and restore with the saved prefix', () => {
    const ride = new RideEngine(config, flat)
    ride.advance(8.7, { powerW: 130 })
    const prefix = ride.snapshot().samples
    ride.advance(1.7, coast)
    const delta = ride.snapshot(prefix.length)
    expect(delta.samples.map((s) => s.seconds)).toEqual([9, 10])
    const restored = RideEngine.restore(delta, flat, prefix)
    expect(restored.snapshot()).toEqual(ride.snapshot())
    expect(ride.snapshot(10).samples).toHaveLength(0)
    expect(() => RideEngine.restore(delta, flat)).toThrow(RangeError)
    expect(() => RideEngine.restore(delta, flat, [...prefix, ...prefix])).toThrow(RangeError)
    const wrongRide = new RideEngine(config, flat)
    wrongRide.advance(8, { powerW: 150 })
    expect(() => RideEngine.restore(delta, flat, wrongRide.samples)).toThrow(RangeError)
    expect(() => ride.snapshot(11)).toThrow(RangeError)
  })

  it('rejects incomplete or incompatible snapshots', () => {
    const ride = new RideEngine(config, route)
    ride.advance(2.5, { powerW: 200 })
    const saved = ride.snapshot()
    expect(() => RideEngine.restore({ ...saved, samples: [] }, route)).toThrow(RangeError)
    expect(() => RideEngine.restore({ ...saved, partial: null }, route)).toThrow(RangeError)
    const invalid = { ...saved, frame: { ...saved.frame, zoneSeconds: [1] } }
    expect(() => RideEngine.restore(invalid, route)).toThrow(RangeError)
  })
})
