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
function part(goal: Goal, seconds: number, meanWatts: number): SectionSummary {
  return {
    phase: goal.kind === 'pulse' ? 'main' : 'warmup',
    begunBy: 'plan',
    goal,
    from: 0,
    to: seconds,
    seconds,
    mixedSeconds: 0,
    power: { measuredSeconds: seconds, meanWatts },
  }
}
const warmup = part({ kind: 'power', watts: 100 }, 300, 80)

describe('expected and ridden watts', () => {
  it('compares the main part only, weighted by its time', () => {
    const sections = [warmup, part(pulse(130, 145), 600, 110), part(pulse(130, 145), 300, 125)]
    const result = forecastResult({ forecastW: 115 }, sections)!
    expect(result.expectedW).toBe(115)
    expect(result.riddenW).toBeCloseTo(115)
  })
  it('leaves out a goal that was changed on the road', () => {
    const sections = [part(pulse(130, 145), 600, 110), part(pulse(150, 165), 600, 180)]
    expect(forecastResult({ forecastW: 115 }, sections)).toEqual({ expectedW: 115, riddenW: 110 })
  })
  it('says nothing without a forecast, a pulse goal or enough time', () => {
    const main = part(pulse(130, 145), 600, 110)
    expect(forecastResult({}, [main])).toBeUndefined()
    expect(forecastResult({ forecastW: 115 }, [warmup])).toBeUndefined()
    expect(forecastResult({ forecastW: 115 }, [part(pulse(130, 145), 299, 110)])).toBeUndefined()
  })
})
