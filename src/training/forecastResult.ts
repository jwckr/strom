import type { Entry } from '../storage/journal'
import { startsPlan } from '../workout'
import type { SectionSummary } from './workoutSummary'

/** Shorter main parts consist mostly of the pulse catching up. */
const comparableSeconds = 5 * 60

export type ForecastResult = { expectedW: number; riddenW: number; bpm?: number }

/** As planned, without the time actually ridden. */
const planned = (section: SectionSummary) => ({ ...section, seconds: section.plannedSeconds })

/** Expected and ridden watts of the main part, with its pulse. Only sections of the first plan with the
 * goal the forecast was made for count, so nothing the rider changed on the road is held against it. */
export function forecastResult(
  { forecastW }: Pick<Entry, 'forecastW'>,
  sections: readonly SectionSummary[],
): ForecastResult | undefined {
  if (forecastW === undefined) return
  const next = sections.findIndex(
    (section, i) =>
      section.phase === 'free' || (i > 0 && startsPlan(planned(sections[i - 1]), planned(section))),
  )
  const main = sections.slice(0, next < 0 ? undefined : next).filter(({ phase }) => phase === 'main')
  const goal = main[0]?.goal
  if (goal?.kind !== 'pulse') return
  let seconds = 0
  let joules = 0
  let pulseSeconds = 0
  let beats = 0
  for (const { goal: other, power, heartRate } of main) {
    if (other.kind !== 'pulse' || other.min !== goal.min || other.max !== goal.max) continue
    if (power) {
      seconds += power.measuredSeconds
      joules += power.meanWatts * power.measuredSeconds
    }
    if (heartRate) {
      pulseSeconds += heartRate.measuredSeconds
      beats += heartRate.meanBpm * heartRate.measuredSeconds
    }
  }
  if (seconds < comparableSeconds) return
  return {
    expectedW: forecastW,
    riddenW: joules / seconds,
    ...(pulseSeconds && { bpm: beats / pulseSeconds }),
  }
}
