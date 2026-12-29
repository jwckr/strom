import { t } from '../i18n'
import type { Activity } from '../storage/journal'
import { activitySeries } from '../training/analysis'
import { storedPulseZone, type PulseTarget } from '../training/pulse'
import { rideTargets, type TargetTime } from '../training/sectionTargets'
import { summarizeWorkout, type SectionSummary } from '../training/workoutSummary'
import { axisTop } from '../trends/plot'
import {
  restoreWorkout,
  startsPlan,
  storeWorkout,
  type Goal,
  type PhaseName,
  type Section,
  type StoredWorkout,
} from '../workout'
import { elapsed, fixed, num, pulseTime } from './format'
import { along, lean, type Band, type Size } from './lanes'

/** Why a ride has no sections to show. */
export type Unusable = 'none' | 'demo' | 'version' | 'mismatch' | 'damaged' | 'empty'
export type Detail = { label: string; text: string }
export type Row = SectionSummary & {
  /** What the rider changed compared with the section before. Only for adjustments. */
  adjusted?: string
  /** One known power target applied to the whole section, so its mean may be compared with the goal. */
  compared: boolean
  /** Single watts may have moved the goal. Then only the one at the end is known. */
  goalAtEnd?: true
  /** Missing measurements. Always visible. */
  gaps: string[]
  /** What a reader rarely needs. Shown on request. */
  details: Detail[]
  /** All of it lies in seconds shared with a neighbour, so nothing was measured for it alone. */
  tooShort: boolean
}
export type Group = {
  /** Unique within the page, also if a phase occurs in several plans. */
  id: string
  phase: PhaseName
  /** Counts from 1. Free riding belongs to the plan before it, or to 0 before the first ridden plan. */
  plan: number
  seconds: number
  adjustments: number
  rows: Row[]
}
/** The ride's own pulse target until the workout began. No watts were ever stored for it. */
export type Earlier = TargetTime & { target: PulseTarget }
export type Report = {
  groups: Group[]
  /** Time in all sections. */
  seconds: number
  count: number
  /** Plans begun during the ride, even in its last instant. One left again unridden does not count. */
  plans: number
  /** Time in range as in `rideTargets`, so `earlier` is included. Absent without a pulse goal. */
  pulse?: TargetTime
  earlier?: Earlier
  /** The target from before the workout is damaged. As everywhere else, no time in range counts then. */
  pulseUnreadable?: true
  mixedSeconds: number
  /** Upper end of the common power scale. Absent if there is nothing to compare. */
  scaleWatts?: number
  /** Riding time before the workout began. */
  before: number
  /** The workout was stored up to here. Later boundaries follow from the plan. */
  plannedFrom?: number
  /** Phases of the last plan that were still to come when the ride ended. */
  ahead: PhaseName[]
}

/** Shorter times are rounding or too small to matter to a reader. */
const noticeable = 0.05
export const phaseNames: Record<PhaseName, string> = {
  warmup: 'Warm-up',
  main: t('Hauptteil', 'Main part'),
  cooldown: 'Cooldown',
  free: t('Freies Fahren', 'Free riding'),
}
export function goalValue(goal: Goal) {
  if (goal.kind === 'power') return num(goal.watts) + ' W'
  return goal.kind === 'pulse' ? goal.min + '–' + goal.max + ' bpm' : undefined
}

/** Boundaries are sums of fractional clock readings. 599.9999 s must not become 09:59. */
const exact = (seconds: number) => Math.round(seconds * 1000) / 1000
export const timeAt = (seconds: number, full = false) => elapsed(exact(seconds), full)
export const lasting = (seconds: number) => pulseTime(exact(seconds))
export const tenths = (seconds: number) => fixed(seconds) + ' s'

export function adjustment(before: Section, { goal, seconds, from }: Section) {
  const old = before.goal
  const found: string[] = []
  if (goalValue(old) !== goalValue(goal))
    found.push(t('vorher ', 'previously ') + (goalValue(old) ?? t('ohne Vorgabe', 'no target')))
  if (old.kind === 'pulse' && goal.kind === 'pulse') {
    if (num(old.startWatts) !== num(goal.startWatts))
      found.push(t('Startwert vorher ', 'Starting value before ') + num(old.startWatts) + ' W')
    if (JSON.stringify(old.pacing) !== JSON.stringify(goal.pacing))
      found.push(t('Regelung geändert', 'Control changed'))
  }
  // `seconds` counts from each section's own start, so only the planned ends are comparable.
  if (before.seconds === undefined) {
    if (seconds !== undefined) found.push(t('Ende festgelegt', 'End set'))
  } else if (seconds === undefined) found.push(t('Ende offen', 'Open end'))
  else {
    const later = from + seconds - before.from - before.seconds
    if (Math.abs(later) >= 1)
      found.push(
        (later > 0 ? t('verlängert um ', 'extended by ') : t('verkürzt um ', 'shortened by ')) +
          lasting(Math.abs(later)),
      )
  }
  return found.join(', ')
}

/** The controller accepts no coarser grid. A request may lie this far below its goal, but not further. */
const coarsestStepWatts = 10
/** Share of a section that may pass before the click or in a short stop. A wish hidden within one step
 * of the grid then shifts the mean target by less than the rounding. */
const briefShare = 0.05

/**
 * Whether the record shows one power target for the whole section. `goal` alone does not: `adjust`
 * replaces it in place, and on a coarse grid not even a request tells of it. That takes a main part
 * and a control that is on. There only requests for exactly this goal count, whatever was wished for
 * in between. Elsewhere the goal is certain, but a ramp may lead to it.
 */
function heldGoal(section: SectionSummary, { requests, clock }: StoredWorkout) {
  const { phase, goal, from, to, seconds } = section
  // Neither beyond the stored part nor before the oldest request that is left is anything known.
  if (goal.kind !== 'power' || to - clock >= 1) return false
  if (requests.length && requests[0].seq > 1 && requests[0].activeSeconds > from) return false
  const before = requests.filter(({ activeSeconds }) => activeSeconds <= from).at(-1)?.watts ?? null
  const asked = requests.filter(({ activeSeconds }) => activeSeconds > from && activeSeconds < to)
  const levels = [{ watts: before, activeSeconds: from }, ...asked]
  const targets = levels.flatMap(({ watts }) => watts ?? [])
  // Never switched on, so nothing could move the goal.
  if (!targets.length) return true
  const correctable = phase === 'main'
  const target = correctable ? goal.watts : targets[targets.length - 1]
  if (target > goal.watts || target <= goal.watts - coarsestStepWatts) return false
  // A cooldown never asks for more than the phase before it. That bound is not the grid.
  const bound = requests.filter(
    (request) =>
      request.watts !== null &&
      (request.activeSeconds < from || (request.activeSeconds === from && request.phase !== phase)),
  )
  if (phase === 'cooldown' && target < goal.watts && target === bound.at(-1)?.watts) return false
  // After a stop the trainer is led back in small steps, and so into every later phase of that ride.
  // Like a release this may only be brief. Any other request counts as a change, unless it moves the
  // mean target by less than the rounding.
  let climbing = before !== target
  let moved = 0
  for (const [i, { watts, activeSeconds }] of asked.entries()) {
    if (watts === null) climbing = true
    else if (watts === target) climbing = false
    else if (!climbing || watts > target)
      moved += Math.abs(watts - target) * ((asked[i + 1]?.activeSeconds ?? to) - activeSeconds)
  }
  if (moved >= seconds / 2) return false
  // The request of the phase before stays until the next tick, or until the pedals turn.
  const other = levels.reduce((sum, { watts, activeSeconds }, i) => {
    const holds = watts === target || (watts === null && !correctable)
    return holds ? sum : sum + (levels[i + 1]?.activeSeconds ?? to) - activeSeconds
  }, 0)
  return other <= seconds * briefShare
}

/** Distance of the mean from a power goal. Uses the rounded values, so it fits what stands beside it. */
export function offTarget({ goal, power }: Pick<SectionSummary, 'goal' | 'power'>) {
  if (goal.kind !== 'power' || !power) return undefined
  const off = Math.round(power.meanWatts) - Math.round(goal.watts)
  return off
    ? Math.abs(off) +
        ' W ' +
        (off > 0 ? t('über', 'above') : t('unter', 'below')) +
        t(' Soll', ' target')
    : t('im Soll', 'on target')
}

/** Both readings are shown in whole seconds. A shorter gap can show identical times. */
export const gap = (name: string, seconds: number, measuredSeconds: number) =>
  exact(seconds - measuredSeconds) >= 1
    ? [name + t(' nur ', ' only ') + lasting(measuredSeconds) + t(' gemessen', ' measured')]
    : []

function gapsOf({ seconds, mixedSeconds, power, heartRate }: SectionSummary) {
  const alone = seconds - mixedSeconds
  return [
    ...(power ? gap(t('Leistung', 'Power'), alone, power.measuredSeconds) : []),
    ...(heartRate ? gap(t('Puls', 'Heart rate'), alone, heartRate.measuredSeconds) : []),
  ]
}

function detailsOf(
  section: SectionSummary,
  adjusted: string | undefined,
  next: Section | undefined,
  open: boolean,
) {
  const { goal, plannedSeconds, seconds, mixedSeconds } = section
  const details: Detail[] = []
  if (plannedSeconds !== undefined && plannedSeconds - seconds >= noticeable) {
    const why = next
      ? next.phase === section.phase && next.begunBy === 'change'
        ? t('dann angepasst', 'then adjusted')
        : t('von Hand beendet', 'ended by hand')
      : open
        ? t('Fahrt noch offen', 'Ride still open')
        : t('Fahrt vorher beendet', 'Ride ended before')
    details.push({ label: t('Geplant', 'Planned'), text: lasting(plannedSeconds) + ', ' + why })
  }
  if (adjusted) details.push({ label: t('Angepasst', 'Adjusted'), text: adjusted })
  if (goal.kind === 'pulse')
    details.push({ label: t('Startwert', 'Starting value'), text: num(goal.startWatts) + ' W' })
  if (mixedSeconds >= noticeable)
    details.push({
      label: t('Am Wechsel', 'At the change'),
      text: tenths(mixedSeconds) + t(' nicht zugeordnet', ' not assigned'),
    })
  return details
}

/** Everything the page shows about the stored workout of a ride, or why there is nothing. */
export function workoutReport(activity: Activity): Report | Unusable {
  const { entry } = activity
  if (entry.workout === undefined) return 'none'
  if (entry.source !== 'trainer') return 'demo'
  // The ride may have caught up with the clock since, but nobody rode by this plan.
  if (entry.workoutRejected) return 'mismatch'
  const elapsedSeconds = entry.state.frame.seconds
  // The stored clock can lag behind the ride. Restoring moves the phases on before they are measured.
  const restored = restoreWorkout(entry.workout, elapsedSeconds)
  if (!restored.ok) {
    if (restored.problem === 'version') return 'version'
    return restored.problem === 'riding-time' ? 'mismatch' : 'damaged'
  }
  const workout = storeWorkout(restored.state)
  const samples = activitySeries(activity)
  const targets = rideTargets(activity, samples)
  const summary =
    targets.kind === 'sections' ? targets.sections : summarizeWorkout(workout, samples, elapsedSeconds)
  if (!summary) return 'mismatch'
  if (!summary.length) return 'empty'

  const groups: Group[] = []
  const ids = new Map<PhaseName, number>()
  const { sections } = workout
  // As it was saved. Restoring adds a release that nobody recorded.
  const stored = entry.workout
  const { clock } = stored
  const another = (i: number) => i > 0 && startsPlan(sections[i - 1], sections[i])
  // Free riding comes first only if the plan before it was left at once.
  let plan = sections[0].phase === 'free' ? 0 : 1
  let seconds = 0
  let mixedSeconds = 0
  let peak = 0
  summary.forEach((section, i) => {
    // Only a last section without any duration is missing in the summary, so the positions agree.
    const { goal, phase, power, heartRate } = section
    const begins = another(i)
    if (begins) plan++
    const adjusted =
      section.begunBy === 'change' && sections[i - 1]?.phase === phase && !begins
        ? adjustment(sections[i - 1], sections[i])
        : undefined
    const compared = heldGoal(section, stored)
    // What began after the stored part only follows the plan.
    const correctable = phase === 'main' && goal.kind === 'power' && section.from < clock
    const row: Row = {
      ...section,
      compared,
      ...(correctable && !compared && { goalAtEnd: true as const }),
      ...(adjusted !== undefined && { adjusted }),
      gaps: gapsOf(section),
      details: detailsOf(section, adjusted, sections[i + 1], entry.status === 'open'),
      tooShort: !power && !heartRate && section.seconds - section.mixedSeconds < noticeable,
    }
    let group = groups.at(-1)
    if (begins || group?.phase !== phase) {
      const nth = (ids.get(phase) ?? 0) + 1
      ids.set(phase, nth)
      const id = 'workout-' + phase + (nth > 1 ? '-' + nth : '')
      groups.push((group = { id, phase, plan, seconds: 0, adjustments: 0, rows: [] }))
    }
    group.rows.push(row)
    group.seconds += section.seconds
    if (row.adjusted !== undefined) group.adjustments++
    seconds += section.seconds
    mixedSeconds += section.mixedSeconds
    peak = Math.max(peak, power?.meanWatts ?? 0, compared && goal.kind === 'power' ? goal.watts : 0)
  })

  const last = sections[sections.length - 1]
  // Begun in the last instant, unless it only continues the phase before it.
  const unridden = summary.length < sections.length
  const lastStartsPlan = unridden && another(sections.length - 1)
  const continued = !lastStartsPlan && last.phase === groups.at(-1)?.phase
  const upcoming: PhaseName[] = [
    ...(unridden && !continued && last.phase !== 'free' ? [last.phase] : []),
    ...(workout.main ? (['main'] as const) : []),
    ...(workout.cooldown ? (['cooldown'] as const) : []),
  ]
  const before = sections[0].from
  let pulse: Report['pulse']
  let earlier: Earlier | undefined
  if (targets.kind === 'sections' && targets.spans.length) {
    pulse = targets.time ?? { measuredSeconds: 0, insideSeconds: 0 }
    // Sections begin with the workout. A span before it can only be the target of the ride.
    const zone = targets.spans[0].from < before ? storedPulseZone(entry) : undefined
    if (zone) {
      const { target, measuredSeconds, inZoneSeconds } = zone
      earlier = { target, measuredSeconds, insideSeconds: inZoneSeconds }
    }
  }
  return {
    groups,
    seconds,
    count: summary.length,
    plans: plan + (lastStartsPlan ? 1 : 0),
    ...(pulse && { pulse }),
    ...(earlier && { earlier }),
    ...(targets.kind === 'invalid' && { pulseUnreadable: true as const }),
    mixedSeconds,
    ...(peak > 0 && summary.some(({ power }) => power) && { scaleWatts: axisTop(peak) }),
    before,
    ...(elapsedSeconds - clock >= 1 && { plannedFrom: clock }),
    ahead: upcoming,
  }
}

/** Where free riding lies. */
export const besidePlan = (plan: number) =>
  plan ? t('nach Training ', 'after training ') + plan : t('vor Training 1', 'before training 1')

export type Jump = { id: string; name: string; seconds: number; after?: string }
/** Targets of the overview: the phases of a single plan, or whole plans and the free riding after them. */
export function jumps({ groups, plans, earlier, before }: Report): Jump[] {
  const list: Jump[] = earlier
    ? [{ id: 'workout-earlier', name: t('Vor dem Workout', 'Before the workout'), seconds: before }]
    : []
  let training = 0
  for (const { id, phase, plan, seconds } of groups) {
    if (plans <= 1) list.push({ id, name: phaseNames[phase], seconds })
    else if (phase === 'free') list.push({ id, name: phaseNames.free, seconds, after: besidePlan(plan) })
    else if (training === plan) list[list.length - 1].seconds += seconds
    else list.push({ id, name: t('Training ', 'Training ') + (training = plan), seconds })
  }
  return list
}

/** Beside the head there must be room for three readable columns. Otherwise all of it scrolls as one. */
export function workoutSize(size: Size): Size {
  const { width, height } = size
  if (size.narrow || (width >= 1040 && height >= 480)) return size
  return { ...size, narrow: true, u: Math.max(0.6, Math.min(1.1, width / 540, height / 900)) }
}

/** Upper end of the lanes, in design pixels. workout-report.css places the text on both sides. */
const crest = 530
/** The lanes separate the ride from its sections. On phones they run along the lower edge. */
export function workoutLanes({ width, height, u, narrow }: Size): Band[] {
  return [0, 1, 2].map((lane) => {
    if (narrow) {
      const y = height - (24 - lane * 9) * u
      return along(
        [
          [-60, y],
          [width + 60, y],
        ],
        6 * u,
      )
    }
    const x = (y: number) => (crest + lane * 20) * u - y * lean
    return along(
      [
        [x(height + 40), height + 40],
        [x(-40), -40],
      ],
      13 * u,
    )
  })
}
