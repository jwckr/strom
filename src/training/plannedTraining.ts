import { FIRST_TARGET_LIMIT_W, type PowerRange } from '../sensors'
import { minimumLimit, pacingBounds, planProblems, signalBounds, type Plan } from '../workout'
import { copyPhase } from '../workout/plan'
import type { Profile } from './profile'
import { personalBands, pulseBandOrder, type PulseBand } from './pulseBands'

export const quickPulse = { start: 75, limit: 110, cooldown: 40 } as const
const fields = ['start', 'warmupW', 'cooldownW', 'limit'] as const
/** A named zone follows the profile until departure. Numerically identical custom bounds do not. */
export type PlanChoice = {
  band?: PulseBand
  manual: Partial<Record<(typeof fields)[number], true>>
}
export type PlannedTraining = { plan: Plan; limit?: number; choice: PlanChoice }
const key = 'strom.next-workout.1'
export const validLimit = (limit: number, plan?: Plan) =>
  Number.isInteger(limit) &&
  limit >= (plan?.main.goal.kind === 'pulse' ? pacingBounds.minPulseWatts : 1) &&
  limit <= FIRST_TARGET_LIMIT_W

export const approvalMinimum = ({ minW, stepW }: PowerRange, pulse: boolean) =>
  Math.max(1, minimumLimit({ minWatts: minW, stepWatts: stepW }, pulse))

export function proposal(plan: Plan, limit?: number, choice?: PlanChoice): PlannedTraining {
  // Keep the accepted, numeric plan only. The editor also holds strings and interim suggestions.
  const manual: PlanChoice['manual'] = {}
  for (const field of fields) if (choice?.manual[field] === true) manual[field] = true
  const band = plan.main.goal.kind === 'pulse' ? choice?.band : undefined
  return {
    plan: {
      main: copyPhase(plan.main),
      ...(plan.warmup && { warmup: copyPhase(plan.warmup) }),
      ...(plan.cooldown && { cooldown: copyPhase(plan.cooldown) }),
    },
    limit,
    choice: { band, manual },
  }
}

/** A change of profile must not preserve a high historical estimate from a different range. */
export function followZone(current: PlannedTraining, profile: Profile): PlannedTraining {
  const {
    plan,
    choice: { band, manual },
    limit,
  } = current
  const goal = plan.main.goal
  if (!band || goal.kind !== 'pulse') return current
  const next = personalBands(profile)[band]
  if (next && next.min === goal.min && next.max === goal.max) return current
  if (!next || next.min < signalBounds.minControlBpm || next.max - next.min <= goal.pacing.hysteresisBpm)
    return { ...current, choice: { manual } }
  const fresh = proposal(plan, limit, current.choice)
  const startWatts = manual.start ? goal.startWatts : Math.min(goal.startWatts, quickPulse.start)
  fresh.plan.main.goal = { ...goal, ...next, startWatts }
  if (!manual.warmupW && fresh.plan.warmup?.goal.kind === 'power')
    fresh.plan.warmup.goal.watts = Math.min(fresh.plan.warmup.goal.watts, startWatts)
  if (!manual.limit && !manual.start && limit !== undefined)
    fresh.limit = Math.min(limit, quickPulse.limit)
  return fresh
}

/** Session storage is just a shortcut for the same tab, not a ride or an authorization. */
export function rememberProposal(p?: PlannedTraining) {
  if (typeof window === 'undefined') return
  try {
    if (p) window.sessionStorage.setItem(key, JSON.stringify(p))
    else window.sessionStorage.removeItem(key)
  } catch {
    // Do not recover a stale, possibly higher limit after a failed write.
    try {
      window.sessionStorage.removeItem(key)
    } catch {
      /* Storage is disabled. */
    }
  }
}

export function readProposal(): PlannedTraining | undefined {
  if (typeof window === 'undefined') return
  try {
    const raw = window.sessionStorage.getItem(key)
    if (!raw || raw.length > 4096) return
    const { plan, choice, limit } = JSON.parse(raw) as PlannedTraining
    if (!plan?.main || !choice?.manual || typeof choice.manual !== 'object' || planProblems(plan).length)
      return
    if (choice.band !== undefined && !pulseBandOrder.includes(choice.band)) return
    if (limit !== undefined && !validLimit(limit)) return
    for (const phase of [plan.warmup, plan.main, plan.cooldown]) {
      if (phase === undefined) continue
      if (
        !phase ||
        (phase.seconds !== undefined && (!Number.isInteger(phase.seconds) || phase.seconds > 720 * 60))
      )
        return
      const { goal } = phase
      if (goal.kind === 'power' && !validLimit(goal.watts)) return
      if (
        goal.kind === 'pulse' &&
        (goal.min < signalBounds.minControlBpm || !validLimit(goal.startWatts))
      )
        return
    }
    // Older versions accepted pulse caps below the editor's minimum. Require
    // a new choice instead of replacing that ceiling with a higher default.
    if (limit !== undefined && !validLimit(limit, plan))
      return proposal(plan, undefined, { ...choice, manual: { ...choice.manual, limit: true } })
    return proposal(plan, limit, choice)
  } catch {
    return
  }
}
