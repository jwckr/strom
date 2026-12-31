import { FIRST_TARGET_LIMIT_W, type PowerRange } from '../sensors'
import {
  minimumLimit,
  pacingBounds,
  planProblems,
  signalBounds,
  type EasyPhase,
  type Plan,
} from '../workout'
import { copyPhase } from '../workout/plan'
import type { Profile } from './profile'
import { personalBands, pulseBandOrder, type PulseBand } from './pulseBands'
import { validForecast, type PulseForecast } from './pulseHistory'

export const quickPulse = { start: 75, limit: 110, cooldown: 40 } as const
const fields = ['start', 'warmupW', 'cooldownW', 'limit'] as const
/** A named zone follows the profile until departure. Numerically identical custom bounds do not. */
export type PlanChoice = {
  band?: PulseBand
  manual: Partial<Record<(typeof fields)[number], true>>
}
export type PlannedTraining = {
  plan: Plan
  limit?: number
  choice: PlanChoice
  /** What the own rides said about this goal when its watts were filled in. */
  forecast?: PulseForecast
  /** Taken over from an earlier ride, not yet looked at for this one. Its watts may follow newer rides. */
  repeat?: true
}
const key = 'strom.next-workout.1'
const lastKey = 'strom.last-training.1'
export const validLimit = (limit: number, plan?: Plan) =>
  Number.isInteger(limit) &&
  limit >= (plan?.main.goal.kind === 'pulse' ? pacingBounds.minPulseWatts : 1) &&
  limit <= FIRST_TARGET_LIMIT_W

export const approvalMinimum = ({ minW, stepW }: PowerRange, pulse: boolean) =>
  Math.max(1, minimumLimit({ minWatts: minW, stepWatts: stepW }, pulse))

export function proposal(
  plan: Plan,
  limit?: number,
  choice?: PlanChoice,
  forecast?: PulseForecast,
): PlannedTraining {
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
    ...(forecast && plan.main.goal.kind === 'pulse' && { forecast }),
  }
}

export const hasOwnWatts = ({ manual }: PlanChoice) => fields.some((field) => manual[field])

/** Expected watts of the main part. A lower limit of the rider wins. */
export const expectedWatts = (forecast: PulseForecast, limit = Infinity) =>
  Math.min(forecast.watts, limit)

/** Watts of a pulse plan around the fields the rider typed. Without a forecast an earlier one has
 * expired. Then the cautious defaults remain, but never more than before. */
export function suggestedWatts(
  manual: PlanChoice['manual'],
  own: { limit?: number; warmupW?: number; cooldownW?: number },
  forecast?: PulseForecast,
  expired?: PulseForecast,
) {
  // A limit that is still being typed holds nothing back yet.
  const most = manual.limit && (own.limit ?? 0) >= pacingBounds.minPulseWatts ? own.limit! : Infinity
  const start = Math.min(most, forecast?.watts ?? Math.min(quickPulse.start, expired?.watts ?? Infinity))
  const cooldown = Math.min(
    start,
    forecast?.cooldownW ?? Math.min(quickPulse.cooldown, expired?.cooldownW ?? Infinity),
  )
  const warmupW = (manual.warmupW && own.warmupW) || start
  const cooldownW = (manual.cooldownW && own.cooldownW) || cooldown
  const limit = forecast?.limitW ?? Math.min(quickPulse.limit, expired?.limitW ?? Infinity)
  return {
    start,
    warmupW,
    cooldownW,
    // A generated limit never holds back an easy phase the rider typed.
    limit: manual.limit
      ? own.limit
      : Math.min(FIRST_TARGET_LIMIT_W, Math.max(limit, warmupW, cooldownW)),
  }
}

/** New watts for a training that is ridden again. What the rider typed stays, and a typed starting
 * value makes the whole plan the rider's own. */
export function repeatTraining(current: PlannedTraining, forecast?: PulseForecast): PlannedTraining {
  const { plan, choice, limit } = current
  const goal = plan.main.goal
  if (goal.kind !== 'pulse' || choice.manual.start) return current
  if (forecast && JSON.stringify(forecast) === JSON.stringify(current.forecast)) return current
  if (!forecast && !current.forecast) return current
  const next = proposal(plan, limit, choice, forecast)
  next.repeat = true
  const { warmup, cooldown } = next.plan
  const watts = (phase?: EasyPhase) => (phase?.goal.kind === 'power' ? phase.goal.watts : undefined)
  const own = { limit, warmupW: watts(warmup), cooldownW: watts(cooldown) }
  const fill = suggestedWatts(choice.manual, own, forecast, current.forecast)
  next.limit = fill.limit
  next.plan.main.goal = { ...goal, startWatts: fill.start }
  if (warmup?.goal.kind === 'power') warmup.goal.watts = fill.warmupW
  if (cooldown?.goal.kind === 'power') cooldown.goal.watts = fill.cooldownW
  return next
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
  const { cooldown } = fresh.plan
  if (!manual.cooldownW && cooldown?.goal.kind === 'power')
    cooldown.goal.watts = Math.min(cooldown.goal.watts, quickPulse.cooldown, startWatts)
  if (!manual.limit && !manual.start && limit !== undefined)
    fresh.limit = Math.min(limit, quickPulse.limit)
  // The accepted watts belonged to other limits, so the rides may suggest new ones.
  fresh.repeat = true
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
    return parseTraining(window.sessionStorage.getItem(key))
  } catch {
    return
  }
}

type LastTraining = { training: PlannedTraining; next: boolean }
/** The training of the latest ride, across sessions. It never contains a permission. `next` is false
 * once the rider removed it. Then it only fills the form. */
export function readLastTraining(): LastTraining | undefined {
  if (typeof window === 'undefined') return
  try {
    const raw = window.localStorage.getItem(lastKey)
    const training = parseTraining(raw)
    if (training)
      return { training: { ...training, repeat: true }, next: JSON.parse(raw!).next === true }
  } catch {
    return
  }
}

export function rememberLastTraining(training: PlannedTraining, next = true) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(lastKey, JSON.stringify({ ...training, next }))
  } catch {
    // An outdated training must not come back in place of this one.
    try {
      window.localStorage.removeItem(lastKey)
    } catch {
      /* Storage is disabled. */
    }
  }
}

function parseTraining(raw: string | null): PlannedTraining | undefined {
  try {
    if (!raw || raw.length > 4096) return
    const { plan, choice, limit, forecast, repeat } = JSON.parse(raw) as PlannedTraining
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
    const read = proposal(plan, limit, choice, validForecast(forecast))
    if (repeat === true) read.repeat = true
    return read
  } catch {
    return
  }
}
