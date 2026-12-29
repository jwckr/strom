import { expect, it } from 'vitest'
import { circuits } from '../../src/world/course'
import { Roller, steadyWatts, tickMs, Trial } from './roller'

function input(nowMs: number, powerW = 180) {
  return {
    nowMs,
    powerAtMs: nowMs,
    powerW,
    gear: 13,
    gradePercent: 6,
    running: true,
    mode: 'free' as const,
    enabled: true,
  }
}

it('berechnet Kurbelarbeit einschließlich Beschleunigung und trennt den Freilauf', () => {
  const r = new Roller()
  r.held = 1.5
  const start = r.turn(true)
  expect(start.powerW).toBeGreaterThan(steadyWatts(r.brake, r.rpm))
  expect(r.brake).toBeGreaterThan(0)
  expect(r.brake).toBeLessThan(1.5)
  for (let i = 0; i < 100; i++) r.turn(true)
  const steady = r.turn(true)
  expect(steady.powerW).toBeCloseTo(steadyWatts(1.5, steady.cadenceRpm), 3)
  expect(steady.powerW).toBeGreaterThan(180)
  expect(steady.powerW).toBeLessThan(210)
  const coast = r.turn(false)
  expect(coast).toMatchObject({ powerW: 0, cadenceRpm: 0 })
  expect(coast.speedKmh).toBeGreaterThan(0)
  expect(coast.speedKmh).toBeLessThan(steady.speedKmh)
  expect(r.turn(true).powerW).toBe(0)
  for (let i = 0; i < 240; i++) r.turn(false)
  expect(r.speed).toBe(0)
  expect(r.held).toBe(1.5)
  expect(r.turn(true).powerW).toBeGreaterThan(0)
})

it('bestätigt nach kurzem Freilauf erst die Null, auch bei noch offener Erhöhung', () => {
  const t = new Trial(2000)
  for (let ms = 0; ms <= 3000; ms += tickMs) t.tick(input(ms))
  expect(t.pending).toEqual({ at: 3000, grade: 1 })
  expect(t.tick(input(3250, 0)).requestedGradePercent).toBeNull()
  for (let ms = 3500; ms <= 5250; ms += tickMs) expect(t.tick(input(ms)).requestedGradePercent).toBe(0)
  expect(t.confirmed).toBe(1)
  expect(t.pending).toEqual({ at: 5250, grade: 0 })
  expect(t.tick(input(7250)).requestedGradePercent).toBe(0)
  expect(t.confirmed).toBe(0)
  expect(t.tick(input(7500)).requestedGradePercent).toBe(0)
  expect(t.tick(input(8250)).requestedGradePercent).toBe(1)
})

it('sperrt bei fremdem Eingriff, Ablehnung, Pause und fehlender Antwort mitten in der Rampe', () => {
  for (const reason of ['foreign', 'disconnect', 'rejected', 'pause', 'timeout'] as const) {
    const t = new Trial(1000)
    for (let ms = 0; ms <= 3250; ms += tickMs) t.tick(input(ms))
    expect(t.confirmed).toBe(1)
    expect(t.pending).toEqual({ at: 3250, grade: 2 })
    if (reason === 'timeout') {
      t.delayMs = Infinity
      for (let ms = 4250; ms < 33250; ms += 1000) {
        expect(t.tick(input(ms)).requestedGradePercent).toBe(2)
        expect(t.confirmed).toBe(1)
        expect(t.pending?.at).toBe(3250)
      }
    }
    const at = reason === 'timeout' ? 33250 : 4250
    const blocked = t.tick(
      { ...input(at), running: reason !== 'pause' },
      reason === 'foreign' || reason === 'disconnect' || reason === 'rejected' ? reason : undefined,
    )
    expect(blocked.status).toBe('blocked')
    t.delayMs = 250
    expect(t.tick(input(at + 1000)).requestedGradePercent).toBeNull()
    expect(t.pending).toBeUndefined()
    expect(t.confirmed).toBeNull()
    const next = new Trial(250)
    expect(next.tick(input(at + 1250)).requestedGradePercent).toBe(0)
    expect(next.confirmed).toBeNull()
  }
})

it('entlastet nach kurzem Rollen direkt um drei Punkte und wartet ab bestätigter Null', () => {
  const t = new Trial(250)
  const r = new Roller()
  const sent = []
  for (let ms = 0; ms <= 5500; ms += tickMs) {
    // Haxterberg, feste Wattfolge unabhängig von der Bremse. Eine Viertelsekunde 0 W.
    const powerW = ms === 3500 ? 0 : 180
    r.turn(powerW > 0)
    const state = t.tick({ ...input(ms, powerW), gradePercent: circuits.haxterberg.gradeAt(11222) })
    if (t.confirmed !== null) r.held = t.confirmed
    if (t.pending?.at === ms) sent.push([ms, t.pending.grade])
    if (ms === 3500) {
      expect(state.status).toBe('coasting')
      expect(r.speed).toBeGreaterThan(0)
    }
    if (ms === 4500) {
      expect(t.confirmed).toBe(0)
      expect(r.brake).toBeCloseTo(2.608, 3)
    }
  }
  expect(sent).toEqual([
    [0, 0],
    [1250, 1],
    [2250, 2],
    [3250, 3],
    [4250, 0],
    [5500, 1],
  ])
  expect(r.brake).toBeCloseTo(2.608 * Math.exp(-1 / 0.8), 3)
})

it('erhöht nur mit Messung nach der Antwort, entlastet auch mit verzögertem Paket', () => {
  const t = new Trial(2000)
  const delayed = (ms: number) => ({ ...input(ms), powerAtMs: Math.max(0, ms - 1250) })
  for (let ms = 0; ms <= 3250; ms += tickMs) t.tick(delayed(ms))
  expect(t.confirmed).toBe(0)
  expect(t.pending).toBeUndefined() // Messung genau bei der Bestätigung genügt nicht
  t.tick(delayed(3500))
  expect(t.pending).toEqual({ at: 3500, grade: 1 })
  for (let ms = 3750; ms <= 5750; ms += tickMs) t.tick(delayed(ms))
  expect(t.confirmed).toBe(1)
  expect(t.pending).toBeUndefined()
  t.tick({ ...delayed(6000), gear: 1, gradePercent: -6 })
  expect(t.pending).toEqual({ at: 6000, grade: 0 })
})

it('variiert Übersetzung, Schwungmasse, Einkuppeln und Bremsverzug unabhängig', () => {
  const light = new Roller({ rearTeeth: 25, inertiaKg: 8, brakeSeconds: 2, catchUpRpmPerSecond: 20 })
  const heavy = new Roller({ rearTeeth: 25, inertiaKg: 16 })
  expect(light.turn(true).speedKmh).toBeGreaterThan(heavy.turn(true).speedKmh)
  light.held = 1.5
  light.turn(true)
  expect(light.brake).toBeCloseTo(1.5 * (1 - Math.exp(-0.25 / 2)), 8)
  for (let i = 0; i < 160; i++) light.turn(true)
  const steady = light.turn(true)
  expect(steady.speedKmh).toBeCloseTo((steady.cadenceRpm * 2.105 * 2 * 3.6) / 60, 6)
  expect(steady.powerW).toBeCloseTo(steadyWatts(1.5, steady.cadenceRpm, 80, 4.21), 3)
  light.turn(false)
  expect(light.turn(true)).toMatchObject({ cadenceRpm: 5, powerW: 0 })
})

it('nutzt das erste neuere positive Paket nur zum Entlasten, auch bei vier Sekunden Verzug', () => {
  const t = new Trial(250)
  const late = (ms: number, powerW = 180) => ({ ...input(ms, powerW), powerAtMs: ms - 4000 })
  for (let ms = 4000; ms <= 20000; ms += tickMs) t.tick(late(ms))
  expect(t.confirmed).toBe(3)
  expect(t.tick(late(20250, 0)).requestedGradePercent).toBeNull()
  t.tick({ ...late(20375), powerAtMs: 16250 })
  expect(t.pending).toBeUndefined()
  t.tick(late(20500))
  expect(t.pending).toEqual({ at: 20500, grade: 0 })
  for (let ms = 20750; ms <= 24750; ms += tickMs) t.tick(late(ms))
  expect(t.confirmed).toBe(0)
  expect(t.pending).toBeUndefined()
  t.tick(late(25000))
  expect(t.pending).toEqual({ at: 25000, grade: 1 })
})

it.each(['disconnect', 'timeout', 'stale'] as const)(
  'lässt die modellierte Restlast bei offener Null und %s sichtbar',
  (fault) => {
    const t = new Trial(250)
    const r = new Roller()
    for (let ms = 0; ms <= 40000; ms += tickMs) {
      r.turn(ms !== 5000)
      if (ms === 5000) t.delayMs = Infinity
      if (ms === 35250) t.delayMs = tickMs // verspätete Antwort bei Fristablauf
      const packet = input(ms, ms === 5000 ? 0 : 180)
      if (fault === 'stale' && ms > 5250 && ms <= 9750) packet.powerAtMs = 5250
      const state = t.tick(packet, fault === 'disconnect' && ms === 5500 ? fault : undefined)
      if (t.confirmed !== null) r.held = t.confirmed
      if (ms === 5250) expect(t.pending).toEqual({ at: ms, grade: 0 })
      const stop = fault === 'disconnect' ? 5500 : fault === 'stale' ? 9750 : 35250
      if (ms === stop - tickMs) expect(t.pending).toEqual({ at: 5250, grade: 0 })
      if (ms >= stop) {
        expect(state.status).toBe('blocked')
        expect(t.pending).toBeUndefined()
        expect(t.confirmed).toBeNull()
      }
    }
    expect(r.brake).toBeCloseTo(3, 6)
  },
)

it('begrenzt erneute Anstiege bei wechselndem Antworttempo und vier Schaltungen pro Sekunde', () => {
  const t = new Trial(250)
  const sent: { at: number; grade: number }[] = []
  let gear = 13
  for (let ms = 0; ms <= 20000; ms += tickMs) {
    if (ms >= 5000 && ms < 11000) gear += ms < 8000 ? -1 : 1
    const powerW = ms === 6000 || ms === 6750 ? 0 : 180
    const cadenceRpm = ms >= 9000 && ms < 11500 ? 40 : 80
    const state = t.tick({ ...input(ms, powerW), gear, cadenceRpm })
    if (t.pending?.at !== ms) continue
    const { grade } = t.pending
    const previous = sent.at(-1)
    if (previous) {
      expect(ms - previous.at).toBeGreaterThanOrEqual(1000)
      const delta = Math.round(100 * (grade - previous.grade))
      expect(delta).toBeLessThanOrEqual(100)
      if (delta < -100) expect(grade).toBe(0)
      if (delta > 0) {
        expect(cadenceRpm).toBeGreaterThanOrEqual(45)
        expect(grade).toBeLessThanOrEqual(state.boundedGradePercent!)
      }
    }
    expect(powerW).toBeGreaterThan(0)
    sent.push(t.pending)
    t.delayMs = ms >= 5000 && ms < 11000 ? 2000 : 250
  }
  // Seit 3250 kein Schritt. G12 (2,18 + 5 × 0,82 / 6) ist sofort möglich.
  expect(sent[4]).toEqual({ at: 5000, grade: 2.86 })
  expect(sent.map((p) => p.grade)).toEqual([0, 1, 2, 3, 2.86, 0, 1, 2, 3])
  expect(t.confirmed).toBe(3)
})

it('datiert Kurbelarbeit auf den Fensterbeginn, auch beim Schalten nach langer Antwort', () => {
  const trial = new Trial(2000)
  const roller = new Roller()
  const sent = []
  for (let ms = tickMs; ms <= 5750; ms += tickMs) {
    const data = roller.measure(true, ms)
    trial.tick({ ...input(ms), ...data })
    if (trial.confirmed !== null) roller.held = trial.confirmed
    if (trial.pending?.at === ms) sent.push([ms, trial.pending.grade, data.powerAtMs])
  }
  // 1 % bei 5250 bestätigt. Das um 5500 empfangene Fenster begann genau dann.
  expect(sent).toEqual([
    [250, 0, 0],
    [3250, 1, 3000],
    [5750, 2, 5500],
  ])
})
