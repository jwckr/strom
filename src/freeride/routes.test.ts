import { expect, it } from 'vitest'
import { toCsv, toTcx } from '../exports'
import { RideEngine } from '../ride'
import type { Activity } from '../storage/journal'
import { circuits } from '../world/course'
import { START_GEAR, shift, stepFreeRide, type FreeRideState } from './index'

const config = { weightKg: 72, bikeKg: 8, ftp: 220 }

it('trennt alle 13 Gänge auch an den steilen Stellen aller Runden', () => {
  for (const [course, metres] of [
    [circuits.city, [2389, 3432]],
    [circuits.north, [2388, 3433]],
    [circuits.long, [17790, 23685]],
    [circuits.havel, [16340, 7839]],
    [circuits.haxterberg, [11222, 6444]],
    [circuits.grafenberg, [5331, 17915]],
    [circuits.seentour, [179, 99]],
  ] as const) {
    for (const metre of metres) {
      let last = -1
      for (let gear = 1; gear <= 13; gear++) {
        const { boundedGradePercent } = stepFreeRide(undefined, {
          gear,
          gradePercent: course.gradeAt(metre),
          enabled: false,
          mode: 'free',
          running: false,
          feedback: 'ready',
          nowMs: 0,
        })
        expect(boundedGradePercent).toBeGreaterThan(last)
        last = boundedGradePercent!
      }
    }
  }
})

it('lässt auf der Rheinkniebrücke trotz Schaltwechseln und Freilauf Fahrt und Export unverändert', () => {
  const startM = 2225
  const road = (d: number) => circuits.city.gradeAt(startM + d)
  const baseline = new RideEngine(config, road)
  const engine = new RideEngine(config, road)
  let state: FreeRideState | undefined
  let gear = START_GEAR
  let changes = 0,
    coasts = 0
  for (let second = 0; second < 240 && engine.frame.distanceM < 1300; second++) {
    const powerW = engine.frame.gradePercent < -3 ? 0 : 185
    const workBefore = engine.frame.workKj
    baseline.advance(1, { powerW }, 'moving')
    const frame = engine.advance(1, { powerW }, 'moving')
    if (powerW === 0) expect(frame.workKj).toBe(workBefore)
    for (let i = 0; i < 4; i++) {
      gear = shift(gear, (second * 4 + i) % 12 < 6 ? 1 : -1)
      const nowMs = second * 1000 + i * 250
      const previous = state?.requestedGradePercent
      state = stepFreeRide(state, {
        enabled: true,
        mode: 'free',
        running: true,
        feedback: 'ready',
        gear,
        nowMs,
        powerAtMs: second * 1000,
        powerW: frame.powerW,
        gradePercent: frame.gradePercent,
      })
      if (powerW === 0) {
        expect(state.requestedGradePercent).toBeNull()
        coasts++
      } else if (state.requestedGradePercent !== previous) {
        expect(i).toBe(0)
        expect(Math.abs(state.requestedGradePercent! - (previous ?? 0))).toBeLessThanOrEqual(1 + 1e-12)
        changes++
      }
    }
  }
  expect(changes).toBeGreaterThan(50)
  expect(coasts).toBeGreaterThan(0)
  expect(engine.frame.distanceM).toBeGreaterThanOrEqual(1300)
  expect(engine.samples).toEqual(baseline.samples)
  const activity = (ride: RideEngine): Activity => ({
    entry: {
      id: 'test',
      route: 'city',
      startM,
      startedAt: 0,
      updatedAt: 0,
      pauses: [],
      source: 'trainer',
      calibrated: true,
      status: 'saved',
      targetMinutes: 0,
      revision: 1,
      state: ride.snapshot(ride.samples.length),
    },
    samples: ride.samples,
  })
  for (const format of [toCsv, toTcx]) expect(format(activity(engine))).toBe(format(activity(baseline)))
})
