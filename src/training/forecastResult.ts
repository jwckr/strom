import type { Entry } from '../storage/journal'
import type { SectionSummary } from './workoutSummary'

/** Shorter main parts consist mostly of the pulse catching up. */
const comparableSeconds = 5 * 60

export type ForecastResult = { expectedW: number; riddenW: number }

/** Expected and ridden watts of the main part. Only sections with the goal the forecast was made for
 * count, so a goal changed on the road is not held against it. */
export function forecastResult(
  { forecastW }: Pick<Entry, 'forecastW'>,
  sections: readonly SectionSummary[],
): ForecastResult | undefined {
  if (forecastW === undefined) return
  const first = sections.find(({ phase }) => phase === 'main')?.goal
  if (first?.kind !== 'pulse') return
  let seconds = 0
  let joules = 0
  for (const { phase, goal, power } of sections) {
    if (phase !== 'main' || goal.kind !== 'pulse') continue
    if (goal.min !== first.min || goal.max !== first.max) continue
    if (!power) continue
    seconds += power.measuredSeconds
    joules += power.meanWatts * power.measuredSeconds
  }
  if (seconds < comparableSeconds) return
  return {
    expectedW: forecastW,
    riddenW: joules / seconds,
  }
}
