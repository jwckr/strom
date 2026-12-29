import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { toCsv, toTcx } from '../exports'
import { createRider } from '../rider'
import { defaults } from '../training/profile'
import { Workout } from '../training/session'
import { MAX_GEAR, MIN_GEAR, START_GEAR } from './index'

function havel(start: number) {
  let ms = 0
  const ride = new Workout(undefined, { ...defaults, route: 'havel' }, () => ms)
  ride.previewAt(start)
  ride.start('demo')
  return { ride, step: (dt: number) => ride.tick((ms += dt)) }
}

it.each([3200, 10600])('tritt bei gleichem Tempo in allen 13 Gängen anders ab Meter %i', (start) => {
  const { ride, step } = havel(start)
  expect(ride.demoGear).toBeUndefined()
  for (let i = 0; i < 180; i++) step(100)
  const before = ride.frame
  if (start === 3200) expect(Math.abs(before.gradePercent)).toBeLessThan(0.2)
  else expect(before.gradePercent).toBeGreaterThan(4)
  ride.toggleDemoGear()
  expect(ride.demoGear).toBe(START_GEAR)
  for (let i = 0; i < 13; i++) ride.shiftDemo(-1)
  const rider = createRider(defaults.rider)
  const crank = rider.root.getObjectByName('Crank')!
  let previous = Infinity
  for (let gear = MIN_GEAR; gear <= MAX_GEAR; gear++) {
    expect(ride.demoGear).toBe(gear)
    const { cadenceRpm, speedMps } = ride.motion
    expect(cadenceRpm).toBeGreaterThan(0)
    expect(cadenceRpm).toBeLessThan(previous)
    const from = crank.rotation.x
    rider.update(1 / 60, speedMps, cadenceRpm, ride.motion.effort)
    const turns = (from - crank.rotation.x) / (2 * Math.PI)
    expect(turns * 3600).toBeCloseTo(cadenceRpm, 10)
    if (gear === START_GEAR) expect((turns * 60 * 2.105 * 50) / 21).toBeCloseTo(speedMps, 10)
    previous = cadenceRpm
    ride.shiftDemo(1)
  }
  rider.dispose()
  expect(ride.demoGear).toBe(MAX_GEAR)
  expect(ride.frame).toBe(before)
  expect(ride.signalsNow.cadenceRpm).toBeUndefined()
  ride.toggleDemoGear()
  expect(ride.motion.cadenceRpm).toBe(ride.cadence)
  ride.toggleDemoGear()
  expect(ride.demoGear).toBe(MAX_GEAR)
})

it('lässt beim Schalten, Ausrollen, Halt und Wiederanfahren auch die Exportwerte gleich', async () => {
  const base = havel(10600)
  const { ride, step } = havel(10600)
  ride.toggleDemoGear()
  expect(ride.motion.cadenceRpm).toBe(0)
  const advance = (n: number) => {
    for (let i = 0; i < n; i++) {
      ride.shiftDemo(i % 24 < 12 ? -1 : 1)
      step(100)
      base.step(100)
    }
  }
  advance(240)
  const work = ride.frame.workKj
  ride.setDemoPower(0)
  base.ride.setDemoPower(0)
  expect(ride.motion.cadenceRpm).toBe(0)
  advance(10)
  expect(ride.motion.speedMps).toBeGreaterThan(0)
  expect(ride.motion.cadenceRpm).toBe(0)
  advance(80)
  expect(ride.motion.speedMps).toBe(0)
  expect(ride.frame.workKj).toBe(work)
  ride.setDemoPower(180)
  base.ride.setDemoPower(180)
  expect(ride.motion.cadenceRpm).toBe(0)
  advance(13)
  expect(ride.motion.cadenceRpm).toBeGreaterThan(0)
  const a = (await ride.finish())!
  const b = (await base.ride.finish())!
  expect(a.entry.state).toEqual(b.entry.state)
  expect(a.samples).toEqual(b.samples)
  b.entry.startedAt = a.entry.startedAt
  for (const format of [toCsv, toTcx]) expect(format(a)).toBe(format(b))
  ride.updateProfile({ route: 'city' })
  ride.start('demo')
  expect(ride.demoGear).toBeUndefined()
  expect(ride.demoPower).toBe(130)
})

it('behält den Gang nur in derselben freien Demo und sperrt die Eingabe in der Pause', () => {
  const { ride, step } = havel(11400)
  ride.toggleDemoGear()
  ride.shiftDemo(-1)
  step(3000)
  ride.pause()
  ride.shiftDemo(1)
  ride.toggleDemoGear()
  expect(ride.motion.cadenceRpm).toBe(0)
  const recovered = new Workout(undefined, defaults, () => 0)
  recovered.recover(ride.currentActivity()!)
  recovered.resume()
  expect(recovered.demoGear).toBeUndefined()
  ride.resume()
  expect(ride.demoGear).toBe(6)
  expect(ride.guideNow({ main: { goal: { kind: 'power', watts: 170 } } })).toBe(true)
  ride.toggleDemoGear()
  expect(ride.demoGear).toBeUndefined()
  expect(ride.motion.cadenceRpm).toBe(ride.cadence)
  expect(ride.drive.enabled).toBe(false)
})
