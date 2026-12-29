import type { Profile } from './profile'
import { validPulseTarget, type PulseTarget } from './pulse'

export type PulseBand = 1 | 2 | 3 | 4 | 5
/** Zone 2 is not part of the stored bands. It always comes from `Profile.pulseTarget`. */
export type OuterBand = Exclude<PulseBand, 2>
export type PulseBands = Partial<Record<OuterBand, PulseTarget>>
type Bands = Partial<Record<PulseBand, PulseTarget>>

export const pulseBandOrder = [1, 2, 3, 4, 5] as const satisfies readonly PulseBand[]
export const outerBands = [1, 3, 4, 5] as const satisfies readonly OuterBand[]

/** Both limits belong to a zone, so a shared value already is an overlap. */
function clashes(a: PulseBand, b: PulseBand, bands: Bands) {
  const lower = bands[a < b ? a : b],
    upper = bands[a < b ? b : a]
  return a !== b && !!lower && !!upper && lower.max >= upper.min
}

/** The first two zones that overlap or stand in the wrong order. */
export function bandClash(bands: Bands): [lower: PulseBand, upper: PulseBand] | undefined {
  for (const lower of pulseBandOrder)
    for (const upper of pulseBandOrder)
      if (lower < upper && clashes(lower, upper, bands)) return [lower, upper]
}

/** Checks the outer zones when they are read and saved. If two of them contradict each other, neither
 * is trusted. A clash with zone 2 is left to `personalBands`: windows save their changes separately,
 * and a zone 2 from another window must not delete what the rider entered here. */
export function validPulseBands(input: unknown): PulseBands | undefined {
  if (!input || typeof input !== 'object') return
  const read: PulseBands = {}
  for (const band of outerBands) {
    const range = validPulseTarget((input as PulseBands)[band])
    if (range) read[band] = range
  }
  const kept = outerBands.filter((band) => read[band] && !outerBands.some((b) => clashes(band, b, read)))
  if (kept.length) return Object.fromEntries(kept.map((band) => [band, read[band]]))
}

/** Only zones the rider entered, never a guess for the missing ones. Zone 2 wins over the others. */
export function personalBands(
  profile: Pick<Profile, 'pulseTarget' | 'pulseBands'>,
): Partial<Record<PulseBand, PulseTarget>> {
  const bands: Bands = { ...validPulseBands(profile.pulseBands) }
  const zone2 = validPulseTarget(profile.pulseTarget)
  if (!zone2) return bands
  bands[2] = zone2
  for (const band of outerBands) if (clashes(band, 2, bands)) delete bands[band]
  return bands
}

/** The zone of a measured pulse. Between two zones there is none. */
export function bandAt(bands: Bands, bpm: number): PulseBand | undefined {
  return pulseBandOrder.find((band) => {
    const range = bands[band]
    return range && bpm >= range.min && bpm <= range.max
  })
}

/** Plain arithmetic for the zones that are still empty: each as wide as the rider's own zone 2, one
 * after the other. It is no physiological estimate, so it only fills the form after a confirmation.
 * Zones the rider entered stay and limit their neighbours. */
export function suggestBands(bands: Bands): PulseBands {
  const zone2 = bands[2]
  const offer: PulseBands = {}
  if (!zone2) return offer
  const width = zone2.max - zone2.min + 1
  const add = (band: OuterBand, min: number, max: number) => {
    const range = validPulseTarget({ min, max })
    if (range) offer[band] = range
    return !!range
  }
  if (!bands[1]) add(1, zone2.min - width, zone2.min - 1)
  let top = zone2.max
  for (const band of [3, 4, 5] as const) {
    const own = bands[band]
    if (own) {
      top = own.max
      continue
    }
    const next = pulseBandOrder.find((b) => b > band && bands[b])
    const max = Math.min(top + width, next ? bands[next]!.min - 1 : Infinity)
    if (add(band, top + 1, max)) top = max
  }
  return offer
}
