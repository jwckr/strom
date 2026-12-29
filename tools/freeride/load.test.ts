import { expect, it } from 'vitest'
import { Roller, steadyWatts, tickMs, Trial } from './roller'
import { crankWatts, Brake } from './load'
import { replay } from './replay'

it('prüft Grundlast und Steigungsanteil bei derselben Drehzahl und Übersetzung', () => {
  for (const teeth of [15, 19, 25])
    for (const rpm of [45, 85, 100])
      for (const grade of [0, 0.09, 1.5, 3]) {
        expect(crankWatts(grade, rpm, teeth)).toBeCloseTo(
          steadyWatts(grade, rpm, 80, (50 * 2.105) / teeth),
          9,
        )
      }
  expect(crankWatts(0)).toBeCloseTo(123.05, 1)
  expect(crankWatts(0.15) - crankWatts(0)).toBeCloseTo(9.52, 2)
  expect(crankWatts(3, 0)).toBe(0)
})

it('gleicht die 50-ms-Schritte auch bei Richtungswechsel mit der geschlossenen Lösung ab', () => {
  const r = new Roller()
  const b = new Brake()
  for (let ms = 0; ms < 8000; ms += tickMs) {
    if (ms % 2000 === 0) {
      r.held = [1, 3, 0, 1.5][ms / 2000]
      b.apply(ms, r.held)
    }
    r.turn(ms < 3500 || ms >= 5500)
    expect(r.brake).toBeCloseTo(b.at(ms + tickMs), 10)
  }
})

it.each(['timeout', 'disconnect'] as const)(
  'trennt eine offene Erhöhung bei %s von der Last',
  (fault) => {
    const t = new Trial(250)
    const early = new Brake()
    const late = new Brake()
    const held = new Brake(3, 'hold')
    for (let nowMs = 250; nowMs <= 33000; nowMs += tickMs) {
      if (nowMs === 2500) t.delayMs = Infinity
      const state = t.tick(
        {
          nowMs,
          powerAtMs: nowMs - tickMs,
          powerW: 180,
          gear: 13,
          gradePercent: 6,
          mode: 'free',
          enabled: true,
          running: true,
        },
        fault === 'disconnect' && nowMs === 2750 ? fault : undefined,
      )
      if (t.pending?.at === nowMs) early.apply(nowMs, t.pending.grade)
      if (t.confirmed !== null) {
        late.apply(nowMs, t.confirmed)
        held.apply(nowMs, t.confirmed)
      }
      if (nowMs === 2500) {
        expect(t.confirmed).toBe(1)
        expect(t.pending).toEqual({ at: 2500, grade: 2 })
      }
      if (nowMs >= (fault === 'disconnect' ? 2750 : 32500)) {
        expect(state.status).toBe('blocked')
        expect(t.pending).toBeUndefined()
        expect(t.confirmed).toBeNull()
      }
    }
    expect(late.at(33000)).toBeCloseTo(1, 8)
    expect(early.at(33000)).toBeCloseTo(2, 8)
    expect(held.at(33000)).toBe(3)
  },
)

it('erkennt die vorzeitige Erhöhung mit Empfangszeit bei identischem Verlauf', () => {
  const tape = Array.from({ length: 24 }, () => ({ powerW: 180, gradePercent: 6, gear: 13 }))
  const real = [...replay(tape, 2000, tickMs)]
  const control = [...replay(tape, 2000, tickMs, 'receipt')]
  expect(real.filter((r) => r.premature)).toEqual([])
  expect(control.filter((r) => r.premature).map((r) => r.nowMs)).toEqual([5500])
  expect(real.find((r) => r.nowMs === 5500)).toMatchObject({
    measuredMs: 5250,
    confirmed: 1,
    pending: null,
    request: 1,
  })
  expect(real.find((r) => r.nowMs === 5750)).toMatchObject({ confirmed: 1, pending: 2, request: 2 })
})

it('trennt die ersten beiden positiven Intervalle vom noch gemeldeten Freilauf', () => {
  const tape = Array.from({ length: 60 }, (_, i) => ({
    powerW: i >= 32 && i < 40 ? 0 : 180,
    gradePercent: i < 32 ? 6 : -6,
    gear: i < 36 ? 13 : 12,
  }))
  const rows = [...replay(tape, 250, 1000)]
  const at = (ms: number) => rows.find((r) => r.nowMs === ms)!
  expect(at(8250)).toMatchObject({ request: 2, pending: 2, confirmed: 3 })
  expect(at(9250)).toMatchObject({ request: null, pending: null, confirmed: 2 })
  expect(at(10250)).toMatchObject({ request: null, confirmed: 2 })
  expect(at(10500)).toMatchObject({ request: null, confirmed: 2 })
  expect(at(11000)).toMatchObject({ request: 0, pending: 0, confirmed: 2 })
  expect(at(11250).onSend).toBeLessThan(at(11250).onReply)
  expect(at(11250).confirmed).toBe(0)
  expect(at(15000).confirmed).toBe(at(15000).target)
})

it.each([1000, 4000])('lässt eine fehlende Meldung bei %i ms Paketalter nicht verschwinden', (age) => {
  const t = new Trial(250)
  const sample = (nowMs: number, powerAtMs = nowMs - age) =>
    t.tick({
      nowMs,
      powerAtMs,
      powerW: 180,
      gear: 7,
      gradePercent: 0,
      mode: 'free',
      enabled: true,
      running: true,
    })
  for (let ms = age; ms <= 20000; ms += tickMs) sample(ms)
  expect(t.confirmed).toBe(1.5)
  sample(20250, 20000 - age)
  // Der Vorgänger ist beim Eintreffen der nächsten Messung 1,5 bzw. 4,5 s alt.
  expect(sample(20500).status).toBe(age === 4000 ? 'blocked' : 'active')
  expect(sample(20750).status).toBe(age === 4000 ? 'blocked' : 'active')
})

it('lässt eine offene Null nach Abbruch ungeklärt, auch bei neuer Freigabe', () => {
  const t = new Trial(Infinity)
  const late = new Brake(3)
  const early = new Brake(3)
  const packet = (nowMs: number) => ({
    nowMs,
    powerAtMs: nowMs - tickMs,
    powerW: 180,
    gear: 7,
    gradePercent: 0,
    mode: 'free' as const,
    enabled: true,
    running: true,
  })
  t.tick(packet(250))
  expect(t.pending).toEqual({ at: 250, grade: 0 })
  early.apply(250, t.pending!.grade)
  t.tick(packet(500), 'disconnect')
  t.delayMs = tickMs
  expect(t.tick(packet(2500)).status).toBe('blocked')
  expect(t.pending).toBeUndefined()
  const fresh = new Trial(250)
  fresh.tick(packet(2750))
  expect(fresh.confirmed).toBeNull()
  expect(fresh.pending).toEqual({ at: 2750, grade: 0 })
  fresh.tick(packet(3000))
  expect(fresh.confirmed).toBe(0)
  late.apply(3000, fresh.confirmed!)
  expect(late.at(3000)).toBe(3)
  expect(early.at(3000)).toBeLessThan(0.1)
  expect(late.at(4000)).toBeCloseTo(0.86, 2)
})
