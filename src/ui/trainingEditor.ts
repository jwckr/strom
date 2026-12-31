import { t } from '../i18n'
import { FIRST_TARGET_LIMIT_W } from '../sensors'
import {
  pacingBounds,
  signalBounds,
  slowPacing,
  type EasyPhase,
  type Goal,
  type Pacing,
  type PhaseName,
  type Plan,
} from '../workout'

export type PlanDraft = {
  kind: Goal['kind']
  min: string
  max: string
  start: string
  power: string
  warmup: string
  warmupW: string
  main: string
  cooldown: string
  cooldownW: string
}
export type Field = Exclude<keyof PlanDraft, 'kind'>
type Problem = { ok: false; field: Field; message: string }
const problem = (field: Field, message: string): Problem => ({ ok: false, field, message })
const field = (n?: number) => (n == null ? '' : String(n))
const minutes = (s?: number) => (s == null ? '' : String(s / 60))
const watts = (goal?: Goal) => (goal?.kind === 'power' ? field(goal.watts) : '')

export function draftPlan(plan?: Plan, personal?: { min: number; max: number }): PlanDraft {
  const goal = plan?.main.goal
  const limits = goal?.kind === 'pulse' ? goal : personal
  return {
    kind: goal?.kind ?? 'free',
    min: field(limits?.min),
    max: field(limits?.max),
    power: watts(goal),
    start: goal?.kind === 'pulse' ? field(goal.startWatts) : '',
    warmup: minutes(plan?.warmup?.seconds),
    warmupW: watts(plan?.warmup?.goal),
    main: minutes(plan?.main.seconds),
    cooldown: minutes(plan?.cooldown?.seconds),
    cooldownW: watts(plan?.cooldown?.goal),
  }
}

export const phaseLabel = {
  warmup: 'Warm-up',
  main: t('Hauptteil', 'Main part'),
  cooldown: 'Cooldown',
  free: t('Freie Fahrt', 'Free ride'),
} satisfies Record<PhaseName, string>
export const goalLabel = (goal: Goal) =>
  goal.kind === 'free'
    ? t('Frei', 'Free')
    : goal.kind === 'power'
      ? goal.watts + ' W'
      : goal.min + '–' + goal.max + ' bpm'
/** `undefined` with an open main part. */
export const plannedSeconds = ({ warmup, main, cooldown }: Plan) =>
  main.seconds && (warmup?.seconds ?? 0) + main.seconds + (cooldown?.seconds ?? 0)
// A single fixed value can be the displayed ceiling. Pulse control needs a separate personal choice.
export const proposalLimit = (goal: Goal) =>
  goal.kind === 'power' && goal.watts <= FIRST_TARGET_LIMIT_W ? String(goal.watts) : ''
export const within = (raw: string, min: number, max: number) =>
  /^\d+$/.test(raw) && +raw >= min && +raw <= max

export function availableChange(
  d: PlanDraft,
  phase: PhaseName,
  pacing: Pacing = slowPacing,
): { ok: true; goal: Goal } | Problem {
  if (d.kind === 'free') return { ok: true, goal: { kind: 'free' } }
  if (d.kind === 'power') {
    if (!within(d.power, 1, FIRST_TARGET_LIMIT_W))
      return problem(
        'power',
        t('Wähle ein Wattziel von 1 bis ', 'Choose a power target from 1 to ') +
          FIRST_TARGET_LIMIT_W +
          ' W.',
      )
    return { ok: true, goal: { kind: 'power', watts: +d.power } }
  }
  if (phase !== 'main')
    return problem(
      'min',
      t('Ein Pulsziel gehört in den Hauptteil.', 'A heart rate goal belongs in the main part.'),
    )
  const { minControlBpm, maxHeartRateBpm } = signalBounds
  const gap = Math.floor(pacing.hysteresisBpm) + 1
  if (!within(d.min, minControlBpm, maxHeartRateBpm - gap))
    return problem(
      'min',
      t('Wähle die Untergrenze von ', 'Choose a lower limit from ') +
        minControlBpm +
        t(' bis ', ' to ') +
        (maxHeartRateBpm - gap) +
        ' bpm.',
    )
  if (!within(d.max, +d.min + gap, maxHeartRateBpm))
    return problem(
      'max',
      t('Die Obergrenze muss mindestens ', 'The upper limit must be at least ') +
        gap +
        t(' bpm höher sein und darf ', ' bpm higher and must not exceed ') +
        maxHeartRateBpm +
        t(' bpm nicht überschreiten.', ' bpm.'),
    )
  if (!within(d.start, pacingBounds.minPulseWatts, FIRST_TARGET_LIMIT_W))
    return problem(
      'start',
      t('Wähle zum Einstieg ', 'To begin, choose ') +
        pacingBounds.minPulseWatts +
        t(' bis ', ' to ') +
        FIRST_TARGET_LIMIT_W +
        ' W.',
    )
  return {
    ok: true,
    goal: { kind: 'pulse', min: +d.min, max: +d.max, startWatts: +d.start, pacing: { ...pacing } },
  }
}

export function readPlan(
  d: PlanDraft,
  pacing: Pacing = slowPacing,
): { ok: true; plan?: Plan } | Problem {
  if (d.kind === 'free') return { ok: true, plan: undefined }
  const parsed = availableChange(d, 'main', pacing)
  if (!parsed.ok) return parsed
  const plan: Plan = { main: { goal: parsed.goal } }
  for (const phase of ['warmup', 'main', 'cooldown'] as const) {
    if (!d[phase] || d[phase] === '0') continue
    if (!within(d[phase], 1, 720))
      return problem(
        phase,
        t(
          'Wähle für den Abschnitt 1 bis 720 ganze Minuten oder lass das Feld leer.',
          'Choose 1 to 720 whole minutes for the section or leave the field empty.',
        ),
      )
    const seconds = Number(d[phase]) * 60
    if (phase === 'main') {
      plan.main.seconds = seconds
      continue
    }
    const key = phase === 'warmup' ? 'warmupW' : 'cooldownW'
    const raw = d[key]
    if (raw && !within(raw, 1, FIRST_TARGET_LIMIT_W))
      return problem(
        key,
        t('Wähle 1 bis ', 'Choose 1 to ') +
          FIRST_TARGET_LIMIT_W +
          t(
            ' W oder lass das Feld für freies Fahren leer.',
            ' W or leave the field empty to ride freely.',
          ),
      )
    const step: EasyPhase = {
      seconds,
      goal: raw ? { kind: 'power', watts: Number(raw) } : { kind: 'free' },
    }
    plan[phase] = step
  }
  return { ok: true, plan }
}
