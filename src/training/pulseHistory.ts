import type { RideFrame } from '../ride'
import type { Activity, Entry, Journal } from '../storage/journal'
import { FIRST_TARGET_LIMIT_W } from '../sensors'
import { pacingBounds } from '../workout'
import { validPulseTarget, type PulseTarget } from './pulse'

/** Reads at most this many recordings, and stops once enough of them were useful. Short or uneven
 * rides in between must not hide the useful ones. */
const maxLoads = 25
const maxRides = 3

/** Long enough to leave out common intervals. The pulse trails the power, so the start only settles. */
const sectionSeconds = 10 * 60
const settleSeconds = 2 * 60
/** Later the pulse drifts upwards at the same watts, which would make a long ride look too hard. */
const judgedSeconds = 20 * 60
const blockSeconds = 60
/** Share of each block that must stay near its median. The rest may be outliers. */
const steadyShare = 0.9
const tolerance = (watts: number) => Math.max(8, watts * 0.15)

/** Readings this close to the zone still count if there are none inside it. */
const nearBpm = 10
/** A step up is cautious, a step down generous. Technical values, not a claim about the rider. */
const wattsPerMissingBpm = 1
const wattsPerExcessBpm = 2
/** Far below the zone the strap may simply be wrong, so one ride never moves the watts further. */
const maxRoughStepW = 25
/** Room above the forecast for a good day. Without it a limit would confirm itself for ever. */
const headroom = (watts: number, rough: boolean) => (rough ? 10 : Math.max(10, watts * 0.15))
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

type Level = { bpm: number; ridden: number }

/** The settled pulse of a steady section and its watts, whatever zone they belong to. */
function levelOf(section: readonly RideFrame[]): Level {
  const judged = section.slice(0, judgedSeconds)
  const pulse = judged.map((s) => s.heartRateBpm!)
  // While the pulse is still rising, its later part is the more honest one.
  const bpm = Math.max(lowerMedian(pulse), lowerMedian(pulse.slice(-Math.floor(pulse.length / 4))))
  const watts = judged.map((s) => s.powerW)
  const mean = watts.reduce((sum, w) => sum + w, 0) / watts.length
  return { bpm, ridden: Math.min(lowerMedian(watts), mean) }
}

/** What a level would mean for the middle of the zone. */
function wattsFor({ bpm, ridden }: Level, { min, max }: PulseTarget) {
  const missing = (min + max) / 2 - bpm
  return ridden + missing * (missing > 0 ? wattsPerMissingBpm : wattsPerExcessBpm)
}

type Rides = Pick<Journal, 'list' | 'load'>
/** A saved ride only changes along with its revision, and the home screen asks again and again. */
const known = new WeakMap<Rides, Map<string, { revision: number; levels: Level[] }>>()

async function levelsOf(journal: Rides, { id, revision }: Entry, now: number) {
  const rides = known.get(journal) ?? new Map<string, { revision: number; levels: Level[] }>()
  known.set(journal, rides)
  const before = rides.get(id)
  if (before && before.revision === revision) return before.levels
  try {
    const activity = await journal.load(id)
    if (!usable(activity.entry, now)) return []
    // Coasting says nothing about the watts a pulse takes.
    const levels = steadySections(activity)
      .map(levelOf)
      .filter(({ ridden }) => ridden > 0)
    rides.set(id, { revision, levels })
    return levels
  } catch {
    // One damaged ride must not hide the others.
    return []
  }
}

/**
 * The watts a pulse zone will probably take, only from the rider's own recent trainer rides. Rides
 * inside the zone decide. Newer ones just below it can only raise the result, otherwise a limit that
 * was too low once would never be questioned. Without any ride inside, those close to the zone count,
 * and then the one closest below it as a rough value. Rides far above the zone never give one.
 *
 * `undefined` without enough steady readings. Rides are read one at a time and damaged ones are
 * skipped. Rejects with the reason of the signal once aborted. A read that is already in progress
 * finishes first.
 */
export async function pulseHistory(
  journal: Rides,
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

  type Found = { watts: number; at: number }
  const inside: Found[] = []
  const near: Found[] = []
  /** Just below the zone and newer than every ride inside it. */
  const newer: Found[] = []
  let below: (Level & { at: number }) | undefined
  let tooHard = Infinity
  for (const entry of recent) {
    const levels = await levelsOf(journal, entry, now)
    signal?.throwIfAborted()
    const at = entry.startedAt
    const add = (rides: Found[], fits: (bpm: number) => boolean) => {
      const fitting = levels.filter(({ bpm }) => fits(bpm)).map((level) => wattsFor(level, zone))
      if (fitting.length && rides.length < maxRides) rides.push({ watts: lowerMedian(fitting), at })
    }
    add(inside, (bpm) => bpm >= zone.min && bpm <= zone.max)
    if (!inside.length) {
      add(near, (bpm) => bpm >= zone.min - nearBpm && bpm <= zone.max + nearBpm)
      add(newer, (bpm) => bpm >= zone.min - nearBpm && bpm < zone.min)
    }
    for (const level of levels) {
      if (level.bpm > zone.max + nearBpm) tooHard = Math.min(tooHard, level.ridden)
      if (level.bpm < zone.min - nearBpm && level.bpm > (below?.bpm ?? 0)) below = { ...level, at }
    }
    if (inside.length === maxRides) break
  }

  const typical = (rides: Found[]) => lowerMedian(rides.map(({ watts }) => watts))
  let used = inside.length ? inside : near
  if (inside.length && newer.length && typical(newer) > typical(inside)) used = newer
  const rough = !used.length
  if (rough) {
    if (!below) return
    const { ridden, at } = below
    used = [{ watts: Math.min(wattsFor(below, zone), ridden + maxRoughStepW, tooHard), at }]
  }

  const least = pacingBounds.minPulseWatts
  const watts = Math.min(FIRST_TARGET_LIMIT_W - 10, Math.max(least, nearest(typical(used))))
  return {
    watts,
    limitW: Math.min(FIRST_TARGET_LIMIT_W, nearest(watts + headroom(watts, rough))),
    cooldownW: Math.max(least, nearest(watts * cooldownShare)),
    rides: used.length,
    latest: Math.max(...used.map(({ at }) => at)),
    rough,
  }
}
