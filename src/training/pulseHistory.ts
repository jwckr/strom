import type { RideFrame } from '../ride'
import type { Activity, Entry, Journal } from '../storage/journal'
import { FIRST_TARGET_LIMIT_W } from '../sensors'
import { pacingBounds } from '../workout'
import { validPulseTarget, type PulseTarget } from './pulse'

/** Reads at most this many recordings, and stops once enough of them were useful. */
const maxLoads = 8
const maxRides = 3

/** Long enough to leave out common intervals. The pulse trails the power, so the start only settles. */
const sectionSeconds = 10 * 60
const settleSeconds = 2 * 60
const blockSeconds = 60
/** Share of each block that must stay near its median. The rest may be outliers. */
const steadyShare = 0.9
const tolerance = (watts: number) => Math.max(8, watts * 0.15)

/** Readings this close to the zone decide. Others count only if there is nothing better. */
const nearBpm = 10
/** A step up is cautious, a step down generous. Technical values, not a claim about the rider. */
const wattsPerMissingBpm = 1
const wattsPerExcessBpm = 2
/** Room above the forecast for a good day. Without it a limit would confirm itself for ever. */
const headroomW = 10
const cooldownShare = 0.5
/** After a longer break the old level is no longer a promise. */
const maxAgeMs = 90 * 86_400_000

/** Rounding down would lose a step after every ride, because a trainer rarely exceeds its target. */
const nearest = (watts: number) => Math.round(watts / 5) * 5

/** What the rider's own rides say about a pulse zone. A prefill for a plan, never a permission. */
export type PulseForecast = {
  /** Expected watts of the main part. It begins there as well. */
  watts: number
  limitW: number
  cooldownW: number
  /** Number of rides behind it, and the start of the newest one in Unix ms. */
  rides: number
  latest: number
  /** The pulse stayed well below the zone so far. The watts will probably still be too low. */
  rough: boolean
}

/** Stored next to a plan. Anything unexpected is dropped, the plan works without it. */
export function validForecast(f?: PulseForecast): PulseForecast | undefined {
  if (!f || typeof f !== 'object') return
  const { watts, limitW, cooldownW, rides, latest, rough } = f
  const inRange = [watts, limitW, cooldownW].every(
    (w) => Number.isInteger(w) && w >= pacingBounds.minPulseWatts && w <= FIRST_TARGET_LIMIT_W,
  )
  if (!inRange || watts > limitW || !Number.isInteger(rides) || rides < 1 || !Number.isFinite(latest))
    return
  return { watts, limitW, cooldownW, rides, latest, rough: rough === true }
}

/** With an even count the lower of the two middle values, so always an observed one. */
const lowerMedian = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[(values.length - 1) >> 1]

/** Written so that missing or damaged metadata fails too. */
const usable = ({ status, source, state, sensorSummary, startedAt }: Entry, now: number) =>
  status === 'saved' &&
  source === 'trainer' &&
  now - startedAt <= maxAgeMs &&
  state?.frame?.seconds >= sectionSeconds &&
  (sensorSummary?.heartRateSeconds ?? Infinity) >= sectionSeconds

const measured = ({ powerW, heartRateBpm }: RideFrame) =>
  Number.isFinite(powerW) && powerW >= 0 && !!heartRateBpm && heartRateBpm > 0 && heartRateBpm <= 255

/** Uninterrupted seconds with power and pulse at one steady level, without the settling time. */
function steadySections({ entry, samples }: Activity) {
  const sections: RideFrame[][] = []
  let section: RideFrame[] = []
  let block: RideFrame[] = []
  let level = 0
  const close = () => {
    if (section.length >= sectionSeconds) sections.push(section.slice(settleSeconds))
    section = []
  }

  // Samples count active seconds only, so a break is visible nowhere else.
  const breaks = new Set(entry.pauses.map(({ at }) => Math.floor(at) + 1))
  let previous = 0
  for (const sample of samples) {
    const follows = Math.abs(sample.seconds - previous - 1) < 1e-6
    previous = sample.seconds
    if (!follows || !measured(sample) || breaks.has(Math.round(sample.seconds))) {
      close()
      block = []
      continue
    }
    block.push(sample)
    if (block.length < blockSeconds) continue

    const watts = lowerMedian(block.map((s) => s.powerW))
    const near = block.filter((s) => Math.abs(s.powerW - watts) <= tolerance(watts)).length
    const steady = near >= steadyShare * blockSeconds
    // Compare with the first block, so a slow ramp cannot pass as one level.
    if (!steady || Math.abs(watts - level) > tolerance(level)) close()
    if (steady) {
      if (!section.length) level = watts
      section.push(...block)
    }
    block = []
  }
  close()
  return sections
}

type Level = { bpm: number; watts: number }

/** The settled pulse of a section, and the watts this would mean for the middle of the zone. */
function levelOf(section: readonly RideFrame[], { min, max }: PulseTarget): Level {
  const pulse = section.map((s) => s.heartRateBpm!)
  // While the pulse is still rising, its later part is the more honest one.
  const bpm = Math.max(lowerMedian(pulse), lowerMedian(pulse.slice(-Math.floor(pulse.length / 4))))
  const watts = section.map((s) => s.powerW)
  const ridden = Math.min(lowerMedian(watts), watts.reduce((sum, w) => sum + w, 0) / watts.length)
  const missing = (min + max) / 2 - bpm
  return { bpm, watts: ridden + missing * (missing > 0 ? wattsPerMissingBpm : wattsPerExcessBpm) }
}

/**
 * The watts a pulse zone will probably take, only from the rider's own recent trainer rides. Rides
 * just below or above the zone count too, moved towards its middle. Otherwise a limit that was too low
 * once would never be questioned. Without any of them, the ride closest below the zone gives a rough
 * value. Readings far above the zone are never used.
 *
 * `undefined` without enough steady readings. Rides are read one at a time and damaged ones are
 * skipped. Rejects with the reason of the signal once aborted. A read that is already in progress
 * finishes first.
 */
export async function pulseHistory(
  journal: Pick<Journal, 'list' | 'load'>,
  target: PulseTarget,
  signal?: AbortSignal,
  now = Date.now(),
): Promise<PulseForecast | undefined> {
  signal?.throwIfAborted()
  const zone = validPulseTarget(target)
  if (!zone) return
  // The journal lists the newest ride first.
  const recent = (await journal.list()).filter((entry) => usable(entry, now)).slice(0, maxLoads)
  signal?.throwIfAborted()

  const near: number[] = []
  let latest = 0
  let below: (Level & { at: number }) | undefined
  for (const { id } of recent) {
    let levels: Level[] = []
    let at = 0
    try {
      const activity = await journal.load(id)
      if (usable(activity.entry, now)) {
        at = activity.entry.startedAt
        levels = steadySections(activity).map((section) => levelOf(section, zone))
      }
    } catch {
      // One damaged ride must not hide the others.
    }
    signal?.throwIfAborted()
    for (const level of levels)
      if (level.bpm < zone.min - nearBpm && level.bpm > (below?.bpm ?? 0)) below = { ...level, at }
    const close = levels.filter(({ bpm }) => bpm >= zone.min - nearBpm && bpm <= zone.max + nearBpm)
    if (!close.length) continue
    near.push(lowerMedian(close.map((level) => level.watts)))
    latest = Math.max(latest, at)
    if (near.length === maxRides) break
  }
  const rough = !near.length
  if (rough && !below) return

  const most = FIRST_TARGET_LIMIT_W - headroomW
  const watts = Math.min(most, nearest(rough ? below!.watts : lowerMedian(near)))
  if (watts < pacingBounds.minPulseWatts) return
  return {
    watts,
    limitW: watts + headroomW,
    cooldownW: Math.max(pacingBounds.minPulseWatts, nearest(watts * cooldownShare)),
    rides: rough ? 1 : near.length,
    latest: rough ? below!.at : latest,
    rough,
  }
}
