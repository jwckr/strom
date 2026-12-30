/// <reference types="web-bluetooth" />

import { t } from '../i18n'
import type { LinkLog } from './controlLog'
import type { TrainerFeatures } from './features'

// FTMS 1.0.1 §4.14 Supported Power Range, §4.16 Control Point, §4.17 Status.
const FTMS = 0x1826
const POWER_RANGE = 0x2ad8
const CONTROL_POINT = 0x2ad9
const MACHINE_STATUS = 0x2ada

const REQUEST_CONTROL = 0x00
const RESET = 0x01
const SET_TARGET_POWER = 0x05
const START_OR_RESUME = 0x07
const STOP_OR_PAUSE = 0x08
const SET_BIKE_SIMULATION = 0x11
const RESPONSE = 0x80

const SUCCESS = 0x01
const NOT_SUPPORTED = 0x02
const INVALID_PARAMETER = 0x03
const OPERATION_FAILED = 0x04
const NOT_PERMITTED = 0x05

const LOOKUP_TIMEOUT_MS = 8_000
/** ATT transaction time. The first access can also wait for a pairing dialog of the OS. */
const ACCESS_TIMEOUT_MS = 30_000
/** Stricter than the 30 s of FTMP §4.4.14.3. The rider should not wait that long for an answer. */
const INDICATION_TIMEOUT_MS = 10_000
/** From the click to the last command that turns control on. Later, it takes a new click. */
const ACTIVATION_TIMEOUT_MS = 8_000
/** The power sample can no longer justify a queued change after the app's input lifetime.
 * Check this just before writing, even if a pending indication beats the first tick on wake. */
const TARGET_LIFETIME_MS = 4_500
/** End of the write window, including any command still in flight. */
const HANDBACK_TIMEOUT_MS = 3_000
/** Only to hear back from the minimum or the Reset after it. Never for another write. */
const HANDBACK_REPLY_MS = 2_000
/** If the trainer only releases on disconnect, don't keep it loaded for two more seconds. */
const MINIMUM_GRACE_MS = 1_000
/** §4.16.2.18: wind, grade, rolling and air resistance, all zero. The least load this mode can ask
 * for. Values of a real flat road would add a load that nobody has asked for. */
const RIDE_WITHOUT_LOAD = [SET_BIKE_SIMULATION, 0, 0, 0, 0, 0, 0]
/** How long the trainer may take to report the effect of a command, counted from its write.
 * Each report counts as ours once, then as foreign. */
const OWN_ECHO_MS = 3_000
/** Allow the independent Reset status to catch up before Start can restore a load.
 * Count from the reply, never beyond the echo deadline measured from the write. */
const RESET_STATUS_WAIT_MS = 2_000
/** How long the trainer may report another target. Covers late echoes of our own targets. */
const FOREIGN_TARGET_MS = 3_000
const FOREIGN_TARGET_TOLERANCE_W = 5
/** The same in total, however often we send new targets in the meantime. */
const FOREIGN_TARGET_TOTAL_MS = 10_000
/** Highest target to turn control on with. Later targets only follow the range of the trainer. */
export const FIRST_TARGET_LIMIT_W = 400

/** Whole watts. Both limits are on the grid of `stepW`. */
export type PowerRange = { minW: number; maxW: number; stepW: number }

export type ReadOnlyReason =
  | 'not-declared' // Feature bit 3 is off.
  | 'no-power-range'
  | 'no-control-point'
  | 'no-status' // Without it, a lost permission would go unnoticed.
  | 'no-answer'
  | 'disconnected'

export type PowerSupport =
  { supported: true; range: PowerRange } | { supported: false; reason: ReadOnlyReason }

export type EndReason =
  | 'released'
  | 'aborted'
  | 'expired' // Turning control on took too long. Never the reason of a running session.
  | 'permission-lost'
  | 'stopped-on-device'
  | 'reset-on-device'
  | 'overridden' // The trainer reports another kind of target or, for a while, another power.
  | 'timeout'
  | 'failed'
  | 'disconnected'

/** What is known about the resistance after control ended.
 * - `reset`: the trainer confirmed Reset, which also returns the permission. This is its word,
 *   not a measurement: whether the resistance has dropped, only the rider can tell.
 * - `stopped`: Reset was refused, but Stop was confirmed. The target can apply again.
 * - `not-held`: we no longer hold the permission, but nothing proves a clean return. The trainer
 *   refused or withdrew it, or it confirmed Reset although our target was never replaced before,
 *   or although something else intervened meanwhile. `uncertainW` names what may still apply.
 * - `not-needed`: neither Start nor a target had been written. The link stays open.
 * - `unconfirmed`: unknown. The last target can still apply. The link is closed by then.
 * After `stopped`, `unconfirmed` or a failed write without its indication, `activate` needs a new link. */
export type Handback = 'reset' | 'stopped' | 'not-held' | 'not-needed' | 'unconfirmed'

export type PowerSessionStatus = {
  phase: 'active' | 'releasing' | 'ended'
  /** Last target the trainer acknowledged. Not a measurement. Empty once control has ended. */
  confirmedW?: number
  /** Sent or waiting, not yet acknowledged. */
  requestedW?: number
  /** Highest target that may apply without proof. While a target is unanswered, that is the
   * higher one of it and the target before. On return a reported load can outlive that command.
   * After an end other than `reset`, it is the highest
   * one that may be left behind, even by an earlier link. A confirmed Reset alone does not clear
   * it, see `not-held`. Stays in the last status. */
  uncertainW?: number
  /** Last target reported by the trainer itself. Can lag behind or differ. */
  deviceW?: number
  reason?: EndReason
  handback?: Handback
}

export type TargetOutcome =
  | { result: 'confirmed'; targetW: number }
  /** Never sent, because a newer target replaced it. */
  | { result: 'superseded' }
  /** No write. Measurements no longer justify raising the last confirmed target. */
  | { result: 'withheld' }
  /** The session goes on with the previous target. */
  | { result: 'rejected'; cause: 'invalid-target' | 'invalid-parameter' | 'operation-failed' }
  | { result: 'ended'; reason: EndReason }

export interface PowerSession {
  readonly range: PowerRange
  readonly status: PowerSessionStatus
  /** Fits the target to the range, refuses one above it. Never throws. One command is in flight, the newest waits. */
  setTargetPower(watts: number): Promise<TargetOutcome>
  /** Idempotent. The session is over at once, the promise reports how the trainer answered.
   * Writes stop after three seconds. Only the reply to the minimum or to the Reset after it may
   * take the wait to five seconds in total. Without an answer the link is cut. */
  release(): Promise<Handback>
}

export type ActivationOptions = {
  /** The native, trusted `click` that turns control on (`event.nativeEvent` in React).
   * Every event counts once, and only if it is newer than the link and the previous session. */
  event: Event
  /** At most `FIRST_TARGET_LIMIT_W` and the maximum of the trainer. */
  targetW: number
  /** Aborting it at any time ends control like `release`, also while it is being turned on. */
  signal: AbortSignal
  /** Synchronous at the GATT boundary. Also checked before Start, which may
   * reapply load. A workout may veto an increase but never a reduction or Reset. */
  allowIncrease?: (watts: number, confirmedW?: number) => boolean
  /** Every change after activation, the last one with phase `ended`. */
  onChange?: (status: PowerSessionStatus) => void
  /** A cancelled activation is handing back. Read activationW now, even when
   * no session has been delivered. This does not signal a successful start. */
  onActivationReturn?: () => void
  /** The trainer confirmed a Reset of this attempt, and no earlier target is known that it could
   * still hold. Not called if there is one: only a newer confirmed command replaces that.
   * Can come before a failure of `activate`, and even after it if the answer was late. */
  onReset?: () => void
  /** After the end, on the same link: the trainer itself reports a load above its minimum. It may
   * have confirmed the return and still hold its target. Never called while a session is running. */
  onResidual?: (watts: number) => void
}

/** A single workout on one live link. No writes before the first live pedal sample.
 * Stop, replacement, expiry or any failed hand-back invalidate the permission. So does a status
 * message about anything other than our own commands while waiting for the pedals. It can only be
 * heard once a session has subscribed to the status on this link, not before the first one. */
export interface WorkoutPermission {
  /** After an intervention at the trainer, rejects with its EndReason and writes nothing. */
  start(options: Omit<ActivationOptions, 'event'>): Promise<PowerSession>
  /** Reserve one restart, but only from an acknowledged load before returning control. */
  coast(): boolean
  /** Why `start` would refuse by now, although nobody is in control. */
  readonly revoked?: EndReason
}

/** The trainer reported zero during an already approved restart. Never a manual cancellation. */
export const interruptedStroke = Symbol('interrupted stroke')
export const pedalWindowMs = 90_000

export interface PowerControl {
  /** Tells trainers apart. The same for every link to one trainer until the page is reloaded.
   * Only a label for reports: it carries no permission and must not be stored. */
  readonly trainer?: symbol
  /** This link can still send readings, but can no longer accept a fresh activation. */
  readonly needsReconnect?: boolean
  /** For a page leaving before activate() settles and a session status is available. */
  readonly activationW?: number
  /** First watt target handed to GATT during activation. Unlike activationW,
   * excludes Start, previous load and status reports from the trainer. */
  readonly openingTargetW?: number
  /** Reads only. Neither writes nor subscribes. */
  inspect(): Promise<PowerSupport>
  /** Call directly from the click that turns control on. Rejects with PowerControlError,
   * once it is known what became of the commands already written. */
  activate(options: ActivationOptions): Promise<PowerSession>
  /** Approve the displayed cap and bounded coasting restarts in a pre-ride click. */
  authorizeWorkout?(event: Event, maxW: number, lifetime: AbortSignal): WorkoutPermission
}

export type PowerControlErrorCode =
  'needs-gesture' | 'busy' | 'invalid-target' | 'unsupported' | 'denied' | 'needs-reconnect' | EndReason

const messages: Record<PowerControlErrorCode, string> = {
  'needs-gesture': t(
    'Die Wattsteuerung lässt sich nur mit einem eigenen, neuen Klick einschalten.',
    'Power control can only be turned on with a separate, new click.',
  ),
  busy: t(
    'Die Wattsteuerung ist schon aktiv oder wird gerade umgeschaltet.',
    'Power control is already active or being switched.',
  ),
  'invalid-target': t('Diese Zielleistung ist ungültig.', 'This target power is invalid.'),
  unsupported: t(
    'Diese Rolle lässt sich nicht nach Zielwatt steuern. Die Messwerte laufen weiter.',
    'This trainer cannot be controlled by target power. Readings continue.',
  ),
  denied: t(
    'Die Rolle gibt die Steuerung nicht frei. Trenne andere Trainings-Apps.',
    'The trainer does not grant control. Disconnect other training apps.',
  ),
  'needs-reconnect': t(
    'Die Rolle hat einen Befehl nicht sicher bestätigt. Trenne sie und verbinde sie neu.',
    'The trainer did not reliably confirm a command. Disconnect and reconnect it.',
  ),
  released: t('Die Wattsteuerung wurde ausgeschaltet.', 'Power control has been turned off.'),
  aborted: t(
    'Das Einschalten der Wattsteuerung wurde abgebrochen.',
    'Turning on power control was cancelled.',
  ),
  expired: t(
    'Das Einschalten der Wattsteuerung hat zu lange gedauert. Versuche es erneut.',
    'Turning on power control took too long. Try again.',
  ),
  'permission-lost': t('Die Rolle hat die Steuerung entzogen.', 'The trainer withdrew control.'),
  'stopped-on-device': t(
    'Die Steuerung wurde an der Rolle angehalten.',
    'Control was stopped at the trainer.',
  ),
  'reset-on-device': t('Die Rolle meldet einen Reset.', 'The trainer reported a reset.'),
  overridden: t(
    'Die Rolle folgt jetzt einer anderen Vorgabe.',
    'The trainer now follows a different target.',
  ),
  timeout: t('Die Rolle antwortet nicht.', 'The trainer does not respond.'),
  failed: t('Die Rolle hat den Befehl nicht angenommen.', 'The trainer did not accept the command.'),
  disconnected: t('Die Verbindung zur Rolle ist beendet.', 'The connection to the trainer has ended.'),
}

export class PowerControlError extends Error {
  readonly code: PowerControlErrorCode
  /** Only for `unsupported`. */
  readonly readOnly?: ReadOnlyReason
  /** Set if the attempt got far enough to need cleaning up. */
  readonly handback?: Handback
  /** A target that may still apply, see PowerSessionStatus. */
  readonly uncertainW?: number
  /** The watts only describe a previous attempt. This one neither started nor saw a load. */
  readonly inherited: boolean
  constructor(
    code: PowerControlErrorCode,
    more: {
      readOnly?: ReadOnlyReason
      handback?: Handback
      uncertainW?: number
      inherited?: boolean
      cause?: unknown
    } = {},
  ) {
    const cut = more.handback === 'unconfirmed' && code !== 'disconnected'
    super(
      messages[code] +
        (cut
          ? t(
              ' Die Verbindung wurde getrennt. Verbinde die Rolle neu.',
              ' The connection was closed. Reconnect the trainer.',
            )
          : ''),
      {
        cause: more.cause,
      },
    )
    this.name = 'PowerControlError'
    this.code = code
    this.readOnly = more.readOnly
    this.handback = more.handback
    this.uncertainW = more.uncertainW
    this.inherited = more.uncertainW !== undefined && (!more.handback || !!more.inherited)
  }
}

/** sint16 minimum, sint16 maximum, uint16 minimum increment, all in watts. */
export function parsePowerRange(data: DataView): PowerRange | undefined {
  if (data.byteLength !== 6) return
  const low = data.getInt16(0, true)
  const high = data.getInt16(2, true)
  const stepW = data.getUint16(4, true) || 1
  const minW = low < 0 ? low + Math.ceil(-low / stepW) * stepW : low
  const maxW = low + Math.floor((high - low) / stepW) * stepW
  if (maxW <= 0 || minW > maxW) return
  return { minW, maxW, stepW }
}

/** Nearest supported target. Undefined if negative, not finite or above the maximum. */
export function fitTargetPower({ minW, maxW, stepW }: PowerRange, watts: number) {
  if (!(watts >= 0 && watts <= maxW)) return
  return minW + Math.round((Math.max(minW, watts) - minW) / stepW) * stepW
}

type FaultKind = 'timeout' | 'disconnected' | 'access' | 'skipped' | 'superseded' | 'withheld'
class Fault extends Error {
  readonly kind: FaultKind
  constructor(kind: FaultKind, cause?: unknown) {
    super(kind, { cause })
    this.kind = kind
  }
}

type Link = {
  server: BluetoothRemoteGATTServer
  /** Aborted when the GATT session ends. */
  signal: AbortSignal
  /** Runs one GATT operation at a time, shared with the optional reads of the connection. */
  gatt: <T>(work: () => Promise<T>) => Promise<T>
  readFeatures: () => Promise<TrainerFeatures | undefined>
  /** Ends the GATT session at once. Aborts `signal` before the app hears of it. */
  disconnect: () => void
  /** Only listens. Never throws. */
  log: LinkLog
}

type Lease = {
  readonly activationW?: number
  readonly openingTargetW?: number
  readonly restoring: boolean
  end(reason: EndReason): Promise<Handback>
  /** The trainer explicitly withdrew a grant. */
  withdraw(): void
  /** The link is gone. Completes the session before it returns. */
  lost(): void
  /** `own` if one of our commands can have caused it. */
  notice(status: DataView, own: boolean): void
}

/** Across all links, so one click cannot turn control on twice. */
const usedClicks = new WeakSet<Event>()

/** Highest target that may be left in a trainer, across its links. Only for the report.
 * Reset alone does not remove it, since a trainer can confirm Reset and still hold its target.
 * Every activation clears the trainer first, since a reload or another app leaves no trace here. */
const leftBehind = new WeakMap<BluetoothRemoteGATTServer, number>()

/** One label per trainer, see PowerControl. The browser keeps one server object per device. */
const labels = new WeakMap<BluetoothRemoteGATTServer, symbol>()
function labelOf(server: BluetoothRemoteGATTServer) {
  const label = labels.get(server) ?? Symbol('trainer')
  labels.set(server, label)
  return label
}

/** What a workout click has approved. */
type Approval = {
  maxW: number
  /** The trainer has reported an intervention since. Nothing takes it back but a new click. */
  revoked?: EndReason
}

/** Milliseconds since a moment on the clock of `performance.now`, which can stand still while the
 * computer sleeps. The wall clock can be set back. The later one counts: rather end too early. */
function stopwatch(from = performance.now()) {
  const wall = Date.now() - (performance.now() - from)
  return () => Math.max(performance.now() - from, Date.now() - wall)
}

// Each conflict window starts at the status that opened it. Subtracting two
// max(clock, wall) readings since activation would let a clock correction
// extend that window. Use the first deadline reached on either clock.
const clocks = () => ({ steady: performance.now(), wall: Date.now() })
type Clocks = ReturnType<typeof clocks>

function after(now: Clocks, ms: number) {
  return { steady: now.steady + ms, wall: now.wall + ms }
}

function remaining(now: Clocks, end?: Clocks) {
  return end ? Math.min(end.steady - now.steady, end.wall - now.wall) : Infinity
}

/** What a status message means if none of our commands has caused it. "Started" (0x04) is none:
 * a trainer may report it just because the pedals turn again. */
function interventionOf(data: DataView): EndReason | undefined {
  const op = data.getUint8(0)
  if (op === 0x01) return 'reset-on-device'
  if (op === 0x02 || op === 0x03) return 'stopped-on-device'
  if (op >= 0x05 && op <= 0x15) return 'overridden' // Any new target, or a spin-down.
  if (op === 0xff) return 'permission-lost'
}

/** Can this report be the effect of that command? Reset may also report the defaults it restores,
 * but only those without any load are taken for that. The ride has its own check. */
function canEcho([command, ...value]: number[], data: DataView, minW: number) {
  const op = data.getUint8(0)
  const reported = Array.from({ length: data.byteLength - 1 }, (_, i) => data.getUint8(i + 1))
  if (command === SET_TARGET_POWER)
    return op === 0x08 && reported.length >= 2 && value.every((byte, i) => byte === reported[i])
  if (command !== RESET) return false
  if (op === 0x01) return true
  if (op === 0x08) return reported.length >= 2 && data.getInt16(1, true) <= minW
  const isTarget = (op >= 0x05 && op <= 0x11) || op === 0x15
  return isTarget && reported.length > 0 && reported.every((byte) => byte === 0)
}

const powerCommand = (watts: number) => [SET_TARGET_POWER, watts & 0xff, (watts >> 8) & 0xff]

const highest = (...watts: (number | undefined)[]) => {
  const known = watts.filter((value) => value !== undefined)
  return known.length ? Math.max(...known) : undefined
}

/** Target power for one GATT session. Nothing here writes before `activate`.
 * A new link starts with a new object, so no permission or target survives a reconnect. */
export function createPowerControl({ server, signal, gatt, readFeatures, disconnect, log }: Link) {
  let known: PowerSupport | undefined
  let simulates = false // Feature bit 13: 0x11 is mandatory then (Table 4.15, C.14).
  let probing: Promise<PowerSupport> | undefined
  let point: BluetoothRemoteGATTCharacteristic | undefined
  let status: BluetoothRemoteGATTCharacteristic | undefined
  const subscriptions = new Map<BluetoothRemoteGATTCharacteristic, Promise<unknown>>()
  let current: Lease | undefined
  let waiting: { op: number; answer?: (code: number) => void } | undefined
  let lane: Promise<unknown> = Promise.resolve()
  // FTMP §4.4.14.3: after a timeout, no new procedure until a new link is established.
  // This also keeps a late answer from acknowledging a newer command.
  let unusable = false
  // A rejected GATT write can still have reached the trainer. Its indication carries only
  // the opcode, not the target or an attempt ID. Finish the hand-back with other opcodes
  // only. Even a confirmed Reset cannot fence off a late indication on this link.
  const failedWrites = new Set<number>()
  // The trainer kept or may resume the last target. Another Start could bring it back.
  let leftover = false
  /** `refused` and `returned` only if the trainer itself said so. */
  let permission: 'unknown' | 'held' | 'refused' | 'returned' = 'unknown'
  /** From the latest write to its answer. */
  let answerMs = 0
  /** Since the write of our ride without load. One report of it is the echo. Outlives a session. */
  let ownRideMs: (() => number) | undefined
  /** Commands that the trainer may still report, and which of its messages have come. */
  let echoes: { bytes: number[]; ms: () => number; seen: Set<number> }[] = []
  /** Hears the trainer once nobody is in control, whether or not an approval is waiting. */
  let lastRide: Pick<ActivationOptions, 'onResidual'> | undefined
  // A click before this moment meant something else, such as connecting or turning control off.
  let clicksFrom = performance.now()

  signal.addEventListener('abort', () => current?.lost(), { once: true })

  function within<T>(work: Promise<T>, ms: number) {
    return new Promise<T>((resolve, reject) => {
      const settle = (done: () => void) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', gone)
        done()
      }
      const gone = () => settle(() => reject(new Fault('disconnected')))
      const timer = setTimeout(() => settle(() => reject(new Fault('timeout'))), ms)
      signal.addEventListener('abort', gone, { once: true })
      work.then(
        (value) => settle(() => resolve(value)),
        (cause) => settle(() => reject(cause instanceof Fault ? cause : new Fault('access', cause))),
      )
      if (signal.aborted) gone()
    })
  }

  function access<T>(work: () => Promise<T>, ms: number, permitted = () => true) {
    let expired = false
    const task = gatt(async () => {
      if (expired || signal.aborted || !permitted()) throw new Fault('skipped')
      return work()
    })
    return within(task, ms).finally(() => {
      expired = true
    })
  }

  /** One control point procedure at a time, from the write to its indication. */
  function procedure(bytes: number[], permitted: () => boolean, onSuccess?: () => void) {
    const turn = lane.then(async () => {
      if (signal.aborted) throw new Fault('disconnected')
      if (unusable) throw new Fault('timeout')
      const [op] = bytes
      if (failedWrites.has(op)) throw new Fault('skipped')
      let sent = false
      let sentAt = 0
      const echo = { bytes, ms: () => 0, seen: new Set<number>() }
      let resolveIndication!: (code: number) => void
      const indication = new Promise<number>((resolve) => {
        resolveIndication = resolve
      })
      try {
        const write = () => {
          sent = true
          sentAt = performance.now()
          echo.ms = stopwatch()
          // Of two Resets, only the latest: together they would excuse one from the trainer.
          if (op === RESET) echoes = echoes.filter((other) => other.bytes[0] !== RESET)
          if (op === SET_TARGET_POWER || op === RESET) echoes.push(echo)
          // A status notification can follow immediately, before the next await resumes.
          // It must see the grant (or its loss) and any replacement of the old target.
          waiting = {
            op,
            answer(code) {
              if (op === REQUEST_CONTROL) permission = code === SUCCESS ? 'held' : 'refused'
              else if (code === NOT_PERMITTED) permission = 'refused'
              else if (op === RESET && code === SUCCESS) permission = 'returned'
              if (code === SUCCESS) onSuccess?.()
              else echoes = echoes.filter((other) => other !== echo)
              resolveIndication(code)
            },
          }
          if (op === REQUEST_CONTROL) permission = 'unknown'
          log.sent(bytes)
          return point!.writeValueWithResponse(Uint8Array.from(bytes))
        }
        // The indication can arrive before the browser settles the write. It proves the arrival.
        const code = await Promise.race([
          indication,
          access(write, ACCESS_TIMEOUT_MS, permitted).then(() =>
            within(indication, INDICATION_TIMEOUT_MS),
          ),
        ])
        answerMs = performance.now() - sentAt
        return code
      } catch (cause) {
        if (sent && cause instanceof Fault && cause.kind === 'timeout') unusable = true
        if (sent) {
          const failed = cause instanceof Fault && cause.kind === 'access'
          if (failed) failedWrites.add(op)
          log.unanswered(op, failed)
        }
        throw cause
      } finally {
        waiting = undefined
      }
    })
    lane = turn.catch(() => {})
    return turn
  }

  const onIndication = () => {
    const data = point?.value
    // FTMS Table 4.24: none of our procedures has a response parameter.
    if (!data || data.byteLength !== 3 || data.getUint8(0) !== RESPONSE) return
    const op = data.getUint8(1)
    const code = data.getUint8(2)
    const answer = waiting?.op === op ? waiting.answer : undefined
    log.answer(op, code, !!answer)
    if (waiting && answer) {
      waiting.answer = undefined
      answer(code)
    } else if (failedWrites.has(op) && code === NOT_PERMITTED) {
      // A late refusal can still rule out further writes, never grant permission.
      current?.withdraw()
    }
  }
  const onStatus = () => {
    const data = status?.value
    if (!data?.byteLength) return
    log.status(data)
    const own = isEcho(data) // Always asked, since every echo counts once.
    if (isOwnRide(data)) return
    if (current) return current.notice(data, own)
    if (own) return
    // Nobody is in control, but a workout may be waiting for the pedals.
    if (approved) approved.revoked ??= interventionOf(data)
    if (!lastRide || data.byteLength < 3 || data.getUint8(0) !== 0x08) return
    const watts = data.getInt16(1, true)
    if (!known?.supported || watts <= known.range.minW) return
    leftBehind.set(server, Math.max(leftBehind.get(server) ?? watts, watts))
    try {
      lastRide.onResidual?.(watts)
    } catch (error) {
      console.error(error)
    }
  }

  const awaitingReset = () => waiting?.op === RESET && !!waiting.answer

  function isEcho(data: DataView) {
    const op = data.getUint8(0)
    const minW = known?.supported ? known.range.minW : 0
    // Some trainers announce the default level in a short status before the second
    // grant. A full resistance target, or a second report, is a new setting.
    const resetEffect =
      ((op === 0x02 || op === 0xff) && awaitingReset()) ||
      (op === 0x07 && data.byteLength === 2 && current?.restoring)
    echoes = echoes.filter(({ ms }) => ms() < OWN_ECHO_MS)
    const source = echoes.find(
      ({ bytes, seen }) =>
        !seen.has(op) && ((resetEffect && bytes[0] === RESET) || canEcho(bytes, data, minW)),
    )
    source?.seen.add(op)
    return !!source
  }

  /** A late echo of the hand-back must not end the next session. Only an exact match counts, once.
   * If it was a foreign one after all, it asks for no load either. */
  function isOwnRide(data: DataView) {
    if (data.getUint8(0) !== 0x12 || data.byteLength !== 7) return false
    if (!ownRideMs || ownRideMs() >= OWN_ECHO_MS) return false
    for (let i = 1; i < data.byteLength; i++) if (data.getUint8(i)) return false
    ownRideMs = undefined
    return true
  }

  /** A subscription outlives an aborted activation, for instance during a pairing dialog.
   * The next one joins it instead of starting a second GATT operation. */
  function subscribe(characteristic: BluetoothRemoteGATTCharacteristic, listener: () => void) {
    const known = subscriptions.get(characteristic)
    if (known) return known
    characteristic.addEventListener('characteristicvaluechanged', listener, { signal })
    const start = () => characteristic.startNotifications()
    const started = access(start, ACCESS_TIMEOUT_MS, () => !!current)
    subscriptions.set(characteristic, started)
    started.catch(() => {
      subscriptions.delete(characteristic)
      characteristic.removeEventListener('characteristicvaluechanged', listener)
    })
    return started
  }

  async function probe(): Promise<PowerSupport> {
    const readOnly = (reason: ReadOnlyReason): PowerSupport => ({ supported: false, reason })
    const features = await readFeatures()
    if (signal.aborted) return readOnly('disconnected')
    if (!features) return readOnly('no-answer')
    if (!features.powerTarget) return (known = readOnly('not-declared'))
    simulates = features.bikeSimulation
    let missing: ReadOnlyReason = 'no-control-point'
    try {
      const service = await access(() => server.getPrimaryService(FTMS), LOOKUP_TIMEOUT_MS)
      const find = (id: number) => access(() => service.getCharacteristic(id), LOOKUP_TIMEOUT_MS)
      const control = await find(CONTROL_POINT)
      if (!control.properties.write || !control.properties.indicate) return (known = readOnly(missing))
      missing = 'no-status'
      const machine = await find(MACHINE_STATUS)
      if (!machine.properties.notify) return (known = readOnly(missing))
      missing = 'no-power-range'
      const limits = await find(POWER_RANGE)
      const range = parsePowerRange(await access(() => limits.readValue(), LOOKUP_TIMEOUT_MS))
      if (!range) return (known = readOnly(missing))
      point = control
      status = machine
      return (known = { supported: true, range })
    } catch (fault) {
      if (signal.aborted) return readOnly('disconnected')
      const { cause } = fault as Fault
      if (cause instanceof Error && cause.name === 'NotFoundError') return (known = readOnly(missing))
      return readOnly('no-answer') // Not kept, so a later look can succeed.
    }
  }

  function inspect(): Promise<PowerSupport> {
    if (signal.aborted) return Promise.resolve({ supported: false, reason: 'disconnected' })
    if (known) return Promise.resolve(known)
    return (probing ??= probe().finally(() => {
      probing = undefined
    }))
  }

  let approved: Approval | undefined
  const needsReconnect = () => unusable || leftover || failedWrites.size > 0
  function checkLink() {
    if (current || waiting) throw new PowerControlError('busy')
    if (needsReconnect())
      throw new PowerControlError('needs-reconnect', { uncertainW: leftBehind.get(server) })
  }

  function confirm(event: Event) {
    const isClick = event instanceof Event && event.isTrusted && event.type === 'click'
    if (!isClick || usedClicks.has(event) || !(event.timeStamp > clicksFrom))
      throw new PowerControlError('needs-gesture')
    usedClicks.add(event)
    if (!globalThis.navigator?.userActivation?.isActive || globalThis.document?.hidden)
      throw new PowerControlError('needs-gesture')
    if (signal.aborted) throw new PowerControlError('disconnected')
    if (performance.now() >= event.timeStamp + ACTIVATION_TIMEOUT_MS)
      throw new PowerControlError('expired')
    checkLink()
    approved = undefined
  }

  async function activate({ event, ...options }: ActivationOptions) {
    confirm(event)
    return take(options, stopwatch(event.timeStamp))
  }

  /** Only the click can create this handle. It is never kept by the ride recorder. */
  function authorizeWorkout(event: Event, maxW: number, lifetime: AbortSignal): WorkoutPermission {
    confirm(event)
    if (lifetime.aborted) throw new PowerControlError('aborted')
    if (!Number.isInteger(maxW) || maxW < 1 || maxW > FIRST_TARGET_LIMIT_W)
      throw new PowerControlError('invalid-target')
    const approval: Approval = { maxW }
    approved = approval
    let previous: PowerSession | undefined
    /** Since the wait for the pedals began. Empty if no start is reserved. */
    let waitedMs: (() => number) | undefined = stopwatch(event.timeStamp)
    const usable = () => approved === approval && !lifetime.aborted && !globalThis.document?.hidden
    return {
      get revoked() {
        return approval.revoked
      },
      coast() {
        const status = previous?.status
        if (
          !usable() ||
          waitedMs ||
          !status ||
          status.phase !== 'active' ||
          status.confirmedW == null ||
          status.requestedW != null ||
          status.uncertainW != null
        )
          return false
        waitedMs = stopwatch()
        return true
      },
      async start(options) {
        if (signal.aborted) throw new PowerControlError('disconnected')
        const timer = waitedMs
        const waited = timer?.()
        waitedMs = undefined
        if (!usable() || waited === undefined) throw new PowerControlError('aborted')
        if (waited >= pedalWindowMs) throw new PowerControlError('expired')
        const coast = previous
        if (previous) {
          const status = previous.status
          previous = undefined
          if (
            status.phase !== 'ended' ||
            status.handback !== 'reset' ||
            status.uncertainW != null ||
            (status.reason !== 'released' && status.reason !== 'aborted')
          )
            throw new PowerControlError('needs-reconnect')
        }
        if (approval.revoked) throw new PowerControlError(approval.revoked)
        const caller = AbortSignal.any([options.signal, lifetime])
        try {
          previous = await take({ ...options, signal: caller }, stopwatch(), approval, !!coast)
          return previous
        } catch (error) {
          // A second stop can interrupt a restart between Request Control and the first
          // target. Only a clean return preserves the original, still running timer.
          if (
            coast &&
            options.signal.reason === interruptedStroke &&
            error instanceof PowerControlError &&
            error.code === 'aborted' &&
            error.handback === 'reset' &&
            error.uncertainW == null &&
            usable() &&
            !approval.revoked
          ) {
            waitedMs = timer
            previous = coast
          }
          throw error
        }
      },
    }
  }

  /** With an approval, no click vouches for this very moment. */
  async function take(
    options: Omit<ActivationOptions, 'event'>,
    elapsedMs: () => number,
    approval?: Approval,
    restarting = false,
  ) {
    const { targetW, signal: caller, onChange, onReset, onResidual } = options
    const capW = approval?.maxW ?? Infinity
    if (signal.aborted) throw new PowerControlError('disconnected')
    if (caller.aborted) throw new PowerControlError('aborted')
    checkLink()
    if (!(targetW >= 0 && targetW <= FIRST_TARGET_LIMIT_W && targetW <= capW))
      throw new PowerControlError('invalid-target')
    if (elapsedMs() >= ACTIVATION_TIMEOUT_MS) throw new PowerControlError('expired')

    type Job = { targetW: number; ageMs: () => number; done: (outcome: TargetOutcome) => void }
    let phase: 'activating' | PowerSessionStatus['phase'] = 'activating'
    let written = false // From here on, the trainer may consider us in control.
    let applied = false // From here on, a target may apply because of us.
    let granted = false
    let clearing = false // Our Reset before Start is written.
    let displaced = false // Something other than us has replaced, cleared or stopped our target.
    let relieved = false // While handing back, the trainer confirmed a command that replaces it.
    let lowestW: number | undefined // Written while handing back.
    let foreignW: number | undefined // Reported while handing back, and none of ours.
    /** Highest unresolved load reported while the minimum is pending. */
    let resurfacedW: number | undefined
    let returningMs = () => 0 // Since the end began.
    let confirmedW: number | undefined
    let previousW: number | undefined // Confirmed before `confirmedW`.
    let pendingW: number | undefined // Written, and its effect is not known.
    let leftW: number | undefined // Only once control has ended.
    let deviceW: number | undefined
    // The latest packet can belong to a superseded command. Show it as deviceW
    // without treating it as confirmation of the current target or as a new override.
    let comparedW: number | undefined
    let differentW: number | undefined // Highest unmatched report since the last settled target.
    // A report before an acknowledgement can be the only trace of a retained
    // target. A status echo of a new target is not its control point acknowledgement.
    let priorW: number | undefined
    // A higher target seen on the status channel can survive a refusal, even
    // within the ramp tolerance. Its echo alone does not revoke permission.
    let reportedRiseW: number | undefined
    // A single, timely echo of an older step is not a pending command. Keep
    // its peak for an unsuccessful handback without blocking a normal coast.
    let olderEchoW: number | undefined
    let toleranceW = FOREIGN_TARGET_TOLERANCE_W
    let reason: EndReason | undefined
    let handback: Handback | undefined
    let sending: Job | undefined
    let queued: Job | undefined
    let handbackTimer: ReturnType<typeof setTimeout> | undefined
    let foreignTimer: ReturnType<typeof setTimeout> | undefined
    let finishResetWait: (() => void) | undefined
    let mismatchAt: Clocks | undefined
    // A report after the write may agree with the old goal, yet contradict
    // the new one. Keep both readings of that window until the reply.
    let afterWrite: { mismatchAt?: Clocks; differentW?: number; olderEchoW?: number } = {}
    let conflict: { deadline: Clocks; peakW: number; repeated: boolean; stableAt?: Clocks } | undefined
    let settle!: (result: Handback) => void
    const over = new Promise<Handback>((resolve) => {
      settle = resolve
    })

    /** The highest target that can apply right now, as far as we know. */
    const possibleW = () =>
      highest(
        confirmedW,
        pendingW,
        priorW,
        reportedRiseW,
        olderEchoW,
        differentW,
        mismatchAt ? comparedW : undefined,
        foreignW,
        resurfacedW,
        leftBehind.get(server),
      )
    /** The same after a confirmed Reset. The lowest target is all we could have left anyway. */
    const heldW = () => {
      const watts = relieved ? highest(foreignW, resurfacedW) : possibleW()
      const minW = known?.supported ? known.range.minW : 0
      return watts !== undefined && watts > minW ? watts : undefined
    }
    // A status notification can arrive before the control point answers. If the
    // page closes in between, the last published value is all we can recover.
    const uncertain = () => {
      if (phase === 'ended') return leftW
      if (
        pendingW !== undefined ||
        (!relieved &&
          (reportedRiseW !== undefined || (phase === 'releasing' && olderEchoW !== undefined))) ||
        (phase === 'releasing' && (foreignW ?? resurfacedW) !== undefined)
      )
        return possibleW()
    }
    const snapshot = (): PowerSessionStatus => ({
      phase: phase === 'activating' ? 'active' : phase,
      confirmedW,
      requestedW: (queued ?? sending)?.targetW,
      uncertainW: uncertain(),
      deviceW,
      reason,
      handback,
    })
    let announced = false
    const emit = () => {
      try {
        if (announced) onChange?.(snapshot())
        else if (phase === 'releasing') options.onActivationReturn?.()
      } catch (error) {
        // A broken display must not keep the trainer from being released.
        console.error(error)
      }
    }

    /** Reports the proof on its own, since the attempt can fail or end before the answer. */
    async function reset(permitted: () => boolean) {
      const code = await procedure([RESET], permitted)
      if (code === SUCCESS && heldW() === undefined) {
        try {
          onReset?.()
        } catch (error) {
          console.error(error)
        }
      }
      return code
    }

    // The link can outlive this session. Nothing may be written once the result is out.
    const mayReturn = () =>
      phase !== 'ended' && permission === 'held' && returningMs() < HANDBACK_TIMEOUT_MS

    // Only the answer to an already written command can outlive the write window. Restore
    // the original deadline as soon as that command settles, including a rejected write.
    function armHandback(reply?: 'minimum' | 'reset') {
      if (phase !== 'releasing') return
      const remaining = HANDBACK_TIMEOUT_MS - returningMs()
      let wait = remaining
      if (reply === 'minimum')
        wait = Math.max(remaining, Math.min(HANDBACK_REPLY_MS, remaining + MINIMUM_GRACE_MS))
      if (reply === 'reset') wait = Math.max(remaining, HANDBACK_REPLY_MS)
      clearTimeout(handbackTimer)
      handbackTimer = setTimeout(giveUp, Math.max(0, wait))
    }

    /** Once the minimum is acknowledged, even a prompt report of an earlier
     * load can represent a new setting. This also applies to an ordinary edit. */
    function forgetHigherEchoes(minW: number) {
      echoes = echoes.filter(
        ({ bytes }) => bytes[0] !== SET_TARGET_POWER || (bytes[1] | (bytes[2] << 8)) <= minW,
      )
    }

    /** Replaces our target before Reset. Reset only promises "default values" (§4.16.2.2), and a
     * trainer can confirm it and still hold the last target. First the lowest target, with a
     * command this trainer has already obeyed. Then the ride simulation, which contradicts the
     * power target and should abort it (§4.16.2.22). Neither starts anything, and each is written
     * once at most. If there is time for one only, it is the lowest target: its effect is known
     * from this session, while the simulation may be confirmed without leaving the target.
     * Whatever the answers are, Reset has the last word. */
    async function letGo() {
      if (!applied) return
      const steps: number[][] = []
      const minW = known?.supported ? known.range.minW : undefined
      const leftW = possibleW()
      const roomForRide = () => returningMs() + 3 * answerMs <= HANDBACK_TIMEOUT_MS
      // An unanswered target rules out another one. After an inconclusive answer prefer leaving
      // power mode if possible, otherwise the minimum can still displace the earlier load.
      const canLower =
        !failedWrites.has(SET_TARGET_POWER) && (pendingW === undefined || !(simulates && roomForRide()))
      if (canLower && minW !== undefined && leftW !== undefined && leftW > minW)
        steps.push(powerCommand(minW))
      if (simulates) steps.push(RIDE_WITHOUT_LOAD)
      try {
        for (const step of steps) {
          const rides = step === RIDE_WITHOUT_LOAD
          // Don't reserve time for Reset at the cost of leaving a known high target behind.
          // Only the optional simulation needs room for its answer, Reset and a fallback Stop.
          if (displaced || (rides && !roomForRide())) return
          const replaced = () => {
            relieved = true
            if (minW !== undefined) {
              // A report of the minimum is not its acknowledgement, or vice versa.
              if (deviceW !== undefined && deviceW <= minW) resurfacedW = undefined
              forgetHigherEchoes(minW)
            }
          }
          const code = await procedure(
            step,
            () => {
              // Asked again right before the write, which may have waited for its turn.
              if (displaced || !mayReturn()) return false
              if (rides) ownRideMs = stopwatch()
              else {
                lowestW = minW
                armHandback('minimum')
              }
              return true
            },
            rides ? undefined : replaced,
          ).finally(() => {
            if (!rides) armHandback()
          })
          if (code !== SUCCESS && rides) ownRideMs = undefined
          if (code === NOT_PERMITTED) return
        }
      } catch {
        // After a failed write, Reset is still worth a try. After a timeout, it refuses by itself.
      }
    }

    /** Reset is confirmed. That alone proves nothing about a target nobody has replaced. */
    const returned = (): Handback => (displaced || heldW() !== undefined ? 'not-held' : 'reset')

    async function giveBack(): Promise<Handback> {
      await lane // Its answer decides whether there is a permission to return.
      if (permission === 'returned') return returned()
      if (permission === 'refused') return 'not-held'
      // Without a grant, Reset or Stop could only hit the session of another app.
      if (permission === 'unknown') return 'not-needed'
      await letGo()
      const withdrawn = () => permission === 'refused'
      if (withdrawn()) return 'not-held'
      try {
        const code = await reset(() => {
          if (!mayReturn()) return false
          // No higher load is known at this point. Later reports still count against Reset.
          // A late refusal cannot start a Stop: mayReturn still checks the original clock.
          if (applied && heldW() === undefined) armHandback('reset')
          return true
        })
        if (code === SUCCESS) return returned()
        if (withdrawn()) return 'not-held'
      } catch (fault) {
        if ((fault as Fault).kind !== 'access') return 'unconfirmed'
        if (withdrawn()) return 'not-held'
      }
      if (!applied) return 'not-needed'
      if (!mayReturn()) return 'unconfirmed'
      // The reply window belongs to Reset only. Stop must finish within the original time.
      armHandback()
      try {
        const code = await procedure([STOP_OR_PAUSE, 0x01], mayReturn)
        if (code === NOT_PERMITTED) return 'not-held'
        return code === SUCCESS ? 'stopped' : 'unconfirmed'
      } catch {
        return 'unconfirmed'
      }
    }

    function reportPower(watts: number, own = false) {
      deviceW = watts
      // An old step may echo while the lower target is in flight, even
      // during handback. It is not a takeover, but the reply alone doesn't
      // tell us whether that higher value is still set on the trainer.
      if (own && pendingW !== undefined && watts > pendingW)
        afterWrite.olderEchoW = highest(afterWrite.olderEchoW, watts)
      if (confirmedW !== undefined) {
        // An older echo explains the packet but does not disprove the load.
        // A refusal of the current write must not erase a higher reported value.
        if (watts > confirmedW) {
          if (watts === pendingW) reportedRiseW = highest(reportedRiseW, watts)
          else if (own) olderEchoW = highest(olderEchoW, watts)
        }
        return
      }
      if (!known?.supported) return
      // While restoring defaults the trainer can report its old setting and then its
      // minimum. Once Reset has answered, only a confirmed replacement settles the risk.
      const load = watts > known.range.minW ? watts : undefined
      priorW = awaitingReset() && load === undefined ? undefined : highest(priorW, load)
    }

    function keepOlderLoad() {
      if (pendingW != null || priorW == null) return
      displaced = true
      foreignW = highest(foreignW, priorW)
    }

    /** First step of every end. False if control was already ending. */
    function begin(why: EndReason) {
      if (reason) return false
      reason = why
      phase = 'releasing'
      finishResetWait?.()
      returningMs = stopwatch()
      // Too early to end control because of it, but reason enough not to add a target of our own.
      keepOlderLoad()
      // The grace period for a drifting display or a delayed ramp step ends
      // here. Even one watt off can be a new setting from another controller.
      // The timer can still describe a report *before* a later write.
      // priorW holds that report until the actual reply, even if Off came first.
      const series = prolongedConflict(clocks())
      if (differentW !== undefined || series) {
        displaced = true
        foreignW = highest(foreignW, differentW, comparedW, series?.peakW)
      }
      clearTimeout(activationTimer)
      clearTimeout(foreignTimer)
      caller.removeEventListener('abort', abort)
      for (const job of [sending, queued]) job?.done({ result: 'ended', reason })
      sending = queued = undefined
      return true
    }

    /** Last step of every end. The first result counts. */
    function finish(result: Handback) {
      if (phase === 'ended') return
      clearTimeout(handbackTimer)
      handback = result
      phase = 'ended'
      if (result !== 'reset') leftW = permission === 'returned' ? heldW() : possibleW()
      if (leftW === undefined) leftBehind.delete(server)
      else leftBehind.set(server, leftW)
      confirmedW = undefined
      if (result === 'stopped' || result === 'unconfirmed') leftover = true
      clicksFrom = performance.now()
      // After we have given up control, even an exact match can be a new load.
      if (known?.supported) forgetHigherEchoes(known.range.minW)
      current = undefined
      // Even if the second request failed, a later report can reveal a load held through Reset.
      if (clearing || (written && permission === 'returned')) lastRide = { onResidual }
      settle(result)
      emit()
    }

    /** The last resort against a target that keeps applying: the permission ends with the link.
     * If no target can apply because of us, the measurements are worth more than the permission. */
    function giveUp() {
      if (phase === 'ended') return // For instance by a lost permission, which keeps the link.
      if (!applied) return finish('not-needed')
      try {
        disconnect() // Calls `lost` before the app hears of the disconnect.
      } catch (error) {
        console.error(error)
      }
      finish('unconfirmed')
    }

    function end(why: EndReason): Promise<Handback> {
      // `begin` comes before any callback, which may itself call release.
      if (!begin(why)) return over
      if (!written) finish('not-needed')
      else if (permission === 'refused') finish('not-held')
      else {
        armHandback()
        void giveBack().then((result) => (result === 'unconfirmed' ? giveUp() : finish(result)))
        emit()
      }
      return over
    }
    const abort = () => void end('aborted')
    const expire = () => void end('expired')

    const follows = (watts: number, target: number | undefined) =>
      target !== undefined && Math.abs(watts - target) <= toleranceW
    const deviceFollows = (target: number | undefined) =>
      comparedW !== undefined && follows(comparedW, target)

    // One stale report is superseded by a later successful write. Repeated
    // conflicting reports have a separate deadline: both controllers may be
    // receiving successful answers. A brief return to our own target does not
    // give us another ten seconds.
    function prolongedConflict(now: Clocks) {
      if (!conflict?.repeated || remaining(now, conflict.deadline) > 0) return
      // A late timer may find both deadlines elapsed. Compare their first
      // expiry on either clock, exactly as if an extra status had arrived.
      if (remaining(now, conflict.stableAt) > remaining(now, conflict.deadline)) return conflict
    }
    function conflictExpired(now: Clocks) {
      if (reason) return true
      // An earlier report cannot contradict a pending write. That procedure
      // has its own reply window, but the overall deadline stays armed.
      const waitingForAnswer =
        pendingW !== undefined && (comparedW === undefined || deviceFollows(pendingW))
      if ((remaining(now, mismatchAt) > 0 || waitingForAnswer) && !prolongedConflict(now)) {
        // A write can be the first event to observe the full quiet period.
        // Another wall-clock adjustment must not revive the settled series.
        if (remaining(now, conflict?.stableAt) <= 0) conflict = undefined
        return false
      }
      displaced = true
      void end('overridden')
      return true
    }
    function watchDevice() {
      clearTimeout(foreignTimer)
      const now = clocks()
      if (conflictExpired(now)) return
      // Only a pending reply can defer an already expired mismatch.
      // Keep the old deadline and recheck when the response arrives.
      const mismatch = remaining(now, mismatchAt)
      const next = Math.min(
        mismatch > 0 ? mismatch : Infinity,
        remaining(now, conflict?.stableAt),
        conflict?.repeated ? remaining(now, conflict.deadline) : Infinity,
      )
      if (next < Infinity) foreignTimer = setTimeout(watchDevice, Math.ceil(next))
    }
    function following(now: Clocks) {
      if (conflict) conflict.stableAt ??= after(now, FOREIGN_TARGET_MS)
    }
    function compareDevice(watts: number, own: boolean, now: Clocks) {
      // Only a current report can settle a mismatch. A matching number alone
      // does not prove a pending write succeeded, particularly after a refusal.
      if (own && watts !== confirmedW && watts !== pendingW) return
      comparedW = watts
      if (watts === confirmedW && pendingW === undefined) differentW = undefined
      else if (!own && watts !== confirmedW) differentW = highest(differentW, watts)
      if (pendingW !== undefined && (!own || watts === pendingW)) {
        if (watts === pendingW) afterWrite.differentW = undefined
        else afterWrite.differentW = highest(afterWrite.differentW, watts)
        if (deviceFollows(pendingW)) afterWrite.mismatchAt = undefined
        else afterWrite.mismatchAt ??= after(now, FOREIGN_TARGET_MS)
      }
      // A late echo of the target before is no foreign one, but must not last either.
      if ([confirmedW, pendingW, previousW].some(deviceFollows)) following(now)
      else if (!conflict) {
        conflict = {
          deadline: after(now, FOREIGN_TARGET_TOTAL_MS),
          peakW: watts,
          repeated: false,
        }
      } else {
        conflict.peakW = Math.max(conflict.peakW, watts)
        conflict.stableAt = undefined
        conflict.repeated = true
      }
      if (deviceFollows(confirmedW)) mismatchAt = undefined
      else mismatchAt ??= after(now, FOREIGN_TARGET_MS)
      watchDevice()
    }

    function withdraw() {
      permission = 'refused'
      if (!reason) void end('permission-lost')
      // During Reset it can be its echo, then the answer decides.
      else if (waiting?.op !== RESET || !waiting.answer) finish('not-held')
    }

    function reportReturningPower(watts: number, own: boolean) {
      deviceW = watts
      // Only a single matching echo can preserve the workout approval. The
      // tolerance used while riding says nothing about who set a nearby value.
      // A later minimum can settle the load, never the intervention.
      if (!own) displaced = true
      if (known?.supported && watts <= known.range.minW) {
        // A later refusal would still leave the reported load unexplained.
        if (relieved || lowestW === undefined) resurfacedW = undefined
        return
      }
      // One exact, unconsumed echo of *any* of our recent steps is neutral
      // until the minimum is sent. Its age and origin were checked in isEcho.
      if (!relieved && lowestW === undefined && own && confirmedW !== undefined) {
        reportPower(watts, own)
        return
      }
      if (
        !relieved &&
        (own || [confirmedW, pendingW, previousW, lowestW].some((target) => follows(watts, target)))
      ) {
        // A superseded high target can return even inside the echo window. If a
        // minimum is in flight, only a subsequent minimum report settles that risk.
        const higher = watts > (highest(confirmedW, pendingW) ?? 0)
        if (lowestW !== undefined) {
          if (!own || higher) resurfacedW = highest(resurfacedW, watts)
          return
        }
        // A contradictory refusal can still follow this report. Only a
        // successful answer replaces priorW with the confirmed target.
        if (follows(watts, pendingW) && watts > (confirmedW ?? 0)) priorW = highest(priorW, watts)
        if (own && !higher) return
      }
      // A repeated number is not proof of an echo. Reset alone cannot clear it.
      foreignW = highest(foreignW, watts)
      displaced = true
    }

    /** While handing back, only what we did not cause ourselves counts. It ends our extra steps,
     * and the return is no longer a clean one. */
    function noticeReturning(op: number, data: DataView, own: boolean) {
      const resetting = waiting?.op === RESET || permission === 'returned'
      const targeted = (confirmedW ?? pendingW) !== undefined
      switch (op) {
        case 0xff:
          if (permission === 'returned') {
            // After the indication this is a new intervention, even in the same event turn.
            if (approval) approval.revoked ??= 'permission-lost'
            return
          }
          // A single withdrawal before the Reset answer can be its effect.
          if (!own) displaced = true
          if (!granted) return
          return withdraw()
        case 0x03:
          displaced = true
          return
        case 0x02:
          // Can be repeated for the very pause that ended control, or come from Reset.
          if (!own && reason !== 'stopped-on-device') displaced = true
          return
        case 0x08: {
          if (data.byteLength < 3) return
          const before = uncertain()
          reportReturningPower(data.getInt16(1, true), own)
          if (uncertain() !== before) emit()
          return
        }
        case 0x01:
        case 0x05:
        case 0x06:
        case 0x07:
        case 0x09:
        case 0x0a:
        case 0x0b:
        case 0x0c:
        case 0x0d:
        case 0x0e:
        case 0x0f:
        case 0x10:
        case 0x11:
        case 0x12:
        case 0x13:
        case 0x14:
        case 0x15:
          // Reset may restore defaults, but a new load still rules out an automatic restart,
          // even if this attempt ends before its first target.
          if (targeted ? !own || !resetting : approval && !own) displaced = true
      }
    }

    const hasLoadEvidence = () => applied || priorW !== undefined || foreignW !== undefined
    const lease: Lease = {
      get restoring() {
        return clearing && !granted && !reason
      },
      get activationW() {
        if (!announced && hasLoadEvidence()) return possibleW()
      },
      get openingTargetW() {
        if (phase === 'activating') return pendingW ?? confirmedW
      },
      end,
      withdraw,
      lost() {
        begin('disconnected')
        finish(applied ? 'unconfirmed' : 'not-needed')
      },
      notice(data, own) {
        const op = data.getUint8(0)
        // Before the permission, a message still belongs to an earlier session or to someone else.
        // A new click knows about that, a start by the pedals does not.
        if (!granted) {
          // A loss just after the first grant also forbids the initial Reset.
          if (op === 0xff && written && permission === 'held' && waiting?.op !== RESET) return withdraw()
          // An approval can outlast this attempt, so its return has to hear the rider, too.
          if (reason) return noticeReturning(op, data, own)
          // Even the first request after a reload may reveal a retained load.
          if (op === 0x08 && data.byteLength >= 3) {
            const watts = data.getInt16(1, true)
            if (!own || (known?.supported && watts <= known.range.minW)) reportPower(watts)
          }
          if (own) return
          const why = interventionOf(data)
          if (!why) return
          // Only the first start may replace settings carried over from before the click.
          // On a restart, wait for the final power report of Reset before proceeding.
          if (why === 'overridden' && clearing && (!restarting || (op === 0x08 && awaitingReset())))
            return
          if (!approval && op !== 0x03 && !(clearing && op === RESET)) return
          if (op !== 0x02) displaced = true
          return void end(why)
        }
        if (reason) return noticeReturning(op, data, own)
        const targeted = (confirmedW ?? pendingW) !== undefined
        // A restart spends the old click. After the new grant a fresh setting is an
        // intervention even between Start and its reply, before we have a target.
        if (restarting && !targeted && !own && interventionOf(data) === 'overridden') {
          if (op === 0x08 && data.byteLength >= 3) reportPower(data.getInt16(1, true))
          displaced = true
          return void end('overridden')
        }
        // Only 0xFF takes the permission (§4.16.2.1). After any other end, return it.
        // Never resume on our own.
        switch (op) {
          case 0x01:
            if (!targeted && own) {
              finishResetWait?.()
              break
            }
            displaced = true
            void end('reset-on-device')
            break
          case 0x03: // Safety key. Nothing but Reset may follow it.
            displaced = true
            void end('stopped-on-device')
            break
          case 0x02: // Our target is only suspended.
            void end('stopped-on-device')
            break
          case 0x08: {
            if (data.byteLength < 3) return
            const watts = data.getInt16(1, true)
            // An overdue conflict cannot be erased by the status that woke
            // the browser. Account for that packet during handback instead.
            const now = clocks()
            if (targeted && conflictExpired(now)) return noticeReturning(op, data, own)
            reportPower(watts, own)
            if (targeted) compareDevice(watts, own, now)
            emit()
            break
          }
          case 0x05: // Speed
          case 0x06: // Incline
          case 0x07: // Resistance level
          case 0x09: // Heart rate
          case 0x12: // Indoor bike simulation
          case 0x14: // Spin-down, a calibration without any target
          case 0x15: // Cadence
            // Before our first target, it can be a default restored by our Reset.
            if (!targeted) break
            displaced = true
            void end('overridden')
            break
          case 0xff:
            return withdraw()
        }
      },
    }

    async function send(watts: number, permitted: () => boolean): Promise<TargetOutcome> {
      let beforeWrite: Clocks | undefined
      try {
        const code = await procedure(
          powerCommand(watts),
          () => {
            if (!permitted()) return false
            // Only a real write can supersede an earlier report. Preserve it until
            // the answer, without treating it as a new intervention after success.
            if (differentW !== undefined) {
              priorW = highest(priorW, differentW)
              differentW = undefined
            }
            // A successful write can settle only earlier reports. Give any
            // new disagreement its own clock without forgetting the old one
            // on refusal. The ten-second series stays armed throughout.
            beforeWrite = mismatchAt
            mismatchAt = undefined
            comparedW = undefined
            afterWrite = {}
            pendingW = watts
            return true
          },
          () => {
            if (handback !== undefined) return
            previousW = confirmedW
            confirmedW = watts
            if (known?.supported && watts === known.range.minW) forgetHigherEchoes(watts)
            pendingW = priorW = reportedRiseW = undefined
            olderEchoW = afterWrite.olderEchoW
            leftBehind.delete(server)
            if (reason) {
              // Off can arrive before this answer while the previous watts
              // are still confirmed. The report now contradicts the new goal.
              if (afterWrite.differentW !== undefined) {
                displaced = true
                foreignW = highest(foreignW, afterWrite.differentW)
              }
              return
            }
            // Settle at the indication. Keep the time of the first conflicting
            // status after this write, not the (possibly much later) reply.
            if ((beforeWrite || mismatchAt) && !afterWrite.mismatchAt) following(clocks())
            mismatchAt = afterWrite.mismatchAt
            differentW = afterWrite.differentW
            watchDevice()
          },
        )
        // The answer also counts while handing back. Afterwards the last status is final.
        if (handback === undefined) {
          if ([INVALID_PARAMETER, OPERATION_FAILED, NOT_PERMITTED].includes(code)) pendingW = undefined
          if (reason && code !== SUCCESS) keepOlderLoad()
        }
        if (reason) return { result: 'ended', reason }
        if (code === SUCCESS) return { result: 'confirmed', targetW: watts }
        if (code === INVALID_PARAMETER || code === OPERATION_FAILED) {
          if (beforeWrite && !deviceFollows(confirmedW)) mismatchAt = beforeWrite
          watchDevice()
          if (reason) return { result: 'ended', reason }
          return {
            result: 'rejected',
            cause: code === INVALID_PARAMETER ? 'invalid-parameter' : 'operation-failed',
          }
        }
        void end(code === NOT_PERMITTED ? 'permission-lost' : 'failed')
      } catch (fault) {
        if (
          !reason &&
          fault instanceof Fault &&
          (fault.kind === 'superseded' || fault.kind === 'withheld')
        )
          return { result: fault.kind }
        fail(fault)
      }
      return { result: 'ended', reason: reason! }
    }

    /** Without effect if control is already ending, as after an abort or a lost link. */
    function fail(fault: unknown) {
      void end(fault instanceof Fault && fault.kind === 'timeout' ? 'timeout' : 'failed')
    }

    async function pump() {
      while (!sending && queued) {
        const job = (sending = queued)
        queued = undefined
        const outcome = await send(job.targetW, () => {
          // The browser may resume GATT before delivering an overdue timer.
          if (phase !== 'active' || conflictExpired(clocks())) return false
          // The previous indication can arrive while its GATT write is still
          // blocking us. Until this callback, even a 'sending' job is replaceable.
          if (queued) throw new Fault('superseded')
          if (job.ageMs() < TARGET_LIFETIME_MS) {
            if (
              job.targetW > (confirmedW ?? 0) &&
              options.allowIncrease?.(job.targetW, confirmedW) === false
            )
              throw new Fault('withheld')
            return true
          }
          // The previous procedure has finished. The stale one hasn't been sent, so a
          // normal return is possible even if no UI timer has yet noticed the sleep.
          void end('timeout')
          return false
        })
        if (sending === job) sending = undefined
        job.done(outcome)
        if (!reason) emit()
      }
    }

    const activating = () => phase === 'activating'
    /** Asked right before each write. A throttled timer must not extend the time limit. */
    const inTime = () => {
      if (activating() && elapsedMs() >= ACTIVATION_TIMEOUT_MS) expire()
      return activating()
    }
    let refusal: { code: PowerControlErrorCode; readOnly?: ReadOnlyReason } | undefined
    const stop = (code: PowerControlErrorCode, readOnly?: ReadOnlyReason) => {
      refusal ??= { code, readOnly }
      return new Fault('skipped')
    }

    const proceed = () => {
      if (!activating()) throw new Fault('skipped')
    }
    async function requestControl() {
      const code = await procedure(
        [REQUEST_CONTROL],
        () => inTime() && (written = true),
        () => {
          // Only the grant after the initial Reset permits Start.
          granted = clearing
        },
      )
      proceed()
      if (code !== SUCCESS) throw stop(code === NOT_PERMITTED ? 'denied' : 'failed')
    }

    async function turnOn(): Promise<PowerSession> {
      const support = await inspect()
      proceed()
      if (!support.supported) throw stop('unsupported', support.reason)
      const { range } = support
      toleranceW = Math.max(toleranceW, range.stepW)
      const firstW = fitTargetPower(range, targetW)
      if (firstW === undefined || firstW > FIRST_TARGET_LIMIT_W || firstW > capW)
        throw stop('invalid-target')
      await subscribe(status!, onStatus)
      proceed()
      await subscribe(point!, onIndication)
      proceed()

      // Start could bring back a target that survived an earlier link, a reload or another app.
      // Reset needs the permission and ends it (§4.16.2.1), so request it again afterwards.
      // A trainer that does not confirm Reset could not be turned off reliably either.
      await requestControl()
      const cleared = await reset(() => {
        if (!inTime()) return false
        // The first grant is spent on this Reset. Even an abort before its reply
        // must not send a second Reset on a refusal or a failed write.
        permission = 'unknown'
        clearing = true
        return true
      })
      proceed()
      if (cleared === NOT_PERMITTED) throw stop('permission-lost')
      if (cleared !== SUCCESS) throw stop('failed')
      if (restarting && priorW !== undefined) throw stop('overridden')
      const sinceResetReply = stopwatch()
      await requestControl()

      // Some trainers acknowledge Reset well before notifying it. Wait while unloaded:
      // once a target is written even a single Reset must still stop control immediately.
      const openingReset = echoes.find(({ bytes }) => bytes[0] === RESET)
      if (openingReset && !openingReset.seen.has(RESET)) {
        const remainingMs = Math.min(
          RESET_STATUS_WAIT_MS - sinceResetReply(),
          OWN_ECHO_MS - openingReset.ms(),
        )
        if (remainingMs > 0) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(finish, Math.ceil(remainingMs))
            function finish() {
              clearTimeout(timer)
              finishResetWait = undefined
              resolve()
            }
            finishResetWait = finish
          })
          proceed()
        }
      }

      // The trainer is idle after Reset. If it is running nevertheless, it answers
      // Operation Failed (§4.16.2.22). Some answer Not Supported. The target decides then.
      const stillReady = () => {
        if (!inTime()) return false
        if (options.allowIncrease?.(firstW) === false) {
          void end('aborted')
          return false
        }
        return activating()
      }
      const start = await procedure([START_OR_RESUME], () => stillReady() && (applied = true))
      proceed()
      if (start === NOT_PERMITTED) throw stop('permission-lost')
      if (![SUCCESS, OPERATION_FAILED, NOT_SUPPORTED].includes(start)) throw stop('failed')

      const first = await send(firstW, stillReady)
      if (!inTime()) throw new Fault('skipped')
      if (first.result === 'rejected') throw stop('failed')
      clearTimeout(activationTimer)
      phase = 'active'
      announced = true
      return {
        range,
        get status() {
          return snapshot()
        },
        setTargetPower(watts) {
          if (reason) return Promise.resolve({ result: 'ended', reason })
          const fitted = fitTargetPower(range, watts)
          if (fitted === undefined || fitted > capW || watts > capW)
            return Promise.resolve({ result: 'rejected', cause: 'invalid-target' })
          return new Promise((done) => {
            queued?.done({ result: 'superseded' })
            queued = { targetW: fitted, ageMs: stopwatch(), done }
            void pump()
            emit()
          })
        },
        release: () => end('released'),
      }
    }

    current = lease
    const activationTimer = setTimeout(expire, ACTIVATION_TIMEOUT_MS - elapsedMs())
    caller.addEventListener('abort', abort, { once: true })
    let cause: unknown
    const turningOn = turnOn().catch((fault: unknown) => {
      cause = fault
      fail(fault)
      return over
    })
    // An end does not wait for a step that hangs, such as a pairing dialog.
    const result = await Promise.race([turningOn, over])
    if (typeof result === 'object') return result
    throw new PowerControlError(refusal?.code ?? reason!, {
      readOnly: refusal?.readOnly,
      handback: result,
      uncertainW: leftW,
      inherited: !hasLoadEvidence(),
      cause,
    })
  }

  /** Before an intended disconnect. Undefined if there is nothing to return. */
  function close(): Promise<unknown> | undefined {
    return current?.end('disconnected')
  }

  /** While true, an optional GATT access could delay the command that turns the trainer off. */
  const busy = () => !!current || !!waiting

  const control: PowerControl = {
    trainer: labelOf(server),
    get needsReconnect() {
      return needsReconnect()
    },
    get activationW() {
      return current?.activationW
    },
    get openingTargetW() {
      return current?.openingTargetW
    },
    inspect,
    activate,
    authorizeWorkout,
  }
  return { control, close, busy }
}
