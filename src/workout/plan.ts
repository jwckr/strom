/** What the rider asked for. Every number here is chosen by the rider, none has a default. */

/** No request to the trainer at all. */
export type FreeGoal = { kind: 'free' }
export type PowerGoal = { kind: 'power'; watts: number }
/** Hold the pulse between personal, inclusive bounds by moving the requested watts slowly. */
export type PulseGoal = {
  kind: 'pulse'
  min: number
  max: number
  /** First request of the phase, at least `pacingBounds.minPulseWatts`. Never an estimate. */
  startWatts: number
  pacing: Pacing
}
export type Goal = FreeGoal | PowerGoal | PulseGoal

export type Pacing = {
  stepUpWatts: number
  /** Uninterrupted time below the zone, since the last change, before one step up. */
  upSeconds: number
  stepDownWatts: number
  /** Time above the zone, since the last change, before one step down. */
  downSeconds: number
  /** A finished correction restarts only this far outside `min`, and ends this far inside `max`. */
  hysteresisBpm: number
}

/** `seconds` is active riding time. Without it only the rider ends the phase. */
export type Phase<G extends Goal = Goal> = { goal: G; seconds?: number }
export type EasyPhase = Phase<FreeGoal | PowerGoal>
export type Plan = { warmup?: EasyPhase; main: Phase; cooldown?: EasyPhase }

/**
 * Slow technical starting values for the controller. They describe how sluggishly requests may
 * move, not how anybody should train. Pass them explicitly, the machine never assumes them.
 */
export const slowPacing: Readonly<Pacing> = Object.freeze({
  stepUpWatts: 5,
  upSeconds: 60,
  stepDownWatts: 5,
  downSeconds: 30,
  hysteresisBpm: 3,
})

/**
 * For newly chosen guided plans. The figures are the fastest pace, used only far from the zone.
 * With exactly this pacing the machine slows down by itself towards the zone, also in a restored
 * plan. Any other pacing is taken literally. Half a beat of hysteresis lies between two readings
 * of a sensor and keeps the preset apart from pacings in whole numbers.
 */
export const guidedPacing: Readonly<Pacing> = Object.freeze({
  stepUpWatts: 10,
  upSeconds: 30,
  stepDownWatts: 10,
  downSeconds: 30,
  hysteresisBpm: 2.5,
})

/** Hard bounds. A plan outside them is refused, not silently corrected. */
export const pacingBounds = Object.freeze({
  maxStepUpWatts: 10,
  minUpSeconds: 30,
  maxStepDownWatts: 25,
  minDownSeconds: 10,
  /** Pulse regulation neither starts nor lowers below this. Close to zero it could not recover. */
  minPulseWatts: 25,
})

export type PlanProblem = { phase: keyof Plan; field: string }

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
const bpm = (n: unknown): n is number => Number.isInteger(n) && positive(n) && n <= 255

function goalProblems(goal: Goal | undefined, pulseAllowed: boolean): string[] {
  if (goal?.kind === 'free') return []
  if (goal?.kind === 'power') return positive(goal.watts) ? [] : ['watts']
  if (goal?.kind !== 'pulse' || !pulseAllowed) return ['goal']
  const bad: string[] = []
  const { min, max, startWatts, pacing } = goal
  if (!bpm(min)) bad.push('min')
  if (!bpm(max) || max <= min) bad.push('max')
  if (!positive(startWatts) || startWatts < pacingBounds.minPulseWatts) bad.push('startWatts')
  if (!pacing) return [...bad, 'pacing']
  const { stepUpWatts, upSeconds, stepDownWatts, downSeconds, hysteresisBpm } = pacing
  if (!positive(stepUpWatts) || stepUpWatts > pacingBounds.maxStepUpWatts) bad.push('stepUpWatts')
  if (!positive(upSeconds) || upSeconds < pacingBounds.minUpSeconds) bad.push('upSeconds')
  if (!positive(stepDownWatts) || stepDownWatts > pacingBounds.maxStepDownWatts)
    bad.push('stepDownWatts')
  // Backing off must never be slower than pushing on.
  if (
    !positive(downSeconds) ||
    downSeconds < pacingBounds.minDownSeconds ||
    stepDownWatts / downSeconds < stepUpWatts / upSeconds
  )
    bad.push('downSeconds')
  if (!positive(hysteresisBpm) || hysteresisBpm >= max - min) bad.push('hysteresisBpm')
  return bad
}

export function phaseProblems(name: keyof Plan, phase: Phase): PlanProblem[] {
  const fields = goalProblems(phase?.goal, name === 'main')
  if (phase?.seconds !== undefined && !positive(phase.seconds)) fields.push('seconds')
  return fields.map((field) => ({ phase: name, field }))
}

/** Empty for a usable plan. Meant for form validation before `createWorkout`. */
export function planProblems(plan: Plan): PlanProblem[] {
  return [
    ...(plan.warmup ? phaseProblems('warmup', plan.warmup) : []),
    ...phaseProblems('main', plan.main),
    ...(plan.cooldown ? phaseProblems('cooldown', plan.cooldown) : []),
  ]
}

/** Only the documented fields, so nothing else a form passes along ends up in every checkpoint. */
export function copyPhase<G extends Goal>({ goal, seconds }: Phase<G>): Phase<G> {
  let copy: Goal = { kind: 'free' }
  if (goal.kind === 'power') copy = { kind: 'power', watts: goal.watts }
  else if (goal.kind === 'pulse') {
    const { min, max, startWatts, pacing } = goal
    const { stepUpWatts, upSeconds, stepDownWatts, downSeconds, hysteresisBpm } = pacing
    copy = {
      kind: 'pulse',
      min,
      max,
      startWatts,
      pacing: { stepUpWatts, upSeconds, stepDownWatts, downSeconds, hysteresisBpm },
    }
  }
  return { goal: copy as G, ...(seconds !== undefined && { seconds }) }
}
