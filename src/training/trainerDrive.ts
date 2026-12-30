import { t } from '../i18n'
import {
  FIRST_TARGET_LIMIT_W,
  interruptedStroke,
  pedalWindowMs,
  type WorkoutPermission,
  PowerControlError,
  type Handback,
  type PowerControl,
  type PowerSession,
  type PowerSessionStatus,
  type PowerSupport,
} from '../sensors'
import type { Leftover } from '../storage/ownership'
import { approvalMinimum } from './plannedTraining'
import {
  createWorkout,
  dispatch,
  pulseRiseCeiling,
  pulseExpired,
  restoreWorkout,
  storeWorkout,
  signalBounds,
  timing,
  view,
  type Event as WorkoutEvent,
  type Plan,
  type Refusal,
  type SectionRef,
  type Tick,
  type WorkoutState,
} from '../workout'

/** Only changes a rider can make. Answers and measurements come from the link and the clock. */
export type WorkoutCommand = Extract<
  WorkoutEvent,
  { type: 'limit' | 'next' | 'cooldown' | 'change' | 'adjust' | 'shift' | 'free' }
>
export type DriveRefusal = Refusal | 'unsupported' | 'already-active'
/** Bound to this ride and radio. Nothing in this object may be serialised. */
type Approval = {
  ticket: WorkoutPermission
  lifetime: AbortController
  cap: number
  easyMaxBpm?: number
  mode: 'pedal' | 'restart' | 'active'
  until: number
  firstPacket?: { atMs: number; wallMs: number }
  lastPacket?: number
  /** First and latest packet of an uninterrupted run of zero watts. */
  zeros?: { from: number; to: number }
  /** Time of the actual sample, including the last one before a halt. */
  pulseAt?: number
}
export type RideApproval = {
  event: Event
  plan: Plan
  radio: PowerControl
  maxW: number
  easyMaxBpm?: number
}
type Interval = {
  owner: number
  ride?: string
  radio: PowerControl
  signal: AbortController
  sent: number
  session?: PowerSession
  closing: boolean
}
type Notice = { id: number; seq: number; watts: number; previousWatts: number }
/** "latest" also identifies the rider's trainer after a dropout or during a demo.
 * Undefined once a trainer without power control was paired: it may be the same one or another. */
export type UncertainTarget = { watts: number; connected: boolean; latest: boolean | undefined }
/** Without a label, every link counts as another trainer: rather warn too long than too briefly. */
const trainerOf = (radio: PowerControl): symbol | PowerControl => radio.trainer ?? radio
const handbackOk = (value: Handback) =>
  value === 'reset' || value === 'not-needed' || value === 'not-held'
/** For a return that is open without any known watts, once another link is up. */
const OPEN_RETURN = t(
  'Eine zuvor gesteuerte Rolle hat die Freigabe nicht bestätigt. Prüfe den Widerstand.',
  'A trainer controlled earlier has not confirmed the release. Check the resistance.',
)

/**
 * The sole bridge from the pure workout machine to the FTMS control point.
 * A ride can change while its trainer is still handing back control. The old interval
 * owns that final answer, but never the requests of a new workout or a new connection.
 */
export class TrainerDrive {
  /** An ordinary end to the wait belongs with the current goal, not a radio fault. */
  waitEnded?: 'expired' | 'no-pulse' | 'above-zone' | 'clock-gap'
  private state?: WorkoutState
  private approval?: Approval
  private pulseWallMs?: number

  get pendingPulse(): 'no-pulse' | 'above-zone' | undefined {
    if (!this.pending || !this.state?.last) return
    const { last, main } = this.state
    const current = view(this.state).goal
    const pulse = current.kind === 'pulse' ? current : main?.goal
    if (pulse?.kind !== 'pulse') return
    const bpm = last?.heartRateBpm
    if (
      bpm == null ||
      bpm < signalBounds.minControlBpm ||
      (last?.heartRateAgeSeconds ?? Infinity) > timing.pulseFreshSeconds
    )
      return 'no-pulse'
    if (bpm > pulse.max) return 'above-zone'
  }
  get pending() {
    const mode = this.approval?.mode
    return mode === 'active' ? undefined : mode
  }
  /** A failed write can poison this link even if the return itself succeeded.
   * A residual target belongs to the physical trainer, independently of this link. */
  get needsReconnect() {
    return (
      !!this.radio &&
      (this.radio.needsReconnect || this.handback === 'stopped' || this.handback === 'unconfirmed')
    )
  }
  get approvedLimit() {
    return this.approval?.cap
  }
  get enabled() {
    return !!this.approval || !!this.state?.control.on
  }
  get pulseRequired() {
    return (
      !!this.state &&
      (view(this.state).goal.kind === 'pulse' ||
        (!!this.approval && this.state.main?.goal.kind === 'pulse'))
    )
  }

  /** Consume the start click while the rider can still see the plan. The first
   * target is never based on a reading from the menu or a cached wheel speed. */
  authorize(
    { event, radio, maxW, easyMaxBpm }: RideApproval,
    atMs: number,
    pulseAgeSeconds?: number,
    pulseWallMs?: number,
  ): DriveRefusal | undefined {
    if (!this.state || this.state.clock !== 0 || this.radio !== radio) return 'outdated'
    if (this.approval || this.interval || this.state.control.on) return 'already-active'
    if (!radio.authorizeWorkout || !this.support?.supported) return 'unsupported'
    if (this.needsReconnect) return 'needs-reconnect'
    const { maxW: deviceMax, stepW } = this.support.range
    const goal = view(this.state).goal
    const pulse = goal.kind === 'pulse' || this.state.main?.goal.kind === 'pulse'
    if (
      !Number.isInteger(maxW) ||
      maxW < approvalMinimum(this.support.range, pulse) ||
      maxW > Math.min(deviceMax, FIRST_TARGET_LIMIT_W)
    )
      return 'invalid-limits'
    if (goal.kind === 'free') return 'free-phase'
    if (
      stepW > 10 ||
      [goal, this.state.main?.goal].some((g) => g?.kind === 'pulse' && stepW > g.pacing.stepUpWatts)
    )
      return 'coarse-device'
    if (
      pulse &&
      !(pulseAgeSeconds != null && pulseAgeSeconds >= 0 && pulseAgeSeconds <= timing.pulseFreshSeconds)
    )
      return 'no-pulse'
    const lifetime = new AbortController()
    try {
      const ticket = radio.authorizeWorkout(event, maxW, lifetime.signal)
      this.waitEnded = undefined
      this.pulseWallMs = pulse ? pulseWallMs : undefined
      this.approval = {
        ticket,
        cap: maxW,
        lifetime,
        easyMaxBpm,
        mode: 'pedal',
        pulseAt: pulseAgeSeconds === undefined ? undefined : atMs - pulseAgeSeconds * 1000,
        until: atMs + pedalWindowMs,
      }
    } catch (error) {
      lifetime.abort()
      // The start page shows only the refusal, so it has to carry the advice.
      if (error instanceof PowerControlError && error.code === 'needs-reconnect')
        return 'needs-reconnect'
      this.error =
        error instanceof PowerControlError
          ? error.message
          : t('Keine Freigabe.', 'Control not approved.')
      return 'not-engaged'
    }
  }

  private cancelApproval() {
    const a = this.approval
    this.approval = undefined
    a?.lifetime.abort()
  }

  watch(atMs: number) {
    const a = this.approval
    if (!this.enabled) return
    if (a && a.mode !== 'active' && a.ticket.revoked) {
      this.error = new PowerControlError(a.ticket.revoked).message
      this.stop()
      this.redraw()
      return
    }
    if (
      a &&
      (globalThis.document?.hidden ||
        // Some trainers do not transmit until the first pedal stroke.
        (a.lastPacket === undefined
          ? atMs < a.until - pedalWindowMs
          : atMs < a.lastPacket || atMs - a.lastPacket >= timing.gapSeconds * 1000) ||
        (a.mode !== 'active' && atMs >= a.until))
    ) {
      this.stop('clock-gap')
      if (a.mode !== 'active') this.waitEnded = atMs >= a.until ? 'expired' : 'clock-gap'
      this.redraw()
      return
    }
    // Check the previous beat before receive() can replace it. The workout
    // clock is frozen while waiting and may miss short sleeps while riding.
    const waiting = a && a.mode !== 'active'
    if (
      ((waiting && a.pulseAt !== undefined && pulseExpired(atMs, a.pulseAt)) ||
        (this.pulseWallMs !== undefined && pulseExpired(Date.now(), this.pulseWallMs))) &&
      this.pulseRequired
    ) {
      this.stop('pulse-lost')
      if (waiting) this.waitEnded = 'no-pulse'
      this.redraw()
    }
  }

  /** Called only for live power packets from this trainer. Two distinct
   * pedalling samples filter out a delayed echo and short hand movements. */
  pedal(atMs: number, watts: number, wallMs = Date.now()) {
    const a = this.approval
    if (!a || !this.state || !this.radio) return
    const { last } = this.state
    a.lastPacket = atMs
    a.zeros = watts ? undefined : { from: a.zeros?.from ?? atMs, to: atMs }
    if (a.mode === 'active') {
      if (this.starting && !watts) {
        if (!this.state.control.on || !this.state.control.limits.program?.restart) this.stop()
        else {
          // Return control immediately. Only another pair of live strokes can start again,
          // after a confirmed Reset and within the remainder of the same coast.
          a.mode = 'restart'
          a.firstPacket = undefined
          this.state = dispatch(this.state, { type: 'disengage', reason: 'standstill' }).state
          this.forward(interruptedStroke)
        }
      }
      return
    }
    if (
      this.interval ||
      !last?.riding ||
      !last.connected ||
      last.atMs !== atMs ||
      last.powerW !== watts ||
      watts < 10
    ) {
      a.firstPacket = undefined
      return
    }
    // A short sleep may fall below the ride's pause threshold. It still
    // separates two strokes. A clock adjustment alone never proves motion.
    if (!a.firstPacket || atMs - a.firstPacket.atMs > 2500 || wallMs - a.firstPacket.wallMs > 2500) {
      a.firstPacket = { atMs, wallMs }
      return
    }
    if (atMs - a.firstPacket.atMs < 120) return
    const program = { restart: a.mode === 'restart', easyMaxBpm: a.easyMaxBpm }
    const first = this.offer(view(this.state).section, a.cap, atMs, program)
    if ('refused' in first) {
      const pulse = this.pendingPulse
      // Only a live reading can keep the restart pending. Do not extend its deadline.
      if (a.mode === 'restart' && first.refused === 'above-zone' && pulse === 'above-zone') {
        a.firstPacket = undefined
        return
      }
      this.stop()
      this.waitEnded = pulse
      return
    }
    a.mode = 'active'
    this.open(this.radio, first, (opts) => a.ticket.start(opts))
  }

  private radio?: PowerControl
  /** The latest link, also after it is gone. A demo ride can detach and reattach the same one.
   * Empty after pairing a trainer without power control, which nothing can identify. */
  private link?: PowerControl
  private interval?: Interval
  private owner = 0
  private check?: Promise<void>
  private notice?: Notice
  private hideAt = 0
  private changeId = 0
  support?: PowerSupport
  error?: string
  handback?: Handback
  /** Per trainer. Only an answer of that very trainer removes its entry. */
  private readonly left = new Map<symbol | PowerControl, { rides: Set<string>; value: Leftover }>()
  /** A trainer may report a new target even after acknowledging a clean reset. */
  private lastReturn?: string
  /** Noted before a reload, per ride. No link can be recognised as the trainer it was about. */
  private readonly recalled = new Map<string, Leftover>()
  constructor(
    private readonly redraw: () => void,
    private readonly rideId: () => string | undefined = () => undefined,
    private readonly readAtWrite?: (
      notBeforeMs: number,
    ) => Pick<Tick, 'powerW' | 'heartRateBpm' | 'heartRateAgeSeconds'>,
    private readonly now?: () => number,
  ) {}

  get view() {
    return this.state && view(this.state)
  }
  get available() {
    return !!this.radio
  }
  get checking() {
    return !!this.check
  }
  get releasing() {
    return !!this.interval?.closing
  }
  get starting() {
    return !!this.interval && !this.releasing && !this.interval.session
  }
  /** Every target that may still apply, the highest first. */
  get uncertainTargets(): UncertainTarget[] {
    const here = this.radio && trainerOf(this.radio)
    const latest = this.link && trainerOf(this.link)
    const targets: UncertainTarget[] = []
    const returning = this.interval?.closing ? this.interval : undefined
    const subject = returning && trainerOf(returning.radio)
    let pending = returning?.session ? returning.session.status.uncertainW : returning?.radio.activationW
    for (const [trainer, { value }] of this.left) {
      if (value === 'open') continue
      if (trainer === subject && pending !== undefined) {
        pending = Math.max(value, pending)
        continue
      }
      targets.push({ watts: value, connected: trainer === here, latest: latest && trainer === latest })
    }
    if (subject && pending !== undefined)
      targets.push({ watts: pending, connected: subject === here, latest: latest && subject === latest })
    // Several rides can have noted the same trainer. One line with the highest target is enough.
    const earlier = [...this.recalled.values()].filter((left) => left !== 'open')
    if (earlier.length)
      targets.push({ watts: Math.max(...earlier), connected: false, latest: undefined })
    return targets.sort((a, b) => b.watts - a.watts)
  }
  /** The highest of them. May belong to a trainer other than the connected one. */
  get uncertainW(): number | undefined {
    return this.uncertainTargets[0]?.watts
  }
  /** The page may be unloaded before a pending handback receives an answer.
   * What was itself noted before a reload counts only for the ride it was noted in. */
  leftover(ride: string): Leftover | undefined {
    let highest = this.recalled.get(ride)
    for (const entry of this.left.values()) {
      if (!entry.rides.has(ride)) continue
      if (
        highest === undefined ||
        highest === 'open' ||
        (entry.value !== 'open' && entry.value > highest)
      )
        highest = entry.value
    }
    const returning = this.interval
    if (returning?.closing && returning.ride === ride) {
      // pagehide may abort an activation before we even receive a session.
      const activation = !returning.session && returning.radio.activationW
      if (typeof activation === 'number')
        return Math.max(typeof highest === 'number' ? highest : 0, activation)
      // A pending return alone warrants a neutral message. Do not understate the risk
      // when a number for another trainer is already visible for the same ride.
      const status = returning.session?.status
      if (typeof highest !== 'number') return status?.uncertainW ?? 'open'
      return Math.max(highest, status?.uncertainW ?? 0, status?.confirmedW ?? 0, status?.requestedW ?? 0)
    }
    return highest
  }
  /** Only a trainer seen by this page can still answer for a detached recording. */
  tracksReturn(ride: string) {
    if (this.interval?.ride === ride || this.lastReturn === ride) return true
    for (const entry of this.left.values()) if (entry.rides.has(ride)) return true
    return false
  }
  /** Shows a warning from before a reload again, as one about a trainer controlled earlier.
   * It never asks for a reconnect and never stands in the way of a new approval. */
  recall(ride: string, left: Leftover) {
    if (this.leftover(ride) === undefined) this.recalled.set(ride, left)
  }
  get earlierWarning() {
    // Don't attribute an unfinished return to the new Bluetooth connection.
    if (this.uncertainTargets.length) return
    if (this.recalled.size) return OPEN_RETURN
    for (const entry of this.left.values()) if (entry.value === 'open') return OPEN_RETURN
  }
  get targetChange() {
    return this.notice
  }
  get programmed() {
    return !!this.state
  }
  snapshot() {
    return this.state && storeWorkout(this.state)
  }

  prepare(plan?: Plan, activeSeconds = 0) {
    this.stop()
    this.owner++
    this.waitEnded = undefined
    this.pulseWallMs = undefined
    this.state = plan && createWorkout(plan, activeSeconds)
    this.notice = undefined
    this.settleError()
  }

  /** Forgets the message unless it still explains the state of the connected (or lost) trainer. */
  private settleError() {
    const uncertain = this.link && typeof this.left.get(trainerOf(this.link))?.value === 'number'
    if (!uncertain && !this.releasing && this.handback !== 'unconfirmed' && this.handback !== 'stopped')
      this.error = undefined
  }

  restore(data: unknown, activeSeconds: number) {
    this.prepare()
    const result = restoreWorkout(data, activeSeconds)
    if (result.ok) this.state = result.state
    return result.ok
  }

  /** The rider chose this trainer. Unlike `connect(undefined)` after a dropout or for a demo,
   * a trainer without power control then takes the place of the latest one. */
  pair(radio?: PowerControl) {
    this.connect(radio)
    if (radio || !this.link) return
    const known = typeof this.left.get(trainerOf(this.link))?.value === 'number'
    this.link = undefined
    // Advice to reconnect would now point at the new trainer. The warning itself stays.
    this.error = known || !this.handback || handbackOk(this.handback) ? undefined : OPEN_RETURN
  }

  /** Attaches or detaches a link. Without one, the latest trainer remains the rider's trainer. */
  connect(radio?: PowerControl) {
    if (this.radio === radio) return
    const last = this.state?.last
    if (last) this.measure({ ...last, connected: false, powerW: undefined })
    this.stop()
    this.owner++
    this.radio = radio
    this.waitEnded = undefined
    this.support = undefined
    this.check = undefined
    if (radio && radio !== this.link) {
      // The new link is what the message asked for. A target left behind stays in `left`.
      this.link = radio
      this.error = undefined
      this.handback = undefined
    } else this.settleError()
  }

  /** Read capabilities while the editor is open. Never request control as part of this read. */
  inspect(): Promise<void> {
    const radio = this.radio
    if (!radio || this.interval || this.support?.supported) return Promise.resolve()
    if (this.check) return this.check
    const check = Promise.resolve()
      .then(() => radio.inspect())
      .catch((): PowerSupport => ({ supported: false, reason: 'no-answer' }))
      .then((support) => {
        if (this.check !== check || this.radio !== radio) return
        this.check = undefined
        this.support = support
        this.redraw()
      })
    this.check = check
    this.redraw()
    return check
  }

  measure(tick: Tick & { heartRateWallMs?: number }, beforeEdit = false, autoPaused = false) {
    if (!this.state) return
    if (this.notice && tick.atMs >= this.hideAt) this.notice = undefined
    const old = this.state
    const openingTargetW = this.interval?.radio.openingTargetW
    this.state = dispatch(old, { type: 'tick', ...tick, beforeEdit, openingTargetW }).state
    const a = this.approval
    const { heartRateBpm, heartRateAgeSeconds } = this.state.last ?? {}
    if (
      heartRateBpm != null &&
      heartRateBpm >= signalBounds.minControlBpm &&
      heartRateAgeSeconds != null &&
      heartRateAgeSeconds <= timing.pulseFreshSeconds
    ) {
      this.pulseWallMs = tick.heartRateWallMs
      if (a) a.pulseAt = Math.max(a.pulseAt ?? -Infinity, tick.atMs - heartRateAgeSeconds * 1000)
    }
    if (
      a &&
      old.control.on &&
      !this.state.control.on &&
      (this.state.control.reason === 'standstill' ||
        // A slowly fading flywheel can reach the low-power cut-off before the stop
        // timer. Require several seconds at zero, never just one dropped stroke.
        (this.state.control.reason === 'stall' &&
          old.silence.standstill >= 3 &&
          // One reading stays valid for seconds, so its age alone is no second observation.
          !!a.zeros &&
          a.zeros.to - a.zeros.from >= 2000) ||
        (autoPaused && this.state.control.reason === 'paused')) &&
      tick.connected &&
      tick.powerW === 0 &&
      view(old).requested.answer === 'confirmed' &&
      view(this.state).goal.kind !== 'free' &&
      a.ticket.coast()
    ) {
      a.mode = 'restart'
      a.until = tick.atMs + pedalWindowMs
      a.firstPacket = undefined
    }
    this.forward()
    // A short gap at rest is harmless. Starting or continuing a stroke still needs fresh data.
    if (
      a?.mode === 'restart' &&
      this.pendingPulse === 'no-pulse' &&
      (tick.powerW !== 0 || a.pulseAt === undefined || pulseExpired(tick.atMs, a.pulseAt))
    ) {
      this.cancelApproval()
      this.waitEnded = 'no-pulse'
      return
    }
    if (
      a &&
      (!tick.connected ||
        view(this.state).goal.kind === 'free' ||
        (a.mode === 'active' && !this.state.control.on))
    )
      this.cancelApproval()
  }

  command(event: WorkoutCommand): Refusal | undefined {
    if (!this.state) return 'finished'
    const result = dispatch(this.state, event)
    this.state = result.state
    if (!result.refused) this.waitEnded = undefined
    this.forward()
    if (!result.refused && this.approval) {
      if (this.pending || !this.state.control.on) this.cancelApproval()
      else this.approval.cap = Math.min(this.approval.cap, this.state.control.limits.acceptedMaxWatts)
    }
    return result.refused
  }

  stop(reason: 'rider' | 'pulse-lost' | 'clock-gap' = 'rider') {
    this.notice = undefined
    if (this.state) this.state = dispatch(this.state, { type: 'disengage', reason }).state
    this.forward()
    this.cancelApproval()
  }

  /** Dry run against the exact section and the *displayed* limit, including trainer rounding. */
  offer(
    at: SectionRef,
    acceptedMaxWatts: number,
    atMs: number,
    program?: import('../workout/program').Program,
  ): { refused: DriveRefusal } | { state: WorkoutState; seq: number; watts: number } {
    if (!this.state) return { refused: 'finished' }
    if (this.releasing) return { refused: 'release-pending' }
    if (this.interval || this.state.control.on) return { refused: 'already-active' }
    if (this.needsReconnect) return { refused: 'needs-reconnect' }
    if (!this.radio || !this.support?.supported) return { refused: 'unsupported' }
    if (!Number.isInteger(acceptedMaxWatts) || acceptedMaxWatts > FIRST_TARGET_LIMIT_W)
      return { refused: 'invalid-limits' }
    const { minW, maxW, stepW } = this.support.range
    const result = dispatch(this.state, {
      type: 'engage',
      program,
      at,
      acceptedMaxWatts,
      atMs,
      device: { minWatts: minW, maxWatts: maxW, stepWatts: stepW },
    })
    if (result.refused) return { refused: result.refused }
    const { seq, watts } = view(result.state).requested
    if (!watts || watts > acceptedMaxWatts) return { refused: 'invalid-limits' }
    return { state: result.state, seq, watts }
  }

  /** Called synchronously by the native click, even when resuming an old target. */
  activate(
    event: Event,
    at: SectionRef,
    cap: number,
    atMs: number,
    shownW?: number,
  ): DriveRefusal | undefined {
    const radio = this.radio
    const first = this.offer(at, cap, atMs)
    if ('refused' in first) return first.refused
    if (!radio) return 'disconnected'
    if (shownW !== undefined && shownW !== first.watts) return 'outdated'
    this.cancelApproval()
    this.open(radio, first, (opts) => radio.activate({ ...opts, event }))
  }

  /** GATT can remain occupied after the previous indication. Read the channels
   * again here, even if the next animation frame has not run since wake. */
  private allowIncrease(interval: Interval, watts: number, confirmed?: number) {
    const s = this.state
    if (
      !this.current(interval) ||
      interval.closing ||
      !s?.control.on ||
      !s.last?.riding ||
      !s.last.connected
    )
      return false
    const { goal, requested, phase } = view(s)
    const { program, acceptedMaxWatts } = s.control.limits
    if (watts > Math.min(acceptedMaxWatts, requested.watts ?? 0)) return false
    const live = this.readAtWrite ? this.readAtWrite(s.last.atMs) : s.last
    if (!live.powerW || live.powerW < (confirmed ?? 0) / 2) return false
    const { heartRateBpm: bpm, heartRateAgeSeconds: age } = live
    // A higher reading may arrive while a small recovery step waits for GATT.
    if (
      phase === 'cooldown' &&
      confirmed !== undefined &&
      program?.restart &&
      program.easyMaxBpm !== undefined &&
      bpm !== undefined &&
      bpm > program.easyMaxBpm &&
      age !== undefined &&
      age <= timing.pulseFreshSeconds
    )
      return false
    const pulse = goal.kind === 'pulse' ? goal : program && s.main?.goal
    if (pulse?.kind !== 'pulse') return true
    const starting = confirmed === undefined
    if (
      bpm === undefined ||
      bpm < signalBounds.minControlBpm ||
      age === undefined ||
      age > timing.pulseFreshSeconds
    ) {
      if (starting) this.waitEnded = 'no-pulse'
      return false
    }
    if (bpm > pulse.max) {
      if (starting) this.waitEnded = 'above-zone'
      return false
    }
    // Inside the band only the opening load or a deliberate shift can raise the target.
    if (starting) return true
    if (s.interruptedRise === requested.seq) return false
    return goal.kind === 'pulse'
      ? bpm < pulseRiseCeiling(s, goal)
      : bpm <= (program?.easyMaxBpm ?? pulse.max)
  }

  private open(
    radio: PowerControl,
    first: { state: WorkoutState; seq: number; watts: number },
    activate: WorkoutPermission['start'],
  ) {
    const interval: Interval = {
      owner: this.owner,
      ride: this.rideId(),
      radio,
      signal: new AbortController(),
      sent: first.seq,
      closing: false,
    }
    this.waitEnded = undefined
    this.state = first.state
    this.interval = interval
    this.error = undefined
    this.notice = undefined
    const open = async () => {
      try {
        const session = await activate({
          signal: interval.signal.signal,
          targetW: first.watts,
          allowIncrease: (watts, confirmed) => this.allowIncrease(interval, watts, confirmed),
          onChange: (status) => this.status(interval, status),
          onActivationReturn: () => {
            if (this.interval !== interval) return
            // A trainer can withdraw control before the first request resolves.
            // Close the interval now so the UI and recovery record see activationW.
            if (interval.closing) this.redraw()
            else this.status(interval, { phase: 'releasing' })
          },
          // Proof about the trainer itself, whatever became of this interval.
          onReset: () => {
            if (this.left.delete(trainerOf(radio))) this.redraw()
          },
          // Also long after this interval. A waiting approval is withdrawn by `watch`.
          onResidual: (watts) => {
            if (this.noteReturn(interval, watts)) this.redraw()
          },
        })
        interval.session = session
        if (!this.current(interval) || interval.closing) {
          this.release(interval, session)
          return
        }
        if (session.status.phase !== 'active') {
          this.status(interval, session.status)
          return
        }
        this.answer(interval, first.seq, session.status.confirmedW === first.watts)
      } catch (e) {
        if (this.interval !== interval) return
        const failure =
          e instanceof PowerControlError
            ? e
            : new PowerControlError('failed', { handback: 'unconfirmed' })
        const lost = failure.code === 'disconnected'
        if (this.link === radio) {
          if (
            !(failure.code === 'aborted' && this.waitEnded) &&
            (!interval.closing || !['aborted', 'released'].includes(failure.code))
          )
            this.error = failure.message
          if (failure.readOnly) this.support = { supported: false, reason: failure.readOnly }
        }
        if (lost) this.linkLost(interval)
        // A refused request can still quote the watts of an earlier ride.
        this.complete(interval, failure.handback, failure.inherited ? undefined : failure.uncertainW, {
          unusedOk: failure.code !== 'needs-reconnect',
          lost,
        })
      }
    }
    void open()
    this.redraw()
  }

  private current(interval: Interval) {
    return this.interval === interval && interval.owner === this.owner
  }

  /** The machine then names the lost link as the reason and expects no more answers. */
  private linkLost(interval: Interval) {
    if (!this.current(interval) || !this.state?.last) return
    const { last } = this.state
    this.state = dispatch(this.state, {
      type: 'tick',
      ...last,
      connected: false,
      powerW: undefined,
    }).state
  }

  private forward(interruption?: typeof interruptedStroke) {
    const interval = this.interval
    if (!interval || interval.closing) return
    if (!this.state?.control.on || !this.current(interval)) {
      this.notice = undefined
      interval.closing = true
      interval.signal.abort(interruption)
      if (interval.session && this.interval === interval) this.release(interval, interval.session)
      return
    }
    const session = interval.session
    const request = this.state.requests.at(-1)
    // A newer request makes the last change history, even before the trainer answers.
    if (this.notice && request?.seq !== this.notice.seq) this.notice = undefined
    if (!session || !request || request.watts === null || request.seq <= interval.sent) return
    const { seq, watts } = request
    interval.sent = seq
    void session.setTargetPower(watts).then(
      (out) => {
        if (!this.current(interval) || interval.closing || out.result === 'superseded') return
        if (out.result === 'withheld') {
          if (!this.state || this.state.requests.at(-1)?.seq !== seq) return
          this.state = dispatch(this.state, { type: 'withheld', seq }).state
          // The unsent number can be used again. The radio has no pending
          // procedure for it, so it cannot produce a late answer.
          if (this.state.control.on) interval.sent = this.state.confirmed!.seq
          this.forward()
          this.redraw()
          return
        }
        if (out.result === 'ended') {
          this.status(interval, session.status)
          if (!interval.closing && this.interval === interval) this.stop()
          return
        }
        this.answer(interval, seq, out.result === 'confirmed' && out.targetW === watts)
      },
      () => this.answer(interval, seq, false),
    )
  }

  private answer(interval: Interval, seq: number, ok: boolean) {
    if (!this.current(interval) || !this.state || interval.closing) return
    const prev = this.state.confirmed?.watts
    this.state = dispatch(this.state, { type: 'answer', seq, ok, atMs: this.now?.() }).state
    if (ok) {
      this.handback = undefined
      this.left.delete(trainerOf(interval.radio))
      // After a reload the trainer is unknown. A new target can settle only this ride's note.
      if (interval.ride) this.recalled.delete(interval.ride)
      const request = this.state.requests.at(-1)
      if (
        request?.seq === seq &&
        request.watts &&
        prev &&
        prev !== request.watts &&
        (request.reason === 'pulse-high' || request.reason === 'pulse-low')
      ) {
        this.notice = { id: ++this.changeId, seq, watts: request.watts, previousWatts: prev }
        this.hideAt = (this.state.last?.atMs ?? 0) + 6000
      }
    } else
      this.error = t(
        'Die Rolle hat das Wattziel nicht bestätigt. Die Steuerung wird beendet.',
        'The trainer did not confirm the power target. Control is being ended.',
      )
    this.forward()
    this.redraw()
  }

  private status(interval: Interval, status: PowerSessionStatus) {
    if (this.interval !== interval || status.phase === 'active') return
    if (!interval.closing && status.reason) this.error = new PowerControlError(status.reason).message
    const forced = !interval.closing
    const lost = !interval.closing && status.phase === 'ended' && status.reason === 'disconnected'
    interval.closing = true
    this.notice = undefined
    if (forced) this.cancelApproval()
    if (lost) this.linkLost(interval)
    if (this.current(interval) && this.state?.control.on)
      this.state = dispatch(this.state, { type: 'ended' }).state
    if (status.phase === 'ended')
      this.complete(interval, status.handback ?? 'unconfirmed', status.uncertainW, { lost })
    else this.redraw()
  }

  private release(interval: Interval, session: PowerSession) {
    void session.release().then(
      (result) => this.complete(interval, result, session.status.uncertainW),
      () => this.complete(interval, 'unconfirmed', session.status.uncertainW),
    )
  }

  /** One warning per trainer, but every affected open recording must survive a reload.
   * Merely reconnecting does not associate an earlier warning with the new ride. */
  private noteReturn({ radio, ride }: Interval, value: Leftover) {
    const trainer = trainerOf(radio)
    const previous = this.left.get(trainer)
    const entry = previous ?? { rides: new Set<string>(), value }
    const added = ride !== undefined && !entry.rides.has(ride)
    if (added) entry.rides.add(ride)
    const higher = value !== 'open' && (entry.value === 'open' || value > entry.value)
    if (higher) entry.value = value
    if (!previous) this.left.set(trainer, entry)
    return !previous || added || higher
  }

  private complete(
    interval: Interval,
    handback?: Handback,
    uncertainW?: number,
    { unusedOk = true, lost = false } = {},
  ) {
    if (this.interval !== interval) return
    const trainer = trainerOf(interval.radio)
    if (uncertainW !== undefined && handback === 'reset') handback = 'not-held'
    const ok = handback ? handbackOk(handback) : unusedOk
    if (handback === 'reset' || uncertainW !== undefined || (handback && !ok))
      this.lastReturn = interval.ride
    if (handback === 'reset') this.left.delete(trainer)
    else if (uncertainW !== undefined) this.noteReturn(interval, uncertainW)
    // A previous failed return can prevent activation before this ride sends anything.
    else if (handback && !ok) this.noteReturn(interval, 'open')
    // An old link can answer after a new one is up. Its advice would be wrong there.
    if (this.link === interval.radio) {
      if (handback) this.handback = handback
      // A lost link has nothing to separate. The message about the loss stays.
      if (!ok && !lost)
        this.error = t(
          'Freigabe nicht bestätigt. Trenne und verbinde die Rolle neu.',
          'Release not confirmed. Disconnect and reconnect the trainer.',
        )
      // Without known watts, nothing else would tell why a waiting ride does not resume.
      else if (
        handback === 'not-held' &&
        uncertainW === undefined &&
        (interval.session || interval.signal.signal.reason === interruptedStroke)
      )
        this.error ??= t(
          'Die Rolle meldet eine Änderung. Prüfe den Widerstand.',
          'The trainer reported a change. Check the resistance.',
        )
      else if (
        handback === 'not-needed' &&
        uncertainW === undefined &&
        interval.signal.signal.reason === interruptedStroke &&
        this.current(interval)
      )
        this.error ??= t(
          'Wiedereinstieg abgebrochen. Steuerung aus.',
          'Restart cancelled. Trainer control is off.',
        )
    } else if (!this.link && handback) {
      this.handback = handback
      if (!ok && typeof this.left.get(trainer)?.value !== 'number') this.error = OPEN_RETURN
    }
    if (this.current(interval) && this.state) {
      if (this.state.control.on) this.state = dispatch(this.state, { type: 'ended' }).state
      const request = view(this.state).requested
      if (request.watts === null && request.answer === 'pending')
        this.state = dispatch(this.state, { type: 'answer', seq: request.seq, ok }).state
    }
    if (
      this.current(interval) &&
      (this.approval?.mode === 'active' ||
        handback !== 'reset' ||
        uncertainW != null ||
        this.needsReconnect)
    )
      this.cancelApproval()
    this.interval = undefined
    this.notice = undefined
    this.redraw()
  }
}
