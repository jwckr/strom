import assert from 'node:assert/strict'
import { shift, START_GEAR, stepFreeRide } from '../../src/freeride'
import { RideEngine } from '../../src/ride'
import { Telemetry } from '../../src/training/telemetry'
import { circuits, type Circuit } from '../../src/world/course'
import { standardGearing, development } from '../../src/training/cadence'
import { restarts } from './restart'
import { compare } from './replay'
import { Roller, steadyWatts, tickMs, Trial } from './roller'

const config = { weightKg: 72, bikeKg: 8, ftp: 220 } // Fiktive Engine-Fixture wie routes.test.ts
const free = { mode: 'free', enabled: true, running: true } as const
const f = (value: number) => value.toFixed(2)

function profile(course: Circuit) {
  let min = Infinity,
    max = -Infinity,
    lost = 0,
    oldLost = 0,
    smallest = 1
  for (let m = 0; m < course.length; m++) {
    const gradePercent = course.gradeAt(m)
    min = Math.min(min, gradePercent)
    max = Math.max(max, gradePercent)
    const centre = Math.round(150 + gradePercent * 15)
    // Alte lineare Kurve: sobald auch der zweite bzw. vorletzte Gang am Anschlag liegt.
    if (centre <= 75 || centre >= 225) oldLost++
    let previous = -1
    let duplicate = false
    for (let gear = 1; gear <= 13; gear++) {
      const current = stepFreeRide(undefined, {
        ...free,
        enabled: false,
        feedback: 'ready',
        gear,
        gradePercent,
        nowMs: 0,
      }).boundedGradePercent!
      assert(current >= 0 && current <= 3 && current >= previous)
      if (gear > 1) smallest = Math.min(smallest, current - previous)
      if (current === previous) duplicate = true
      previous = current
    }
    if (duplicate) lost++
  }
  assert.equal(lost, 0, course.title)
  assert(smallest >= 0.09 - 1e-12)
  console.log(`\n${course.title} (${f(course.length)} m), ${f(min)} bis ${f(max)} %`)
  console.log(
    `Meter mit mindestens einem Gleichstand alt/neu: ${oldLost}/${lost}, kleinster Schritt ${f(smallest)} Pp.`,
  )
}

function lap(course: Circuit, delay: number, withCadence = true) {
  const bike = new RideEngine(config, course.gradeAt, course.limitAt)
  const control = new RideEngine(config, course.gradeAt, course.limitAt)
  const signals = new Telemetry()
  const roller = new Roller()
  const trial = new Trial(delay)
  const errors: number[] = []
  let gear = START_GEAR,
    direction: -1 | 1 = 1
  let shifts = 0,
    coasting = 0,
    checks = 0
  let previousWatts: number | undefined
  let low = Infinity,
    high = 0
  let steep = 0,
    example = ''
  for (let ms = tickMs; bike.frame.distanceM < course.length; ms += tickMs) {
    assert(ms < 4 * 3600_000, 'Keine vollständige Runde')
    // Gleiches Schaltmuster für alle Runden, zwei Sekunden Tretpause alle drei Minuten.
    const reading = roller.measure(ms % 180_000 < 178_000, ms)
    const data = { ...reading, cadenceRpm: withCadence ? reading.cadenceRpm : undefined }
    const before = bike.frame.workKj
    signals.trainer.ingest(data, reading.powerAtMs)
    assert(signals.integrate(ms - tickMs, ms, (dt, reading) => bike.advance(dt, reading, 'moving')))
    const frame = bike.frame
    const ref = control.advance(tickMs / 1000, { powerW: data.powerW }, 'moving')
    for (const key of ['seconds', 'speedMps', 'distanceM', 'gradePercent', 'ascentM', 'workKj'] as const)
      assert.equal(frame[key], ref[key], key)
    checks++
    if (data.powerW === 0) {
      assert.equal(frame.workKj, before)
      coasting++
    }
    if (ms % 12000 === 0) {
      if (gear === 13 || gear === 1) direction = gear === 13 ? -1 : 1
      gear = shift(gear, direction)
      shifts++
    }
    const firstAfterCoast = previousWatts === 0
    const state = trial.tick({
      ...free,
      gear,
      gradePercent: frame.gradePercent,
      nowMs: ms,
      powerAtMs: reading.powerAtMs,
      ...signals.read(ms),
    })
    if (data.powerW === 0) assert.equal(state.status, 'coasting')
    else if (firstAfterCoast) {
      // Das Paket vom Intervallanfang darf höchstens die Null auslösen.
      assert(
        state.status === 'coasting' || (state.status === 'active' && state.requestedGradePercent === 0),
      )
    } else assert.equal(state.status, 'active')
    previousWatts = data.powerW
    if (trial.confirmed !== null) roller.held = trial.confirmed
    assert(frame.speedMps > 0, 'Stillstand erfordert neue Freigabe')
    if (data.powerW > 0) {
      errors.push(Math.abs(steadyWatts(state.boundedGradePercent!) - steadyWatts(roller.brake)))
      if (ms % 180_000 > 15000) {
        low = Math.min(low, roller.rpm)
        high = Math.max(high, roller.rpm)
      }
    }
    if (Math.abs(frame.gradePercent) > Math.abs(steep)) {
      steep = frame.gradePercent
      example =
        `${f(frame.distanceM)} m, ${f(steep)} %, G${gear}, ` +
        `Wunsch/Rampe/bestätigt/Bremse ${state.boundedGradePercent}/${state.requestedGradePercent}/${trial.confirmed}/${f(roller.brake)} %, ` +
        `${f(roller.rpm)} U/min, ${f(data.powerW)} W, Rolle/Spiel ${f(data.speedKmh)}/${f(frame.speedMps * 3.6)} km/h`
    }
  }
  errors.sort((a, b) => a - b)
  const end = bike.frame
  console.log(
    `${delay} ms${withCadence ? '' : ' ohne Kadenz'}: ${f(end.seconds)} s, ${f(end.avgPowerW)} W Ø, ${f(low)}–${f(high)} U/min, ` +
      `${shifts} Wechsel, ${(coasting * tickMs) / 1000} s 0 W, ${checks} A/B gleich, P95 Lastabweichung bei 85 U/min ${f(errors[Math.floor(errors.length * 0.95)])} W`,
  )
  if (delay === tickMs) console.log(example)
}

for (const course of Object.values(circuits)) {
  profile(course)
  lap(course, tickMs)
  lap(course, 2000)
}
lap(circuits.haxterberg, tickMs, false)

// Derselbe Fahrer bei einzelnen Schritten und einer schnellen Schaltfolge.
// 90 % beziehen sich auf die Bremskraft bei gleicher Drehzahl, nicht auf Ist-Watt.
function steps(gradePercent: number, delay: number, interval: number) {
  const trial = new Trial(delay)
  const roller = new Roller()
  let gear = 1,
    direction: -1 | 1 = 1
  let from = 0,
    since = 0,
    reached = 0,
    worst = 0,
    confirmations = 0
  const rapid = interval === tickMs
  const stop = 24 * interval
  const pair: string[] = []
  let minW = Infinity,
    maxW = 0,
    minRpm = Infinity,
    maxRpm = 0
  for (let ms = -25000; ms < stop + 12000; ms += tickMs) {
    const nowMs = 25000 + ms + tickMs
    const data = roller.measure(true, nowMs)
    if (ms >= 0 && ms < stop && ms % interval === 0) {
      if (!rapid && direction === 1 && (gear === 7 || gear === 8)) {
        pair.push(`G${gear} ${f(data.powerW)} W bei ${f(data.cadenceRpm)} U/min`)
      }
      if (gear === 13) direction = -1
      gear = shift(gear, direction)
      from = trial.state!.boundedGradePercent!
      since = ms
    }
    const lastConfirmed = trial.confirmed
    const state = trial.tick({ ...free, gear, gradePercent, nowMs, ...data })
    if (trial.confirmed !== null) roller.held = trial.confirmed
    if (ms < 0 || ms >= stop) continue
    if (trial.confirmed !== null && trial.confirmed !== lastConfirmed) confirmations++
    if (rapid) continue // Kein Zwischenwert der Bremse vor dem nächsten Schaltwunsch.
    const target = state.boundedGradePercent!
    if (ms === since) {
      const step = Math.abs(steadyWatts(target) - steadyWatts(from))
      minW = Math.min(minW, step)
      maxW = Math.max(maxW, step)
    }
    if (from !== target && Math.abs(roller.brake - target) <= 0.1 * Math.abs(target - from)) {
      reached++
      worst = Math.max(worst, ms - since)
      from = target
    }
    minRpm = Math.min(minRpm, roller.rpm)
    maxRpm = Math.max(maxRpm, roller.rpm)
  }
  assert.equal(trial.confirmed, trial.state!.boundedGradePercent)
  assert(Math.abs(roller.brake - trial.confirmed!) < 0.01)
  if (rapid) {
    console.log(
      `24 schnelle Wechsel in 6 s, Antwort ${delay} ms: ${confirmations} Änderungen während der Folge bestätigt, danach wieder G1`,
    )
    return
  }
  assert.equal(reached, 24)
  console.log(
    `${f(gradePercent)} %, Antwort ${delay} ms, Takt ${interval} ms: ${f(minW)}–${f(maxW)} W je Schritt bei 85, ` +
      `${f(minRpm)}–${f(maxRpm)} U/min, ${confirmations} Änderungen bestätigt, 90 % erreicht ${reached}/24, längstens ${worst} ms`,
  )
  if (delay === tickMs) console.log(pair.join(' → '))
}

console.log('\nG1 → G13 → G1')
for (const delay of [tickMs, 2000]) {
  for (const grade of [-12.95, 0, 9.79]) steps(grade, delay, 12000)
  steps(0, delay, tickMs)
}
console.log('\nFlach, 85 U/min, G1 / G7 / G13 bei konstanter Drehzahl')
for (const [mass, teeth] of [
  [80, 19],
  [60, 19],
  [100, 19],
  [80, 25],
  [80, 15],
]) {
  const watts = (grade: number) =>
    steadyWatts(grade, 85, mass, development({ ...standardGearing, rearTeeth: teeth }))
  console.log(
    `${mass} kg, 50/${teeth}: ${[0.6, 1.5, 2.4].map((g) => f(watts(g))).join(' / ')} W, Schritt ${f(watts(1.65) - watts(1.5))} W`,
  )
}

// Ungünstiger Fall: die letzte bestätigte Bremsvorgabe bleibt über die Pause erhalten.
function pause(pauseMs: number) {
  const bike = new RideEngine(config, () => 6)
  const roller = new Roller()
  const trial = new Trial(2000)
  const hill = { ...free, gradePercent: 6, gear: 13 }
  let ms = 0
  for (; ms < 20000; ms += tickMs) {
    const data = roller.measure(true, ms + tickMs)
    bike.advance(tickMs / 1000, data, 'moving')
    trial.tick({ ...hill, ...data, nowMs: ms + tickMs })
    if (trial.confirmed !== null) roller.held = trial.confirmed
  }
  assert.equal(roller.held, 3)
  trial.tick({ ...hill, running: false, nowMs: ms })
  for (let elapsed = 0; elapsed < pauseMs; elapsed += tickMs) roller.turn(false)
  ms += pauseMs
  const restart = new Trial(2000)
  const wheel = roller.speed * 3.6
  const before = bike.frame.workKj
  let first = 0,
    zeroAt = 0
  for (let elapsed = 0; elapsed <= 6000; elapsed += tickMs) {
    const nowMs = ms + elapsed + tickMs
    const data = roller.measure(true, nowMs)
    const input = { ...hill, ...data, nowMs }
    assert.equal(trial.tick(input).status, 'blocked')
    if (!data.powerW) continue // Wiederaufnahme erst mit frischen Watt
    bike.advance(tickMs / 1000, data, 'moving')
    const state = restart.tick(input)
    if (!first) {
      first = elapsed + tickMs
      assert.equal(state.requestedGradePercent, 0)
      assert.equal(restart.confirmed, null)
      assert(roller.brake > 2.99)
    }
    if (!zeroAt && restart.confirmed === 0) zeroAt = elapsed + tickMs
    if (restart.confirmed !== null) roller.held = restart.confirmed
  }
  assert(bike.frame.workKj > before)
  assert.equal(zeroAt - first, 2000)
  console.log(
    `${pauseMs / 1000} s Pause: Schwungrad ${f(wheel)} km/h, erste Leistung nach ${first} ms, Rampe 0 %, Restlast 3 % bis zur Nullbestätigung (+${zeroAt - first} ms)`,
  )
}
pause(2000)
pause(60000)
restarts()

console.log('\nFeste Wattfolge, Lastvergleich bei 50/19 und 85 U/min')
for (const course of Object.values(circuits)) compare(course)
