import { t } from '../i18n'
import type { RideFrame } from '../ride'
import { bottleAt, FRAME_S, SLOWEST_FRAME_S, validBottleMoves } from '../rider/timing'
import type { Activity } from '../storage/journal'
import type { Motion, WorldOptions } from '../world/renderer'
import { clamp } from '../world/path'
import { initialOrbit, type Orbit } from '../world/photoCamera'
import { activitySeries } from './analysis'
import { pedalSpeed } from './cadence'
import type { Profile } from './profile'
import { circuits } from '../world/course'
import { recordedFinish, finishRoad, type FinishPlace, type FinishPlan } from './finishPosition'
import { beforeStart, haltAt, recordHalt } from './replayHalt'

export interface Review {
  playback: Playback
  options: WorldOptions
}

export function review(activity: Activity, profile: Profile, start = 0): Review {
  const { route } = activity.entry
  const { light, camera, scenicCamera, rider, quality } = profile
  return {
    playback: new Playback(activity, profile, start),
    options: { route, light, camera, scenicCamera, rider, quality, showFinish: profile.showFinish },
  }
}

export const rates = [0.5, 1, 2, 4] as const
const tau = 2 * Math.PI
const empty = { seconds: 0, distanceM: 0, speedMps: 0 }

/** Monotone cubic Hermite interpolation in metres. Clamp slopes at abrupt
 * stops to keep the playback between recorded wheel positions. */
function distance(a: typeof empty, b: typeof empty, t: number) {
  const d = b.distanceM - a.distanceM
  if (d <= 0) return a.distanceM
  const dt = b.seconds - a.seconds
  const k = Math.min(dt, (3 * d) / Math.hypot(a.speedMps, b.speedMps))
  const m = 1 - t
  return a.distanceM + d * t * t * (3 - 2 * t) + k * t * m * (m * a.speedMps - t * b.speedMps)
}

/**
 * Read-only reconstruction from the journal's active seconds, independent of
 * Workout, BLE and IndexedDB. No canvas copies or frame history during rides.
 */
export class Playback {
  readonly finishPlan: FinishPlan
  private readonly finish: FinishPlace | null
  private frames: readonly RideFrame[]
  private readonly bottles: readonly number[]
  private turns: Float64Array
  private cadence: Float32Array
  /** Seconds with a foot off its pedal, by index. Everywhere else the rider sits. */
  private halts = new Map<number, Float64Array>()
  private last?: number
  private published = 0
  private revision = 0
  private listeners = new Set<() => void>()
  private cut = 0
  readonly duration: number
  readonly origin: number
  readonly ftp: number
  readonly open: boolean
  readonly source: 'trainer' | 'demo'
  seconds = 0
  playing = true
  rate: (typeof rates)[number] = 1
  orbit?: Orbit

  constructor(activity: Activity, profile: Profile, start = 0) {
    const { entry } = activity
    this.frames = activitySeries(activity)
    this.duration = entry.state.frame.seconds
    this.bottles = validBottleMoves(entry.bottleMovesMs, this.duration) ? entry.bottleMovesMs : []
    this.origin = entry.startM
    this.finishPlan = {
      startM: entry.startM,
      targetMinutes: entry.targetMinutes,
      targetKm: entry.targetKm ?? 0,
    }
    this.finish = recordedFinish(
      this.finishPlan,
      this.frames,
      finishRoad(circuits[entry.route], entry.state.config),
    )
    this.open = entry.status === 'open'
    this.ftp = entry.state.config.ftp
    this.source = entry.source
    if (
      !Number.isFinite(this.duration) ||
      !(this.duration > 0) ||
      this.frames.length !== Math.ceil(this.duration)
    )
      throw Error(
        t('Keine vollständigen Fahrdaten für den Rückblick.', 'No complete ride data for the replay.'),
      )
    this.turns = new Float64Array(this.frames.length + 1)
    this.cadence = new Float32Array(this.frames.length)
    let prev = empty
    const halt = beforeStart()
    for (let i = 0; i < this.frames.length; i++) {
      const row = this.frames[i]
      if (
        row.seconds !== Math.min(i + 1, this.duration) ||
        !Number.isFinite(row.distanceM) ||
        row.distanceM < (this.frames[i - 1]?.distanceM ?? 0) ||
        !Number.isFinite(row.speedMps) ||
        row.speedMps < 0
      )
        throw Error(
          t('Keine vollständigen Fahrdaten für den Rückblick.', 'No complete ride data for the replay.'),
        )
      const a = prev
      const dt = row.seconds - a.seconds
      // Power is averaged over the sample, but speed is instantaneous at the end.
      // A short push on a climb can end at rest while the flywheel is still turning.
      const movingMps = row.speedMps || (row.distanceM - a.distanceM) / dt
      this.cadence[i] =
        movingMps > 0
          ? pedalSpeed(
              { powerW: row.powerW, cadenceRpm: row.cadenceRpm, speedKmh: row.trainerSpeedKmh },
              movingMps,
              profile,
            )
          : (row.cadenceRpm ?? 0)
      const stop = recordHalt(halt, {
        dt,
        powerW: row.powerW,
        cadenceRpm: this.cadence[i],
        gradePercent: row.gradePercent,
        speedMps: Math.min(a.speedMps, row.speedMps),
        metresAt: (t) => distance(a, row, t),
        drinkAt: (t) => bottleAt(this.bottles, a.seconds + t * dt),
      })
      if (stop) this.halts.set(i, stop)
      else halt.turns += (dt * this.cadence[i]) / 60
      this.turns[i + 1] = halt.turns
      prev = row
    }
    this.seek(start)
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.revision
  private publish() {
    this.revision++
    for (const fn of this.listeners) fn()
  }
  get travelledM() {
    return this.frames[this.frames.length - 1].distanceM
  }

  /** First crossing on the same monotone cubic that drives the rear wheel.
   * Arrival, not departure, is the useful frame if the bike stopped there. */
  timeAt(along: number) {
    if (!Number.isFinite(along) || along < 0 || along > this.travelledM) return undefined
    if (along === 0) return 0
    let low = 0,
      high = this.frames.length - 1
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (this.frames[mid].distanceM < along) low = mid + 1
      else high = mid
    }
    const a = low ? this.frames[low - 1] : empty
    const b = this.frames[low]
    if (b.distanceM === along) return b.seconds
    let before = 0,
      after = 1
    for (let n = 0; n < 36; n++) {
      const t = (before + after) / 2
      if (distance(a, b, t) < along) before = t
      else after = t
    }
    return a.seconds + after * (b.seconds - a.seconds)
  }

  seek(seconds: number) {
    if (!Number.isFinite(seconds)) return
    this.seconds = clamp(seconds, 0, this.duration)
    this.last = undefined
    this.cut++
    if (this.seconds >= this.duration) this.playing = false
    this.publish()
  }
  toggle() {
    if (this.seconds >= this.duration) this.seek(0)
    this.playing = !this.playing
    this.last = undefined
    this.publish()
  }
  nextRate() {
    this.rate = rates[(rates.indexOf(this.rate) + 1) % rates.length]
    this.publish()
  }
  get hasBottle() {
    return this.bottles.length !== 0
  }
  nextBottle() {
    if (!this.hasBottle) return
    const start = this.bottles.find((ms) => ms > this.seconds * 1000 + 701) ?? this.bottles[0]
    this.orbit = { yaw: 1.94, lift: 0.21, zoom: 1.22 }
    this.rate = 1
    this.playing = true
    this.seek(start / 1000 - 0.7)
  }
  framePhoto(yaw: number, lift: number, zoom = 1) {
    const view = this.orbit ?? initialOrbit
    this.orbit = {
      yaw: (view.yaw + yaw) % tau,
      lift: clamp(view.lift + lift, -0.25, 1.22),
      zoom: clamp(view.zoom * zoom, 0.76, 2.75),
    }
    this.playing = false
    this.last = undefined
    this.cut++
    this.publish()
  }
  resetView() {
    this.orbit = undefined
    this.cut++
    this.publish()
  }
  suspend() {
    this.last = undefined
  }
  /** Called by the 3D view, so waiting for assets never consumes ride time. */
  tick(now: number) {
    if (!this.playing) return
    const dt = this.last === undefined ? 0 : clamp(now - this.last, 0, 250)
    this.last = now
    this.seconds = Math.min(this.duration, this.seconds + (dt * this.rate) / 1000)
    if (this.seconds >= this.duration) this.playing = false
    if (!this.playing || now - this.published >= 80) {
      this.published = now
      this.publish()
    }
  }
  /** Foot and crank at an instant, a fraction `t` into row `i`. The constructor has checked
   * where each row ends, so this reads none of them. */
  private crank(seconds: number) {
    const i = clamp(Math.ceil(seconds) - 1, 0, this.frames.length - 1)
    const t = clamp((seconds - i) / (Math.min(i + 1, this.duration) - i), 0, 1)
    const halt = this.halts.get(i)
    const pose = halt
      ? haltAt(halt, t)
      : { grounded: 0, turns: this.turns[i] + (this.turns[i + 1] - this.turns[i]) * t, behind: 0 }
    return { i, t, ...pose }
  }
  /** Radians per 60 Hz frame on screen. Taken from the way the crank really came in the
   * slowest frame, as its speed can change within one, most of all in a fast replay. */
  private crankStep(turns: number) {
    if (!this.playing) return 0
    const before = this.crank(Math.max(0, this.seconds - this.rate * SLOWEST_FRAME_S))
    return ((turns - before.turns) * tau * FRAME_S) / SLOWEST_FRAME_S
  }
  point() {
    const seconds = this.seconds
    const { i, t, grounded, turns, behind } = this.crank(seconds)
    const b = this.frames[i]
    const a = i ? this.frames[i - 1] : empty
    const along = distance(a, b, t)
    const speedMps = a.speedMps + (b.speedMps - a.speedMps) * t
    const cadenceRpm = this.cadence[i]
    // Named first, so the two additions also fit a Motion that does not list them yet.
    const playback: NonNullable<Motion['playback']> & { grounded?: number; behind?: number } = {
      seconds,
      along,
      phase: (turns % 1) * tau,
      cut: this.cut,
      orbit: this.orbit,
      grounded,
      behind,
      crankStep: this.crankStep(turns),
    }
    const motion: Motion = {
      distanceM: this.origin + along,
      speedMps,
      cadenceRpm,
      effort: (b.powerW / this.ftp) * 0.67,
      moving: true,
      worldSeconds: seconds,
      rideSeconds: seconds,
      finish: this.finish && seconds >= this.finish.since ? this.finish : null,
      drinkPhase: bottleAt(this.bottles, seconds),
      playback,
    }
    return { motion, along, powerW: b.powerW, heartRateBpm: b.heartRateBpm }
  }
}
