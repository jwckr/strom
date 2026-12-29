import assert from 'node:assert/strict'
import { it } from 'vitest'
import { RideEngine, type Reading, type RideFrame } from '../../src/ride'
import { completeSeconds, restoreEngine, type Break, type Source } from '../../src/storage/journal'
import { recordedPulseZone } from '../../src/training/analysis'
import { DrinkSequence } from '../../src/training/drink'
import { circuits, limitFrom, type Circuit, type RouteId } from '../../src/world/course'
import { verifyDownloads } from './download'
import { connect, crash, d100, ftms, isolate, target, TestRide } from './rig'

isolate()

// One notification per second, with uneven display updates in between.
const tickMs = [173, 277, 219, 331]
const msAt = (tick: number) =>
  1000 * Math.floor(tick / 4) + tickMs.slice(0, tick % 4).reduce((a, b) => a + b, 0)
const markAt = (metres: number) => 5 * Math.floor(metres / 5000)

// A warm-up, then repeating 15-minute blocks with surges and coasting.
// Only the inputs are generated here. The virtual bike and terrain are the app's.
function effort(second: number, grade: number) {
  const block = second % 900
  if (second < 120) return 100 + Math.round(second / 2)
  if (block >= 880) return 0
  const base = block < 120 ? 135 : block < 610 ? 165 : block < 845 ? 194 : 248
  return base + Math.round(9 * Math.sin(second / 17) + 4 * Math.sin(second / 3) + 8 * grade)
}

/** Whether this stretch allows a drink at all. A fresh sequence is due at 0 s and knows no
 * earlier drinks, so the schedule itself is left to the ride below. */
function mayDrink({ speedMps, powerW }: RideFrame, ftp: number, metres: number, course: Circuit) {
  const probe = new DrinkSequence()
  probe.reset(-24, true)
  return probe.advance(0, speedMps, powerW / ftp, metres, course) === true
}

/** Active time in milliseconds of every drink, and how far the latest one has got. */
function verifyBottles(ride: TestRide, bottles: number[], last = (bottles.at(-1) ?? -Infinity) / 1000) {
  assert.deepEqual(ride.session!.session.bottleMovesMs ?? [], bottles)
  const phase = (ride.frame.seconds - last) / 6.6
  assert.ok(Math.abs(ride.motion.drinkPhase! - (phase < 1 ? phase : 0)) < 1e-6)
}

/** Lose the application between two saves. dispose() would perform an extra save and
 * hide a missing checkpoint. */
async function reload(
  ride: TestRide,
  awayMs: number,
  stored: RideFrame,
  revision: number,
  bottles: number[],
) {
  crash()
  const next = new TestRide({ route: ride.course.id === 'long' ? 'city' : 'long', ftp: 180 })
  assert.equal(next.chosenStart(ride.course.id), ride.startM)
  next.step(awayMs)
  const open = await next.journal.load(ride.session!.session.id)
  assert.equal(open.entry.status, 'open')
  assert.equal(open.entry.revision, revision)
  assert.deepEqual(open.entry.bottleMovesMs, bottles)
  next.recover(open)
  assert.deepEqual(next.frame, stored)
  verifyBottles(next, bottles)
  const samples = next.session!.engine.samples
  assert.deepEqual(samples, ride.session!.engine.samples.slice(0, Math.floor(stored.seconds)))
  assert.equal(next.course.id, ride.course.id)
  assert.equal(next.startM, ride.startM)
  assert.equal(next.profile.ftp, ride.profile.ftp)
  assert.equal(next.phase, 'paused')
  assert.equal(next.warning, '')
  // Marks from before the reload are neither shown nor counted again.
  assert.equal(next.highlight, null)
  assert.equal(next.kilometreMark, 0)
  return next
}

async function simulate(route: RouteId, source: Source) {
  const course = circuits[route]
  const trainer = source === 'trainer'
  const laps = trainer ? 3 : 2
  const startM = trainer ? course.length * 0.43 : 0
  const goal = laps * course.length
  const name = route === 'north' ? 'Indoor QA' : 'VANRYSEL-HT-QA'
  const rider = { weightKg: 73, bikeKg: 9, ftp: 240 }
  let ride = new TestRide({ route, ...rider, calibrated: true })
  ride.previewAt(startM)
  assert.equal(ride.warning, '')
  let bike = await connect(ride, 'trainer', name)
  const separateBelt = trainer && route !== 'city' && route !== 'north'
  let belt = separateBelt ? await connect(ride, 'heart') : undefined
  const startedAt = Date.now()
  ride.start(source)
  const id = ride.session!.session.id

  // The same readings without journal, pauses or crashes. Every tick of the ride has to
  // match it exactly, so a lost or repeated interval shows up at once.
  const reference = new RideEngine(rider, (d) => course.gradeAt(startM + d), limitFrom(course, startM))
  const frames = [reference.frame]
  const inputs: { power: number; rpm: number; speed: number; bpm: number }[] = []
  let bpm = 90

  let tick = 0
  let waiting = false
  let autoSaves = 0
  let restarts = 0
  let lastDrink = -Infinity
  // Expected journal: written on a pause, on a 5 km mark and 5 s after the last write.
  let savedTick = 0,
    revision = 0,
    gridSaves = 0
  const marks: number[] = []
  const pauses: Break[] = []
  const reloads: number[] = []
  let awayMs = 0

  // Expected drinks, from the reference frames and never read back from the app.
  const firstDrink = trainer ? 150 : 24
  let bottles: number[] = []
  let drinkDue = firstDrink
  let restoredMs = 0
  // Same order of additions as in the app. Whole seconds apart, rounding decides the tick.
  const nextDrink = (last: number) => last + 325 + ((113 * bottles.length) % 147)

  async function verifySave() {
    savedTick = tick
    revision++
    const [entry, ...others] = await ride.journal.list()
    assert.equal(others.length, 0)
    assert.equal(entry.id, id)
    assert.equal(entry.status, 'open')
    assert.equal(entry.revision, revision)
    assert.equal(entry.updatedAt, Date.now())
    assert.deepEqual(entry.state.frame, frames[tick])
    const active = frames[tick].seconds
    assert.equal(completeSeconds(entry.state), Math.floor(active))
    assert.equal(entry.state.partial === null, Number.isInteger(active))
    assert.deepEqual(entry.pauses, pauses)
    assert.deepEqual(entry.bottleMovesMs ?? [], bottles)
  }
  async function rest(seconds: number) {
    ride.pause()
    await ride.write
    await verifySave()
    const stopped = ride.frame
    ride.step(1000 * seconds)
    await ride.write
    assert.deepEqual(ride.frame, stopped)
    assert.equal(ride.session!.revision, revision)
    pauses.push({ at: stopped.seconds, duration: seconds })
    awayMs += 1000 * seconds
  }
  async function restart(seconds: number) {
    const lostMs = msAt(tick) - msAt(savedTick)
    // Drinks after the last write are gone as well, all others have to survive.
    bottles = bottles.filter((ms) => ms <= Math.round(1000 * frames[savedTick].seconds))
    assert.ok(bottles.length > 0)
    lastDrink = bottles.at(-1)! / 1000
    drinkDue = nextDrink(lastDrink)
    ride = await reload(ride, 1000 * seconds, frames[savedTick], revision, bottles)
    if (!trainer) assert.equal(ride.demoPower, frames[savedTick].powerW)
    bike = await connect(ride, 'trainer', name)
    if (belt) belt = await connect(ride, 'heart')
    // Seconds after the last write are gone. They count as part of the break.
    tick = savedTick
    restoredMs = Math.round(1000 * frames[tick].seconds)
    pauses.push({ at: frames[tick].seconds, duration: (lostMs + 1000 * seconds) / 1000 })
    awayMs += lostMs + 1000 * seconds
    reloads.push(lostMs)
  }

  const pausedMs = () => pauses.reduce((total, pause) => total + Math.round(1000 * pause.duration), 0)

  // A sensor second can straddle two recorded seconds after a fractional
  // stop. Integrate the overlap from the input schedule, not the app's samples.
  function checkSample() {
    const { samples } = ride.session!.engine
    const end = samples.length
    const sample = samples[end - 1]
    assert.equal(sample.seconds, end)
    let watts = 0,
      heart = 0,
      cadence = 0
    for (let t = tick; t > 0 && frames[t].seconds > end - 1; t--) {
      const dt = Math.min(end, frames[t].seconds) - Math.max(end - 1, frames[t - 1].seconds)
      const input = inputs[Math.floor((t - 1) / 4)]
      watts += input.power * dt
      heart += input.bpm * dt
      cadence += input.rpm * dt
    }
    assert.ok(Math.abs(sample.powerW - watts) < 1e-8)
    if (trainer && route !== 'city') assert.ok(Math.abs(sample.heartRateBpm! - heart) < 1e-8)
    else assert.equal(sample.heartRateBpm, undefined)
    if (trainer && route === 'north') assert.ok(Math.abs(sample.cadenceRpm! - cadence) < 1e-8)
    else if (trainer) assert.equal(sample.cadenceRpm, undefined)
    const previous = samples[end - 2]
    const metres = sample.distanceM - (previous?.distanceM ?? 0)
    assert.ok(metres >= 0 && metres < 30)
    assert.ok(sample.ascentM >= (previous?.ascentM ?? 0))
    assert.ok(sample.speedMps >= 0 && sample.speedMps < 30)
    assert.equal(sample.gradePercent, course.gradeAt(startM + sample.distanceM))
  }

  while (ride.frame.distanceM < goal || tick % 4) {
    const second = Math.floor(tick / 4)
    assert.ok(second < Math.ceil(goal / 3), `${route} stalled at ${ride.frame.distanceM} m`)
    const before = ride.frame
    if (!inputs[second]) {
      const requested = effort(second, before.gradePercent)
      const power = trainer ? requested : 10 * Math.round(requested / 10)
      const rpm = power === 0 ? 0 : 70 + Math.round(power / 5 + 6 * Math.sin(second / 27)) / 2
      const speed = rpm ? rpm * 0.37 : Math.max(0, 31 - 1.6 * ((second % 900) - 880))
      bpm += (83 + 0.33 * power - bpm) / 35
      inputs[second] = { power, rpm, speed, bpm: Math.round(bpm) }
    }
    const input = inputs[second]
    const { power, rpm } = input
    if (waiting && power > 0) {
      assert.equal(tick % 4, 0)
      const idle = msAt(tick) + awayMs - pausedMs() - Math.round(1000 * before.seconds)
      assert.ok(idle >= 0 && idle <= 20_000)
      pauses.push({ at: before.seconds, duration: idle / 1000 })
      waiting = false
      restarts++
    }
    const pulse = trainer && route !== 'city' ? input.bpm : undefined
    const speed = Math.round(100 * input.speed) / 100
    if (tick % 4 === 0 || ride.phase === 'paused') {
      if (!trainer) {
        // Connected sensors are live even in the demo. They must not be recorded.
        ride.setDemoPower(power)
        bike.channel.send(...ftms(399, 37, 112, 182))
      } else if (route === 'north') {
        bike.channel.send(...ftms(power, input.speed, rpm, pulse))
      } else {
        belt?.channel.send(0x06, input.bpm)
        bike.channel.send(...d100(power, input.speed))
      }
      if (ride.phase === 'paused') ride.resume()
    }
    assert.equal(ride.watts, power)
    assert.equal(ride.pulse, pulse)
    if (trainer) assert.equal(ride.signalsNow.speedKmh, speed)
    const reading: Reading = trainer
      ? { powerW: power, trainerSpeedKmh: speed }
      : { powerW: power, cadenceRpm: ride.cadence }
    if (trainer && route === 'north') reading.cadenceRpm = rpm
    if (pulse !== undefined) reading.heartRateBpm = pulse

    const shown = ride.highlight
    const ms = tickMs[tick % 4]
    ride.step(ms)
    // As in the browser, a write takes its snapshot before the next display update.
    await ride.write
    tick++
    if (tick === frames.length) {
      frames.push(
        waiting
          ? reference.frame
          : reference.advance(ms / 1000, reading, trainer ? 'moving' : 'continuous'),
      )
    }
    const stopped = !waiting && trainer && !power && frames[tick].speedMps === 0
    if (waiting) assert.deepEqual(ride.frame, before)
    if (stopped) waiting = true
    const { frame } = ride
    assert.equal(ride.warning, '')
    assert.equal(ride.phase, waiting ? 'waiting' : 'riding')
    assert.equal(ride.autoPaused, waiting)
    assert.deepEqual(frame, frames[tick])
    if (!waiting) assert.equal(Math.round(1000 * frame.seconds) + pausedMs(), msAt(tick) + awayMs)
    assert.equal(Date.now() - startedAt, msAt(tick) + awayMs)
    assert.deepEqual(ride.session!.session.pauses, pauses)
    assert.equal(ride.motion.distanceM, startM + frame.distanceM)
    if ((!waiting || stopped) && frames[tick].seconds >= drinkDue) {
      if (mayDrink(frames[tick], rider.ftp, startM + frames[tick].distanceM, course)) {
        lastDrink = frames[tick].seconds
        bottles.push(Math.round(1000 * lastDrink))
        drinkDue = nextDrink(frames[tick].seconds)
      } else drinkDue = frames[tick].seconds + 2
    }
    verifyBottles(ride, bottles, lastDrink)

    const km = markAt(frame.distanceM)
    const marked = km > markAt(before.distanceM)
    // Same subtraction as in the app: 2051.173 - 2046.173 is just below 5, and the write
    // then follows on the next tick.
    const due = frame.seconds - frames[savedTick].seconds >= 5
    if (marked || due || stopped) {
      if (stopped && !marked) autoSaves++
      else if (!marked) gridSaves++
      await verifySave()
    }
    // One write per reason and never a second one, also when mark and interval coincide.
    assert.equal(ride.session!.revision, revision)
    assert.ok(frame.seconds - frames[savedTick].seconds <= 5)

    const completed = Math.floor(frame.distanceM / course.length)
    const lap = completed > Math.floor(before.distanceM / course.length)
    const progress = course.progress(ride.distance)
    const announced = ride.highlight === shown ? null : ride.highlight
    if (progress.lap > course.progress(startM + before.distanceM).lap) {
      assert.ok(progress.pos < 10)
      if (!lap) assert.doesNotMatch(announced?.title ?? '', /^Runde /)
    }
    if (lap) {
      assert.equal(marked ? announced?.subtitle : announced?.title, `Runde ${completed} geschafft`)
      assert.ok(Math.abs(progress.pos - startM) < 10)
    }
    if (marked) {
      marks.push(km)
      assert.equal(announced?.km, km)
      assert.equal(announced?.title, `${km} km gefahren`)
      assert.equal(ride.currentHighlight, announced)
      assert.equal(ride.kilometreMark, km)
      // The stored ride is the one of this very tick, with every second up to the mark.
      const stored = await ride.journal.load(id)
      assert.ok(before.distanceM < 1000 * km && stored.entry.state.frame.distanceM >= 1000 * km)
      assert.deepEqual(stored.samples, ride.session!.engine.samples)
      assert.deepEqual(restoreEngine(stored).frame, frame)
    } else assert.equal(announced?.km, undefined)

    assert.equal(ride.session!.engine.samples.length, Math.floor(frame.seconds))
    if (Math.floor(frame.seconds) > Math.floor(before.seconds)) checkSample()

    if (tick === 1200) await rest(30)
    else if (marked && km === 5) await restart(97)
    else if (marked && km === 10) await rest(45)
    // Once more in the second lap, in the middle of an interval between two writes.
    else if (completed && !waiting && reloads.length === 1 && msAt(tick) - msAt(savedTick) >= 3000)
      await restart(61)
  }

  const seconds = frames[tick].seconds
  assert.equal(inputs.length, tick / 4)
  assert.equal(waiting, false)
  assert.equal(restarts, autoSaves)
  if (trainer && ['city', 'havel', 'haxterberg'].includes(route)) assert.ok(restarts > 0)
  assert.equal(Math.floor(ride.frame.distanceM / course.length), laps)
  assert.deepEqual(
    marks,
    Array.from({ length: Math.floor(ride.frame.distanceM / 5000) }, (_, i) => 5 * (i + 1)),
  )
  assert.equal(pauses.length, 4 + restarts)
  assert.equal(reloads[0], 0)
  assert.ok(reloads[1] >= 3000 && reloads[1] < 5000)
  const finished = await ride.finish()
  assert.ok(finished)
  assert.equal(ride.phase, 'ready')
  const loaded = await ride.journal.load(id)
  assert.deepEqual(loaded, finished)
  const { entry } = loaded
  assert.equal(entry.startedAt, startedAt)
  assert.equal(entry.source, source)
  assert.equal(entry.startM, startM)
  assert.equal(entry.route, route)
  assert.equal(entry.status, 'saved')
  assert.deepEqual(entry.pauses, pauses)
  assert.deepEqual(entry.bottleMovesMs, bottles)
  // Also without the prediction: no drink too early, twice or missing after the last reload.
  assert.ok(bottles[0] >= 1000 * firstDrink)
  bottles.slice(1).forEach((ms, i) => assert.ok(ms - bottles[i] >= 325000))
  assert.ok(bottles.at(-1)! > restoredMs)
  assert.equal(entry.revision, gridSaves + autoSaves + marks.length + 3) // two manual pauses and the finish
  assert.equal(entry.revision, revision + 1)
  assert.deepEqual(loaded.samples, reference.samples)
  const frame = entry.state.frame
  assert.deepEqual(frame, reference.frame)
  assert.equal(frame.seconds, seconds)
  assert.ok(frame.distanceM >= goal && frame.distanceM < goal + 30)
  assert.deepEqual(restoreEngine(loaded).frame, frame)

  // Totals from the generated input alone, independent of both engines.
  const joules = inputs.reduce((sum, { power }) => sum + power, 0)
  const freewheel = seconds - inputs.filter(({ power }) => power).length
  const zone = inputs.reduce(
    (sum, { bpm }, i) =>
      bpm >= target.min && bpm <= target.max
        ? sum + (frames[4 * (i + 1)].seconds - frames[4 * i].seconds)
        : sum,
    0,
  )
  assert.ok(Math.abs(1000 * frame.workKj - joules) < 1e-5)
  assert.ok(Math.abs(frame.avgPowerW - joules / seconds) < 1e-8)
  assert.equal(frame.maxPowerW, Math.max(...inputs.map(({ power }) => power)))
  assert.ok(freewheel > 0)
  assert.ok(Math.abs(frame.zoneSeconds[0] - freewheel) < 1e-8)
  assert.ok(Math.abs(frame.zoneSeconds.reduce((a, b) => a + b) - seconds) < 1e-8)
  assert.ok(Math.abs(frame.ascentM / (laps * course.ascent) - 1) < 0.05)
  if (trainer && route !== 'city') {
    assert.ok(zone > 0 && zone < seconds)
    const recorded = recordedPulseZone(entry)!
    assert.deepEqual(recorded.target, target)
    assert.ok(Math.abs(recorded.measuredSeconds - seconds) < 1e-8)
    assert.ok(Math.abs(recorded.inZoneSeconds - zone) < 1e-8)
  } else assert.equal(recordedPulseZone(entry), undefined)
  await verifyDownloads(loaded)
  const heart = recordedPulseZone(entry) ? `${zone.toFixed(3)} s in HR zone` : 'no HR'
  console.info(
    `${route} ${source}: ${laps} laps, ${(frame.distanceM / 1000).toFixed(3)} km, ${frame.ascentM.toFixed(1)} m up, ${seconds.toFixed(3)} s active, ${restarts} auto-resumes, ${frame.avgPowerW.toFixed(1)} W, ${frame.workKj.toFixed(3)} kJ, ${heart}, ${entry.revision} writes, ${marks.length} at marks, ${bottles.length} drinks, ${reloads[1]} ms lost in reload`,
  )
}

const full = process.env.STROM_ENDURANCE === '1' || process.env.STROM_ENDURANCE === 'strict'
for (const route of Object.keys(circuits) as RouteId[]) {
  for (const source of ['trainer', 'demo'] as const) {
    it.runIf(full)(`${route} · ${source} multi-lap ride`, { timeout: 90000 }, () =>
      simulate(route, source),
    )
  }
}
