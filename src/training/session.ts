import { locale, t as say } from '../i18n'
import type { SensorPicker } from '../sensors/mac'
import { RideEngine, type RideFrame } from '../ride'
import {
  connectCadence,
  connectHeartRate,
  connectTrainer,
  type Discovery,
  type SensorConnection,
  type SensorReading,
} from '../sensors'
import {
  Journal,
  JournalConflict,
  restoreEngine,
  type Entry,
  type Activity,
  type Source,
} from '../storage/journal'
import {
  type Leftover,
  recentLeftover,
  rememberLeftover,
  rememberRecording,
  reserveRecording,
} from '../storage/ownership'
import { isNewerWorkout } from '../storage/archive/format'
import { circuits, limitFrom, wittlaer759 } from '../world/course'
import { clamp } from '../world/path'
import { rideTram } from '../grafenberg/tramMotion'
import type { Motion } from '../world/renderer'
import { normalize, PlannedStarts, readProfile, writeProfile, type Profile } from './profile'
import { lightAt } from './daylight'
import { validPulseBands } from './pulseBands'
import { pulseHistory, type PulseForecast } from './pulseHistory'
import {
  followZone,
  proposal,
  expectedWatts,
  readLastTraining,
  readProposal,
  rememberLastTraining,
  rememberProposal,
  repeatTraining,
  validLimit,
  type PlanChoice,
  type PlannedTraining,
} from './plannedTraining'
import { Telemetry } from './telemetry'
import { TrainerDrive, type DriveRefusal, type RideApproval, type WorkoutCommand } from './trainerDrive'
import { planProblems, signalBounds, timing, type Plan, type SectionRef } from '../workout'
import { rideTargets } from './sectionTargets'
import { DrinkSequence } from './drink'
import { shift, START_GEAR } from '../freeride'
import { demoCadence } from '../freeride/demo'
import { pedalSpeed } from './cadence'
import { FinishPosition, finishRoad, type FinishPlan } from './finishPosition'
import {
  storedPulseZone,
  validPulseTarget,
  type PulseSession,
  type PulseTarget,
  type PulseZone,
} from './pulse'

const connectors = { trainer: connectTrainer, heart: connectHeartRate, cadence: connectCadence }
export class UnknownWorkout extends Error {}
export type Device = keyof typeof connectors
export type Phase = 'ready' | 'waiting' | 'riding' | 'paused' | 'saving'
type Peripherals = Record<Device, SensorConnection | null>
type Active = {
  /** `pulseZone` is the target that applies right now. A workout takes its place. */
  session: PulseSession
  /** The target of the ride until a workout began, stored as its `pulseZone`. No longer counts.
   * Can be damaged after a restart, then also without a workout, and stays as it was, so
   * `rideTargets` reports it. */
  zoneBefore?: PulseZone
  engine: RideEngine
  finish: FinishPosition
  tram?: ReturnType<typeof rideTram>
  revision: number
  persisted: number
  /** Own writes that IndexedDB may have committed without confirming. */
  unconfirmed: Entry[]
  conflict?: boolean
  discarding?: boolean
  /** A live wait for pedals. Never restored after a reload or lost signal. */
  stopped?: boolean
  /** Live only. Never part of the journal, a plan or the next ride. */
  demoShift?: { gear: number; enabled: boolean }
  previousPlan?: ReturnType<typeof rideSettings>
}
/** Values pinned to a ride, unlike camera, sound or clothing. */
function rideSettings(p: Profile) {
  const { route, weightKg, bikeKg, ftp, calibrated, pulseTarget, pulseBands, targetMinutes, targetKm } =
    p
  return { route, weightKg, bikeKg, ftp, calibrated, pulseTarget, pulseBands, targetMinutes, targetKm }
}
export interface Highlight {
  id: number
  title: string
  subtitle: string
  requiresPulse?: boolean
  /** A distance or time finish uses the countdown already above the controls. */
  goal?: boolean
  /** Set for a full 5 km mark. The subtitle then names the place, or whatever else was reached with it. */
  km?: number
}
const timeNow = () => performance.now()
/** Wall time missing from the monotonic clock before readings count as outdated.
 * Matches the power lifetime. Ordinary clock corrections stay far below it. */
const sleepGapMs = 4500
const saveRetryMs = 5000
/** Only the ride report spells out that this pause was intentional. */
export const pausedByHand = say('Manuell pausiert', 'Paused by hand')
const checkpointFailed = say('Zwischenspeichern fehlgeschlagen. ', 'Saving in between failed. ')
const rejectedPlan = say(
  'Der gespeicherte Trainingsplan ist nicht lesbar und bleibt unverändert. Du kannst weiterfahren, aber in dieser Fahrt keine neuen Ziele setzen. Die Messwerte bleiben erhalten.',
  'The saved training plan cannot be read and stays unchanged. You can ride on, but not set new goals in this ride. Your readings are kept.',
)
const unreadableZone = say(
  'Der gespeicherte Pulsbereich dieser Fahrt ist nicht lesbar und bleibt unverändert. Die Zeit im Pulsziel entfällt. Die Messwerte bleiben erhalten.',
  'This ride’s saved heart rate range cannot be read and stays unchanged. The time in the heart rate goal is dropped. Your readings are kept.',
)
/** Zone labels belong to the ride that is open. Reports and backups already have the actual
 * targets of each section and do not need a copy of the rider's settings. */
type OpenBands = Pick<Profile, 'pulseBands' | 'pulseTarget'>

/** What the journal and the report get to see of the running session. */
const metadata = (
  { session, zoneBefore }: Active,
  openBands?: OpenBands,
): PulseSession & { openBands?: OpenBands } => ({
  ...(openBands && { openBands }),
  ...session,
  ...(zoneBefore !== undefined && { pulseZone: zoneBefore }),
})

/** The renderer and UI observe this clock. Sensor events integrate the preceding interval first. */
export class Workout {
  readonly signals = new Telemetry()
  readonly drive = new TrainerDrive(
    () => this.publish(),
    () => this.session?.session.id,
    (notBeforeMs) => this.signals.forControl(Math.max(this.now(), notBeforeMs)),
    () => this.now(),
  )
  /** Planning a ride never grants power control, even on a previously used trainer. */
  private planned?: PlannedTraining
  get plannedWorkout() {
    return this.planned?.plan
  }
  get plannedLimit() {
    return this.planned?.limit
  }
  get plannedChoice() {
    return this.planned?.choice
  }
  get plannedForecast() {
    return this.planned?.forecast
  }
  /** Taken over from an earlier ride and not looked at for this one yet. */
  get repeatsTraining() {
    return !!this.planned?.repeat
  }
  /** Fills the form even after the plan was removed. In the rider's current zones. */
  get lastTraining() {
    const last = readLastTraining()
    return last && followZone(last.training, this.profile)
  }
  readonly devices: Peripherals = { trainer: null, heart: null, cadence: null }
  readonly pairing = { trainer: false, heart: false, cadence: false }
  readonly errors: Partial<Record<Device, string>> = {}
  phase: Phase = 'ready'
  profile: Profile
  session: Active | null = null
  demoPower = 0
  warning = ''
  pauseReason = ''
  highlight: Highlight | null = null
  /** Last 5 km mark crossed in this window. A recovered ride starts at zero again,
   * so a mark from before the recovery never counts as new. */
  kilometreMark = 0
  /** Confirmed starting points, never the position of a ride. They also survive a reload. */
  private readonly starts = new PlannedStarts()
  /** Only read between rides. A running ride keeps the light of its start. */
  private clockLight = lightAt(new Date())
  private drink = new DrinkSequence()
  private lastTick = 0
  private refreshed = -Infinity
  private lastSaved = 0
  private retryAt = Infinity
  private wallOffset: number
  private reversal?: { offset: number; at: number }
  private enteredAt = 0
  private clock = 0
  private readonly origin: number
  private pendingWrite: Promise<unknown> = Promise.resolve()
  private listeners = new Set<() => void>()
  private revision = 0
  private idleFrame: RideFrame
  private disposed = false
  private releaseRecording?: () => void
  /** A conflicting recording stays open elsewhere. Its trainer may still answer on this page. */
  private readonly notedReturns = new Map<string, Leftover | undefined>()
  private localDefaults: Profile
  private readonly disconnecting = new WeakSet<SensorConnection>()
  private readonly previous: Partial<Record<Device, { name: string; open: SensorPicker }>> = {}

  constructor(
    readonly journal = new Journal(),
    profile?: Profile,
    private now = timeNow,
  ) {
    this.origin = now()
    this.wallOffset = Date.now() - this.origin
    this.localDefaults = readProfile()
    this.profile = profile ?? this.localDefaults
    const last = readLastTraining()
    this.planned = readProposal() ?? (last?.next ? last.training : undefined)
    this.followPlannedZone()
    this.idleFrame = this.idle()
    this.resetDemo()
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  getRevision = () => this.revision
  private publish() {
    // At UI cadence only. A multi-hour ride never copies sample arrays for plan changes.
    if (this.session && this.drive.programmed) this.session.session.workout = this.drive.snapshot()
    this.noteLeftover()
    this.revision++
    for (const f of this.listeners) f()
  }
  /** Notes outlive a change of ride, not the end of their own recording. */
  private noteLeftover() {
    const current = this.session?.session.id
    if (current) this.updateReturn(current, true)
    for (const id of this.notedReturns.keys()) if (id !== current) this.updateReturn(id, false)
  }
  private updateReturn(id: string, active: boolean) {
    const value = this.drive.leftover(id)
    const previous = this.notedReturns.get(id)
    if (previous === value) {
      if (!active && value === undefined && !this.drive.tracksReturn(id)) this.notedReturns.delete(id)
      return
    }
    // A user may have discarded the open ride in the dashboard while the link was busy.
    if (!active && previous !== undefined && recentLeftover(id) === undefined) {
      this.notedReturns.delete(id)
      return
    }
    if (value === undefined && (active || !this.drive.tracksReturn(id))) this.notedReturns.delete(id)
    else this.notedReturns.set(id, value)
    rememberLeftover(id, value)
  }
  /** Stop listening for late answers once the recording itself was discarded. */
  forgetReturn(id: string) {
    this.notedReturns.delete(id)
    rememberLeftover(id)
  }
  private idle() {
    return new RideEngine(this.profile, (d) => this.course.grade(this.startM + d)).frame
  }
  get course() {
    return circuits[this.session?.session.route ?? this.profile.route]
  }
  /** Where the ride began, or without a ride the planned start on the chosen course. */
  get startM() {
    return this.session?.session.startM ?? this.starts.get(this.profile.route) ?? 0
  }
  get light() {
    return this.profile.autoLight ? this.clockLight : this.profile.light
  }
  /** The profile as the world shows it, with the light that applies right now. */
  get scenery(): Profile {
    return { ...this.profile, light: this.light }
  }
  /** Before a preview or a start. The clock never changes the light of a ride. */
  readClock() {
    if (this.session) return
    const before = this.light
    this.clockLight = lightAt(new Date())
    if (this.light !== before) this.publish()
  }
  get frame() {
    return this.session?.engine.frame ?? this.idleFrame
  }
  get source() {
    return this.session?.session.source
  }
  get running() {
    return this.phase === 'riding'
  }
  get autoPaused() {
    return this.phase === 'waiting' && !!this.session?.stopped
  }
  get distance() {
    return this.startM + this.frame.distanceM
  }
  /** One local clock for moving vessels, ferry crossings and positional audio.
   * Never contributes to the workout timer or the journal. */
  get worldSeconds() {
    return Math.max(0, (this.now() - this.origin) / 1000)
  }
  get trainerTrace() {
    return this.signals.powerTrace.view(this.now())
  }
  get signalsNow(): SensorReading {
    return this.signals.read(this.now())
  }
  deviceReading(kind: Device) {
    return this.signals[kind].snapshot(this.now())
  }
  get watts() {
    return this.source === 'demo' ? this.demoPower : this.signalsNow.powerW
  }
  get cadence() {
    if (this.source === 'demo')
      return pedalSpeed({ powerW: this.demoPower }, this.frame.speedMps, this.profile)
    return this.signalsNow.cadenceRpm
  }
  get demoPedaling() {
    // Keep the original simulated cadence in the recording, including partial seconds.
    const gear = this.demoGear
    return gear === undefined ? this.cadence! : demoCadence(gear, this.frame.speedMps, this.demoPower)
  }
  get trainerPedaling() {
    return pedalSpeed(this.signalsNow, this.frame.speedMps, this.profile)
  }
  get pulse() {
    const bpm = this.signalsNow.heartRateBpm
    return this.source !== 'demo' && Number.isInteger(bpm) ? bpm : undefined
  }
  get pulseTarget(): PulseTarget | undefined {
    if (this.pulse === undefined || !this.profile.zoneGuide) return
    if (this.drive.programmed || this.session?.session.workout !== undefined) {
      const goal = this.drive.view?.goal
      return goal?.kind === 'pulse' ? { min: goal.min, max: goal.max } : undefined
    }
    return this.session
      ? this.session.session.pulseZone?.target
      : validPulseTarget(this.profile.pulseTarget)
  }
  plan(workout?: Plan, limit?: number, choice?: PlanChoice, forecast?: PulseForecast) {
    if (
      this.session ||
      (workout && planProblems(workout).length) ||
      (limit !== undefined && !validLimit(limit, workout))
    )
      return false
    this.planned = workout && proposal(workout, limit, choice, forecast)
    if (!workout) {
      const last = readLastTraining()
      if (last?.next) rememberLastTraining(last.training, false)
    }
    // Only the planning form opts into surviving a reload before departure.
    rememberProposal(choice && this.planned)
    this.publish()
    return true
  }
  /** An incomplete edit clears the suggestion instead of reinstating a higher limit. */
  setPlannedLimit(plan: Plan, limit?: number) {
    if (this.session || !this.planned || this.planned.plan !== plan) return
    this.planned.limit = limit !== undefined && validLimit(limit, plan) ? limit : undefined
    this.planned.choice.manual.limit = true
    rememberProposal(this.planned)
  }
  /** Only for a training taken over from an earlier ride. Watts accepted for this ride never move, and
   * neither do those on the start screen: abort before it opens. */
  async refreshForecast(signal: AbortSignal) {
    const planned = this.planned
    const goal = planned?.plan.main.goal
    if (this.session || !planned?.repeat || goal?.kind !== 'pulse') return
    let forecast
    try {
      forecast = await pulseHistory(this.journal, goal, signal)
    } catch {
      return
    }
    if (signal.aborted || this.session || this.planned !== planned) return
    const next = repeatTraining(planned, forecast)
    if (next === planned) return
    this.planned = next
    this.publish()
  }
  private followPlannedZone() {
    if (!this.planned || this.session) return
    const next = followZone(this.planned, this.profile)
    if (next === this.planned) return
    this.planned = next
    rememberProposal(next)
  }
  private measureDrive(at: number, beforeEdit = false) {
    if (!this.drive.programmed) return
    const trainer = this.source === 'trainer' && this.devices.trainer
    const live = trainer ? this.signals.forControl(at) : undefined
    this.drive.measure(
      {
        atMs: at,
        activeSeconds: this.frame.seconds,
        riding: this.running,
        connected: !!trainer && !this.disconnecting.has(trainer),
        powerW: live?.powerW,
        heartRateBpm: live?.heartRateBpm,
        heartRateAgeSeconds: live?.heartRateAgeSeconds,
        heartRateWallMs: live?.heartRateWallMs,
        heartRatePacket: live?.heartRatePacket,
      },
      beforeEdit,
      this.autoPaused,
    )
  }
  get timeMs() {
    return this.now()
  }
  /** Why this ride takes no goals at all, to show as it is. Riding on always works. */
  get guideProblem() {
    return this.session?.session.workoutRejected && rejectedPlan
  }
  /**
   * Start optional guidance while riding freely, also after an earlier plan has ended or was left.
   * Nothing is written to a trainer. `at` is `drive.view.section` as the rider saw it, or nothing
   * without a plan. An outdated one is refused. A plan that is still running changes by `changeGoal`.
   */
  guideNow(plan: Plan, at?: SectionRef) {
    const active = this.session
    if (!active || active.conflict || this.phase === 'saving' || planProblems(plan).length) return false
    if (this.drive.programmed) {
      const now = this.now()
      this.tick(now, true)
      this.measureDrive(now, true)
      return !this.changeGoal({ type: 'change', at: at ?? this.drive.view!.section, plan })
    }
    if (at || active.session.workout !== undefined) return false
    this.tick()
    this.drive.prepare(plan, this.frame.seconds)
    // The time ridden so far keeps its target. From here on only the plan counts.
    // A damaged target is already there and must not make way for none.
    if (this.frame.seconds && active.zoneBefore === undefined)
      active.zoneBefore = active.session.pulseZone
    active.session.pulseZone = undefined
    this.measureDrive(this.now())
    void this.checkpoint()
    this.publish()
    return true
  }
  changeGoal(command: WorkoutCommand) {
    if (!this.session || this.session.conflict || this.phase === 'saving') return 'finished'
    const now = this.now()
    // Never queue a last increase from the old goal as the rider is lowering it.
    this.tick(now, true)
    this.measureDrive(now, true)
    const refusal = this.drive.command(command)
    this.measureDrive(now)
    if (!refusal) void this.checkpoint()
    this.publish()
    return refusal
  }
  takeControl(event: Event, at: SectionRef, limitW: number, shownW: number): DriveRefusal | undefined {
    if (
      this.disposed ||
      !this.running ||
      this.session?.conflict ||
      this.source !== 'trainer' ||
      (typeof document !== 'undefined' && document.hidden)
    )
      return 'not-riding'
    const now = this.now()
    this.tick(now)
    this.measureDrive(now)
    if (!this.running) return 'not-riding'
    const refused = this.drive.activate(event, at, limitW, now, shownW)
    if (!refused) void this.checkpoint()
    return refused
  }
  releaseControl(reason: 'rider' | 'pulse-lost' | 'clock-gap' = 'rider') {
    if (!this.drive.enabled) {
      // Control can have ended by itself since the last refresh. The page may be about to go.
      this.noteLeftover()
      return
    }
    this.drive.stop(reason)
    void this.checkpoint()
    this.publish()
  }
  drinkNow() {
    if (!this.running || !this.drink.manual(this.frame.seconds, this.frame.speedMps)) return false
    this.rememberBottle()
    return true
  }
  private rememberBottle() {
    const current = this.session?.session
    if (!current) return
    // Replace instead of mutating the array owned by a pending checkpoint.
    current.bottleMovesMs = [...(current.bottleMovesMs ?? []), Math.round(this.frame.seconds * 1000)]
  }
  get finishPlan(): FinishPlan {
    const { targetKm, targetMinutes } = this.profile
    return { startM: this.startM, targetKm, targetMinutes }
  }
  get finishPlace() {
    return this.profile.showFinish ? (this.session?.finish.place ?? null) : null
  }
  /** A flat map cannot distinguish two visits to the same point. Only mark the last one. */
  get upcomingFinish() {
    const goal = this.finishPlace
    if (!goal) return
    const left = goal.line - this.distance
    // Subtracting a non-zero start from the absolute line may round a
    // whole lap up by a few picometres. Leave the actual finish unchanged.
    return left >= 0 && left <= this.course.length + 1e-6 ? goal : undefined
  }
  get motion(): Motion {
    const worldSeconds = this.worldSeconds
    return {
      worldSeconds,
      tramStation: this.session?.tram?.at(worldSeconds).station,
      rideSeconds: this.frame.seconds,
      finish: this.finishPlace,
      distanceM: this.distance,
      speedMps: this.frame.speedMps,
      cadenceRpm: !this.running ? 0 : this.source === 'demo' ? this.demoPedaling : this.trainerPedaling,
      effort: (this.frame.powerW / this.profile.ftp) * 0.67,
      moving: this.running,
      stance: {
        ready:
          !this.frame.seconds && (this.phase === 'ready' || this.phase === 'waiting' || this.running),
        powerW: this.running ? this.watts : undefined,
      },
      drinkPhase: this.session ? this.drink.phase(this.frame.seconds) : 0,
    }
  }

  updateProfile(patch: Partial<Profile>) {
    const active = this.session
    const base = active && rideSettings(this.profile)
    const profile = normalize({ ...this.profile, ...patch, ...base })
    if (!active && (patch.route || patch.autoLight)) this.clockLight = lightAt(new Date())
    this.profile = profile
    this.followPlannedZone()
    // A resumed ride borrows its original settings, even if a menu submits the full profile.
    const next = { ...profile, ...active?.previousPlan }
    if (writeProfile(next, this.localDefaults)) this.localDefaults = next
    else
      this.warning = say(
        'Das Profil konnte nur für dieses Fenster übernommen werden.',
        'The profile could only be applied to this window.',
      )
    if (!active) {
      this.idleFrame = this.idle()
      this.resetDemo()
    }
    this.publish()
  }
  private resetDemo() {
    this.demoPower = 130
  }
  get canShiftDemo() {
    return (
      this.running &&
      this.source === 'demo' &&
      !this.drive.programmed &&
      this.session?.session.workout === undefined
    )
  }
  get demoGear() {
    const selection = this.session?.demoShift
    return selection?.enabled && this.canShiftDemo ? selection.gear : undefined
  }
  toggleDemoGear() {
    if (!this.canShiftDemo || !this.session) return
    const previous = this.session.demoShift
    this.session.demoShift = { gear: previous?.gear ?? START_GEAR, enabled: !previous?.enabled }
    this.publish()
  }
  shiftDemo(by: -1 | 1) {
    const gear = this.demoGear
    if (gear === undefined || !this.session?.demoShift) return
    const next = shift(gear, by)
    if (next === gear) return
    this.session.demoShift.gear = next
    this.publish()
  }
  setDemoPower(power: number) {
    if (this.source !== 'demo' || !Number.isFinite(power)) return
    this.tick()
    this.demoPower = clamp(Math.round(power), 0, 1000)
    this.publish()
  }
  /** Each course keeps its own starting point while comparing routes. */
  chosenStart(route: Profile['route']) {
    return this.starts.get(route)
  }
  plannedStart(route: Profile['route']) {
    return route === this.profile.route ? this.startM : (this.starts.get(route) ?? 0)
  }
  previewAt(distance: number) {
    if (this.session || !Number.isFinite(distance)) return
    const { route } = this.profile
    const at = clamp(distance, 0, this.course.length - 0.01)
    if (!this.starts.choose(route, at))
      this.warning = say(
        'Der Startpunkt konnte nur für dieses Fenster übernommen werden.',
        'The start point could only be applied to this window.',
      )
    this.idleFrame = this.idle()
    this.publish()
  }
  previousDevice(kind: Device) {
    return this.previous[kind]?.name
  }
  /** One explicit retry, with the same device, after an unexpected disconnect in this tab. */
  async reconnect(kind: Device) {
    const known = this.previous[kind]
    return known ? this.pair(kind, known.open) : false
  }
  async pair(kind: Device, discovery: Discovery | SensorPicker = 'cycling') {
    if (this.disposed || this.devices[kind] || this.pairing[kind]) return false
    this.pairing[kind] = true
    this.errors[kind] = ''
    this.publish()
    let dropped = false
    try {
      let device: SensorConnection | undefined
      const current = () => !dropped && (!device || this.devices[kind] === device)
      const onData = (data: SensorReading) => {
        if (current() && !this.disposed) this.receive(kind, data)
      }
      const onLost = () => {
        if (!current()) return
        dropped = true
        if (device && !this.disposed && !this.disconnecting.has(device)) {
          if (device.reconnect) this.previous[kind] = { name: device.name, open: device.reconnect }
          if (kind === 'heart')
            this.errors.heart =
              say('Verbindung zu „', 'Connection to “') +
              device.name +
              say('“ abgebrochen. Verbinde erneut.', '” was lost. Connect again.')
        }
        this.lost(kind)
      }
      const web = connectors[kind]
      device = await (typeof discovery === 'function'
        ? discovery(onData, onLost)
        : web(onData, onLost, discovery))
      if (this.disposed || dropped) {
        await device.disconnect()
        return false
      }
      this.devices[kind] = device
      if (kind === 'trainer') this.drive.pair(device.powerControl)
      delete this.previous[kind]
      return true
    } catch (error) {
      dropped = true
      this.signals[kind].clear()
      this.errors[kind] =
        error instanceof Error ? error.message : say('Verbindung fehlgeschlagen.', 'Connection failed.')
      return false
    } finally {
      this.pairing[kind] = false
      this.publish()
    }
  }
  async unpair(kind: Device) {
    const device = this.devices[kind]
    if (!device || this.disconnecting.has(device)) return
    this.disconnecting.add(device)
    if (kind === 'trainer' || (kind === 'heart' && this.drive.pulseRequired)) this.releaseControl()
    try {
      await device.disconnect()
    } catch {
      // Some transports reject if the peripheral has already disappeared.
    } finally {
      this.disconnecting.delete(device)
    }
    if (this.devices[kind] === device) this.lost(kind)
  }
  private lost(kind: Device) {
    this.tick(this.now(), true)
    if (kind === 'trainer') this.drive.connect(undefined)
    if (kind === 'heart' && this.drive.pulseRequired) this.releaseControl('pulse-lost')
    this.devices[kind] = null
    this.signals[kind].clear()
    if (kind === 'trainer' && this.source === 'trainer' && (this.running || this.phase === 'waiting')) {
      this.hold(
        say('Die Verbindung zur Rolle ist abgebrochen.', 'The connection to the trainer was lost.'),
      )
    }
    this.publish()
  }
  receive(kind: Device, update: SensorReading) {
    const at = this.now()
    const wallMs = Date.now()
    // Integrate the *old* sample until the arrival time, but decide about the next
    // target with the *new* sample. A zero-watt packet can arrive exactly at a step.
    this.tick(at, true)
    const received = this.signals[kind].ingest(update, at, wallMs)
    const live = this.signals.read(at)
    const turning = this.autoPaused && live.powerW === 0 && (live.cadenceRpm ?? 0) > 0
    const power = kind === 'trainer' ? received : undefined
    const freshStroke = this.drive.pending === 'pedal' ? power : live.powerW
    if (this.phase === 'waiting' && this.source === 'trainer' && ((freshStroke ?? 0) > 0 || turning))
      this.begin(at)
    else this.measureDrive(at)
    if (power !== undefined) this.drive.pedal(at, power, wallMs)
    if (!this.running) this.publish()
  }
  /** The preview and the trusted start click must agree even if the sensor just fell silent. */
  pulseRefusal(plan: Plan, at = this.now()): 'no-pulse' | 'above-zone' | undefined {
    const goal = plan.main.goal
    if (goal.kind === 'pulse') {
      const bpm = this.signals.read(at).heartRateBpm
      const age = this.signals.heartRateAgeSeconds(at)
      if (
        bpm === undefined ||
        bpm < signalBounds.minControlBpm ||
        age === undefined ||
        age > timing.pulseFreshSeconds
      )
        return 'no-pulse'
      if (bpm > goal.max) return 'above-zone'
    }
  }

  start(source: Source, approval?: RideApproval): DriveRefusal | undefined {
    const trainer = this.devices.trainer
    if (this.disposed || this.session || (source === 'trainer' && !trainer))
      return approval ? 'not-riding' : undefined
    this.tick()
    const at = this.now()
    if (approval) {
      if (
        source !== 'trainer' ||
        !trainer ||
        this.disconnecting.has(trainer) ||
        globalThis.document?.hidden
      )
        return 'not-riding'
      // An edit to the cap keeps the plan object. Recheck both before granting control.
      if (
        approval.radio !== trainer.powerControl ||
        approval.plan !== this.plannedWorkout ||
        ((this.plannedLimit !== undefined || this.planned?.choice.manual.limit) &&
          approval.maxW !== this.plannedLimit)
      )
        return 'outdated'
      const refusal = this.pulseRefusal(approval.plan, at)
      if (refusal) return refusal
    }
    const { route, ftp, weightKg, bikeKg, calibrated, targetMinutes } = this.profile
    this.drive.connect(source === 'trainer' ? this.devices.trainer?.powerControl : undefined)
    // A demo rides freely unless the rider planned this very ride. Otherwise the last training would
    // take away its gears for good.
    this.drive.prepare(source === 'demo' && this.planned?.repeat ? undefined : this.plannedWorkout)
    if (approval) {
      const live = this.signals.forControl(at)
      const refusal = this.drive.authorize(approval, at, live.heartRateAgeSeconds, live.heartRateWallMs)
      if (refusal) {
        this.drive.prepare()
        this.publish()
        return refusal
      }
    }
    const target =
      source === 'trainer' && !this.drive.programmed
        ? validPulseTarget(this.profile.pulseTarget)
        : undefined
    // From here the recording is authoritative. A tab reload can only resume it paused.
    const { planned } = this
    if (source === 'trainer' && planned) rememberProposal()
    this.drink.reset(0, source === 'demo')
    const startM = this.startM
    this.session = {
      session: {
        id: crypto.randomUUID(),
        source,
        route,
        startM,
        startedAt: Date.now(),
        startLight: this.clockLight,
        pauses: [],
        calibrated,
        targetMinutes,
        targetKm: this.profile.targetKm,
        pulseZone: target && { target, measuredSeconds: 0, inZoneSeconds: 0 },
        ...(approval &&
          planned?.forecast && { forecastW: expectedWatts(planned.forecast, approval.maxW) }),
      },
      finish: new FinishPosition(this.finishPlan, finishRoad(circuits[route], this.profile)),
      tram: rideTram(this.course, startM, this.worldSeconds),
      engine: new RideEngine(
        { ftp, weightKg, bikeKg },
        (d) => circuits[route].gradeAt(startM + d),
        limitFrom(circuits[route], startM),
      ),
      revision: 0,
      persisted: 0,
      unconfirmed: [],
    }
    // A new UUID is private until its first checkpoint. Request ownership
    // before that write can make the ride visible to another window.
    const active = this.session
    rememberRecording(active.session.id)
    void reserveRecording(active.session.id).then(
      (release) => {
        if (this.session !== active || this.disposed) release()
        else this.releaseRecording = release
      },
      () => {
        if (this.session !== active || this.disposed) return
        this.conflict(active)
        this.publish()
      },
    )
    this.highlight = null
    this.lastSaved = 0
    this.pauseReason = ''
    if (source === 'demo' || (!approval && (this.signalsNow.powerW ?? 0) > 0)) this.begin(this.now())
    else {
      this.phase = 'waiting'
      this.publish()
    }
  }
  private begin(now: number) {
    const active = this.session!
    active.stopped = false
    if (!active.engine.frame.seconds) {
      active.session.startedAt = Date.now()
      // Only now the training is being ridden. A cancelled start keeps the watts just accepted.
      if (this.source === 'trainer' && this.planned) {
        this.planned = { ...this.planned, repeat: true }
        rememberLastTraining(this.planned)
      }
    } else {
      // The sensor timeout or last recorded frame can predate our wake-up by minutes.
      // Reconstruct that instant from the recorded timeline. A later journal write must
      // not move it, including after a reload or an interrupted save.
      const { startedAt, pauses } = active.session
      const at = active.engine.frame.seconds
      const endMs = pauses.reduce(
        (ms, p) => ms + Math.round(p.duration * 1000),
        startedAt + Math.round(at * 1000),
      )
      active.session.pauses = pauses.concat({ at, duration: Math.max(0, Date.now() - endMs) / 1000 })
    }
    this.phase = 'riding'
    this.pauseReason = ''
    this.lastTick = now
    this.measureDrive(now)
    this.publish()
  }
  pause() {
    this.tick(this.now(), true)
    if (this.phase === 'waiting' && !this.frame.seconds) {
      this.reset()
      return
    }
    if (this.running || this.phase === 'waiting') this.hold(pausedByHand)
  }
  private hold(reason: string) {
    if (this.session) this.session.stopped = false
    this.phase = 'paused'
    this.measureDrive(this.now())
    if (this.drive.pending) this.drive.stop()
    this.pauseReason = reason
    // The reason takes the place of the message. Riding on must not announce it again.
    // A 5 km mark has its own row and stays there until its time is up.
    if (!this.highlight?.km) this.highlight = null
    this.checkpoint()
    this.publish()
  }
  resume() {
    if (this.phase !== 'paused' || !this.session || this.session.conflict) return
    this.tick()
    if (this.source === 'trainer') {
      if (!this.devices.trainer) return
      // As on initial start, a zero packet before or after clicking must give the same result.
      // Coasting continues to count only while the virtual bike is moving.
      if ((this.signalsNow.powerW ?? 0) <= 0) {
        this.session.stopped = false
        this.phase = 'waiting'
        this.publish()
        return
      }
    }
    this.begin(this.now())
  }

  /** performance.now() may stand still while the computer sleeps, notably on macOS.
   * Old readings would then look fresh and the ride would miss the break. */
  private slept(t: number) {
    const offset = Date.now() - t
    const previous = this.wallOffset
    const missing = offset - previous
    this.wallOffset = offset
    // A briefly reversed wall clock can snap back while the trainer keeps delivering
    // valid readings. Only accept a return to the same epoch, within timer precision.
    if (missing <= -sleepGapMs) this.reversal = { offset: previous, at: t }
    if (missing < sleepGapMs) return false
    const reversed = this.reversal
    this.reversal = undefined
    return !(reversed && t - reversed.at <= 30_000 && Math.abs(reversed.offset - offset) <= 100)
  }

  tick(t = this.now(), deferDrive = false) {
    this.drive.watch(t)
    if (this.slept(t)) {
      if (this.drive.enabled) this.drive.stop('clock-gap')
      this.signals.clear()
      if (this.running || this.autoPaused) {
        this.hold(
          say('Nach Ruhezustand oder Uhrzeitsprung pausiert.', 'Paused after sleep or a clock change.'),
        )
        return
      }
      this.publish()
    }
    if (this.autoPaused && this.signals.read(t).powerW === undefined) {
      this.missingPower()
      return
    }
    // While saving, checkpoint() would drop the retry that a failed removal still needs.
    if (!this.running && this.phase !== 'saving' && t >= this.retryAt) {
      this.retryAt = Infinity
      void this.checkpoint()
    }
    // Without a sensor nothing else refreshes the display during a pause.
    if (!this.running && this.highlight && !this.currentHighlight) {
      this.highlight = null
      this.publish()
    }
    if (
      !this.running &&
      t - this.refreshed > 350 &&
      (this.devices.trainer || this.devices.heart || this.devices.cadence)
    ) {
      this.refreshed = t
      this.publish()
    }
    if (!this.running || !this.session || t <= this.lastTick) return
    const previous = this.frame
    const { engine, session } = this.session
    const previousZoneSeconds = session.pulseZone?.inZoneSeconds ?? 0
    let stopped = false
    const from = this.lastTick
    this.lastTick = t
    if (this.source === 'demo') {
      if (t - from > 10000) {
        this.hold(
          say('Probefahrt nach Unterbrechung pausiert.', 'Demo ride paused after an interruption.'),
        )
        return
      }
      engine.advance((t - from) / 1000, { powerW: this.demoPower, cadenceRpm: this.cadence })
    } else {
      const live = this.signals.integrate(from, t, (dt, input) => {
        if (stopped) return
        const before = engine.frame.seconds
        const frame = engine.advance(dt, input, 'moving')
        stopped = frame.speedMps === 0 && input.powerW === 0 && !input.cadenceRpm
        const seconds = frame.seconds - before
        const zone = session.pulseZone
        const bpm = input.heartRateBpm
        if (!zone || bpm === undefined || !Number.isInteger(bpm)) return
        const { min, max } = zone.target
        session.pulseZone = {
          target: zone.target,
          measuredSeconds: zone.measuredSeconds + seconds,
          inZoneSeconds: zone.inZoneSeconds + (bpm >= min && bpm <= max ? seconds : 0),
        }
      })
      if (!live) {
        // The metres up to the dropout count, and so does everything reached on them.
        this.milestones(previous, previousZoneSeconds)
        this.missingPower()
        return
      }
    }
    const pickup = this.drink.advance(
      this.frame.seconds,
      this.frame.speedMps,
      this.frame.powerW / this.profile.ftp,
      this.distance,
      this.course,
    )
    if (pickup) this.rememberBottle()
    if (stopped) {
      // Keep old steps out of the wait. Only a new live packet can start the clock again.
      this.session.stopped = this.frame.seconds > 0
      this.phase = 'waiting'
    }
    if (stopped || !deferDrive) this.measureDrive(t)
    this.milestones(previous, previousZoneSeconds)
    if (stopped || this.frame.seconds - this.lastSaved >= 5) this.checkpoint()
    if (stopped || t - this.refreshed >= 160) {
      this.refreshed = t
      this.publish()
    }
  }
  private missingPower() {
    this.hold(
      say(
        'Seit 4,5 Sekunden kommt kein Wattwert von der Rolle.',
        'No power reading from the trainer for 4.5 seconds.',
      ),
    )
  }
  private milestones(previous: RideFrame, previousZoneSeconds: number) {
    const before = previous.distanceM
    const after = this.frame.distanceM
    const length = this.course.length
    const target = this.profile.targetMinutes * 60
    const zone = this.session?.session.pulseZone?.inZoneSeconds ?? 0
    const finish = this.profile.targetKm * 1000
    const km = 5 * Math.floor(after / 5000)
    const marked = km > 5 * Math.floor(before / 5000)
    const active = this.session!
    active.tram?.observe(
      this.distance,
      (this.lastTick - this.origin) / 1000,
      this.frame.seconds - previous.seconds,
    )
    const newlyFixed = active.finish.consume(active.engine.samples)
    if (marked) this.kilometreMark = km
    // Recovery must keep both a mark just crossed and the same stationary time finish.
    if (marked || newlyFixed) void this.checkpoint()
    // With a mark in the same step both share one message.
    const reached = (title: string, subtitle: string, kind?: 'goal' | 'pulse') =>
      marked
        ? this.announceMark(km, title, kind === 'goal')
        : this.announce({ title, subtitle, requiresPulse: kind === 'pulse', goal: kind === 'goal' })
    const timed = target > 0 && this.frame.seconds >= target && previous.seconds < target
    if (finish && before < finish && after >= finish) {
      const kmText = this.profile.targetKm.toLocaleString(locale, { maximumFractionDigits: 2 }) + ' km'
      const laps = Math.round(finish / length)
      const whole = laps > 0 && Math.abs(finish - laps * length) < 1e-6
      if (timed)
        reached(
          say('Beide Ziele erreicht', 'Both goals reached'),
          kmText + ' · ' + this.profile.targetMinutes + ' min',
          'goal',
        )
      else
        reached(
          say('Distanzziel erreicht', 'Distance goal reached'),
          whole
            ? laps + (laps === 1 ? say(' Runde · ', ' lap · ') : say(' Runden · ', ' laps · ')) + kmText
            : kmText,
          'goal',
        )
    } else if (timed) {
      reached(say('Zeitziel erreicht', 'Time goal reached'), this.profile.targetMinutes + ' min', 'goal')
    } else if (Math.floor(after / length) > Math.floor(before / length)) {
      reached(
        say('Runde ', 'Lap ') + Math.floor(after / length) + say(' geschafft', ' done'),
        this.course.title,
      )
    } else if (Math.floor(zone / 600) > Math.floor(previousZoneSeconds / 600) && this.pulseTarget) {
      reached(
        Math.floor(zone / 60) + say(' Minuten in Zone 2', ' minutes in zone 2'),
        say('Herzfrequenz', 'Heart rate'),
        'pulse',
      )
    } else if (
      this.course.id === 'long' &&
      Math.floor((this.startM + before - wittlaer759) / length) <
        Math.floor((this.startM + after - wittlaer759) / length)
    ) {
      reached('Rheinkilometer 759', 'Wittlaer · Am Leinpfad')
    } else if (marked) {
      this.announceMark(km, this.course.progress(this.distance).segment)
    }
    // Message and click belong to this very moment. The next regular refresh can be 160 ms away,
    // and a pause, a dropout or the end of the ride may come first.
    if (marked) {
      this.refreshed = this.now()
      this.publish()
    }
  }
  private announceMark(km: number, note: string, goal = false) {
    this.announce({ title: km + say(' km gefahren', ' km ridden'), subtitle: note, km, goal })
  }
  private announce(event: Omit<Highlight, 'id'>) {
    this.highlight = { id: ++this.clock, ...event }
    this.enteredAt = this.now()
  }
  get currentHighlight() {
    if (this.highlight?.requiresPulse && !this.pulseTarget) return null
    return this.now() - this.enteredAt < 5000 ? this.highlight : null
  }

  private conflict(active: Active) {
    if (active !== this.session) return
    active.conflict = true
    this.drive.stop()
    this.retryAt = Infinity
    if (this.phase !== 'saving') this.phase = 'paused'
    this.pauseReason = say(
      'In einem anderen Fenster geändert. Sichere bei Bedarf deine lokale Kopie.',
      'Changed in another window. Save your local copy if you need it.',
    )
  }

  /** Leave a stale, paused tab after a deliberate choice. Never touch the newer journal entry. */
  leaveConflict() {
    if (this.phase === 'paused' && this.session?.conflict) this.reset()
  }

  private save(status: Entry['status']) {
    const active = this.session!
    const pending = this.pendingWrite.then(async () => {
      if (active.conflict)
        throw new JournalConflict(
          say(
            'Diese Fahrt wurde in einem anderen Fenster geändert.',
            'This ride was changed in another window.',
          ),
        )
      const snapshot = active.engine.snapshot(active.persisted)
      if (active === this.session && this.drive.programmed)
        active.session.workout = this.drive.snapshot()
      // Capture metadata before IndexedDB awaits its transaction. The ride may keep advancing.
      const entry = await this.journal.append(
        metadata(
          active,
          status === 'open' && active.session.source === 'trainer'
            ? { pulseBands: this.profile.pulseBands, pulseTarget: this.profile.pulseTarget }
            : undefined,
        ),
        snapshot,
        status,
        active.revision,
        status === 'saved' ? active.engine.samples : undefined,
        active.unconfirmed,
      )
      active.revision = entry.revision
      active.persisted += snapshot.samples.length
      return entry
    })
    // A paused ride has no further checkpoints, so its tick retries after a failure.
    this.pendingWrite = pending.then(
      () => {
        this.retryAt = Infinity
      },
      (error) => {
        if (error instanceof JournalConflict) this.conflict(active)
        else this.retryAt = this.now() + saveRetryMs
      },
    )
    return pending
  }
  checkpoint() {
    if (!this.session || this.session.conflict || !this.frame.seconds || this.phase === 'saving') return
    this.lastSaved = this.frame.seconds
    return this.save('open').then(
      () => {
        if (!this.warning.startsWith(checkpointFailed)) return
        this.warning = ''
        this.publish()
      },
      (error) => {
        this.warning = checkpointFailed + (error instanceof Error ? error.message : '')
        this.publish()
      },
    )
  }
  async finish(): Promise<Activity | undefined> {
    if (!this.session || this.session.conflict || this.phase === 'saving') return
    this.tick(this.now(), true)
    this.phase = 'saving'
    this.measureDrive(this.now())
    if (this.drive.pending) this.drive.stop()
    if (!this.frame.seconds) {
      this.reset()
      return
    }
    this.publish()
    try {
      const entry = await this.save('saved')
      const samples = this.session.engine.samples
      this.reset()
      return { entry, samples }
    } catch (error) {
      this.phase = 'paused'
      if (!this.session.conflict)
        this.pauseReason = say(
          'Die Fahrt bleibt im Speicher. Bitte erneut speichern oder exportieren.',
          'The ride stays in memory. Please save or export it again.',
        )
      this.warning =
        error instanceof Error ? error.message : say('Speichern fehlgeschlagen.', 'Saving failed.')
      this.publish()
    }
  }
  currentActivity(): Activity | undefined {
    if (!this.session) return
    const { engine, revision } = this.session
    return {
      entry: {
        ...metadata(this.session),
        ...(this.drive.programmed ? { workout: this.drive.snapshot() } : {}),
        revision,
        updatedAt: Date.now(),
        status: 'open',
        state: engine.snapshot(engine.samples.length),
      },
      samples: engine.samples.slice(),
    }
  }
  async discard() {
    const active = this.session
    if (!active || this.phase === 'saving') return
    this.pause()
    if (this.session !== active) return
    // Neither resume nor save a ride whose recording is about to disappear.
    this.phase = 'saving'
    active.discarding = true
    this.publish()
    try {
      await this.pendingWrite
      if (active.conflict)
        throw new JournalConflict(
          say(
            'Die Fahrt wurde zwischenzeitlich geändert.',
            'The ride has been changed in the meantime.',
          ),
        )
      if (active.revision) await this.journal.remove(active.session.id, active.revision)
    } catch (error) {
      active.discarding = false
      if (error instanceof JournalConflict) this.conflict(active)
      this.phase = 'paused'
      this.publish()
      throw error
    }
    this.reset()
  }
  /** Re-read under the lock: even the dashboard detail can be several writes old. */
  async reopen(id: string, current: () => boolean) {
    if (this.session || this.disposed || !current()) return false
    const release = await reserveRecording(id)
    try {
      const activity = await this.journal.load(id)
      if (this.session || this.disposed || !current() || activity.entry.status !== 'open') return false
      this.recover(activity)
      this.releaseRecording = release
      rememberRecording(id)
      return true
    } finally {
      if (this.releaseRecording !== release) release()
    }
  }
  recover(activity: Activity) {
    if (this.session || activity.entry.status !== 'open') return
    if (activity.entry.workout !== undefined && isNewerWorkout(activity.entry.workout))
      throw new UnknownWorkout(
        say(
          'Unbekannter Trainingsplan. Öffne die Fahrt in einer neueren Version von Strom.',
          'Unknown training plan. Open the ride in a newer version of Strom.',
        ),
      )
    const engine = restoreEngine(activity)
    const {
      state: { config },
      status: _,
      updatedAt: _updatedAt,
      revision,
      openBands,
      ...session
    } = activity.entry as Entry & { openBands?: OpenBands }
    const previousPlan = rideSettings(this.profile)
    this.profile = {
      ...this.profile,
      ...config,
      ...(openBands &&
        session.source === 'trainer' && {
          pulseBands: validPulseBands(openBands.pulseBands),
          pulseTarget: validPulseTarget(openBands.pulseTarget),
        }),
      route: session.route,
      calibrated: session.calibrated,
      targetMinutes: session.targetMinutes,
      targetKm: session.targetKm ?? 0,
    }
    this.clockLight = session.startLight ?? lightAt(new Date(session.startedAt))
    const planned = session.workout !== undefined
    const targets = rideTargets(activity)
    const unreadable = targets.kind === 'invalid' && targets.problem === 'pulse-zone'
    const zone = planned ? undefined : storedPulseZone(activity.entry)
    const finish = new FinishPosition(
      { ...this.finishPlan, startM: session.startM },
      finishRoad(circuits[session.route], config),
    )
    finish.consume(engine.samples)
    this.session = {
      session: {
        ...session,
        pulseZone: zone,
        ...(!planned && unreadable && { pulseZoneRejected: true }),
      },
      // Without a damaged zone, the time in the targets of a plan would pass for the whole of it,
      // whether that plan is already there or begins later.
      zoneBefore: zone ? undefined : (activity.entry as PulseSession).pulseZone,
      engine,
      finish,
      tram: rideTram(this.course, session.startM + engine.frame.distanceM, this.worldSeconds),
      revision,
      persisted: activity.samples.length,
      unconfirmed: [],
      previousPlan,
    }
    this.drive.connect(session.source === 'trainer' ? this.devices.trainer?.powerControl : undefined)
    // Once rejected, a workout stays rejected. The ride may since have caught up with its clock.
    if (!planned || session.workoutRejected) this.drive.prepare()
    else if (!this.drive.restore(session.workout, engine.frame.seconds))
      this.session.session.workoutRejected = true
    const left = recentLeftover(session.id)
    if (left !== undefined) this.drive.recall(session.id, left)
    if (this.guideProblem) this.warning = this.guideProblem
    else if (unreadable) this.warning = unreadableZone
    this.lastSaved = engine.frame.seconds
    this.drink.reset(engine.frame.seconds, this.source === 'demo', session.bottleMovesMs)
    this.phase = 'paused'
    this.pauseReason = say('Lokale Aufzeichnung wiederhergestellt.', 'Local recording restored.')
    if (this.source === 'demo') this.demoPower = engine.frame.powerW
    this.publish()
  }
  private reset() {
    this.releaseRecording?.()
    this.releaseRecording = undefined
    rememberRecording()
    const active = this.session
    // After a conflict, the ride goes on in another window and stays open.
    if (active) {
      const { id } = active.session
      if (!active.conflict) this.forgetReturn(id)
      else if (this.drive.tracksReturn(id)) {
        // Keep listening after a clean return, without storing a warning until there is one.
        if (!this.notedReturns.has(id)) this.notedReturns.set(id, undefined)
      } else this.notedReturns.delete(id)
    }
    const previous = active?.previousPlan
    // Like the goal, the planned start outlasts a real ride and any start given up before it began.
    // A demo that was ridden clears it, unless it was recovered and only borrowed the course.
    if (active?.session.source === 'demo' && !previous && this.frame.seconds) {
      this.starts.consume(active.session.route)
    }
    this.drive.prepare()
    // Leaving an isolated demo restores the capability reader, never a motor permission.
    this.drive.connect(this.devices.trainer?.powerControl)
    this.session = null
    this.clockLight = lightAt(new Date())
    this.phase = 'ready'
    if (previous) this.profile = { ...this.profile, ...previous }
    this.followPlannedZone()
    this.lastSaved = 0
    this.retryAt = Infinity
    this.highlight = null
    this.kilometreMark = 0
    this.pauseReason = ''
    this.warning = ''
    this.idleFrame = this.idle()
    this.resetDemo()
    this.publish()
  }
  dispose() {
    this.disposed = true
    this.drive.stop()
    this.checkpoint()
    const release = this.releaseRecording
    if (release) void this.pendingWrite.then(release, release)
    this.releaseRecording = undefined
    this.listeners.clear()
    for (const kind of Object.keys(this.previous) as Device[]) delete this.previous[kind]
    void this.unpair('trainer')
    void this.unpair('heart')
    void this.unpair('cadence')
  }
}
