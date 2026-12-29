import type { RideFrame } from '../ride'
import type { Activity, Entry, Journal } from '../storage/journal'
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

/** How much of a section must lie in the zone, and how much may lie above it. */
const minInside = 0.6
const maxAbove = 0.2

const maxLimitW = 200
const startShare = 0.8
const roundDown = (watts: number) => Math.floor(watts / 5) * 5

/** With an even count the lower of the two middle values, so always an observed one. */
const lowerMedian = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[(values.length - 1) >> 1]

/** Written so that missing or damaged metadata fails too. */
const usable = ({ status, source, state, sensorSummary }: Entry) =>
  status === 'saved' &&
  source === 'trainer' &&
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

/** The power of a section that mostly kept the pulse in the zone. Never above its mean. */
function heldWatts(section: readonly RideFrame[], { min, max }: PulseTarget) {
  const above = section.filter((s) => s.heartRateBpm! > max).length
  const below = section.filter((s) => s.heartRateBpm! < min).length
  const inside = section.length - above - below
  if (inside < minInside * section.length) return []
  const watts = section.map((s) => s.powerW)
  const typical = Math.min(lowerMedian(watts), watts.reduce((sum, w) => sum + w, 0) / watts.length)
  if (above <= maxAbove * section.length) return [typical]

  // A near miss must never offer more than the sustained load. If the readings
  // have settled back into the band, step down from it instead of reverting
  // straight to the generic (potentially higher) limit. Do not extrapolate
  // from a rising trace or one far outside the chosen interval.
  if (inside < 0.7 * section.length || section.some((s) => s.heartRateBpm! > max + 5)) return []
  const last = section.slice(-blockSeconds)
  const settled = last.filter((s) => s.heartRateBpm! >= min && s.heartRateBpm! <= max)
  if (settled.length < 0.75 * last.length) return []
  return [Math.min(typical - 5, 100)]
}

/**
 * A cautious starting value and watt limit for a pulse zone, only from what the rider's own recent
 * trainer rides show for this very zone. Nothing is derived from other zones or personal data. It is
 * a prefill for a form and never replaces the rider's confirmation.
 *
 * `undefined` without enough steady readings. `rides` counts the rides behind the values. Rides are
 * read one at a time and damaged ones are skipped. Rejects with the reason of the signal once
 * aborted. A read that is already in progress finishes first.
 */
export async function pulseHistory(
  journal: Pick<Journal, 'list' | 'load'>,
  target: PulseTarget,
  signal?: AbortSignal,
): Promise<{ startW: number; limitW: number; rides: number } | undefined> {
  signal?.throwIfAborted()
  const zone = validPulseTarget(target)
  if (!zone) return
  // The journal lists the newest ride first.
  const recent = (await journal.list()).filter(usable).slice(0, maxLoads)
  signal?.throwIfAborted()

  const typical: number[] = []
  let lowest = maxLimitW
  for (const { id } of recent) {
    let levels: number[] = []
    try {
      const activity = await journal.load(id)
      if (usable(activity.entry))
        levels = steadySections(activity).flatMap((section) => heldWatts(section, zone))
    } catch {
      // One damaged ride must not hide the others.
    }
    signal?.throwIfAborted()
    if (!levels.length) continue
    typical.push(lowerMedian(levels))
    lowest = Math.min(lowest, ...levels)
    if (typical.length === maxRides) break
  }
  if (!typical.length) return

  const limitW = roundDown(Math.min(maxLimitW, lowerMedian(typical)))
  const startW = roundDown(startShare * lowest)
  if (startW >= pacingBounds.minPulseWatts) return { startW, limitW, rides: typical.length }
}
