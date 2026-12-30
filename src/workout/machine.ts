import { cooldownTarget, easyStart, warmupTarget, type Program } from './program'
import { signalBounds } from './bounds'
import {
  copyPhase,
  guidedPacing,
  pacingBounds,
  phaseProblems,
  planProblems,
  slowPacing,
  type EasyPhase,
  type Goal,
  type Pacing,
  type Phase,
  type Plan,
  type PulseGoal,
} from './plan'
import {
  decodeWorkout,
  recordBounds,
  singlePlan,
  startsPlan,
  type Measured,
  type OffReason,
  type PhaseName,
  type Request,
  type RequestReason,
  type Section,
  type StoredProblem,
  type StoredWorkout,
} from './record'

/** Safety timings of the controller itself, in seconds. */
export const timing = Object.freeze({
  /** Longest interval between two ticks that still counts as observed. Matches the app's power lifetime. */
  gapSeconds: 4.5,
  /** Tolerated drift between monotonic time and active riding time per tick. */
  driftSeconds: 1,
  /** Age of the last tick up to which its readings may justify switching on. */
  commandSeconds: 1,
  /** Age of a pulse reading up to which it may justify more watts. Older ones still hold and lower. */
  pulseFreshSeconds: 3,
  /** Zero watts under a request. The pedals may stand still while the flywheel turns. */
  standstillSeconds: 10,
  /** Less than half of the request, zero included. */
  stallSeconds: 20,
  /** Maximum gap since the last usable sample, including the time it stayed on screen.
   * The live drive checks the sensor timestamp even when the workout clock is stopped. */
  pulseLossSeconds: 15,
  /** A request without any answer from the trainer. */
  answerSeconds: 10,
  /** The same for the first target after switching on, which can wait for a pairing dialog. */
  activationSeconds: 45,
})

/** A beat right on the deadline cannot renew the previous approval. Round the
 * elapsed interval once to microseconds to remove fractional-ms subtraction noise. */
export function pulseExpired(atMs: number, sampleMs: number) {
  return Math.round((atMs - sampleMs) * 1000) >= timing.pulseLossSeconds * 1_000_000
}

/** Coarser trainers cannot follow small pulse steps. */
const maxDeviceStepWatts = 10
/** A virtual shift uses the existing ERG target, never a second resistance mode. */
const shiftWatts = 5
/** Minimum interval even when the last warm-up step is followed by a phase change. */
const warmupStepSeconds = 3
/** A trainer may be unable to brake this little at speed. More than requested is no defiance then. */
const lowLoadWatts = 50
/** How `guidedPacing` slows down towards the zone. Technical values from simulated pulse curves. */
const guidance = Object.freeze({
  /** Smoothing of the pulse. The distance between both averages shows its trend. */
  quickSeconds: 10,
  slowSeconds: 30,
  /** A single reading counts at most this far from the average. */
  outlierBpm: 10,
  /** The pulse still follows earlier watts. Its present rise is expected to go on for this long.
   * Shorter is faster, but a very sluggish and steep pulse then overshoots a narrow zone. */
  aheadSeconds: 120,
  /** A wider zone leaves room for a shorter wait. */
  shortestAheadSeconds: 100,
  /** Carry only a pronounced rise from the warm-up. No time towards a step carries over. */
  warmupBpmPerSecond: 0.2,
  warmupAheadSeconds: 45,
  /** Full steps only while the expected pulse stays at least this far outside the zone. */
  farBpm: 12,
  /** An increase ends only once the smoothed pulse is this far inside, so noise cannot park it below. */
  insideBpm: 1,
  /** A low packet alone must not spend time accumulated at the lower bound. */
  confirmLowSeconds: 10,
  /** A brief dip near the upper edge need not delay the response to a high pulse. */
  highGapSeconds: 3,
  /** After this many watts without `answerBpm` of response only the slow pace is left. */
  trialWatts: 20,
  answerBpm: 3,
})
/** The way back to the load before a stop. Technical values from simulated pulse curves. */
const comeback = Object.freeze({
  /** Active time after a restart. Later on, the earlier load says too little about the present. */
  forgetSeconds: 240,
  /** Once the pulse has been in range: uninterrupted time below it before each further small step. */
  lowSeconds: 5,
})

export type Device = { minWatts: number; maxWatts: number; stepWatts: number }
/** The rider confirms `acceptedMaxWatts` together with every switch-on. */
export type Limits = { acceptedMaxWatts: number; device: Device; program?: Program }

export type Tick = {
  /** Monotonic, e.g. performance.now(). */
  atMs: number
  /** Active riding time, `Workout.frame.seconds`. Stands still while paused. */
  activeSeconds: number
  riding: boolean
  /** The data connection to the trainer, not the permission to control it. */
  connected: boolean
  /** Only live readings, `undefined` once expired. Zero watts is a reading. */
  powerW?: number
  heartRateBpm?: number
  /** Time since the sensor delivered this pulse. Without it the pulse never justifies more watts. */
  heartRateAgeSeconds?: number
  /** Connection and monotonic arrival time. Neither survives a reconnect or enters the ride record. */
  heartRatePacket?: { source: symbol; atMs: number }
  /** First watt command on the wire, never permission or a confirmation. */
  openingTargetW?: number
}

/** The section a command was meant for, `view.section` at the time the rider saw it. */
export type SectionRef = { phase: PhaseName; from: number }

export type Event =
  | ({ type: 'tick'; beforeEdit?: boolean } & Tick)
  /** Only from a click. Requests the first target at once or refuses. `atMs` as in `tick`. */
  | ({ type: 'engage'; at: SectionRef; atMs: number } & Limits)
  /** Lower the accepted watts while switched on. Needs neither a click nor turning pedals. */
  | { type: 'limit'; acceptedMaxWatts: number }
  | { type: 'disengage'; reason?: 'rider' | 'pulse-lost' | 'clock-gap' | 'standstill' }
  /** End the current phase now. */
  | { type: 'next'; at: SectionRef }
  /** Start the cooldown now. `phase` replaces the planned one. */
  | { type: 'cooldown'; at: SectionRef; phase?: EasyPhase }
  /** From now on only. `now` replaces the rest of the running phase, `seconds` counts from now. */
  | {
      type: 'change'
      at: SectionRef
      now?: Phase
      main?: Phase
      cooldown?: EasyPhase | null
      plan?: undefined
    }
  /** Once the plan is over: begin another one now, always switched off. Ridden sections stay. */
  | {
      type: 'change'
      at: SectionRef
      plan: Plan
      now?: undefined
      main?: undefined
      cooldown?: undefined
    }
  /** One watt more or less for the running main part. Corrects its goal in place, so the section, its
   * planned end and everything still to come stay. Only while switched on. Less applies at once. */
  | { type: 'adjust'; at: SectionRef; by: 1 | -1 }
  | { type: 'shift'; at: SectionRef; by: 1 | -1 }
  /** Leave the plan and ride on without any request. */
  | { type: 'free' }
  /** The trainer's reply to this request. Untimed replies simulate immediate confirmation. */
  | { type: 'answer'; seq: number; ok: boolean; atMs?: number }
  /** The radio established that this increase never reached the wire. */
  | { type: 'withheld'; seq: number }
  /** The trainer or the transport ended the control, e.g. by the stop button of the trainer. */
  | { type: 'ended' }

export type Refusal =
  | 'finished'
  /** The section the command was meant for is over. */
  | 'outdated'
  | 'wrong-phase'
  | 'no-cooldown'
  | 'invalid-plan'
  | 'too-many-changes'
  | 'invalid-limits'
  /** The pulse steps are smaller than the grid of the trainer. */
  | 'coarse-device'
  | 'not-engaged'
  | 'shift-pending'
  | 'pulse-ceiling'
  | 'free-phase'
  | 'disconnected'
  /** The last release is unanswered. */
  | 'release-pending'
  /** The last release was refused. Only a new connection to the trainer helps. */
  | 'needs-reconnect'
  /** No recent tick. */
  | 'stale'
  | 'not-riding'
  | 'no-power'
  /** No pulse, or none fresh enough. */
  | 'no-pulse'
  | 'above-zone'

/** Why a wanted increase is not happening right now. */
export type Hold =
  | 'pulse-missing'
  | 'pulse-stale'
  | 'above-zone'
  | 'not-pedalling'
  | 'unanswered'
  | 'not-following'
  | 'at-limit'
export type LimitedBy = 'accepted' | 'device-max' | 'device-min' | 'earlier-request'

/** In memory only. Only a clear rise from the preceding warm-up can seed a new pulse phase. */
type Trend = {
  quickBpm: number
  slowBpm: number
  /** Watts and pulse from which the response to the latest increases is measured. */
  baseWatts: number
  baseBpm: number
}
type Regulation = {
  /** Extra progress in the cooldown is earned between two fresh high readings only. */
  cooldown?: {
    aboveSeconds: number
    lastHigh?: { source?: symbol; atMs: number; elapsed: number; interval?: number }
  }
  /** Only the first pulse decision after leaving a warm-up may carry its load into the main phase. */
  fromWarmup?: boolean
  /** Set once the present request is the starting point of this pulse phase. */
  started: boolean
  mode: 'raising' | 'holding' | 'lowering'
  /** Uninterrupted qualifying time below the zone. `null` restarts it without counting a gap. */
  lowSeconds: number | null
  lowJoules: number
  highSeconds: number
  lastHighMs?: number
  /** Guided only. Recent time below the zone, ignoring stale intervals. */
  belowSeconds?: number
  hold: Hold | null
  /** Only with `guidedPacing`. */
  trend?: Trend
  /** After a stop: the level to approach in small steps, and since when. `waited` is set once the pulse
   * has been in range on the way. `proven`: before the stop, this level had brought it there. */
  back?: {
    watts: number
    from: number
    waited: boolean
    proven: boolean
    /** A zone change alone invalidated this step. If it was already sent,
     * wait for its answer before timing the next one. */
    pendingAtChange?: number
  }
  /** Fixed watts: every increase still waiting was chosen watt by watt with `adjust`. Unlike the way
   * back after a stop, single watts less then count against it instead of ending it. */
  stepped?: boolean
  /** One explicit pulse shift, consumed on the next tick. Only that request may rise in-zone. */
  shiftUp?: number
  manualRise?: number
  /** The pulse can still reflect the previous load just after the rider shifted down. */
  lighterSince?: number
}
type Silence = { standstill: number; stall: number; pulseAtMs?: number; answer: number }

/**
 * Treat it as opaque and read it through `view`, `sections` and `requests`.
 * While the control is on, the latest request is always a target, never `null`.
 */
export type WorkoutState = {
  /** The planned main part, only during the warm-up. */
  readonly main?: Phase
  readonly cooldown?: EasyPhase
  /** Only the shape of the current plan. A pause revokes permission, not the gradual descent. */
  readonly gradualCooldown?: boolean
  /** Chronological, without gaps. The last one is running. */
  readonly sections: readonly Section[]
  /** The latest `recordBounds.requests` in order. */
  readonly requests: readonly Request[]
  readonly clock: number
  readonly last: Tick | null
  readonly control: { on: true; limits: Limits } | { on: false; reason: OffReason }
  readonly confirmed: { seq: number; watts: number | null } | null
  /** Monotonic time on this link. Not a recording timestamp. */
  readonly confirmedAtMs?: number
  readonly refusedSeq: number | null
  /** A pending rise lost its justification before the trainer answered.
   * A smaller replacement can still be a rise above the confirmed load. */
  readonly interruptedRise?: number
  /** Unanswered requests up to here went to a connection that no longer exists. */
  readonly lostSeq: number
  /** Upper bound for the start of a pulse phase and for a whole cooldown. */
  readonly ceilingWatts: number | null
  /** Last target of this phase, kept after switching off as the bound for a cooldown and for a reduction. */
  readonly heldWatts: number | null
  /** Only after an approved program was switched off: its last target, at most the confirmed one. Bounds a
   * restart even in the next phase. Lives in memory only, like the approval itself. */
  readonly rest: { watts: number; proven: boolean } | null
  readonly regulation: Regulation
  readonly silence: Silence
}
export type Outcome = { state: WorkoutState; refused?: Refusal }
export type Restored =
  | { ok: true; state: WorkoutState }
  /** `riding-time`: the workout is ahead of the ride, so they were not stored together. */
  | { ok: false; problem: StoredProblem | 'riding-time' }

const idle: Regulation = {
  started: false,
  mode: 'raising',
  lowSeconds: null,
  lowJoules: 0,
  highSeconds: 0,
  hold: null,
}
const heard: Silence = { standstill: 0, stall: 0, answer: 0 }
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const ridingTime = (n: unknown): n is number => finite(n) && n >= 0 && n <= signalBounds.maxRideSeconds

/** Starts with the first phase at `activeSeconds` and without any control over the trainer. */
export function createWorkout(plan: Plan, activeSeconds = 0): WorkoutState {
  if (planProblems(plan).length) throw new RangeError('Invalid workout plan')
  if (!ridingTime(activeSeconds)) throw new RangeError('Invalid riding time')
  const { warmup, main, cooldown } = plan
  const first: Section = {
    ...copyPhase(warmup ?? main),
    phase: warmup ? 'warmup' : 'main',
    begunBy: 'plan',
    from: activeSeconds,
  }
  return {
    main: warmup && copyPhase(main),
    cooldown: cooldown && copyPhase(cooldown),
    sections: [first],
    requests: [],
    clock: activeSeconds,
    last: null,
    control: { on: false, reason: 'not-engaged' },
    confirmed: null,
    refusedSeq: null,
    lostSeq: 0,
    ceilingWatts: null,
    heldWatts: null,
    rest: null,
    regulation: idle,
    silence: heard,
  }
}

/** What belongs into the journal, in the same entry as the ride itself. Leaves the state alone. */
export function storeWorkout(s: WorkoutState): StoredWorkout {
  const { ceilingWatts, heldWatts } = switchOff(s, 'restored')
  return {
    version: singlePlan(s.sections) ? 2 : 3,
    ...(s.main && { main: s.main }),
    ...(s.cooldown && { cooldown: s.cooldown }),
    sections: [...s.sections],
    requests: [...s.requests],
    clock: s.clock,
    ceilingWatts,
    heldWatts,
  }
}

/**
 * Continue a stored workout after a reload, always switched off. `stored` may be anything.
 * `activeSeconds` is the restored riding time. Phases that ended in between end on schedule.
 */
export function restoreWorkout(stored: unknown, activeSeconds: number): Restored {
  const decoded = decodeWorkout(stored)
  if (!decoded.ok) return decoded
  const { version: _, ...workout } = decoded.workout
  if (!ridingTime(activeSeconds) || activeSeconds < workout.clock)
    return { ok: false, problem: 'riding-time' }
  const off: WorkoutState = {
    ...workout,
    last: null,
    control: { on: false, reason: 'restored' },
    confirmed: null,
    refusedSeq: null,
    lostSeq: 0,
    rest: null,
    regulation: idle,
    silence: heard,
  }
  // The connection ended together with the page, so nobody will answer this release.
  const released = disconnect(request(off, null, 'restored'))
  return { ok: true, state: passBoundaries({ ...released, clock: activeSeconds }) }
}

const running = (s: WorkoutState) => s.sections[s.sections.length - 1]
const finished = (s: WorkoutState) => running(s).phase === 'free'
const latest = (s: WorkoutState): Request | undefined => s.requests[s.requests.length - 1]
const requested = (s: WorkoutState) => latest(s)?.watts ?? null
const unanswered = (s: WorkoutState, request = latest(s)) =>
  (request?.seq ?? 0) > Math.max(s.confirmed?.seq ?? 0, s.lostSeq)

/** A queued command can still raise the load even after replacing a higher one. */
function pendingRise(s: WorkoutState, pending = latest(s)) {
  if (
    pending?.watts != null &&
    s.confirmed?.watts != null &&
    pending.watts > s.confirmed.watts &&
    unanswered(s, pending)
  )
    return pending.seq
}

/** Permission and answers end with the connection. */
function disconnect(s: WorkoutState): WorkoutState {
  return unanswered(s) ? { ...s, lostSeq: latest(s)!.seq, confirmed: null, confirmedAtMs: undefined } : s
}

function measured({ last }: WorkoutState): Measured {
  const live: Measured = {}
  if (last?.powerW !== undefined) live.powerW = last.powerW
  if (last?.heartRateBpm !== undefined) live.heartRateBpm = last.heartRateBpm
  return live
}

function request(s: WorkoutState, watts: number | null, reason: RequestReason): WorkoutState {
  const previousWatts = requested(s)
  if (watts === previousWatts) return s
  const next: Request = {
    seq: (latest(s)?.seq ?? 0) + 1,
    watts,
    previousWatts,
    reason,
    activeSeconds: s.clock,
    phase: running(s).phase,
    measured: measured(s),
  }
  const raised = watts !== null && watts > (previousWatts ?? 0)
  return {
    ...s,
    requests: [...s.requests.slice(1 - recordBounds.requests), next],
    interruptedRise: s.interruptedRise === undefined ? undefined : pendingRise(s, next),
    silence: raised ? { ...s.silence, stall: 0 } : s.silence,
  }
}

function switchOff(s: WorkoutState, reason: OffReason): WorkoutState {
  if (!s.control.on) return s
  const current = requested(s)
  const { program } = s.control.limits
  // A program restarts without a click, so an increase the trainer never confirmed does not count.
  const level =
    s.gradualCooldown && current !== null ? Math.min(current, s.confirmed?.watts ?? current) : current
  const { started, mode, back } = s.regulation
  const proven = started ? mode !== 'raising' && s.regulation.lighterSince === undefined : !!back?.proven
  // An aborted activation is still the same stop. Its first load never became a confirmed level.
  const retry = program?.restart && activating(s) ? s.rest : null
  return {
    ...request(s, null, reason),
    control: { on: false, reason },
    // Switching on again must not start above the level the controller had already chosen.
    ceilingWatts: started ? level : s.ceilingWatts,
    heldWatts: level,
    rest: retry ?? (program && level !== null ? { watts: level, proven } : null),
    regulation: idle,
    silence: heard,
  }
}

/** `section`, if need be with the origin by which `startsPlan` recognises it as a new plan. */
function markPlan(previous: Section, section: Section): Section {
  const marks = [section.begunBy, 'rider', 'plan'] as const
  const begunBy = marks.find((mark) => startsPlan(previous, { ...section, begunBy: mark }))
  return begunBy ? { ...section, begunBy } : section
}

function enter(
  s: WorkoutState,
  section: Section,
  ceilingWatts: number | null,
  anotherPlan = false,
): WorkoutState {
  const ending = running(s)
  const past = s.sections.slice(0, -1)
  // Several commands at the same instant leave no empty sections behind.
  const empty = ending.from >= section.from
  if (!empty) past.push({ ...ending, to: section.from })
  const previous: Section | undefined = past[past.length - 1]
  // Whatever replaces the empty start of a plan is its start now.
  const begins = previous && (anotherPlan || (empty && startsPlan(previous, ending)))
  const entered = begins ? markPlan(previous, section) : section
  const next = { ...s, sections: [...past, entered], ceilingWatts, regulation: idle }
  // Without a target there is nothing to control. The next one needs a new click.
  if (section.goal.kind !== 'free') return next
  return switchOff(next, section.phase === 'free' ? 'completed' : 'free-phase')
}

function enterNext(s: WorkoutState, from: number, begunBy: Section['begunBy']): WorkoutState {
  const { main, cooldown } = s
  const next = { ...s, main: undefined }
  if (main) {
    const entered = enter(next, { ...main, phase: 'main', begunBy, from }, null)
    // The last warm-up watts can still be taking effect. Keep neither timers nor a stale trend.
    const trend = s.regulation.trend
    const bpm = controlPulse(s)
    const carry = trend && fresh(s) && bpm !== undefined && risingInWarmup(trend, bpm)
    return {
      ...entered,
      heldWatts: null,
      regulation: { ...idle, fromWarmup: true, trend: carry ? trend : undefined },
    }
  }
  if (cooldown) {
    // A cooldown never asks for more than the phase before it did, switched off or not.
    const lastTarget = requested(s) ?? s.heldWatts
    const acknowledged = s.confirmed?.watts
    const most =
      s.control.on && s.gradualCooldown && lastTarget != null && acknowledged != null
        ? Math.min(lastTarget, acknowledged)
        : lastTarget
    return enter(
      { ...next, cooldown: undefined },
      { ...cooldown, phase: 'cooldown', begunBy, from },
      most,
    )
  }
  return enter(next, { goal: { kind: 'free' }, phase: 'free', begunBy, from }, null)
}

/** Boundaries sit exactly on the planned second, even if the clock is already further. */
function passBoundaries(s: WorkoutState): WorkoutState {
  for (;;) {
    const { from, seconds } = running(s)
    if (seconds === undefined || s.clock < from + seconds) return s
    s = enterNext(s, from + seconds, 'plan')
  }
}

const topLimit = ({ acceptedMaxWatts, device }: Limits): LimitedBy =>
  acceptedMaxWatts <= device.maxWatts ? 'accepted' : 'device-max'
type Fit = { watts: number; limitedBy: LimitedBy | null }
const top = ({ acceptedMaxWatts, device }: Limits) => Math.min(acceptedMaxWatts, device.maxWatts)
/** Zero watts is no target, even if a trainer reports it as its minimum. */
const bottom = ({ minWatts, stepWatts }: Pick<Device, 'minWatts' | 'stepWatts'>) => minWatts || stepWatts
/** Always rounds down, so the grid of the trainer cannot exceed a limit either. */
function fit(watts: number, limits: Limits): Fit {
  const { stepWatts } = limits.device
  const least = bottom(limits.device)
  const most = top(limits)
  if (watts < least) return { watts: least, limitedBy: 'device-min' }
  const steps = Math.floor((Math.min(watts, most) - least) / stepWatts + 1e-9)
  return { watts: least + steps * stepWatts, limitedBy: watts <= most ? null : topLimit(limits) }
}
/** The accepted cap must leave a reachable trainer setting for the main goal.
 * Only compute the boundary here. Never round a rider's cap up to reach it. */
export function minimumLimit(device: Pick<Device, 'minWatts' | 'stepWatts'>, pulse: boolean) {
  const least = bottom(device)
  if (!pulse) return least
  const steps = Math.ceil((pacingBounds.minPulseWatts - least) / device.stepWatts - 1e-9)
  return least + Math.max(0, steps) * device.stepWatts
}
function fitsGoal(limits: Limits, ...goals: (Goal | undefined)[]) {
  return (
    top(limits) >=
    minimumLimit(
      limits.device,
      goals.some((goal) => goal?.kind === 'pulse'),
    )
  )
}
/** A grid above the chosen step would either block every increase or exceed the step. */
const tooCoarse = ({ stepWatts }: Device, ...goals: (Goal | undefined)[]) =>
  goals.some((goal) => goal?.kind === 'pulse' && stepWatts > goal.pacing.stepUpWatts)

/** Coasting shows as zero or as watts fading far below the request. */
function pedalling(s: WorkoutState, load = requested(s)) {
  const watts = s.last?.powerW ?? 0
  return watts > 0 && watts >= (load ?? 0) / 2
}
/** The pulse to decide on. An implausibly low reading counts as none, `last` still keeps it. */
function controlPulse({ last }: WorkoutState) {
  const bpm = last?.heartRateBpm
  return bpm !== undefined && bpm >= signalBounds.minControlBpm ? bpm : undefined
}
const fresh = (s: WorkoutState) => (s.last?.heartRateAgeSeconds ?? Infinity) <= timing.pulseFreshSeconds

function warmupPulse(s: WorkoutState) {
  return s.control.on && s.control.limits.program && s.main?.goal.kind === 'pulse'
    ? s.main.goal
    : undefined
}

function cooldownProgress(
  s: WorkoutState,
  high: boolean,
  elapsed: number,
): NonNullable<Regulation['cooldown']> {
  const progress = s.regulation.cooldown
  const aboveSeconds = progress?.aboveSeconds ?? 0
  const tick = s.last
  if (!high || !tick || tick.heartRateAgeSeconds === undefined) return { aboveSeconds }
  // A fresh reading can be shown for many frames. Count the interval only
  // once its other end arrives on the same connection, never across a gap.
  const source = tick.heartRatePacket?.source
  const atMs = tick.heartRatePacket?.atMs ?? tick.atMs - tick.heartRateAgeSeconds * 1000
  if (!finite(atMs) || atMs > tick.atMs) return { aboveSeconds }
  const previous = progress?.lastHigh
  const lastHigh = { source, atMs, elapsed: Math.max(0, elapsed - (tick.atMs - atMs) / 1000) }
  if (!previous || previous.source !== source) return { aboveSeconds, lastHigh }
  const seconds = (atMs - previous.atMs) / 1000
  if (seconds <= 0) return { aboveSeconds, lastHigh: previous }
  const active = Math.max(0, lastHigh.elapsed - previous.elapsed)
  const credit = seconds <= timing.pulseFreshSeconds ? Math.min(seconds, active) : 0
  return { aboveSeconds: aboveSeconds + credit, lastHigh: { ...lastHigh, interval: credit } }
}

function regulate(s: WorkoutState, dt: number): WorkoutState {
  if (!s.control.on) return s
  const { limits } = s.control
  const { program } = limits
  const { goal, phase, seconds, from } = running(s)
  if (goal.kind === 'free') return switchOff(s, 'free-phase')
  if (goal.kind === 'pulse') return regulatePulse(s, goal, limits, dt)
  const previous = requested(s)
  const pulse = warmupPulse(s)
  const bpm = controlPulse(s)
  const elapsed = s.clock - from
  let desired = Math.min(goal.watts, s.ceilingWatts ?? Infinity)
  // A change restarts the ramp. It must not fall below the watts already reached.
  if (pulse && seconds)
    desired = Math.max(warmupTarget(desired, elapsed, seconds), Math.min(previous ?? 0, desired))
  let cooldown = s.regulation.cooldown
  // A fresh click after a pause does not renew automatic restart permission.
  // The planned descent still follows the clock under manual authorization.
  if (s.gradualCooldown && phase === 'cooldown' && seconds && s.ceilingWatts !== null) {
    const high =
      program?.easyMaxBpm !== undefined && bpm !== undefined && fresh(s) && bpm > program.easyMaxBpm
    cooldown = cooldownProgress(s, high, elapsed)
    // Keep the cadence of the steps smooth while the next high sample is
    // due. Never bank this fraction of a packet interval across frames.
    const last = cooldown.lastHigh
    const inFlight = last?.interval ? Math.max(0, Math.min(1, last.interval, elapsed - last.elapsed)) : 0
    // The soft first step after a stop can be lower than the end of the ramp.
    // Recover only to that endpoint, never to a higher step already passed.
    const prior = previous ?? s.heldWatts ?? Infinity
    const returning = program?.restart && s.rest && previous !== null && previous < desired
    desired =
      returning && !high
        ? desired
        : Math.min(
            prior,
            cooldownTarget(s.ceilingWatts, desired, elapsed, seconds, cooldown.aboveSeconds + inFlight),
          )
  }
  const target = fit(desired, limits).watts
  let wanted = target
  // A rest can overlap a phase boundary. Never jump past the last known load on restart.
  if (program?.restart) {
    if (previous === null)
      wanted = fit(easyStart(Math.min(wanted, s.rest?.watts ?? wanted)), limits).watts
    else if (wanted > previous) wanted = returnStep(s, previous, wanted, limits)
  }
  let hold: Hold | null = null
  if (wanted > (previous ?? 0)) {
    if (!pedalling(s)) hold = 'not-pedalling'
    else if (unanswered(s)) hold = 'unanswered'
    else if (pulse) {
      if (bpm === undefined) hold = 'pulse-missing'
      else if (!fresh(s)) hold = 'pulse-stale'
      else if (bpm > pulse.max || (previous !== null && bpm > (program?.easyMaxBpm ?? pulse.max)))
        hold = 'above-zone'
      else if (previous !== null && s.regulation.trend && risingInWarmup(s.regulation.trend, bpm)) {
        // Do not extrapolate further than we have actually been warming up.
        const ahead = Math.min(elapsed, guidance.warmupAheadSeconds)
        const expected = bpm + risePerSecond(s.regulation.trend) * ahead
        // A prediction can defer a step. Only a measured high pulse should signal 'above-zone'.
        if (expected > (program?.easyMaxBpm ?? pulse.max)) wanted = previous
      }
      // Don't make up missed warm-up steps in one jump when pedalling returns.
      if (previous !== null)
        wanted =
          s.clock - latest(s)!.activeSeconds < warmupStepSeconds
            ? previous
            : fit(Math.min(wanted, previous + 10), limits).watts
    }
  }
  const reached = hold ? (previous ?? 0) : wanted
  // Whatever waits later, e.g. behind a higher limit, was not chosen with these steps.
  const stepped = s.regulation.stepped && reached < target
  const trend =
    pulse && guided(pulse.pacing) && bpm !== undefined && fresh(s)
      ? followPulse(s.regulation.trend, bpm, previous ?? wanted, dt)
      : undefined
  const state = { ...s, regulation: { ...s.regulation, stepped, hold, trend, cooldown } }
  return hold ? state : request(state, wanted, 'goal')
}

/** Back to an earlier load: one small step every two seconds. */
function returnStep(s: WorkoutState, current: number, target: number, limits: Limits) {
  const { stepWatts } = limits.device
  const step = Math.max(1, Math.floor(5 / stepWatts)) * stepWatts
  // Requesting control, starting and the write itself can consume several
  // seconds. They are not riding time on the newly confirmed level.
  const waiting =
    s.clock - latest(s)!.activeSeconds < 2 ||
    (s.confirmedAtMs !== undefined && s.last !== null && s.last.atMs - s.confirmedAtMs < 2000)
  return waiting ? current : fit(Math.min(target, current + step), limits).watts
}

/** The level regulated before a stop, unless the rider has changed the section since. */
function levelBefore(s: WorkoutState, restart: boolean | undefined) {
  if (!restart || requested(s) !== null || s.ceilingWatts === null) return undefined
  return (latest(s)?.activeSeconds ?? 0) > running(s).from ? s.ceilingWatts : undefined
}

/**
 * `started` stays false on the way, so a further stop keeps the full level as `ceilingWatts`.
 *
 * Right after a short stop the pulse still reflects the load before it. Being in range then proves
 * nothing about the present watts: nothing increases, but the level is kept for a while. Only a pulse
 * that drops out of the zone leads further back, and more slowly than after a long stop.
 *
 * Back at a level that is known to reach the zone, the pulse only needs time. More watts would overshoot.
 */
function returnToPulse(
  s: WorkoutState,
  goal: PulseGoal,
  limits: Limits,
  dt: number,
  back: NonNullable<Regulation['back']>,
): WorkoutState {
  const bpm = controlPulse(s)
  const current = requested(s)
  const target = fit(back.watts, limits).watts
  let { highSeconds, lowSeconds } = s.regulation
  // As in `regulatePulse`, so that a reduction is due at the same time.
  if (bpm !== undefined) highSeconds = bpm > goal.max ? highSeconds + dt : Math.max(0, highSeconds - dt)
  const inside = bpm !== undefined && bpm >= goal.min
  // A queued step may still be waiting for GATT, even on the last step back.
  // Leave the return in progress until we know whether the trainer accepted it.
  const rise = pendingRise(s)
  const interrupted = rise !== undefined && s.interruptedRise === rise
  // Below a limit lowered since, the level is not the proven one any more.
  const proven =
    back.proven && target >= fit(back.watts, { ...limits, acceptedMaxWatts: Infinity }).watts
  if (
    current !== null &&
    ((!rise && current >= target && (inside || !proven)) ||
      highSeconds >= goal.pacing.downSeconds ||
      s.clock - back.from >= comeback.forgetSeconds)
  ) {
    const mode = current >= target && inside ? 'holding' : 'raising'
    return { ...s, regulation: { ...idle, started: true, mode, highSeconds } }
  }
  let hold: Hold | null = null
  if (bpm === undefined) hold = 'pulse-missing'
  else if (bpm > goal.max) hold = 'above-zone'
  else if (!fresh(s)) hold = 'pulse-stale'
  else if (!pedalling(s)) hold = 'not-pedalling'
  else if (unanswered(s)) hold = 'unanswered'
  const waited = back.waited || inside
  // Count from the first low reading, even if the radio reports the
  // withheld step a little later. Never queue another step before its answer.
  const low = (!hold || (hold === 'unanswered' && interrupted)) && bpm! < goal.min
  // The interval before the first low reading was not observed as low.
  lowSeconds = !low ? null : lowSeconds === null ? 0 : lowSeconds + dt
  const pendingAtChange = rise && !inside ? back.pendingAtChange : undefined
  const regulation = {
    ...idle,
    back: { ...back, waited, pendingAtChange },
    highSeconds,
    lowSeconds,
    hold,
  }
  const next = { ...s, regulation }
  if (hold) return next
  if (current === null)
    return request(next, fit(easyStart(Math.min(target, s.rest?.watts ?? target)), limits).watts, 'goal')
  if (!low || (waited && lowSeconds! < comeback.lowSeconds)) return next
  const watts = returnStep(s, current, target, limits)
  if (watts === current) return next
  // This step itself observed a low pulse. Start the next interval here, even at slow tick rates.
  return request({ ...next, regulation: { ...regulation, lowSeconds: 0 } }, watts, 'goal')
}

function beginPulse(s: WorkoutState, goal: PulseGoal, limits: Limits, dt: number): WorkoutState {
  const bpm = controlPulse(s)
  const current = requested(s)
  const restart = limits.program?.restart
  if (s.regulation.back) return returnToPulse(s, goal, limits, dt, s.regulation.back)
  if (restart && current === null) {
    // Stopped before this phase had a level of its own: ease up to its start, but not past the last load.
    const level = levelBefore(s, restart)
    const watts = level ?? Math.min(goal.startWatts, s.rest?.watts ?? goal.startWatts)
    const proven = level !== undefined && !!s.rest?.proven
    const back = { watts, from: s.clock, waited: false, proven }
    return returnToPulse({ ...s, ceilingWatts: watts }, goal, limits, dt, back)
  }
  // In the zone keep the warm-up level, including the last step until
  // the trainer answers. regulatePulse marks an unsent rise as interrupted,
  // so withhold can restore the confirmed level without another write.
  // Before the first answer, a rider can already lower the requested watts.
  // Keep that reduction queued behind the write. Start alone has no load.
  const opening = s.last?.openingTargetW
  const inRange =
    current !== null &&
    s.regulation.fromWarmup &&
    (s.confirmed?.watts != null || (opening !== undefined && current <= opening)) &&
    bpm !== undefined &&
    fresh(s) &&
    bpm >= goal.min &&
    bpm <= goal.max
  const first = inRange ? current : goal.startWatts
  // A phase jump or an edit must not stack an increase on the previous step.
  // Just below the zone, give the last warm-up watts time to take effect.
  let approach = Infinity
  if (limits.program && current !== null) {
    const last = latest(s)!
    const interval = last.phase === 'warmup' ? warmupStepSeconds : goal.pacing.upSeconds
    const near = guided(goal.pacing) ? goal.pacing.hysteresisBpm : 0
    const incoming =
      s.regulation.trend &&
      bpm !== undefined &&
      guidedRise(s.regulation.trend, goal, bpm, current, limits.device).coming
    const wait =
      incoming ||
      s.clock - last.activeSeconds < interval ||
      (bpm !== undefined && bpm >= goal.min - near)
    approach = wait ? current : current + goal.pacing.stepUpWatts
  }
  const start = fit(Math.min(first, approach, s.ceilingWatts ?? Infinity), limits).watts
  let hold: Hold | null = null
  if (start > (current ?? 0)) {
    if (bpm === undefined) hold = 'pulse-missing'
    else if (bpm > goal.max) hold = 'above-zone'
    else if (!fresh(s)) hold = 'pulse-stale'
    else if (!pedalling(s)) hold = 'not-pedalling'
    else if (unanswered(s)) hold = 'unanswered'
  }
  if (!hold)
    return {
      ...request(s, start, 'goal'),
      regulation: { ...idle, started: true, trend: s.regulation.trend },
    }
  // Too high already: work downwards from the present request instead of the planned start.
  const started = hold === 'above-zone' && current !== null
  return { ...s, regulation: { ...idle, started, hold } }
}

/** Recognised by its figures, because a stored plan keeps nothing else. */
const guided = (pacing: Pacing) =>
  (Object.keys(guidedPacing) as (keyof Pacing)[]).every((key) => pacing[key] === guidedPacing[key])

/** `dt` covers fresh readings only. */
function followPulse(trend: Trend | undefined, bpm: number, watts: number, dt: number): Trend {
  if (!trend) return { quickBpm: bpm, slowBpm: bpm, baseWatts: watts, baseBpm: bpm }
  const { quickSeconds, slowSeconds, outlierBpm, answerBpm } = guidance
  const near = (average: number, seconds: number) => {
    const off = Math.max(-outlierBpm, Math.min(outlierBpm, bpm - average))
    return average + off * (1 - Math.exp(-dt / seconds))
  }
  const quickBpm = near(trend.quickBpm, quickSeconds)
  const slowBpm = near(trend.slowBpm, slowSeconds)
  const answered = watts <= trend.baseWatts || quickBpm >= trend.baseBpm + answerBpm
  return {
    quickBpm,
    slowBpm,
    baseWatts: answered ? watts : trend.baseWatts,
    baseBpm: answered ? quickBpm : trend.baseBpm,
  }
}

function risePerSecond(trend: Trend) {
  return Math.max(0, trend.quickBpm - trend.slowBpm) / (guidance.slowSeconds - guidance.quickSeconds)
}

function risingInWarmup(trend: Trend, bpm: number) {
  // A plateau can still leave the slow average well below the quick one.
  const recent = (bpm - trend.quickBpm) / guidance.quickSeconds
  return Math.min(recent, risePerSecond(trend)) >= guidance.warmupBpmPerSecond
}

/** The next increase of `guidedPacing`. `coming`: the pulse is already on its way without it. */
function guidedRise(trend: Trend, goal: PulseGoal, bpm: number, current: number, { stepWatts }: Device) {
  const { aheadSeconds, shortestAheadSeconds, farBpm, insideBpm, trialWatts } = guidance
  const { quickBpm, baseWatts } = trend
  const width = goal.max - goal.min
  // Aim at most a tenth of the way in, and be patient with very narrow targets.
  const margin = Math.min(insideBpm, width / 10)
  const horizon = Math.max(shortestAheadSeconds, aheadSeconds - 2 * Math.max(0, width - 5))
  const missing = goal.min + margin - Math.max(bpm, quickBpm) - risePerSecond(trend) * horizon
  if (missing >= farBpm && current - baseWatts < trialWatts)
    return { watts: goal.pacing.stepUpWatts, seconds: goal.pacing.upSeconds, coming: false }
  // A coarse trainer gets its smallest step, but proportionally later.
  const watts = Math.max(slowPacing.stepUpWatts, stepWatts)
  const seconds = (slowPacing.upSeconds * watts) / slowPacing.stepUpWatts
  // The average may lag behind. Only a reading below the zone itself justifies more watts.
  return { watts, seconds, coming: missing <= 0 || bpm >= goal.min }
}

/** Automatic rises stop at the lower edge. A single rider shift can also use the band. */
export function pulseRiseCeiling(s: WorkoutState, goal: PulseGoal) {
  return s.regulation.manualRise === latest(s)?.seq && s.regulation.manualRise !== undefined
    ? goal.max
    : goal.min
}

function regulatePulse(s: WorkoutState, goal: PulseGoal, limits: Limits, dt: number): WorkoutState {
  const bpm = controlPulse(s)
  const riseSeq = pendingRise(s)
  const { shiftUp } = s.regulation
  if (shiftUp !== undefined) {
    const next = { ...s, regulation: { ...s.regulation, shiftUp: undefined } }
    if (bpm === undefined || !fresh(s) || bpm >= goal.max || !pedalling(s) || unanswered(s)) return next
    const watts = fit(shiftUp, limits).watts
    if (watts <= requested(s)!) return next
    const raised = request(next, watts, 'goal')
    return { ...raised, regulation: { ...next.regulation, manualRise: latest(raised)!.seq } }
  }
  // An interruption retires an unsent rise even if the signals recover before GATT is free.
  // As at write time, compare the rider's output with the load already accepted.
  if (
    riseSeq !== undefined &&
    (bpm === undefined ||
      !fresh(s) ||
      bpm >= pulseRiseCeiling(s, goal) ||
      !pedalling(s, s.confirmed?.watts))
  ) {
    s = { ...s, interruptedRise: riseSeq }
  }
  if (!s.regulation.started) return beginPulse(s, goal, limits, dt)
  const { min, max, pacing } = goal
  const current = requested(s)!
  let { mode, lowSeconds, lowJoules, highSeconds, lastHighMs, trend } = s.regulation
  // An old reading is no news, neither for the trend nor for the waiting time.
  const automatic = guided(pacing)
  const news = automatic && !fresh(s) ? 0 : dt
  if (!automatic || bpm === undefined) trend = undefined
  else if (trend || fresh(s)) trend = followPulse(trend, bpm, current, news)
  let belowSeconds: number | undefined
  if (bpm !== undefined) {
    // Let brief returns to the zone count against a correction without
    // erasing it. Never bank a long approach for the next isolated low.
    if (trend) {
      const previous = s.regulation.belowSeconds
      if (bpm < min) belowSeconds = previous === undefined ? 0 : previous + news
      else if (previous !== undefined) {
        const keep = mode === 'holding' ? slowPacing.upSeconds : guidance.confirmLowSeconds
        const left = Math.min(previous, keep) - news
        if (left > 0) belowSeconds = left
      }
    }
    const smoothed = trend?.quickBpm ?? bpm
    const enough = trend ? min + guidance.insideBpm : min
    if (bpm > max) {
      mode = 'lowering'
      lastHighMs = s.last!.atMs
    } else if (mode === 'lowering' && (bpm <= max - pacing.hysteresisBpm || highSeconds === 0))
      mode = 'holding'
    else if (mode === 'raising' && smoothed >= enough) mode = 'holding'
    // A small but persistent shortfall can otherwise last the entire ride.
    if (
      mode === 'holding' &&
      (smoothed < min - pacing.hysteresisBpm || (belowSeconds ?? 0) >= slowPacing.upSeconds)
    )
      mode = 'raising'
    // Keep the hysteresis for short dips only. A single high packet must
    // not keep the timer running through a long stretch inside the zone.
    const high =
      mode === 'lowering' &&
      lastHighMs !== undefined &&
      s.last!.atMs - lastHighMs < guidance.highGapSeconds * 1000
    highSeconds = high ? Math.min(highSeconds + dt, pacing.downSeconds) : Math.max(0, highSeconds - dt)
  }
  // The pulse can lag a manual reduction. Wait one normal response interval
  // before treating this load as sufficient for the next restart.
  const { lighterSince } = s.regulation
  const heldLighterLoad =
    lighterSince !== undefined &&
    s.clock - lighterSince >= pacing.upSeconds &&
    !unanswered(s) &&
    fresh(s) &&
    bpm !== undefined &&
    bpm >= min &&
    bpm <= max
  const set = (next: Partial<Regulation>): WorkoutState => ({
    ...s,
    regulation: {
      started: true,
      manualRise: riseSeq === s.regulation.manualRise ? riseSeq : undefined,
      lighterSince: heldLighterLoad ? undefined : lighterSince,
      mode,
      lowSeconds,
      lowJoules,
      highSeconds,
      lastHighMs,
      belowSeconds,
      hold: null,
      ...(trend && { trend }),
      ...next,
    },
  })
  /** One step at most. The time that led to it is spent, however long it was. */
  const step = (watts: number, reason: RequestReason) =>
    request(set({ lowSeconds: 0, lowJoules: 0, highSeconds: 0, lighterSince: undefined }), watts, reason)

  if (bpm === undefined) return set({ lowSeconds: null, lowJoules: 0, hold: 'pulse-missing' })
  if (mode === 'lowering') {
    const least = minimumLimit(limits.device, true)
    if (current <= least)
      return set({ lowSeconds: null, lowJoules: 0, highSeconds: 0, hold: 'at-limit' })
    if (bpm <= max || highSeconds < pacing.downSeconds) return set({ lowSeconds: null, lowJoules: 0 })
    const close = automatic && Math.max(bpm, trend?.quickBpm ?? bpm) < max + guidance.farBpm
    const less = close ? slowPacing.stepDownWatts : pacing.stepDownWatts
    return step(Math.max(least, fit(current - less, limits).watts), 'pulse-high')
  }
  if (mode === 'holding') return set({ lowSeconds: null, lowJoules: 0 })
  if (!pedalling(s)) return set({ lowSeconds: null, lowJoules: 0, hold: 'not-pedalling' })
  const rise = trend
    ? guidedRise(trend, goal, bpm, current, limits.device)
    : { watts: pacing.stepUpWatts, seconds: pacing.upSeconds, coming: false }
  // Counted from the actual request, so that rounding never adds up to more than one step.
  const higher = fit(current + rise.watts, limits).watts
  if (higher <= current) return set({ lowSeconds: null, lowJoules: 0, hold: 'at-limit' })

  // The interval before the first qualifying tick was not observed as qualifying.
  lowJoules = lowSeconds === null ? 0 : lowJoules + s.last!.powerW! * news
  lowSeconds = lowSeconds === null ? 0 : lowSeconds + news
  if (lowSeconds < rise.seconds) {
    return set({
      lowSeconds,
      lowJoules,
      hold: s.regulation.hold === 'not-following' ? 'not-following' : null,
    })
  }
  // More watts are pointless while the measured power ignores the request.
  const mean = lowJoules / lowSeconds
  const tolerance = Math.max(10, current * 0.2)
  if (mean < current - tolerance || mean > Math.max(lowLoadWatts, current + tolerance))
    return set({ lowSeconds: 0, lowJoules: 0, hold: 'not-following' })
  // Counting on would thin out the mean power until it no longer shows a deviation.
  const brief = belowSeconds !== undefined && belowSeconds < guidance.confirmLowSeconds
  if (rise.coming || brief) return set({ lowSeconds: rise.seconds, lowJoules: mean * rise.seconds })
  if (unanswered(s)) return set({ lowSeconds, lowJoules, hold: 'unanswered' })
  if (!fresh(s)) return set({ lowSeconds, lowJoules, hold: 'pulse-stale' })
  return step(higher, 'pulse-low')
}

/** Switched on, but the trainer has not accepted any target yet. */
const activating = (s: WorkoutState) => (s.confirmed?.watts ?? null) === null

/** Everything that ends the control without asking the rider. The order decides the shown reason. */
function fault(s: WorkoutState, observed: boolean): OffReason | undefined {
  const { connected, riding, powerW } = s.last!
  if (!connected) return 'disconnected'
  // A pause can retain permission for a restart. An expired pulse must take precedence.
  const { standstill, stall, pulseAtMs, answer } = s.silence
  if (pulseAtMs !== undefined && pulseExpired(s.last!.atMs, pulseAtMs)) return 'pulse-lost'
  if (!riding) return 'paused'
  if (!observed) return 'clock-gap'
  if (powerW === undefined) return 'power-stale'
  if (standstill >= timing.standstillSeconds) return 'standstill'
  if (stall >= timing.stallSeconds) return 'stall'
  if (answer >= (activating(s) ? timing.activationSeconds : timing.answerSeconds)) return 'device-silent'
}

/** Keep the actual time of the last usable beat. A display refresh isn't a beat.
 * Once the gap has expired an arriving pulse cannot renew the previous permission. */
function pulseClock(s: WorkoutState, dt: number) {
  if (running(s).goal.kind !== 'pulse' && !warmupPulse(s)) return
  const { atMs, heartRateAgeSeconds } = s.last!
  const previous = s.silence.pulseAtMs
  if (previous !== undefined && pulseExpired(atMs, previous)) return previous
  if (controlPulse(s) === undefined || heartRateAgeSeconds === undefined)
    return previous ?? atMs - dt * 1000
  const sample = atMs - heartRateAgeSeconds * 1000
  return previous === undefined ? sample : Math.max(previous, sample)
}

function listen(s: WorkoutState, dt: number): Silence {
  const { powerW } = s.last!
  const target = requested(s)!
  const { standstill, stall, answer } = s.silence
  // Before the first answer no target is in force that the rider could fall short of.
  const short = !activating(s) && powerW !== undefined && powerW < target / 2
  return {
    standstill: powerW === 0 ? standstill + dt : 0,
    stall: short ? stall + dt : 0,
    pulseAtMs: pulseClock(s, dt),
    answer: unanswered(s) ? answer + dt : 0,
  }
}

function tick(s: WorkoutState, now: Tick, beforeEdit = false): WorkoutState {
  const { last } = s
  const elapsed = last ? (now.atMs - last.atMs) / 1000 : 0
  const ridden = now.activeSeconds - s.clock
  const observed =
    finite(now.atMs) &&
    ridingTime(now.activeSeconds) &&
    elapsed >= 0 &&
    elapsed <= timing.gapSeconds &&
    ridden >= 0 &&
    (!last || Math.abs(ridden - elapsed) <= timing.driftSeconds)
  const { atMs, riding, connected, powerW, heartRateBpm, heartRateAgeSeconds: age } = now
  // Never backwards. Finished sections stay where they are.
  const clock = ridden > 0 && ridingTime(now.activeSeconds) ? now.activeSeconds : s.clock
  let state: WorkoutState = {
    ...s,
    clock,
    last: {
      atMs: finite(atMs) ? atMs : (last?.atMs ?? 0),
      activeSeconds: clock,
      riding,
      connected,
      powerW: finite(powerW) && powerW >= 0 && powerW <= signalBounds.maxPowerW ? powerW : undefined,
      heartRateBpm:
        finite(heartRateBpm) && heartRateBpm > 0 && heartRateBpm <= signalBounds.maxHeartRateBpm
          ? heartRateBpm
          : undefined,
      heartRateAgeSeconds: finite(age) && age >= 0 ? age : undefined,
      heartRatePacket: now.heartRatePacket,
      openingTargetW: now.openingTargetW,
    },
  }
  if (state.control.on) {
    const silence = listen(state, observed ? elapsed : 0)
    const reason = fault({ ...state, silence }, observed)
    state = reason ? switchOff(state, reason) : { ...state, silence }
  }
  if (!connected) state = disconnect(state)
  // A click belongs to its exact time and to the section that is still active then.
  // Expire stale inputs and pass phase boundaries first. Wait until the edit is
  // applied before asking for watts so no old increase races a manual reduction.
  const current = passBoundaries(state)
  return beforeEdit ? current : regulate(current, observed ? elapsed : 0)
}

/** The same grid and limits as the first real command. This is only a preview, with no
 * fake measurements, permission or connected trainer needed. */
export function firstProgramPower(plan: Plan, limits: Limits): number | undefined {
  const opening = plan.warmup ?? plan.main
  const { goal } = opening
  if (
    goal.kind === 'free' ||
    !validLimits(limits) ||
    !fitsGoal(limits, plan.main.goal) ||
    tooCoarse(limits.device, goal, plan.main.goal)
  )
    return
  const watts =
    goal.kind === 'pulse'
      ? goal.startWatts
      : plan.warmup?.seconds && plan.main.goal.kind === 'pulse'
        ? warmupTarget(goal.watts, 0, plan.warmup.seconds)
        : goal.watts
  return fit(watts, limits).watts
}

function validLimits({ acceptedMaxWatts, device }: Limits) {
  const { minWatts, maxWatts, stepWatts } = device
  return (
    [acceptedMaxWatts, minWatts, maxWatts, stepWatts].every(finite) &&
    minWatts >= 0 &&
    stepWatts >= signalBounds.minDeviceStepWatts &&
    stepWatts <= maxDeviceStepWatts &&
    Math.max(acceptedMaxWatts, maxWatts) <= signalBounds.maxTargetWatts &&
    maxWatts >= bottom(device) &&
    // Even the lowest setting of the trainer would exceed what the rider accepted.
    acceptedMaxWatts >= bottom(device)
  )
}

const sameDevice = (a: Device, b: Device) =>
  a.minWatts === b.minWatts && a.maxWatts === b.maxWatts && a.stepWatts === b.stepWatts

const refusals: Partial<Record<Hold, Refusal>> = {
  'pulse-missing': 'no-pulse',
  'pulse-stale': 'no-pulse',
  'above-zone': 'above-zone',
}

function engage(s: WorkoutState, event: Extract<Event, { type: 'engage' }>): Outcome {
  const { control, last } = s
  const { acceptedMaxWatts, device, atMs } = event
  const refuse = (refused: Refusal): Outcome => ({ state: s, refused })
  if (control.on) {
    // A second confirmation may only move the rider's limit, not swap the trainer underneath a target.
    if (!sameDevice(device, control.limits.device)) return refuse('invalid-limits')
    if (acceptedMaxWatts <= control.limits.acceptedMaxWatts) return limit(s, acceptedMaxWatts)
  }
  const { goal } = running(s)
  if (!validLimits(event) || !fitsGoal(event, goal, s.main?.goal)) return refuse('invalid-limits')
  if (goal.kind === 'free') return refuse('free-phase')
  if (tooCoarse(device, goal, s.main?.goal)) return refuse('coarse-device')
  if (!last?.connected) return refuse('disconnected')
  if (!control.on && unanswered(s))
    return refuse(s.refusedSeq === latest(s)!.seq ? 'needs-reconnect' : 'release-pending')
  const lag = (atMs - last.atMs) / 1000
  if (!(lag >= 0 && lag <= timing.commandSeconds)) return refuse('stale')
  if (!last.riding) return refuse('not-riding')
  if (!last.powerW) return refuse('no-power')
  const limits: Limits = { acceptedMaxWatts, device: { ...device } }
  if (event.program) limits.program = { ...event.program }
  const state: WorkoutState = {
    ...s,
    gradualCooldown: s.gradualCooldown || !!event.program,
    control: { on: true, limits },
  }
  if (control.on) return { state }
  const heartRateAgeSeconds = (last.heartRateAgeSeconds ?? Infinity) + lag
  const started = regulate({ ...state, last: { ...last, heartRateAgeSeconds } }, 0)
  // The transport needs a target within the same click. Waiting for one would only lose it.
  if (requested(started) === null) return refuse(refusals[started.regulation.hold!] ?? 'no-power')
  return {
    state: { ...started, last, silence: { ...started.silence, pulseAtMs: pulseClock(state, 0) } },
  }
}

/** Never raises anything, so it needs no check of riding, pulse or power. */
function limit(s: WorkoutState, acceptedMaxWatts: number): Outcome {
  if (!s.control.on) return { state: s, refused: 'not-engaged' }
  const { limits } = s.control
  if (!finite(acceptedMaxWatts) || acceptedMaxWatts <= 0 || acceptedMaxWatts > limits.acceptedMaxWatts)
    return { state: s, refused: 'invalid-limits' }
  // The trainer cannot brake this little. Letting go is the only way to stay below.
  const lower = { ...limits, acceptedMaxWatts }
  if (!fitsGoal(lower, running(s).goal, s.main?.goal)) return { state: switchOff(s, 'limit-too-low') }
  const watts = Math.min(requested(s)!, fit(acceptedMaxWatts, lower).watts)
  return { state: request({ ...s, control: { on: true, limits: lower } }, watts, 'limits') }
}

const goalWatts = (goal: Goal) =>
  goal.kind === 'power' ? goal.watts : goal.kind === 'pulse' ? goal.startWatts : null

/** As in `createWorkout`: no bound and no watts of the earlier plan reach into the new one. */
function anotherPlan(s: WorkoutState, plan: Plan): Outcome {
  if (!finished(s)) return { state: s, refused: 'wrong-phase' }
  if (planProblems(plan).length) return { state: s, refused: 'invalid-plan' }
  if (s.sections.length >= recordBounds.sections) return { state: s, refused: 'too-many-changes' }
  const { warmup, main, cooldown } = plan
  const first: Section = {
    ...copyPhase(warmup ?? main),
    phase: warmup ? 'warmup' : 'main',
    begunBy: 'rider',
    from: s.clock,
  }
  const next: WorkoutState = {
    ...s,
    main: warmup && copyPhase(main),
    cooldown: cooldown && copyPhase(cooldown),
    control: { on: false, reason: 'not-engaged' },
    heldWatts: null,
    rest: null,
    gradualCooldown: false,
  }
  return { state: enter(next, first, null, true) }
}

function change(s: WorkoutState, event: Extract<Event, { type: 'change' }>): Outcome {
  if (event.plan) return anotherPlan(s, event.plan)
  const { now, main, cooldown } = event
  const { phase, goal } = running(s)
  const refuse = (refused: Refusal): Outcome => ({ state: s, refused })
  if (phase === 'free') return refuse('finished')
  if ((main && phase !== 'warmup') || (cooldown !== undefined && phase === 'cooldown'))
    return refuse('wrong-phase')
  const problems = [
    ...(now ? phaseProblems(phase, now) : []),
    ...(main ? phaseProblems('main', main) : []),
    ...(cooldown ? phaseProblems('cooldown', cooldown) : []),
  ]
  if (problems.length) return refuse('invalid-plan')
  if (s.control.on && !fitsGoal(s.control.limits, now?.goal, main?.goal)) return refuse('invalid-limits')
  if (s.control.on && tooCoarse(s.control.limits.device, now?.goal, main?.goal))
    return refuse('coarse-device')
  if (now && s.sections.length >= recordBounds.sections) return refuse('too-many-changes')
  const state: WorkoutState = {
    ...s,
    main: main ? copyPhase(main) : s.main,
    cooldown: cooldown === undefined ? s.cooldown : cooldown ? copyPhase(cooldown) : undefined,
  }
  if (!now) return { state }
  const section: Section = { ...copyPhase(now), phase, begunBy: 'change', from: s.clock }
  // A gradual cooldown goes on from its present watts. Only a goal above them is a wish for more.
  const present = requested(s)
  const descending =
    phase === 'cooldown' &&
    s.control.on &&
    s.gradualCooldown &&
    section.goal.kind === 'power' &&
    present !== null &&
    section.goal.watts <= present
  const next = enter(state, section, descending ? present : changedCeiling(s, section.goal))
  const { regulation } = s
  // A lower start must not turn a queued step into a smaller increase.
  if (
    goal.kind === 'pulse' &&
    section.goal.kind === 'pulse' &&
    section.goal.startWatts < goal.startWatts
  )
    return { state: { ...next, interruptedRise: pendingRise(s) } }
  if (
    !(regulation.started || regulation.back) ||
    section.goal.kind !== 'pulse' ||
    goalWatts(section.goal) !== goalWatts(goal)
  )
    return { state: next }
  // A higher, disjoint guided zone can keep the *remaining* ramp after the
  // trainer has accepted the restart. It cannot inherit proof of reaching
  // the new range, a single low sample, or a fresh recovery window.
  if (
    regulation.back &&
    goal.kind === 'pulse' &&
    section.goal.min > goal.max &&
    guided(goal.pacing) &&
    guided(section.goal.pacing) &&
    present !== null &&
    s.confirmed?.watts != null &&
    // A final step waiting for the radio has not reached the old target yet.
    Math.min(present, s.confirmed.watts) < regulation.back.watts
  ) {
    // Even a queued step needs five seconds below the new zone. If already
    // transmitted it will still receive its real answer.
    const interruptedRise = pendingRise(s)
    const pendingAtChange = s.interruptedRise ? regulation.back.pendingAtChange : interruptedRise
    const back = { ...regulation.back, proven: false, waited: true, pendingAtChange }
    return { state: { ...next, interruptedRise, regulation: { ...idle, back } } }
  }
  // The regulated watts stay the starting point, above the planned start as well as below it.
  // Only a new duration does not even disturb the waiting times. Both goals come from `copyPhase`.
  const sameGoal = JSON.stringify(section.goal) === JSON.stringify(goal)
  return { state: { ...next, regulation: sameGoal ? regulation : { ...idle, started: true } } }
}

/** Only a higher figure is a wish for more watts. Anything else keeps the bound of the present section. */
function changedCeiling(s: WorkoutState, next: Goal): number | null {
  const { goal } = running(s)
  const old = goalWatts(goal)
  const figure = goalWatts(next)
  if (old === null || figure === null || figure > old) return null
  // The start of a pulse phase says nothing about its present watts, so fixed watts are a new choice.
  if (goal.kind === 'pulse' && next.kind === 'power') return null
  const ceiling = s.regulation.started ? requested(s) : s.ceilingWatts
  if (figure === old) return ceiling
  // An increase that is still waiting must not follow a reduction either. While switched off every
  // increase is waiting, and the last target of the phase takes the place of the present one.
  const present = s.control.on ? requested(s) : s.heldWatts
  const bounded = Math.min(figure, ceiling ?? Infinity)
  const wanted = s.control.on ? fit(bounded, s.control.limits).watts : bounded
  return present !== null && wanted > present ? present : ceiling
}

/** What single steps count from and how far they reach. `null` if a step can not reach the trainer. */
function adjustable(s: WorkoutState): Adjustable | null {
  const { phase, goal } = running(s)
  if (!s.control.on || phase !== 'main' || goal.kind !== 'power' || activating(s)) return null
  const { limits } = s.control
  const lowestWatts = Math.max(1, bottom(limits.device))
  const highestWatts = top(limits)
  // An increase that was given up is no wish any more. Counting from it would turn one watt into a jump.
  const wish = Math.min(goal.watts, s.ceilingWatts ?? Infinity)
  return {
    watts: Math.min(highestWatts, Math.max(lowestWatts, wish)),
    lowestWatts,
    highestWatts,
  }
}

function shiftLoad(s: WorkoutState, by: 1 | -1): Outcome {
  const { phase, goal } = running(s)
  if (phase !== 'main' || goal.kind === 'free') return { state: s, refused: 'wrong-phase' }
  if (!s.control.on || activating(s)) return { state: s, refused: 'not-engaged' }
  const { limits } = s.control
  const current = requested(s)!
  const confirmed = s.confirmed!.watts!
  const step = limits.device.stepWatts
  const size = goal.kind === 'pulse' ? Math.min(shiftWatts, goal.pacing.stepUpWatts) : shiftWatts
  const delta = Math.max(1, Math.floor(size / step)) * step
  if (by > 0) {
    if (unanswered(s) || s.regulation.shiftUp !== undefined)
      return { state: s, refused: 'shift-pending' }
    if (!pedalling(s)) return { state: s, refused: 'no-power' }
    if (goal.kind === 'pulse') {
      const bpm = controlPulse(s)
      if (bpm === undefined || !fresh(s)) return { state: s, refused: 'no-pulse' }
      if (bpm >= goal.max) return { state: s, refused: 'pulse-ceiling' }
      if (!s.regulation.started && !s.regulation.back) return { state: s, refused: 'shift-pending' }
    }
  }
  // A return ramp can still be well below the fixed goal. Raising that goal must
  // never replace it with a lower ramp value. Easing off works from the load now.
  const wish = goal.kind === 'power' ? fit(adjustable(s)!.watts, limits).watts : current
  const base = by < 0 ? Math.min(current, confirmed) : wish
  const lower = minimumLimit(limits.device, goal.kind === 'pulse')
  const watts = fit(Math.max(lower, base + by * delta), limits).watts
  if (by > 0 ? watts <= wish : watts >= current) return { state: s, refused: 'invalid-limits' }
  if (goal.kind === 'power') return adjust(s, by, watts)
  // Keep the plan and zone intact. Start the automatic correction timers over at this load.
  const bpm = controlPulse(s)
  const regulation: Regulation = {
    ...idle,
    started: true,
    mode: bpm !== undefined && bpm < goal.min ? 'raising' : 'holding',
  }
  if (by > 0) return { state: { ...s, regulation: { ...regulation, shiftUp: watts } } }
  regulation.lighterSince = s.clock
  return { state: request({ ...s, regulation }, watts, 'goal') }
}

function adjust(s: WorkoutState, by: 1 | -1, shifted?: number): Outcome {
  const refuse = (refused: Refusal): Outcome => ({ state: s, refused })
  const section = running(s)
  if (section.phase !== 'main' || section.goal.kind !== 'power') return refuse('wrong-phase')
  const range = adjustable(s)
  if (!s.control.on || !range) return refuse('not-engaged')
  const { limits } = s.control
  const { hold } = s.regulation
  const present = requested(s)!
  const waiting = fit(range.watts, limits).watts > present
  const stepped = waiting ? s.regulation.stepped : true
  let watts = shifted ?? (by > 0 ? Math.floor(range.watts) + 1 : Math.ceil(range.watts) - 1)
  if (watts < range.lowestWatts || watts > range.highestWatts) return refuse('invalid-limits')
  if (by < 0) {
    // An answer on its way only delays the steps, they still add up. Whoever takes watts off while the
    // pedals or a gentle return hold an increase back must not get any of it afterwards.
    const still = !pedalling(s) || (waiting && hold === 'not-pedalling')
    const returning = waiting && limits.program?.restart && !stepped
    const accepted = Math.min(present, s.confirmed!.watts!)
    if ((still || returning) && fit(watts, limits).watts > accepted) watts = accepted
  }
  const state: WorkoutState = {
    ...s,
    sections: [...s.sections.slice(0, -1), { ...section, goal: { kind: 'power', watts } }],
    // The new figure already contains it.
    ceilingWatts: null,
    regulation: { ...s.regulation, stepped },
  }
  // Only less applies here. More waits for the next tick with its checks, as everywhere else.
  return { state: request(state, Math.min(present, fit(watts, limits).watts), 'goal') }
}

function answer(s: WorkoutState, seq: number, ok: boolean, atMs?: number): WorkoutState {
  const known = s.requests.find((request) => request.seq === seq)
  // Neither a repeated answer nor one from an earlier connection says anything about now.
  if (!known || seq <= Math.max(s.confirmed?.seq ?? 0, s.lostSeq) || seq === s.refusedSeq) return s
  if (ok)
    return {
      ...s,
      confirmed: { seq, watts: known.watts },
      confirmedAtMs:
        known.watts === null || !finite(atMs) ? undefined : Math.max(s.last?.atMs ?? 0, atMs),
      regulation:
        s.regulation.back?.pendingAtChange === seq
          ? { ...s.regulation, lowSeconds: null }
          : s.regulation,
      interruptedRise: s.interruptedRise === seq ? undefined : s.interruptedRise,
      silence: { ...s.silence, answer: 0 },
    }
  // Late refusals of an abandoned request do not matter once the control is off.
  if (!s.control.on) return seq === latest(s)!.seq ? { ...s, refusedSeq: seq } : s
  return switchOff({ ...s, refusedSeq: seq }, 'device-refused')
}

/** Discard only an unsent tail. All older procedures have already settled by
 * the time the radio calls this. Keep the actual confirmation and measurement
 * history intact, without inventing a write back to the same watts. */
function withhold(s: WorkoutState, seq: number): WorkoutState {
  if (!s.control.on || latest(s)?.seq !== seq || !unanswered(s)) return s
  const confirmed = s.confirmed
  if (confirmed?.watts == null || requested(s)! <= confirmed.watts) return switchOff(s, 'device-ended')
  const index = s.requests.findIndex((r) => r.seq === confirmed.seq)
  if (index < 0) return switchOff(s, 'device-ended')
  return {
    ...s,
    requests: s.requests.slice(0, index + 1),
    regulation: { ...s.regulation, manualRise: undefined },
    interruptedRise: undefined,
    silence: { ...s.silence, answer: 0 },
  }
}

function meantFor(s: WorkoutState, at: SectionRef | undefined) {
  const { phase, from } = running(s)
  return at?.phase === phase && at.from === from
}

/**
 * The whole machine. Pure: neither clock, device nor storage is touched and `state` stays intact.
 * Higher targets only arise in a `tick`, or in `engage` from the readings of a tick just before.
 */
export function dispatch(state: WorkoutState, event: Event): Outcome {
  const { type } = event
  if (
    type === 'engage' ||
    type === 'next' ||
    type === 'cooldown' ||
    type === 'change' ||
    type === 'adjust' ||
    type === 'shift'
  ) {
    const another = type === 'change' && event.plan
    if (finished(state) && !another) return { state, refused: 'finished' }
    if (!meantFor(state, event.at)) return { state, refused: 'outdated' }
  }
  switch (event.type) {
    case 'tick':
      return { state: tick(state, event, event.beforeEdit) }
    case 'engage':
      return engage(state, event)
    case 'limit':
      return limit(state, event.acceptedMaxWatts)
    case 'disengage':
      return { state: switchOff(state, event.reason ?? 'rider') }
    case 'next':
      return { state: enterNext(state, state.clock, 'rider') }
    case 'cooldown': {
      if (running(state).phase === 'cooldown') return { state, refused: 'wrong-phase' }
      const cooldown = event.phase ?? state.cooldown
      if (!cooldown) return { state, refused: 'no-cooldown' }
      if (phaseProblems('cooldown', cooldown).length) return { state, refused: 'invalid-plan' }
      const next = { ...state, main: undefined, cooldown: copyPhase(cooldown) }
      return { state: enterNext(next, state.clock, 'rider') }
    }
    case 'change':
      return change(state, event)
    case 'adjust':
      return adjust(state, event.by)
    case 'shift':
      return shiftLoad(state, event.by)
    case 'free': {
      if (finished(state)) return { state, refused: 'finished' }
      const off = { ...switchOff(state, 'rider'), main: undefined, cooldown: undefined }
      return { state: enterNext(off, state.clock, 'rider') }
    }
    case 'answer':
      return { state: answer(state, event.seq, event.ok, event.atMs) }
    case 'withheld':
      return { state: withhold(state, event.seq) }
    case 'ended':
      return { state: switchOff(state, 'device-ended') }
  }
}

/** `watts` is what the rider last asked for, without any part that was given up or can not apply. On a
 * coarse grid the request stays below it. */
export type Adjustable = { watts: number; lowestWatts: number; highestWatts: number }

export type WorkoutView = {
  phase: PhaseName
  /** Pass it back as `at` with every command that is meant for this section. */
  section: SectionRef
  goal: Goal
  elapsedSeconds: number
  /** `null` if the phase has no planned end. */
  remainingSeconds: number | null
  /** The rider has to end this phase, e.g. by starting the cooldown. */
  endsManually: boolean
  next: PhaseName | null
  /** To announce a jump of the watts, or that a new click will be needed. */
  nextGoal: Goal | null
  control: { on: true; acceptedMaxWatts: number } | { on: false; reason: OffReason }
  /** Asked for by the app. `watts: null` means no target. `lost`: the connection ended first. */
  requested: {
    seq: number
    watts: number | null
    answer: 'none' | 'pending' | 'confirmed' | 'refused' | 'lost'
  }
  /** Last request the trainer acknowledged, which is still no proof of any effect. */
  confirmed: { seq: number; watts: number | null } | null
  /** Live sensor values of the last tick. The only actual measurements here. */
  measured: Measured
  /** Direction of the pulse regulation, `null` outside of it. */
  pulse: Regulation['mode'] | null
  /** Returning to an earlier level while the regular pulse algorithm is suspended. */
  recovery?: 'in-zone' | 'ramp'
  hold: Hold | null
  limitedBy: LimitedBy | null
  /** For `adjust`. `null` whenever it would be refused, apart from the ends of this range. */
  adjustable: Adjustable | null
}

export function view(s: WorkoutState): WorkoutView {
  const { phase, goal, from, seconds } = running(s)
  const { control, regulation, ceilingWatts } = s
  const last = latest(s)
  let limitedBy: LimitedBy | null = null
  if (control.on && goal.kind === 'power') {
    const capped = ceilingWatts !== null && ceilingWatts < goal.watts
    limitedBy =
      fit(capped ? ceilingWatts : goal.watts, control.limits).limitedBy ??
      (capped ? 'earlier-request' : null)
  } else if (control.on && regulation.hold === 'at-limit') {
    limitedBy = regulation.mode === 'lowering' ? 'device-min' : topLimit(control.limits)
  }
  const next = phase === 'free' ? null : s.main ? 'main' : s.cooldown ? 'cooldown' : 'free'
  return {
    phase,
    section: { phase, from },
    goal,
    elapsedSeconds: s.clock - from,
    remainingSeconds: seconds === undefined ? null : from + seconds - s.clock,
    endsManually: phase !== 'free' && seconds === undefined,
    next,
    nextGoal: next && ((s.main ?? s.cooldown)?.goal ?? { kind: 'free' }),
    control: control.on ? { on: true, acceptedMaxWatts: control.limits.acceptedMaxWatts } : control,
    requested: {
      seq: last?.seq ?? 0,
      watts: last?.watts ?? null,
      answer: !last
        ? 'none'
        : last.seq <= s.lostSeq
          ? 'lost'
          : !unanswered(s)
            ? 'confirmed'
            : s.refusedSeq === last.seq
              ? 'refused'
              : 'pending',
    },
    confirmed: s.confirmed,
    measured: measured(s),
    pulse: control.on && goal.kind === 'pulse' && regulation.started ? regulation.mode : null,
    recovery:
      control.on && goal.kind === 'pulse' && regulation.back && !regulation.hold
        ? (controlPulse(s) ?? 0) >= goal.min
          ? 'in-zone'
          : 'ramp'
        : undefined,
    hold: control.on ? regulation.hold : null,
    limitedBy,
    adjustable: adjustable(s),
  }
}
