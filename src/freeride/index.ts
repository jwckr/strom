/** Rechenmodell für eine Fahrt. Keine Verbindung, keine Uhr und keine Schreibzugriffe. */
export const START_GEAR = 7
export const MIN_GEAR = 1
export const MAX_GEAR = 13
const flatPercent = 1.5
const gearStepHundredths = 15
const maxGradePercent = 3
const linearUntil = 4 // Ab hier berührt der äußerste Gang die Grenze.
const terrainLimit = 13 // Schließt die steilste Abfahrt am Haxterberg ein.
const steepHundredths = 4
const stepMs = 1000
const maxChangePercent = 1
const maxAgeMs = 4500 // wie Telemetry.powerW
const lowCadenceRpm = 45

function validGear(gear: number) {
  return Number.isInteger(gear) && gear >= MIN_GEAR && gear <= MAX_GEAR
}

export function shift(gear: number, direction: -1 | 1): number {
  if (!validGear(gear) || (direction !== -1 && direction !== 1)) throw new RangeError('Invalid shift')
  return Math.min(MAX_GEAR, Math.max(MIN_GEAR, gear + direction))
}

/** Lineare Referenz, unbegrenzt, auch negativ. Ausschließlich für das Lastmodell, nie für RideEngine. */
export function virtualGradePercent(gradePercent: number, gear: number): number | null {
  if (!Number.isFinite(gradePercent) || !validGear(gear)) return null
  return flatPercent + (gear - START_GEAR + gradePercent) * (gearStepHundredths / 100)
}

// Erst das Gelände auf Hundertstel runden. Sonst kann dieselbe Steigung bei halben
// Hundertsteln je nach Gang einen Schritt von 0,14 oder 0,16 statt 0,15 ergeben.
function grades(gradePercent: number, gear: number) {
  const virtual = virtualGradePercent(gradePercent, gear)
  const steep = Math.max(0, Math.min(terrainLimit, Math.abs(gradePercent)) - linearUntil)
  const linear = Math.max(-linearUntil, Math.min(linearUntil, gradePercent))
  const centre = Math.round(
    flatPercent * 100 + linear * gearStepHundredths + Math.sign(gradePercent) * steep * steepHundredths,
  )
  // Nur auf der knappen Seite die sechs Schritte gleichmäßig verkleinern.
  // Auf der anderen bleibt der Schaltweg auch am Berg voll erhalten.
  const lighter = Math.min(gearStepHundredths, centre / (START_GEAR - MIN_GEAR))
  const harder = Math.min(gearStepHundredths, (maxGradePercent * 100 - centre) / (MAX_GEAR - START_GEAR))
  const bounded = (g: number) =>
    centre + Math.round((g - START_GEAR) * (g < START_GEAR ? lighter : harder))
  const current = bounded(gear)
  return {
    virtualGradePercent: virtual,
    boundedGradePercent: virtual === null ? null : current / 100,
    lighterStepPercent:
      virtual === null || gear === MIN_GEAR ? null : (current - bounded(gear - 1)) / 100,
    harderStepPercent:
      virtual === null || gear === MAX_GEAR ? null : (bounded(gear + 1) - current) / 100,
  }
}

export type FreeRideInput = {
  gear: number
  gradePercent: number
  enabled: boolean
  mode: 'free' | 'target'
  running: boolean
  nowMs: number
  /** Zeit des letzten echten Leistungspakets, in derselben monotonen Uhr wie nowMs. */
  powerAtMs?: number
  powerW?: number
  cadenceRpm?: number
  /** Nur im Prüfstand. null bis zur ersten Antwort, sonst der zuletzt bestätigte Modellwert. */
  confirmation?: { at: number; grade: number } | null
  /** Die Attrappe prüft die Antwortfrist und meldet auch Abbruch oder Entzug als failed. */
  feedback: 'ready' | 'pending' | 'failed'
}

export type FreeRideState = Readonly<{
  gear: number
  virtualGradePercent: number | null
  boundedGradePercent: number | null
  /** Statische Schrittbeträge. null = kein Gang oder ungültig, 0 = keine Änderung im Modell. */
  lighterStepPercent: number | null
  harderStepPercent: number | null
  /** Gehaltener Modellwert. null bedeutet keine Anforderung, auch keine Nullvorgabe. */
  requestedGradePercent: number | null
  status: 'off' | 'blocked' | 'coasting' | 'active'
  nowMs: number
  powerAtMs?: number
  stepAtMs: number
}>

function inRange(value: number | undefined, max: number) {
  return value !== undefined && Number.isFinite(value) && value >= 0 && value <= max
}

export function stepFreeRide(previous: FreeRideState | undefined, input: FreeRideInput): FreeRideState {
  const { gear, gradePercent, nowMs, powerAtMs, powerW, cadenceRpm, feedback } = input
  const base = { gear, ...grades(gradePercent, gear), nowMs, powerAtMs }
  const target = base.boundedGradePercent
  const idle = (status: 'off' | 'blocked' | 'coasting'): FreeRideState => ({
    ...base,
    status,
    requestedGradePercent: null,
    stepAtMs: nowMs,
  })
  if (input.enabled !== true) return idle('off')
  const last = previous?.status === 'off' ? undefined : previous
  const lastPowerAtMs = last?.powerAtMs ?? -Infinity
  if (
    last?.status === 'blocked' ||
    input.running !== true ||
    input.mode !== 'free' ||
    (feedback !== 'ready' && feedback !== 'pending') ||
    target === null ||
    !Number.isFinite(nowMs) ||
    powerAtMs === undefined ||
    !inRange(powerAtMs, nowMs) ||
    !inRange(powerW, 4500) ||
    (cadenceRpm !== undefined && !inRange(cadenceRpm, 300))
  )
    return idle('blocked')

  // Auch das erste frische Paket nach einer Lücke darf die Unterbrechung nicht verdecken.
  if (
    nowMs - powerAtMs >= maxAgeMs ||
    (last && (nowMs < last.nowMs || powerAtMs < lastPowerAtMs || nowMs - lastPowerAtMs >= maxAgeMs))
  )
    return idle('blocked')

  if (powerW === 0 || cadenceRpm === 0) return idle('coasting')
  // Bei bestätigter Last darf schon das erste neuere positive Paket die Null
  // auslösen. Sonst würde der Messverzug ein zweites Mal auf die Last wirken.
  // Ohne Last bleibt die Grenze die letzte Beobachtung des Ausrollens.
  const ack = input.confirmation
  const canUnload = (ack?.grade ?? 0) > 0 && powerAtMs > lastPowerAtMs
  if (last?.status === 'coasting' && powerAtMs <= last.stepAtMs && !canUnload) {
    return { ...idle('coasting'), stepAtMs: last.stepAtMs }
  }

  // Immer von null anfahren. Zwischen zwei Antworten gibt es keine Warteschlange.
  const current = last?.requestedGradePercent ?? 0
  const active = { ...base, status: 'active' as const, requestedGradePercent: current }
  if (last?.status !== 'active') return { ...active, stepAtMs: nowMs }
  if (feedback === 'pending' || nowMs - last.stepAtMs < stepMs || powerAtMs <= lastPowerAtMs) {
    return { ...active, stepAtMs: last.stepAtMs }
  }

  // Beim Entlasten nicht auf einen Messwert nach der Antwort warten. Aufwärts
  // erst nach bestätigtem Ausgangswert, ab Null einen Rampentakt abwarten.
  if (
    target > current &&
    ack !== undefined &&
    (!ack ||
      ack.grade !== current ||
      !(powerAtMs > ack.at) ||
      (current === 0 && nowMs - ack.at < stepMs))
  )
    return { ...active, stepAtMs: last.stepAtMs }

  const rise = cadenceRpm !== undefined && cadenceRpm < lowCadenceRpm ? 0 : maxChangePercent
  const change = Math.max(-maxChangePercent, Math.min(rise, target - current))
  return {
    ...active,
    // Ein erreichter Wunsch verbraucht keinen Takt. Eine Kadenzsperre gilt weiter für den ganzen Takt.
    stepAtMs: target === current ? last.stepAtMs : nowMs,
    requestedGradePercent: Math.round((current + change) * 100) / 100,
  }
}
