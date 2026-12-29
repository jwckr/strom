import assert from 'node:assert/strict'
import { RideEngine } from '../../src/ride'
import type { Circuit } from '../../src/world/course'
import { Brake, crankWatts } from './load'
import { tickMs, Trial } from './roller'

type Frame = { gear: number; gradePercent: number; powerW: number }

// Fester Antrieb für die Spielwelt. Die Lastrechnung kann weder die Kuppe
// verschieben noch die Menge der gewerteten Intervalle beeinflussen.
export function record(course: Circuit) {
  const bike = new RideEngine({ weightKg: 72, bikeKg: 8, ftp: 220 }, course.gradeAt, course.limitAt)
  const tape: Frame[] = []
  for (let ms = tickMs; bike.frame.distanceM < course.length; ms += tickMs) {
    assert(ms < 4 * 3600_000)
    const powerW = ms % 180_000 < 178_000 ? 180 : 0
    const { gradePercent } = bike.advance(tickMs / 1000, { powerW }, 'moving')
    const gear = 13 - Math.abs(((6 + Math.floor(ms / 12000)) % 24) - 12)
    tape.push({ gear, gradePercent, powerW })
  }
  return tape
}

export function* replay(
  tape: Frame[],
  replyMs: number,
  ageMs: number,
  clock: 'measurement' | 'receipt' = 'measurement',
) {
  assert(ageMs >= tickMs && ageMs % tickMs === 0)
  const trial = new Trial(replyMs)
  const early = new Brake()
  const late = new Brake()
  let confirmedAt = -Infinity
  for (let nowMs = ageMs; nowMs <= tape.length * tickMs; nowMs += tickMs) {
    const measuredMs = nowMs - ageMs
    const { powerW } = tape[measuredMs / tickMs]
    const frame = tape[nowMs / tickMs - 1]
    const before = trial.confirmed
    const state = trial.tick({
      enabled: true,
      running: true,
      mode: 'free',
      gear: frame.gear,
      gradePercent: frame.gradePercent,
      nowMs,
      powerAtMs: clock === 'measurement' ? measuredMs : nowMs,
      powerW,
      cadenceRpm: powerW ? 85 : 0,
    })
    assert(state.status !== 'blocked' && state.boundedGradePercent !== null)
    const confirmed = trial.confirmed
    if (confirmed !== null && confirmed !== before) {
      confirmedAt = nowMs
      late.apply(nowMs, confirmed)
    }
    const sent = trial.pending?.at === nowMs ? trial.pending.grade : null
    if (sent !== null) early.apply(nowMs, sent)
    yield {
      nowMs,
      measuredMs,
      pedalling: frame.powerW > 0,
      target: state.boundedGradePercent,
      request: state.requestedGradePercent,
      pending: trial.pending?.grade ?? null,
      confirmed,
      sent,
      premature: sent !== null && sent > (confirmed ?? 0) && measuredMs <= confirmedAt,
      onSend: early.at(nowMs),
      onReply: late.at(nowMs),
    }
  }
}

export function compare(course: Circuit) {
  const tape = record(course)
  for (const reply of [250, 1000, 2000, 4000]) {
    for (const age of [250, 1000, 4000]) {
      const rows = [...replay(tape, reply, age)]
      assert(!rows.some((r) => r.premature))
      const active = rows.filter((r) => r.pedalling)
      const error = (key: 'onSend' | 'onReply') => {
        const watts = active
          .map((r) => Math.abs(crankWatts(r.target) - crankWatts(r[key])))
          .sort((a, b) => a - b)
        const mean = watts.reduce((sum, w) => sum + w, 0) / watts.length
        return [mean, watts[Math.floor(0.95 * watts.length)]].map((w) => w.toFixed(2)).join('/')
      }
      console.log(
        `${course.id} Antwort/Alter ${reply}/${age} ms, ${active.length} Intervalle, Betrag Ø/P95 in W ab Anfrage ${error('onSend')}, ab Antwort ${error('onReply')}`,
      )
    }
  }
}
