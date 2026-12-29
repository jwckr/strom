import assert from 'node:assert/strict'
import { circuits } from '../../src/world/course'
import { Roller, Trial, tickMs, type Setup } from './roller'

// Einmal am Berg für 1 s aufhören. Kraftschluss, Messung und Antwort haben eigene Zeiten.
// Das Wattpaket enthält die Kurbelarbeit des Intervalls und trägt dessen Anfangszeit.
function restart(setup: Setup, replyMs: number, ageMs: number) {
  const roller = new Roller(setup)
  const trial = new Trial(replyMs)
  const gradePercent = circuits.haxterberg.gradeAt(11222)
  const coastAt = 60_000
  const queue = []
  let first = 0,
    request = 0,
    confirmed = 0
  let rpm = 0
  let rise: { waitMs: number; residual: number; riseRpm: number } | undefined
  for (let nowMs = tickMs; nowMs <= coastAt + 45_000; nowMs += tickMs) {
    const data = roller.measure(nowMs <= coastAt || nowMs > coastAt + 1000, nowMs)
    if (nowMs === coastAt) {
      assert.equal(trial.confirmed, 3)
      rpm = data.cadenceRpm
    }
    if (nowMs > coastAt && data.powerW > 0 && !first) first = nowMs
    queue.push(data)
    if (nowMs < ageMs) continue
    const sample = queue.shift()!
    const state = trial.tick({
      ...sample,
      nowMs,
      gear: 13,
      gradePercent,
      enabled: true,
      mode: 'free',
      running: true,
    })
    assert.notEqual(state.status, 'blocked')
    if (trial.confirmed !== null) roller.held = trial.confirmed
    if (nowMs <= coastAt) continue
    if (trial.pending?.at === nowMs && trial.pending.grade === 0) request = nowMs
    if (trial.confirmed === 0 && !confirmed) confirmed = nowMs
    if (trial.pending?.at === nowMs && trial.pending.grade > 0) {
      assert(first && request === first + ageMs - tickMs && confirmed === request + replyMs)
      assert(nowMs - confirmed >= 1000 && sample.powerAtMs > confirmed)
      assert.equal(trial.pending.grade, 1)
      rise = { waitMs: nowMs - confirmed, residual: roller.brake, riseRpm: data.cadenceRpm }
    }
    if (rise && trial.confirmed === 1) {
      // Erst im nächsten Intervall reagiert die Bremse auf die neue Bestätigung.
      const expected = rise.residual * Math.exp(-replyMs / (1000 * setup.brakeSeconds))
      assert(Math.abs(roller.brake - expected) < 1e-9)
      return {
        rpm,
        firstMs: first - coastAt - 1000,
        reliefMs: confirmed - first,
        ...rise,
        atReply: roller.brake,
      }
    }
  }
  throw new Error('Keine erneute Erhöhung')
}

function* setups() {
  for (const rearTeeth of [15, 19, 25])
    for (const inertiaKg of [8, 16])
      for (const brakeSeconds of [0.8, 2])
        for (const catchUpRpmPerSecond of [20, 40])
          yield { rearTeeth, inertiaKg, brakeSeconds, catchUpRpmPerSecond }
}

export function restarts() {
  const rows = []
  for (const replyMs of [250, 1000, 2000, 4000])
    for (const ageMs of [250, 1000, 4000])
      for (const setup of setups()) {
        rows.push({ ...setup, replyMs, ageMs, ...restart(setup, replyMs, ageMs) })
      }

  console.log(`\n${rows.length} Wiederantritte am Haxterberg, G13, 1 s Freilauf`)
  function range(values: number[]) {
    return [Math.min(...values), Math.max(...values)].map((n) => n.toFixed(2)).join('–')
  }
  for (const teeth of [15, 19, 25]) {
    const group = rows.filter((r) => r.rearTeeth === teeth)
    console.log(
      `50/${teeth}: vor Freilauf ${range(group.map((r) => r.rpm))} U/min, ` +
        `erste Kurbelarbeit nach ${range(group.map((r) => r.firstMs))} ms, ` +
        `bei neuer Anforderung ${range(group.map((r) => r.riseRpm))} U/min`,
    )
  }
  for (const age of [250, 1000, 4000]) {
    const group = rows.filter((r) => r.ageMs === age)
    console.log(
      `Paketalter ${age} ms: erste Arbeit bis Nullbestätigung ${range(group.map((r) => r.reliefMs))} ms, ` +
        `bis neue Anforderung weitere ${range(group.map((r) => r.waitMs))} ms, ` +
        `Bremse bei Anforderung ${range(group.map((r) => r.residual))} %, ` +
        `bei Antwort ${range(group.map((r) => r.atReply))} %`,
    )
  }
}
