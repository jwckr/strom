import { expect, it } from 'vitest'
import {
  shift,
  START_GEAR,
  stepFreeRide,
  virtualGradePercent,
  type FreeRideInput,
  type FreeRideState,
} from './index'

function tick(nowMs: number, patch: Partial<FreeRideInput> = {}): FreeRideInput {
  return {
    nowMs,
    powerAtMs: nowMs,
    gear: START_GEAR,
    gradePercent: 0,
    powerW: 150,
    enabled: true,
    mode: 'free',
    running: true,
    feedback: 'ready',
    ...patch,
  }
}

function ride(...steps: Partial<FreeRideInput>[]) {
  let state: FreeRideState | undefined
  return steps.map((patch, i) => {
    state = stepFreeRide(state, tick(i * 1000, patch))
    return state.requestedGradePercent
  })
}

it('schaltet auf allen Profilen in derselben Richtung, ohne Überlauf', () => {
  expect(START_GEAR).toBe(7)
  expect(shift(1, -1)).toBe(1)
  expect(shift(13, 1)).toBe(13)
  expect(() => shift(1.5, 1)).toThrow(RangeError)
  for (const grade of [-7.1, -3, 0, 3, 6.4]) {
    for (let gear = 1; gear < 13; gear++) {
      const up = shift(gear, 1)
      expect(shift(up, -1)).toBe(gear)
      expect(virtualGradePercent(grade, up)! - virtualGradePercent(grade, gear)!).toBeCloseTo(0.15)
    }
  }
})

it('trennt gewählten Gang, virtuelle Steigung und begrenzte Anforderung', () => {
  const start = Object.freeze(stepFreeRide(undefined, tick(0)))
  const up = stepFreeRide(start, tick(1000, { gear: 13, gradePercent: 6 }))
  expect(up).toMatchObject({ gear: 13, virtualGradePercent: 3.3, requestedGradePercent: 1 })
  expect(start).toMatchObject({ gear: 7, virtualGradePercent: 1.5, requestedGradePercent: 0 })
  const down = stepFreeRide(up, tick(2000, { gear: 1, gradePercent: -6 }))
  expect(down.virtualGradePercent).toBeCloseTo(-0.3)
  expect(down.requestedGradePercent).toBe(0)
})

it('holt nach schnellen Gegenbewegungen, doppelten Paketen und verzögerten Antworten nichts nach', () => {
  const hill = { gradePercent: 6.4, gear: 13 }
  expect(
    ride(
      hill,
      hill,
      hill,
      hill,
      hill,
      { gradePercent: -7.1, gear: 1 },
      { gradePercent: -7.1, gear: 1 },
      { gradePercent: -7.1, gear: 1 },
    ),
  ).toEqual([0, 1, 2, 3, 3, 2, 1, 0])
  expect(ride({}, {}, {}, { gear: 8 }, { gear: 7 }, { gear: 6 })).toEqual([0, 1, 1.5, 1.65, 1.5, 1.35])
  const start = stepFreeRide(undefined, tick(0))
  const quick = stepFreeRide(start, tick(999, { gear: 13 }))
  const held = stepFreeRide(quick, tick(1000, { powerAtMs: 999, gear: 13 }))
  const reversed = stepFreeRide(held, tick(1001, { gear: 2 }))
  expect([quick, held, reversed].map((s) => s.requestedGradePercent)).toEqual([0, 0, 0.75])
  expect(stepFreeRide(reversed, tick(5000, hill)).requestedGradePercent).toBe(1.75)
  expect(
    ride({}, {}, { ...hill, feedback: 'pending' }, { ...hill, feedback: 'pending' }, { gear: 1 }),
  ).toEqual([0, 1, 1, 1, 0.6])
})

it('verwendet Watt nur als Tretindikator und erhöht bei niedriger gemessener Kadenz nicht', () => {
  const slow = { cadenceRpm: 30 }
  expect(
    ride(
      {},
      { powerW: 1 },
      { powerW: 4500 },
      { ...slow, gradePercent: 6 },
      { ...slow, gear: 2, gradePercent: -4 },
      { ...slow, gear: 2, gradePercent: -4 },
      slow,
    ),
  ).toEqual([0, 1, 1.5, 1.5, 0.5, 0.15, 0.15])
  expect(ride({}, { cadenceRpm: 44 }, { cadenceRpm: 45 }, { cadenceRpm: 95 })).toEqual([0, 0, 1, 1.5])
})

it('verwirft Last im Freilauf, auch mit drehender Kurbel, und braucht ein neues Leistungspaket', () => {
  const hill = { gear: 13, gradePercent: 6 }
  expect(
    ride(
      hill,
      hill,
      hill,
      hill,
      { powerW: 0, cadenceRpm: 80, gradePercent: -7 },
      hill,
      hill,
      { cadenceRpm: 0 },
      { powerAtMs: 7000 },
      hill,
      hill,
    ),
  ).toEqual([0, 1, 2, 3, null, 0, 1, null, null, 0, 1])
})

it('wartet nach dem Freilauf auf ein neueres Paket, ohne die Grenze bei Verzug weiterzuschieben', () => {
  const coast = stepFreeRide(undefined, tick(1000, { powerW: 0, powerAtMs: 750 }))
  const late = stepFreeRide(coast, tick(1250, { powerAtMs: 1000 }))
  expect(late.status).toBe('coasting')
  const moving = stepFreeRide(late, tick(1500, { powerAtMs: 1250 }))
  expect(moving).toMatchObject({ status: 'active', requestedGradePercent: 0 })
  expect(stepFreeRide(moving, tick(2500, { powerAtMs: 2250 })).requestedGradePercent).toBe(1)
})

const faults: Partial<FreeRideInput>[] = [
  { running: false },
  { mode: 'target' },
  { feedback: 'failed' },
  { powerW: undefined },
  { powerW: NaN },
  { powerW: -1 },
  { powerW: 4501 },
  { cadenceRpm: NaN },
  { cadenceRpm: -1 },
  { cadenceRpm: 301 },
  { gradePercent: NaN },
  { gradePercent: Infinity },
  { gradePercent: -Infinity },
  { gear: 0 },
  { gear: 14 },
  { gear: 1.5 },
  { nowMs: Infinity },
  { powerAtMs: NaN },
  { powerAtMs: 2001 },
  { powerAtMs: 999 },
  { nowMs: 500, powerAtMs: 500 },
  { nowMs: 5500, powerAtMs: 1000 },
  { nowMs: 5500, powerAtMs: 5500 },
]
it.each(faults)('sperrt bei %j bis zur erneuten Freigabe', (patch) => {
  const active = stepFreeRide(stepFreeRide(undefined, tick(0)), tick(1000))
  const blocked = stepFreeRide(active, tick(2000, patch))
  expect(blocked).toMatchObject({ status: 'blocked', requestedGradePercent: null })
  const later = stepFreeRide(blocked, tick(6000))
  expect(later.status).toBe('blocked')
  const off = stepFreeRide(later, tick(7000, { enabled: false }))
  expect(off.requestedGradePercent).toBeNull()
  expect(stepFreeRide(off, tick(8000)).requestedGradePercent).toBe(0)
})

it('hält auch am Haxterberg beide Schaltrichtungen nutzbar und trennt Endgang von Rampe', () => {
  const at = (gradePercent: number, gear: number) =>
    stepFreeRide(undefined, tick(0, { gradePercent, gear }))
  expect(at(13, 12)).toMatchObject({
    boundedGradePercent: 2.91,
    requestedGradePercent: 0,
    lighterStepPercent: 0.09,
    harderStepPercent: 0.09,
  })
  expect(at(13, 13)).toMatchObject({ boundedGradePercent: 3, harderStepPercent: null })
  expect(at(-13, 1)).toMatchObject({ boundedGradePercent: 0, lighterStepPercent: null })
  expect(at(-13, 7)).toMatchObject({ boundedGradePercent: 0.54, harderStepPercent: 0.15 })
  for (let gear = 1; gear <= 13; gear++) {
    let last = -1
    for (const grade of [-20, -13, -12.95, -7.05, -4, 0, 4, 6.44, 9.79, 13, 20]) {
      const current = at(grade, gear)
      expect(current.boundedGradePercent).toBeGreaterThanOrEqual(last)
      if (gear < 13) {
        expect(current.harderStepPercent).toBeGreaterThanOrEqual(0.09)
        expect(current.harderStepPercent).toBe(at(grade, gear + 1).lighterStepPercent)
      }
      last = current.boundedGradePercent!
    }
  }
})

it('fährt mit dem ersten gültigen Leistungspaket von null an, ohne Wartezeit gutzuschreiben', () => {
  const absent = { powerW: undefined, powerAtMs: undefined }
  const off = stepFreeRide(undefined, tick(0, { ...absent, enabled: false, running: false }))
  const coasting = stepFreeRide(undefined, tick(0, { powerW: 0 }))
  for (const previous of [undefined, off, coasting]) {
    const first = stepFreeRide(previous, tick(3000, { gradePercent: 6 }))
    expect(first.requestedGradePercent).toBe(0)
    expect(stepFreeRide(first, tick(4000, { gradePercent: 6 })).requestedGradePercent).toBe(1)
  }
  const missing = stepFreeRide(undefined, tick(0, absent))
  expect(stepFreeRide(missing, tick(1000))).toMatchObject({
    status: 'blocked',
    requestedGradePercent: null,
  })
})

it('rundet halbe Hundertstel in allen Gängen gleich', () => {
  for (let gear = 1; gear < 13; gear++) {
    const s = stepFreeRide(undefined, tick(0, { gear, gradePercent: -3.9 }))
    expect(s.harderStepPercent).toBe(0.15)
  }
})

it('verzögert das Leichterschalten nicht durch ein Paket bei erreichtem Wunsch', () => {
  let state = stepFreeRide(undefined, tick(0))
  state = stepFreeRide(state, tick(1000))
  state = stepFreeRide(state, tick(2000))
  const holding = stepFreeRide(state, tick(3000))
  expect(holding.requestedGradePercent).toBe(1.5)
  const lighter = tick(3250, { gear: 6 })
  expect(stepFreeRide(state, lighter).requestedGradePercent).toBe(1.35)
  const changed = stepFreeRide(holding, lighter)
  expect(changed.requestedGradePercent).toBe(1.35)
  expect(stepFreeRide(changed, tick(4000)).requestedGradePercent).toBe(1.35)
})

it('wartet nach einer wegen niedriger Kadenz gesperrten Erhöhung den ganzen Takt', () => {
  const start = stepFreeRide(undefined, tick(0))
  const slow = stepFreeRide(start, tick(1000, { cadenceRpm: 44 }))
  const faster = stepFreeRide(slow, tick(1250, { cadenceRpm: 45 }))
  expect(faster.requestedGradePercent).toBe(0)
  expect(stepFreeRide(faster, tick(2000, { cadenceRpm: 60 })).requestedGradePercent).toBe(1)
})
