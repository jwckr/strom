import type { SensorReading } from '../sensors'
import type { Reading } from '../ride'
import { PowerTrace } from './signal'

const lifetimes: Record<keyof SensorReading, number> = {
  powerW: 4500,
  cadenceRpm: 4500,
  heartRateBpm: 7000,
  speedKmh: 4500,
}
type Channel = keyof SensorReading
const channels = Object.keys(lifetimes) as Channel[]
const valid = (key: Channel, n: number) =>
  Number.isFinite(n) &&
  (key === 'heartRateBpm'
    ? n > 0 && n <= 255
    : key === 'powerW'
      ? n >= -100 && n <= 4500
      : key === 'cadenceRpm'
        ? n >= 0 && n <= 300
        : n >= 0 && n <= 200)

/** A split FTMS packet must not refresh any channel it didn't actually send. */
class Feed {
  constructor(readonly trace?: PowerTrace) {}
  private stream = Symbol()
  private samples = new Map<
    Channel,
    { value: number; until: number; wallMs: number; packet?: { source: symbol; atMs: number } }
  >()
  clear() {
    this.stream = Symbol()
    this.samples.clear()
    this.trace?.clear()
  }
  /** Only report watts accepted from this packet. A speed-only packet cannot signal pedalling. */
  ingest(update: SensorReading, time: number, wallMs = Date.now()): number | undefined {
    let watts: number | undefined
    for (const key of channels) {
      const value = update[key]
      if (value === undefined || !valid(key, value)) continue
      if (key === 'powerW') {
        watts = Math.max(0, value)
        this.trace?.push(time, watts)
      }
      this.samples.set(key, {
        value: Math.max(0, value),
        until: time + lifetimes[key],
        wallMs,
        packet: key === 'heartRateBpm' ? { source: this.stream, atMs: time } : undefined,
      })
    }
    return watts
  }
  sample(key: Channel, at: number) {
    const sample = this.samples.get(key)
    return sample && sample.until > at ? sample : undefined
  }
  get(key: Channel, at: number) {
    return this.sample(key, at)?.value
  }
  /** For control, count sleep since the actual packet even if performance.now() paused.
   * The ride integrator still reads previous values on its own timeline. */
  controlSample(key: Channel, at: number) {
    const sample = this.sample(key, at)
    if (!sample) return
    const elapsed = at - (sample.until - lifetimes[key])
    const ageMs = Math.max(elapsed, Date.now() - sample.wallMs)
    return { value: sample.value, wallMs: sample.wallMs, ageMs, packet: sample.packet }
  }
  snapshot(at: number): SensorReading {
    return {
      powerW: this.get('powerW', at),
      cadenceRpm: this.get('cadenceRpm', at),
      heartRateBpm: this.get('heartRateBpm', at),
      speedKmh: this.get('speedKmh', at),
    }
  }
  next(at: number, end: number) {
    for (const sample of this.samples.values()) if (sample.until > at) end = Math.min(end, sample.until)
    return end
  }
}

export class Telemetry {
  readonly powerTrace = new PowerTrace()
  readonly trainer = new Feed(this.powerTrace)
  readonly heart = new Feed()
  readonly cadence = new Feed()
  clear() {
    for (const feed of [this.trainer, this.heart, this.cadence]) feed.clear()
  }
  /** Keep selection and age on the same channel, even if a different feed is newer. */
  private pulse(time: number) {
    return (
      this.heart.controlSample('heartRateBpm', time) ?? this.trainer.controlSample('heartRateBpm', time)
    )
  }
  heartRateAgeSeconds(time: number) {
    const pulse = this.pulse(time)
    return pulse && pulse.ageMs / 1000
  }
  /** Keep the HR source shown to the rider. A stale strap cannot be replaced
   * just for an increase by a more recent, lower reading from the bike. */
  forControl(time: number) {
    const power = this.trainer.controlSample('powerW', time)
    const pulse = this.pulse(time)
    return {
      powerW: power && power.ageMs < lifetimes.powerW ? power.value : undefined,
      heartRateBpm: pulse?.value,
      heartRateAgeSeconds: pulse && pulse.ageMs / 1000,
      heartRateWallMs: pulse?.wallMs,
      heartRatePacket: pulse?.packet,
    }
  }
  read(time: number): SensorReading {
    return {
      powerW: this.trainer.get('powerW', time),
      cadenceRpm: this.cadence.get('cadenceRpm', time) ?? this.trainer.get('cadenceRpm', time),
      heartRateBpm: this.heart.get('heartRateBpm', time) ?? this.trainer.get('heartRateBpm', time),
      speedKmh: this.trainer.get('speedKmh', time),
    }
  }
  /** Stop exactly when power expires, even when animation frames were throttled. */
  integrate(from: number, to: number, step: (seconds: number, value: Reading) => void) {
    while (from < to) {
      const { powerW, cadenceRpm, heartRateBpm, speedKmh } = this.read(from)
      if (powerW === undefined) return false
      const end = this.cadence.next(from, this.heart.next(from, this.trainer.next(from, to)))
      const reading: Reading = { powerW, cadenceRpm, heartRateBpm }
      if (speedKmh !== undefined) reading.trainerSpeedKmh = speedKmh
      step((end - from) / 1000, reading)
      from = end
    }
    return this.trainer.get('powerW', to) !== undefined
  }
}
