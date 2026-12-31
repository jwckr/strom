import { t } from '../i18n'
import { FIRST_TARGET_LIMIT_W, type PowerRange } from '../sensors'
import type { PulseTarget } from '../training/pulse'
import type { PulseBand } from '../training/pulseBands'
import {
  hasOwnWatts,
  quickPulse,
  type PlanChoice,
  type PlannedTraining,
} from '../training/plannedTraining'
import type { PulseForecast } from '../training/pulseHistory'
import { firstProgramPower, guidedPacing, pacingBounds, type Plan, type Pacing } from '../workout'
import { draftPlan, readPlan, within, type Field, type PlanDraft } from './trainingEditor'

type Bands = Partial<Record<PulseBand, PulseTarget>>
export type SetupField = Field | 'limit'
export type PlanSetup = PlanChoice & {
  draft: PlanDraft
  limit: string
  pacing?: Pacing
  // Suggestions may update an untouched selection. They never change a typed or previously accepted value.
  keepWatts: boolean
  separateWarmup: boolean
  fixedLimit: boolean
  forecast?: PulseForecast
}

function initialWatts(kind: 'pulse' | 'power', forecast?: PulseForecast) {
  const pulse = kind === 'pulse'
  const start = forecast?.watts ?? quickPulse.start
  return {
    power: '100',
    start: String(start),
    warmupW: pulse ? String(start) : '60',
    cooldownW: String(forecast?.cooldownW ?? Math.min(quickPulse.cooldown, start)),
  }
}

function suggestedLimit(draft: PlanDraft) {
  const max = Math.max(
    +draft.warmup > 0 ? +draft.warmupW : 0,
    draft.kind === 'pulse' ? +draft.start : +draft.power,
    +draft.cooldown > 0 ? +draft.cooldownW : 0,
  )
  if (!Number.isFinite(max)) return ''
  return String(
    Math.min(FIRST_TARGET_LIMIT_W, Math.max(draft.kind === 'pulse' ? quickPulse.limit : 0, max + 20)),
  )
}

export function createSetup(
  kind: 'pulse' | 'power',
  bands: Bands,
  previous?: Plan,
  limit?: number,
  choice?: PlanChoice,
  forecast?: PulseForecast,
): PlanSetup {
  const plan = previous?.main.goal.kind === kind ? previous : undefined
  const goal = plan?.main.goal
  const manual = plan
    ? (choice?.manual ?? {
        start: true as const,
        warmupW: true as const,
        cooldownW: true as const,
        limit: true as const,
      })
    : {}
  const draft: PlanDraft = plan
    ? draftPlan(plan)
    : {
        ...draftPlan(undefined, bands[2]),
        ...initialWatts(kind),
        kind,
        warmup: '5',
        main: '20',
        cooldown: '5',
      }
  return {
    draft,
    manual,
    band:
      kind !== 'pulse' ? undefined : goal?.kind === 'pulse' ? choice?.band : bands[2] ? 2 : undefined,
    pacing: goal?.kind === 'pulse' ? goal.pacing : undefined,
    limit: plan && (limit != null || choice?.manual.limit) ? String(limit ?? '') : suggestedLimit(draft),
    keepWatts: !!plan,
    separateWarmup: !!plan && (!!choice?.manual.warmupW || draft.warmupW !== draft.start),
    fixedLimit: !!plan,
    forecast: plan && forecast,
  }
}

/** The form of the latest training: same goal, same times. Its watts are only kept if they were typed. */
export function repeatSetup(kind: 'pulse' | 'power', bands: Bands, last?: PlannedTraining): PlanSetup {
  if (last?.plan.main.goal.kind !== kind) return createSetup(kind, bands)
  const setup = createSetup(kind, bands, last.plan, last.limit, last.choice)
  return kind === 'pulse' && !hasOwnWatts(last.choice) ? freshWatts(setup) : setup
}

/** Generated watts throughout, from the rides if they say anything. */
function freshWatts(setup: PlanSetup, forecast?: PulseForecast): PlanSetup {
  const draft = { ...setup.draft, ...initialWatts('pulse', forecast) }
  return {
    ...setup,
    draft,
    manual: {},
    limit: forecast ? String(forecast.limitW) : suggestedLimit(draft),
    keepWatts: false,
    separateWarmup: false,
    fixedLimit: false,
    forecast,
  }
}

/** Accepting defaults pins them to that range only. A typed value follows the rider. */
function changeRange(setup: PlanSetup, draft: PlanDraft, band?: PulseBand): PlanSetup {
  const { manual } = setup
  if (!manual.start) draft.start = String(quickPulse.start)
  if (!manual.warmupW) draft.warmupW = draft.start
  if (!manual.cooldownW) draft.cooldownW = String(Math.min(quickPulse.cooldown, +draft.start))
  return {
    ...setup,
    band,
    draft,
    pacing: undefined,
    forecast: undefined,
    limit: manual.limit ? setup.limit : suggestedLimit(draft),
    keepWatts: !!(manual.start || manual.warmupW || manual.cooldownW || manual.limit),
    separateWarmup: !!manual.warmupW,
    fixedLimit: !!manual.limit,
  }
}

export function selectBand(setup: PlanSetup, band: PulseBand, target: PulseTarget): PlanSetup {
  if (setup.band === band) return setup
  return changeRange(setup, { ...setup.draft, min: String(target.min), max: String(target.max) }, band)
}

export function applyHistory(setup: PlanSetup, history: PulseForecast): PlanSetup {
  return setup.keepWatts || setup.draft.kind !== 'pulse' ? setup : freshWatts(setup, history)
}

/** The rider asks for the suggestion, so it replaces typed and accepted watts as well. */
export const takeSuggestion = freshWatts

export function editSetup(setup: PlanSetup, key: SetupField, value: string): PlanSetup {
  if (key === 'limit')
    return {
      ...setup,
      manual: { ...setup.manual, limit: true },
      limit: value,
      keepWatts: true,
      fixedLimit: true,
      forecast: undefined,
    }
  const draft = { ...setup.draft, [key]: value }
  if (key === 'min' || key === 'max') return changeRange(setup, draft)
  const watts = key === 'start' || key === 'warmupW' || key === 'cooldownW' || key === 'power'
  if (key === 'start' && !setup.separateWarmup) draft.warmupW = value
  if (key === 'power' && !setup.keepWatts && within(value, 1, FIRST_TARGET_LIMIT_W)) {
    draft.warmupW = String(Math.min(60, +value))
    draft.cooldownW = String(Math.min(40, +value))
  }
  return {
    ...setup,
    draft,
    manual: watts && key !== 'power' ? { ...setup.manual, [key]: true } : setup.manual,
    limit: !setup.fixedLimit && watts ? suggestedLimit(draft) : setup.limit,
    forecast: watts ? undefined : setup.forecast,
    // Each digit of a fixed goal updates the defaults until the rider explicitly edits an easy phase.
    keepWatts: setup.keepWatts || (watts && key !== 'power'),
    separateWarmup: setup.separateWarmup || key === 'warmupW',
  }
}

export function chooseDuration(setup: PlanSetup, total: number) {
  const main = total - Number(setup.draft.warmup) - Number(setup.draft.cooldown)
  return main > 0 && Number.isInteger(main) ? editSetup(setup, 'main', String(main)) : setup
}

export function parseSetup(setup: PlanSetup) {
  const { draft, limit } = setup
  const value = readPlan(draft, setup.pacing ?? guidedPacing)
  if (!value.ok) return value
  const min = draft.kind === 'pulse' ? pacingBounds.minPulseWatts : 1
  if (!value.plan || !within(limit, min, FIRST_TARGET_LIMIT_W))
    return {
      ok: false as const,
      field: 'limit' as const,
      message: t('Wattgrenze', 'Power limit') + ' · ' + min + '–' + FIRST_TARGET_LIMIT_W + ' W',
    }
  return { ok: true as const, plan: value.plan, limit: +limit }
}

/** An explicit personal first zone wins. Never label the fallback as Zone 1. */
export function easyPulseLimit(bands: Bands, plan: Plan) {
  const goal = plan.main.goal
  const first = bands[1]?.max
  if (goal.kind !== 'pulse') return first
  if (first != null) return Math.min(first, goal.max)
  const second = bands[2]?.min
  return Math.min(goal.min, second ?? goal.min) - 1
}

/** Round the planned levels just as the first target of a fixed section. These
 * values explain the plan, while the actual control still responds to live data. */
export function outlineForTrainer(plan: Plan, limit: number, range: PowerRange) {
  const draft = draftPlan(plan)
  for (const field of ['warmupW', 'start', 'power', 'cooldownW'] as const) {
    if (!draft[field]) continue
    const level = firstPower(
      { main: { goal: { kind: 'power', watts: Number(draft[field]) } } },
      limit,
      range,
    )
    if (level != null) draft[field] = String(level)
  }
  return draft
}

export function firstPower(plan: Plan, limit: number, range: PowerRange) {
  return firstProgramPower(plan, {
    acceptedMaxWatts: limit,
    device: {
      minWatts: range.minW,
      maxWatts: range.maxW,
      stepWatts: range.stepW,
    },
  })
}
