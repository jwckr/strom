import { describe, expect, it } from 'vitest'
import { slowPacing, type Goal } from '../workout'
import { forecastResult } from './forecastResult'
import type { SectionSummary } from './workoutSummary'

const pulse = (min: number, max: number): Goal => ({
  kind: 'pulse',
  min,
  max,
  startWatts: 100,
  pacing: slowPacing,
})
function part(goal: Goal, seconds: number, meanWatts: number, meanBpm?: number): SectionSummary {
  return {
    phase: goal.kind === 'pulse' ? 'main' : 'warmup',
    begunBy: 'plan',
    goal,
    from: 0,
    to: seconds,
    seconds,
    mixedSeconds: 0,
    power: { measuredSeconds: seconds, meanWatts },
    ...(meanBpm && { heartRate: { measuredSeconds: seconds, meanBpm } }),
  }
}
/** One section after the other. Each one that ends by itself lasts as long as planned. */
function inOrder(...sections: SectionSummary[]) {
  let to = 0
  return sections.map((section, i): SectionSummary => {
    const from = to
    to += section.seconds
    const planned = sections[i + 1]?.begunBy === 'plan'
    return { ...section, from, to, ...(planned && { plannedSeconds: section.seconds }) }
  })
}
/** Changed by the rider while the main part went on. */
const changed = (section: SectionSummary): SectionSummary => ({ ...section, begunBy: 'change' })
const warmup = part({ kind: 'power', watts: 100 }, 300, 80)

describe('expected and ridden watts', () => {
  it('compares the main part only, weighted by its time', () => {
    const sections = inOrder(
      warmup,
      part(pulse(130, 145), 600, 110, 134),
      changed(part(pulse(130, 145), 300, 125, 140)),
    )
    const result = forecastResult({ forecastW: 115 }, sections)!
    expect(result.expectedW).toBe(115)
    expect(result.riddenW).toBeCloseTo(115)
    expect(result.bpm).toBeCloseTo(136)
  })
  it('leaves out a goal that was changed on the road', () => {
    const sections = inOrder(part(pulse(130, 145), 600, 110), changed(part(pulse(150, 165), 600, 180)))
    expect(forecastResult({ forecastW: 115 }, sections)).toEqual({ expectedW: 115, riddenW: 110 })
  })
  it('leaves out free riding and another plan of the same ride', () => {
    const main = part(pulse(130, 145), 600, 110)
    const free: SectionSummary = { ...part({ kind: 'free' }, 60, 90), phase: 'free', begunBy: 'rider' }
    const expected = { expectedW: 115, riddenW: 110 }
    const again = part(pulse(130, 145), 600, 150)
    expect(forecastResult({ forecastW: 115 }, inOrder(warmup, main, free, again))).toEqual(expected)
    expect(forecastResult({ forecastW: 115 }, inOrder(warmup, main, again))).toEqual(expected)
  })
  it('says nothing without a forecast, a pulse goal or enough time', () => {
    const main = part(pulse(130, 145), 600, 110)
    expect(forecastResult({}, [main])).toBeUndefined()
    expect(forecastResult({ forecastW: 115 }, [warmup])).toBeUndefined()
    expect(forecastResult({ forecastW: 115 }, [part(pulse(130, 145), 299, 110)])).toBeUndefined()
  })
})
