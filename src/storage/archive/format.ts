import { t } from '../../i18n'
import { powerZone, type Reading, type RideFrame } from '../../ride'
import { validBottleMoves } from '../../rider/timing'
import { FIRST_TARGET_LIMIT_W } from '../../sensors'
import {
  storedPulseZone,
  type PulseSession,
  type PulseTarget,
  type PulseZone,
} from '../../training/pulse'
import {
  decodeWorkout,
  restoreWorkout,
  type Goal,
  type Measured,
  type Pacing,
  type Phase,
  type PhaseName,
  type PulseGoal,
  type Request,
  type RequestReason,
  type Section,
  type StoredWorkout,
} from '../../workout'
import { circuits } from '../../world/course'
import { completeSeconds, restoreEngine, type Activity, type Entry, type Source } from '../journal'

export const format = 'strom-rides'
export const version = 2
export const blockSize = 256
export const maxRides = 10_000
// Automatic stops can produce far more pause records than manual pauses.
export const maxRidePauses = 10_000

export class ArchiveError extends Error {}

const unknownFields = t(
  'Das Strom-Archiv enthält unbekannte Felder.',
  'The Strom archive contains unknown fields.',
)

export function check(
  value: unknown,
  message = t(
    'Das Strom-Archiv enthält ungültige Fahrtdaten.',
    'The Strom archive contains invalid ride data.',
  ),
): asserts value {
  if (!value) throw new ArchiveError(message)
}

function fields(value: unknown, allowed: readonly string[]): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value))
  check(
    Object.keys(value).every((key) => allowed.includes(key)),
    unknownFields,
  )
}

function between(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

export function readHeader(header: unknown): { count: number; revision: 1 | 2 } {
  fields(header, ['format', 'version', 'count'])
  check(
    header.format === format,
    t('Die Datei ist kein Strom-Fahrtenarchiv.', 'The file is not a Strom ride archive.'),
  )
  check(
    header.version === 1 || header.version === version,
    t(
      'Diese Version des Strom-Archivs wird nicht unterstützt.',
      'This version of the Strom archive is not supported.',
    ),
  )
  check(
    Number.isInteger(header.count) && between(header.count, 0, maxRides),
    t('Ungültige Anzahl an Fahrten im Archiv.', 'Invalid number of rides in the archive.'),
  )
  return { count: header.count, revision: header.version }
}

const channels = ['powerW', 'cadenceRpm', 'heartRateBpm', 'trainerSpeedKmh'] as const
const totals = [
  'seconds',
  'distanceM',
  'speedMps',
  'gradePercent',
  'ascentM',
  'workKj',
  'avgPowerW',
  'maxPowerW',
] as const
const columns = [...totals, ...channels]
const frameKeys = [...columns, 'zoneSeconds']
const width = columns.length + 8

function validateReading(r: Reading, source: Source) {
  check(between(r.powerW, 0, source === 'demo' ? 1000 : 4500))
  check(r.cadenceRpm === undefined || between(r.cadenceRpm, 0, 300))
  check(r.trainerSpeedKmh === undefined || (source === 'trainer' && between(r.trainerSpeedKmh, 0, 200)))
  check(r.heartRateBpm === undefined || (source === 'trainer' && between(r.heartRateBpm, 1, 255)))
}

/**
 * Everything a version 2 workout can consist of, to tell damage from an unknown format. The types
 * keep it complete: a new field or word in the workout module does not compile without an entry here.
 */
type Shape = 'number' | { words: object } | { list: Shape } | { fields: (value: Loose) => Fields }
type Loose = Record<string, unknown>
type Fields = Record<string, Shape>
type FieldsOf<T> = { [K in keyof Required<T>]: Shape }

const record = <T>(fields: FieldsOf<T>): Shape => ({ fields: () => fields })
const word = <T extends string>(words: Record<T, true>): Shape => ({ words })

const pulseFields: Omit<FieldsOf<PulseGoal>, 'kind'> = {
  min: 'number',
  max: 'number',
  startWatts: 'number',
  pacing: record<Pacing>({
    stepUpWatts: 'number',
    upSeconds: 'number',
    stepDownWatts: 'number',
    downSeconds: 'number',
    hysteresisBpm: 'number',
  }),
}
const goalFields: Record<Goal['kind'], Fields> = {
  free: {},
  power: { watts: 'number' },
  pulse: pulseFields,
}
const kind = word<Goal['kind']>({ free: true, power: true, pulse: true })
const goal: Shape = {
  fields: (value) => ({
    kind,
    // Without a readable kind, the fields of every known goal can be remains of one.
    ...(typeof value.kind === 'string' && Object.hasOwn(goalFields, value.kind)
      ? goalFields[value.kind as Goal['kind']]
      : { ...goalFields.power, ...goalFields.pulse }),
  }),
}
const phase = word<PhaseName>({ warmup: true, main: true, cooldown: true, free: true })
const plan = record<Phase>({ goal, seconds: 'number' })
const workoutShape = record<StoredWorkout>({
  version: 'number',
  main: plan,
  cooldown: plan,
  sections: {
    list: record<Section>({
      phase,
      goal,
      seconds: 'number',
      begunBy: word<Section['begunBy']>({ plan: true, rider: true, change: true }),
      from: 'number',
      to: 'number',
    }),
  },
  requests: {
    list: record<Request>({
      seq: 'number',
      watts: 'number',
      previousWatts: 'number',
      reason: word<RequestReason>({
        goal: true,
        'pulse-low': true,
        'pulse-high': true,
        limits: true,
        'not-engaged': true,
        rider: true,
        'free-phase': true,
        completed: true,
        paused: true,
        disconnected: true,
        'device-ended': true,
        'clock-gap': true,
        'power-stale': true,
        standstill: true,
        stall: true,
        'pulse-lost': true,
        'device-refused': true,
        'device-silent': true,
        'limit-too-low': true,
        restored: true,
      }),
      activeSeconds: 'number',
      phase,
      measured: record<Measured>({ powerW: 'number', heartRateBpm: 'number' }),
    }),
  },
  clock: 'number',
  ceilingWatts: 'number',
  heldWatts: 'number',
})

const zoneShape = record<PulseZone>({
  target: record<PulseTarget>({ min: 'number', max: 'number' }),
  measuredSeconds: 'number',
  inZoneSeconds: 'number',
})

/** Unlike a Date or Map, which IndexedDB can hold as well. */
const plainObject = (value: unknown): value is Loose =>
  Object.prototype.toString.call(value) === '[object Object]'

/** Nothing is left here that a rescued copy could lose. */
function blank(value: unknown) {
  if (typeof value === 'string') return !value.trim()
  if (Array.isArray(value) || plainObject(value)) return !Object.keys(value).length
  return value === undefined || value === null
}

/** Whether every part has a place in the known format, however wrong its values may be. */
function explained(value: unknown, shape: Shape): boolean {
  if (blank(value)) return true
  // Damage can turn a number into its text, but not into "auto" or "75%".
  if (shape === 'number')
    return typeof value === 'number' || (typeof value === 'string' && !Number.isNaN(Number(value)))
  if ('words' in shape) return typeof value === 'string' && Object.hasOwn(shape.words, value)
  if ('list' in shape)
    return (
      Array.isArray(value) &&
      // A structured clone keeps additional named fields of an array.
      Object.keys(value).every((key) => /^\d+$/.test(key)) &&
      value.every((item) => explained(item, shape.list))
    )
  if (!plainObject(value)) return false
  const known = shape.fields(value)
  return Object.entries(value).every(
    ([key, field]) => field === undefined || (Object.hasOwn(known, key) && explained(field, known[key])),
  )
}

const workoutVersions: Record<StoredWorkout['version'], true> = { 2: true, 3: true }

/**
 * Whether a workout may come from a newer version: its version is higher or unreadable, or any part of
 * it is unknown, even next to damage. Then keep it as it is, never remove, replace or leave it out.
 * `restoreWorkout` cannot tell. It reports `version` also for older and missing versions, a new
 * kind of goal as `sections`, and accepts additional fields without a word.
 */
export function isNewerWorkout(workout: unknown) {
  // A single value instead of a workout holds nothing to protect.
  if (blank(workout) || typeof workout !== 'object') return false
  const version = Number((workout as { version?: unknown }).version)
  return !explained(workout, workoutShape) || (version > 2 && !Object.hasOwn(workoutVersions, version))
}

/** `decodeWorkout` drops what it cannot use, such as remains of a main part that is already running. */
function sameFields(value: unknown, known: unknown): boolean {
  if (!value || typeof value !== 'object') return true
  return Object.entries(value).every(
    ([key, field]) =>
      field === undefined ||
      (Object.hasOwn(known as object, key) && sameFields(field, (known as Loose)[key])),
  )
}

/** Usable as a whole and not ahead of the ride. The restored state is always switched off. */
export function validateWorkout({ workout, workoutRejected, state }: Entry) {
  if (workout === undefined) return
  const decoded = decodeWorkout(workout)
  check(
    !workoutRejected &&
      decoded.ok &&
      sameFields(workout, decoded.workout) &&
      restoreWorkout(workout, state.frame.seconds).ok,
    t(
      'Der Trainingsplan einer Fahrt ist beschädigt oder passt nicht zur Fahrzeit.',
      'A ride’s training plan is damaged or does not match its ride time.',
    ),
  )
}

/** Next to a workout this does not compare the zone with the beginning of the workout. */
export function validatePulseZone(entry: Entry & PulseSession) {
  check(
    entry.pulseZone === undefined || storedPulseZone(entry),
    t(
      'Die Pulszone oder ihre Zeitangaben sind ungültig.',
      'The heart rate zone or its times are invalid.',
    ),
  )
}

export function addDuration(total: number, seconds: number) {
  check(
    Number.isFinite(seconds) && seconds > 0 && seconds <= 86400,
    t(
      'Ungültige Fahrtdauer. Höchstens 24 Stunden pro Fahrt sind möglich.',
      'Invalid ride duration. A ride can last 24 hours at most.',
    ),
  )
  check(
    total + seconds <= 500 * 3600,
    t('Das Archiv umfasst mehr als 500 Stunden.', 'The archive covers more than 500 hours.'),
  )
  return total + seconds
}

export class ArchiveValidator {
  private seconds = 0
  private pauses = 0
  private ids = new Set<string>()

  entry(value: unknown): Entry {
    const e = value as Entry & PulseSession
    fields(e, [
      'id',
      'startedAt',
      'startLight',
      'updatedAt',
      'route',
      'source',
      'startM',
      'pauses',
      'bottleMovesMs',
      'calibrated',
      'targetMinutes',
      'targetKm',
      'pulseZone',
      'pulseZoneRejected',
      'workout',
      'workoutRejected',
      'forecastW',
      'status',
      'revision',
      'state',
    ])
    check(
      e.status === 'saved',
      t(
        'Im Archiv dürfen nur abgeschlossene Fahrten stehen.',
        'The archive may only contain finished rides.',
      ),
    )
    check(typeof e.id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9.:_-]{0,127}$/.test(e.id))
    check(
      !this.ids.has(e.id),
      t('Das Archiv enthält eine Fahrt-ID mehrfach.', 'The archive contains a ride ID more than once.'),
    )
    this.ids.add(e.id)
    check(
      e.startLight === undefined ||
        e.startLight === 'day' ||
        e.startLight === 'sunset' ||
        e.startLight === 'dusk',
    )
    check(e.source === 'trainer' || e.source === 'demo')
    check(e.forecastW === undefined || between(e.forecastW, 1, FIRST_TARGET_LIMIT_W))
    check(typeof e.route === 'string' && Object.hasOwn(circuits, e.route))
    check(Number.isFinite(e.startM) && e.startM >= 0 && e.startM < circuits[e.route].length)
    check(typeof e.calibrated === 'boolean' && Number.isSafeInteger(e.revision) && e.revision > 0)
    check(between(e.targetMinutes, 0, 720) && (e.targetKm === undefined || between(e.targetKm, 0, 500)))
    for (const ms of [e.startedAt, e.updatedAt])
      check(Number.isInteger(ms) && between(ms, 0, Date.UTC(9998, 0, 1)))

    const { state } = e
    fields(state, ['version', 'config', 'frame', 'partial', 'samples'])
    check(state.version === 1 && Array.isArray(state.samples) && state.samples.length === 0)
    const { config, frame, partial } = state
    fields(config, ['weightKg', 'bikeKg', 'ftp'])
    check(
      between(config.weightKg, 25, 300) && between(config.bikeKg, 3, 50) && between(config.ftp, 30, 650),
    )
    fields(frame, frameKeys)
    const seconds = frame.seconds
    this.seconds = addDuration(this.seconds, seconds)
    if (e.bottleMovesMs !== undefined) check(validBottleMoves(e.bottleMovesMs, seconds))
    if (partial !== null) {
      fields(partial, ['seconds', 'mean'])
      check(between(partial.seconds, 0, 1))
      fields(partial.mean, channels)
      validateReading(partial.mean, e.source)
    }
    // As with a workout, only damage within the known format may lead to a rescue offer.
    check(typeof e.pulseZone !== 'object' || explained(e.pulseZone, zoneShape), unknownFields)

    // Like other unknown fields this is no damage and must not lead to a rescue offer.
    check(
      !isNewerWorkout(e.workout),
      t(
        'Der Trainingsplan einer Fahrt hat ein unbekanntes Format, vermutlich aus einer neueren Version von Strom. Bitte aktualisiere Strom.',
        'A ride’s training plan has an unknown format, probably from a newer version of Strom. Please update Strom.',
      ),
    )

    // Only the local journal holds these marks. A copy leaves them out together with what they reject.
    check(e.workoutRejected === undefined || (e.workoutRejected === true && e.workout !== undefined))
    check(
      e.pulseZoneRejected === undefined || (e.pulseZoneRejected === true && e.pulseZone !== undefined),
    )

    check(Array.isArray(e.pauses))
    this.pauses += e.pauses.length
    check(
      e.pauses.length <= maxRidePauses && this.pauses <= 100_000,
      t('Das Archiv enthält zu viele Pausen.', 'The archive contains too many pauses.'),
    )
    let previous = 0
    let paused = 0
    for (const pause of e.pauses) {
      fields(pause, ['at', 'duration'])
      check(
        between(pause.at, previous, seconds) &&
          between(pause.duration, 0, 365 * 86400) &&
          paused + pause.duration <= 365 * 86400,
        t('Ungültige Pausenzeiten im Archiv.', 'Invalid pause times in the archive.'),
      )
      paused += pause.duration
      previous = pause.at
    }
    return e
  }
}

export function validateSeries(activity: Activity) {
  const {
    entry: { source, state },
    samples,
  } = activity
  check(
    samples.length === completeSeconds(state),
    t('Die Messreihe ist unvollständig.', 'The recorded data is incomplete.'),
  )
  let previous: RideFrame | undefined
  function frame(f: RideFrame, duration: number) {
    check(f && typeof f === 'object')
    validateReading(f, source)
    check(between(f.maxPowerW, 0, source === 'demo' ? 1000 : 4500))
    check(between(f.speedMps, 0, 100) && between(f.gradePercent, -100, 100))
    const highestZone = powerZone(f.maxPowerW, state.config.ftp)
    check(
      Array.isArray(f.zoneSeconds) && f.zoneSeconds.every((t, i) => i <= highestZone || t === 0),
      t(
        'Die Leistungszonen passen nicht zur Spitzenleistung.',
        'The power zones do not match the peak power.',
      ),
    )
    check(Math.abs((f.workKj * 1000) / f.seconds - f.avgPowerW) < 1e-4)
    const distance = f.distanceM - (previous?.distanceM ?? 0)
    check(distance <= duration * 100 + 1e-6 && f.ascentM - (previous?.ascentM ?? 0) <= distance + 1e-6)
    previous = f
  }
  for (const sample of samples) frame(sample, 1)
  if (state.partial === null) {
    // At a full second the last instantaneous reading may differ from its mean.
    const last = samples.at(-1)
    check(last && totals.every((key) => last[key] === state.frame[key]))
  }
  frame(state.frame, state.partial?.seconds ?? 0)
  try {
    // Same chronology, cumulative zone times, work, mean/peak and partial checks as recovery.
    restoreEngine(activity)
  } catch {
    throw new ArchiveError(
      t(
        'Messreihe und Kennzahlen der Fahrt stimmen nicht überein.',
        'The ride’s recorded data and totals do not match.',
      ),
    )
  }
}

// Wire rows contain only numbers and three nullable channels. Keep a dense copy
// for confirmation so the transaction never has to wait on a file or a stream.
export function encodeBlock(samples: readonly RideFrame[]) {
  const values: (number | null)[] = []
  for (const sample of samples) {
    for (const key of columns) values.push(sample[key] ?? null)
    values.push(...sample.zoneSeconds)
  }
  return values
}

export function parseBlock(data: unknown, seconds: number, revision: 1 | 2) {
  const legacy = revision === 1
  const stride = legacy ? width - 1 : width
  check(
    Array.isArray(data) && data.length === seconds * stride,
    t('Ungültige Länge der Messreihe.', 'Invalid length of the recorded data.'),
  )
  const result = new Float64Array(seconds * width)
  let src = 0
  for (let i = 0; i < result.length; i++) {
    const key = columns[i % width]
    // Old blocks have no speed column. Insert it before the eight zone totals.
    const value = legacy && key === 'trainerSpeedKmh' ? null : data[src++]
    if (value === null && (key === 'cadenceRpm' || key === 'heartRateBpm' || key === 'trainerSpeedKmh'))
      result[i] = NaN
    else {
      check(
        Number.isFinite(value),
        t('Ungültiger Zahlenwert in der Messreihe.', 'Invalid number in the recorded data.'),
      )
      result[i] = value
    }
  }
  return result
}

export function decodeBlock(values: Float64Array) {
  const samples: RideFrame[] = []
  let i = 0
  while (i < values.length) {
    const frame = {} as RideFrame
    for (const key of columns) {
      const n = values[i++]
      if (!Number.isNaN(n)) frame[key] = n
    }
    frame.zoneSeconds = Array.from(values.subarray(i, i + 8))
    i += 8
    samples.push(frame)
  }
  return samples
}
