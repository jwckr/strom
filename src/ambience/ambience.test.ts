import { tramClock } from '../grafenberg/tramMotion'
import { describe, expect, it } from 'vitest'
import { standardGearing } from '../training/cadence'
import { circuits } from '../world/course'
import { transmission, volumes } from './mix'
import { mapSound } from './places'
import { textures } from './textures'

describe('sound along the actual riding line', () => {
  const city = mapSound(circuits.city)
  const north = mapSound(circuits.north)
  const long = mapSound(circuits.long)
  const forest = mapSound(circuits.havel)

  it('distinguishes Grafenberg gravel from Seentour paving and the Heierswall underpass', () => {
    const hills = mapSound(circuits.grafenberg)
    const lakes = mapSound(circuits.seentour)
    expect(hills(1595, 7, 42).paving).toBe(0.28)
    expect(lakes(1595, 7, 42).paving).toBe(0.7)
    expect(hills(143, 7, 42).under).toBe(0)
    expect(lakes(143, 7, 42).under).toBe(1)
  })

  it('hears the ferry to the left, shelters under Stößenseebrücke and keeps the Krone free of port noise', () => {
    const krone = forest(3200, 7, 82)
    expect(krone.dike).toBe(1)
    expect([krone.port, krone.cafe, krone.water]).toEqual([0, 0, 0])
    const avus = forest(882, 7, 82)
    expect(avus.roadSide).toBeLessThan(0)
    expect(avus.traffic).toBeGreaterThan(krone.traffic)
    expect(avus.traffic).toBeLessThan(0.25)
    expect(krone.traffic).toBeGreaterThan(0)
    const pier = forest(9795, 7, 82)
    expect(pier.bank).toBeLessThan(-0.8)
    expect(pier.water).toBeGreaterThan(0.8)
    expect(pier.ship.side).toBeLessThan(0)
    expect(pier.ship.level).toBeGreaterThan(0.02)
    expect(pier.ship.level).not.toBe(forest(9795, 7, 17).ship.level)
    expect(forest(11200, 7, 82).cafe).toBeGreaterThan(0)
    expect(forest(11200, 7, 82).water).toBe(0)
    const cut = forest(15571, 7, 82)
    expect([cut.deck, cut.under, cut.joint]).toEqual([0, 1, null])
    const deck = forest(19225, 7, 82)
    expect([deck.deck, deck.under, deck.joint]).toEqual([1, 0, 0])
    expect(forest(-20, 5, 21)).toEqual(forest(circuits.havel.length - 20, 5, 21))
  })

  it('follows line 218 through braking, door movement, a pause and departure', () => {
    const sound = mapSound(circuits.havel)
    // A start 9.25 m/s * 26.8 s into the approach seeds the arrival at t=0.
    const arrival = 8500 + 9.25 * 26.8
    expect(sound(8300, 9.25, 0).coach).toBeUndefined()
    const initial = sound(arrival, 9.25, 30).coach!
    const opening = sound(arrival + 9, 9.25, 31).coach!
    expect(opening.hiss).toBeGreaterThan(0.055)
    const stop = sound(arrival + 47, 0, 35).coach!
    expect(stop.level).toBeGreaterThan(initial.level)
    expect(stop.side).toBeLessThan(-0.3)
    expect(stop.hiss).toBe(0)
    expect(stop.rate).toBeCloseTo(1)
    expect(sound(arrival + 47, 0, 35).coach).toEqual(stop)
    const closing = sound(arrival + 47, 0, 36.5).coach!
    expect(closing.hiss).toBeGreaterThan(0.68)
    expect(sound(arrival + 47, 0, 42).coach!.rate).toBeGreaterThan(1.2)
    expect(sound(arrival + 47, 0, 65).coach).toBeUndefined()
    expect(sound(9850, 4, 220).coach).toBeUndefined()
    expect(city(8798, 8, 30).coach).toBeUndefined()
  })

  it('tracks the actual U75 on both approaches and falls quiet between services', () => {
    // At 196 s the eastbound U75 reaches the Oberkassel underpass. On the way
    // back, the westbound train crosses above the quay beside the Tonhalle.
    for (const [at, middle] of [
      [4196, 198],
      [8676, 301],
    ]) {
      const approach = city(at, 0, middle - 4).tram!
      const passing = city(at, 0, middle).tram!
      const clear = city(at, 0, middle + 4).tram!
      expect(approach.rate).toBeGreaterThan(1)
      expect(clear.rate).toBeLessThan(1)
      expect(approach.side).toBeLessThan(-0.45)
      expect(clear.side).toBeGreaterThan(0.45)
      expect(passing.level).toBeGreaterThan(Math.max(approach.level, clear.level))
      expect(passing.level).toBeLessThanOrEqual(1)
      expect(city(at, 0, middle + 50).tram).toBeUndefined()
      expect(city(at, 0, middle).tram).toEqual(passing)
    }
    const shared = circuits.north.length - circuits.city.length
    expect(north(8676 + shared, 9, 302).tram!.level).toBeCloseTo(city(8676, 9, 302).tram!.level, 2)
    expect(city(2680, 9, 302).tram).toBeUndefined()
    expect(long(8676, 9, 302).tram).toBeUndefined()
    expect(forest(8676, 9, 302).tram).toBeUndefined()
  })

  it('passes the terrace bays and the opening at the Pegeluhr on both city rides', () => {
    for (const map of [city, north]) {
      expect(map(65, 9, 0).cafe).toBe(1)
      expect(map(212, 9, 0).cafe).toBeLessThan(0.5)
      expect(map(252, 9, 0).cafe).toBe(1)
      expect(map(408, 9, 0).cafe).toBe(0)
    }
    expect(city(-19, 9, 0)).toEqual(city(circuits.city.length - 19, 9, 0))
    expect(north(circuits.north.length + 60, 9, 0).cafe).toBe(1)
    expect(long(60, 9, 0).cafe).toBe(0)
  })

  it('distinguishes the decks, approaches and paths underneath by elevation', () => {
    for (const p of [city(938, 9, 0), north(5830, 9, 0), long(4620, 9, 0), long(31450, 9, 0)]) {
      expect(p.under).toBe(1)
      expect(p.joint).toBeNull()
      expect(p.deck).toBe(0)
    }
    for (const p of [
      city(2700, 9, 0),
      north(10000, 9, 0),
      long(5780, 9, 0),
      long(16790, 9, 0),
      long(18300, 9, 0),
    ]) {
      expect(p.deck).toBe(1)
      expect(p.under).toBe(0)
      expect(p.roadSide).toBeLessThan(0)
      expect(p.joint).not.toBeNull()
    }
    expect(city(2700, 9, 0).joint! - city(2772, 9, 0).joint!).toBe(1)
  })

  it('follows river side, harbour basins, paving and dikes', () => {
    expect(long(650, 9, 0).bank).toBeLessThan(-0.7)
    expect(long(35400, 9, 0).bank).toBeGreaterThan(0.7)
    expect(long(16750, 9, 0).water).toBeGreaterThan(0.8)
    expect(long(15300, 9, 0).port).toBeGreaterThan(0.25)
    expect(long(16690, 9, 0).yardSide).toBeGreaterThan(0.5)
    expect(long(16985, 9, 0).yardSide).toBeLessThan(-0.5)
    expect(long(20500, 9, 0).port).toBe(0)
    expect(long(24526, 9, 0).dike).toBe(1)
    expect(north(4800, 9, 0).dike).toBe(1)
    expect(city(1080, 9, 0).paving).toBe(1)
    expect(city(0, 9, 0).paving).toBe(0)
  })

  it('approaches and leaves a moving vessel with the matching Doppler sign', () => {
    const before = city(0, 9, 0).ship
    const abreast = city(81, 9, 9).ship
    const after = city(144, 9, 16).ship
    expect(before.rate).toBeGreaterThan(1.02)
    expect(after.rate).toBeLessThan(0.98)
    expect(abreast.level).toBeGreaterThan(Math.max(before.level, after.level))
    expect(abreast.side).toBeGreaterThan(0.7)
    expect(long(10000, 9, 0).ship.level).toBe(0)
  })
})

describe('two independent mixes', () => {
  it('preserves explicit zero, limits bad values and supports existing profiles', () => {
    expect(volumes({})).toEqual({ ambientVolume: 0.4, bikeVolume: 0.55 })
    expect(volumes({ bikeVolume: 0 })).toEqual({ ambientVolume: 0.4, bikeVolume: 0 })
    expect(volumes({ bikeVolume: 2, ambientVolume: -1 })).toEqual({ ambientVolume: 0, bikeVolume: 1 })
    expect(volumes({ ambientVolume: NaN })).toEqual(volumes({}))
  })

  it('ties tooth contacts to measured cadence, gearing and relative cassette speed', () => {
    const ride = {
      ...standardGearing,
      ...volumes({}),
      distance: 0,
      seconds: 0,
      speedMps: 10,
      cadenceRpm: 90,
      powerW: 180,
    }
    const driving = transmission(ride)
    expect(driving.linksPerSecond).toBe(75)
    expect(driving.ticksPerSecond).toBe(0)
    expect(transmission({ ...ride, frontTeeth: 40 }).linksPerSecond).toBe(60)
    const free = transmission({ ...ride, cadenceRpm: 0, powerW: 0 })
    expect(free.linksPerSecond).toBe(0)
    expect(free.ticksPerSecond).toBeCloseTo(360 / 2.105)
    expect(transmission({ ...ride, powerW: 0 }).ticksPerSecond).toBeLessThan(free.ticksPerSecond)
    expect(transmission({ ...ride, speedMps: 0, cadenceRpm: 0, powerW: 0 }).ticksPerSecond).toBe(0)
  })

  it('keeps all generated sources finite, centred and within a small working set', () => {
    let bytes = 0
    for (const { samples } of Object.values(textures())) {
      let sum = 0,
        peak = 0
      bytes += samples.buffer.byteLength
      for (const sample of samples) {
        sum += sample
        peak = Math.max(peak, Math.abs(sample))
      }
      expect(peak).toBeGreaterThan(0.1)
      expect(peak).toBeLessThan(1)
      expect(Math.abs(sum / samples.length)).toBeLessThan(0.003)
    }
    expect(bytes).toBeLessThan(3 * 1024 ** 2)
  })
})

it('hears the citybound tram on the left through a change of audio context, only after an observed departure', () => {
  const course = circuits.grafenberg
  const clock = tramClock(course.length)
  const first = mapSound(course, clock)
  expect(first(3399, 8, 90).tram).toBeUndefined()
  expect(first(3401, 8, 90.25).tram).toBeUndefined()
  const approaching = first(3536, 8, 107.125).tram!
  expect(approaching.rate).toBeGreaterThan(1)
  const second = mapSound(course, clock)
  const passing = second(3560, 8, 110.125).tram!
  expect(passing.level).toBeGreaterThan(approaching.level)
  expect(passing.side).toBeLessThan(-0.5)
  expect(second(3560, 8, 110.125).tram).toEqual(passing)
  const after = second(3592, 8, 114.125).tram!
  expect(after.rate).toBeLessThan(1)
  expect(after.level).toBeLessThan(passing.level)
  expect(second(3592, 0, 180).tram).toBeUndefined()
  const fresh = mapSound(course)
  expect(fresh(3560, 8, 110.125).tram).toBeUndefined()
  expect(fresh(course.length + 3400, 8, 2000).tram).toBeUndefined()
  expect(fresh(course.length + 3560, 8, 2020).tram!.level).toBeCloseTo(passing.level, 6)
})
