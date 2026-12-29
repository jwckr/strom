import { move } from './physics'
import { powerZone } from './zones'

export { powerZone, zone2 } from './zones'

export interface RideConfig {
  weightKg: number
  bikeKg: number
  ftp: number
}

export interface Reading {
  powerW: number
  cadenceRpm?: number
  heartRateBpm?: number
  /** Wheel-equivalent speed reported by the trainer. Never an input to virtual motion. */
  trainerSpeedKmh?: number
}

export interface RideFrame extends Reading {
  seconds: number
  distanceM: number
  speedMps: number
  gradePercent: number
  ascentM: number
  workKj: number
  avgPowerW: number
  maxPowerW: number
  zoneSeconds: number[]
}

interface PartialSecond {
  seconds: number
  mean: Reading
}

export interface RideSnapshot {
  version: 1
  config: RideConfig
  frame: RideFrame
  samples: readonly RideFrame[]
  partial: PartialSecond | null
}

type GradeAt = (distanceM: number) => number
/** Highest speed in m/s that suits the road ahead. Omit it on courses without tight descents. */
type LimitAt = (distanceM: number) => number

// One frame per second. Reject accidental absolute timestamps before allocating a huge batch.
const MAX_INTERVAL_SECONDS = 24 * 60 * 60

function nonnegative(value: number): boolean {
  return Number.isFinite(value) && value >= 0
}

// Copy only the supplied channels. In particular, never carry forward a lost sensor.
function readingOf({ powerW, cadenceRpm, heartRateBpm, trainerSpeedKmh }: Reading): Reading {
  if (!nonnegative(powerW)) throw new RangeError('Invalid power')
  const reading: Reading = { powerW }
  if (cadenceRpm !== undefined) {
    if (!nonnegative(cadenceRpm)) throw new RangeError('Invalid cadence')
    reading.cadenceRpm = cadenceRpm
  }
  if (heartRateBpm !== undefined) {
    if (!Number.isFinite(heartRateBpm) || heartRateBpm <= 0) throw new RangeError('Invalid heart rate')
    reading.heartRateBpm = heartRateBpm
  }
  if (trainerSpeedKmh !== undefined) {
    if (!nonnegative(trainerSpeedKmh) || trainerSpeedKmh > 200) throw new RangeError('Invalid trainer speed')
    reading.trainerSpeedKmh = trainerSpeedKmh
  }
  return reading
}

// Require full coverage for a one-second mean. Zero cadence is a valid observation.
function meanReading(previous: Reading, input: Reading, share: number): Reading {
  const mix = (a: number, b: number) => a + (b - a) * share
  const mean: Reading = { powerW: mix(previous.powerW, input.powerW) }
  if (previous.cadenceRpm !== undefined && input.cadenceRpm !== undefined) {
    mean.cadenceRpm = mix(previous.cadenceRpm, input.cadenceRpm)
  }
  if (previous.heartRateBpm !== undefined && input.heartRateBpm !== undefined) {
    mean.heartRateBpm = mix(previous.heartRateBpm, input.heartRateBpm)
  }
  if (previous.trainerSpeedKmh !== undefined && input.trainerSpeedKmh !== undefined) {
    mean.trainerSpeedKmh = mix(previous.trainerSpeedKmh, input.trainerSpeedKmh)
  }
  return mean
}

function freezeFrame(frame: RideFrame): RideFrame {
  Object.freeze(frame.zoneSeconds)
  return Object.freeze(frame)
}

function addZoneTime(previous: number[], zone: number, dt: number, seconds: number): number[] {
  const zones = previous.slice()
  if (Number.isInteger(seconds)) {
    // Anchor the sum to each completed second. Repeated 1/60 s additions would drift.
    zones[zone] = 0
    const otherTime = zones.reduce((sum, duration) => sum + duration, 0)
    zones[zone] = Math.max(previous[zone]!, seconds - otherTime)
  } else {
    zones[zone] = previous[zone]! + dt
  }
  return zones
}

function restoreFrame(frame: RideFrame, previous: RideFrame, dt: number, meanPowerW: number): RideFrame {
  const seconds = previous.seconds + dt
  const zones = frame.zoneSeconds
  const totals = [frame.distanceM, frame.speedMps, frame.ascentM, frame.workKj, frame.avgPowerW, frame.maxPowerW]
  readingOf(frame)
  if (
    frame.seconds !== seconds || !Number.isFinite(frame.gradePercent) ||
    !totals.every(nonnegative) || frame.ascentM > frame.distanceM ||
    frame.powerW > frame.maxPowerW || frame.avgPowerW > frame.maxPowerW ||
    !Array.isArray(zones) || zones.length !== 8 || !zones.every(nonnegative) ||
    Math.abs(zones.reduce((sum, duration) => sum + duration, 0) - seconds) > 1e-6
  ) throw new RangeError('Invalid ride frame')
  // A separately persisted prefix must agree with the new samples and live totals.
  if (
    frame.distanceM < previous.distanceM || frame.ascentM < previous.ascentM ||
    frame.maxPowerW < previous.maxPowerW || meanPowerW > frame.maxPowerW ||
    zones.some((duration, i) => duration < previous.zoneSeconds[i]!) ||
    Math.abs(frame.workKj - previous.workKj - meanPowerW * dt / 1000) > 1e-6 ||
    Math.abs(frame.workKj - frame.avgPowerW * seconds / 1000) > 1e-8 * Math.max(1, frame.workKj)
  ) throw new RangeError('Inconsistent ride history')
  return freezeFrame({ ...frame, zoneSeconds: zones.slice() })
}

export class RideEngine {
  private readonly config: RideConfig
  private readonly gradeAt: GradeAt
  private readonly limitAt?: LimitAt
  private readonly history: RideFrame[] = []
  private current: RideFrame
  private partial: PartialSecond | null = null

  constructor(config: RideConfig, gradeAt: GradeAt, limitAt?: LimitAt) {
    const { weightKg, bikeKg, ftp } = config
    if (
      !Number.isFinite(weightKg) || weightKg <= 0 || !nonnegative(bikeKg) ||
      !Number.isFinite(weightKg + bikeKg) || !Number.isFinite(ftp) || ftp <= 0
    ) {
      throw new RangeError('Invalid ride configuration')
    }
    this.config = { weightKg, bikeKg, ftp }
    this.limitAt = limitAt
    this.gradeAt = (distanceM) => {
      const percent = gradeAt(distanceM)
      if (!Number.isFinite(percent)) throw new RangeError('Invalid road grade')
      return percent
    }
    this.current = freezeFrame({
      seconds: 0, powerW: 0, distanceM: 0, speedMps: 0, gradePercent: this.gradeAt(0),
      ascentM: 0, workKj: 0, avgPowerW: 0, maxPowerW: 0, zoneSeconds: Array(8).fill(0),
    })
  }

  /** Latest instantaneous reading and cumulative totals. */
  get frame(): RideFrame {
    return this.current
  }

  /** Live, append-only sequence of completed seconds, starting at t = 1. */
  get samples(): readonly RideFrame[] {
    return this.history
  }

  /** The reading applies to the entire supplied interval. Do not advance while paused. */
  advance(dtSeconds: number, input: Reading, clock: 'continuous' | 'moving' = 'continuous'): RideFrame {
    if (!nonnegative(dtSeconds) || dtSeconds > MAX_INTERVAL_SECONDS) {
      throw new RangeError('Invalid ride interval')
    }
    if (dtSeconds === 0) return this.current
    const reading = readingOf(input)
    const { weightKg, bikeKg, ftp } = this.config
    const zone = powerZone(reading.powerW, ftp)
    const coasting = clock === 'moving' && reading.powerW === 0 && !reading.cadenceRpm
    let frame = this.current
    let partial = this.partial
    // Keep fractional time local to a second, even hours into the ride.
    let end = (partial?.seconds ?? 0) + dtSeconds
    const nearest = Math.round(end)
    if (nearest > 0 && Math.abs(end - nearest) < 1e-12) end = nearest
    const pending: RideFrame[] = []

    while (end > 0) {
      const start = partial?.seconds ?? 0
      let until = Math.min(end, 1)
      let dt = until - start
      let stopped = false
      const motion = move(frame, dt, reading.powerW, weightKg + bikeKg, this.gradeAt, this.limitAt, coasting ? at => {
        stopped = true
        if (at < dt) {
          dt = at
          until = start + at
        }
      } : undefined)
      if (!dt) break
      const mean = partial ? meanReading(partial.mean, reading, dt / until) : reading
      const seconds = this.history.length + pending.length + until
      const totals = {
        ...motion, seconds,
        gradePercent: this.gradeAt(motion.distanceM),
        zoneSeconds: addZoneTime(frame.zoneSeconds, zone, dt, seconds),
        workKj: frame.workKj + reading.powerW * dt / 1000,
        avgPowerW: frame.avgPowerW + (reading.powerW - frame.avgPowerW) * (dt / seconds),
        maxPowerW: Math.max(frame.maxPowerW, reading.powerW),
      }
      frame = freezeFrame({ ...totals, ...reading })
      if (until === 1) {
        // The live frame keeps the latest reading, the sample covers the whole second.
        const sample = partial ? freezeFrame({ ...totals, ...mean }) : frame
        pending.push(sample)
        partial = null
      } else {
        partial = { seconds: until, mean }
      }
      if (stopped) break
      end -= until
    }

    // Commit once, so a failed route lookup cannot leave a partly recorded interval.
    for (const sample of pending) this.history.push(sample)
    this.partial = partial
    this.current = frame
    return frame
  }

  /** Omit an already persisted prefix to save only new samples and the live state. */
  snapshot(savedCount = 0): RideSnapshot {
    if (!Number.isInteger(savedCount) || savedCount < 0 || savedCount > this.history.length) {
      throw new RangeError('Invalid saved sample count')
    }
    return {
      version: 1, config: { ...this.config }, frame: this.current, samples: this.history.slice(savedCount),
      partial: this.partial && { seconds: this.partial.seconds, mean: { ...this.partial.mean } },
    }
  }

  /** For incremental snapshots, supply the omitted prefix in chronological order. */
  static restore(
    snapshot: RideSnapshot, gradeAt: GradeAt, prefix: readonly RideFrame[] = [], limitAt?: LimitAt,
  ): RideEngine {
    const { version, config, frame, samples, partial } = snapshot
    if (version !== 1 || !Array.isArray(samples)) throw new RangeError('Invalid ride snapshot')
    const engine = new RideEngine(config, gradeAt, limitAt)
    let previous = engine.current
    for (const batch of [prefix, samples]) {
      for (const sample of batch) {
        previous = restoreFrame(sample, previous, 1, sample.powerW)
        engine.history.push(previous)
      }
    }
    if (partial !== null) {
      if (!Number.isFinite(partial.seconds) || partial.seconds <= 0 || partial.seconds >= 1) {
        throw new RangeError('Invalid partial second')
      }
      engine.partial = { seconds: partial.seconds, mean: readingOf(partial.mean) }
    }
    engine.current = restoreFrame(frame, previous, partial?.seconds ?? 0, partial?.mean.powerW ?? 0)
    return engine
  }
}
