/// <reference types="web-bluetooth" />

import { t } from '../i18n'
import {
  createCscCadenceParser,
  createCyclingPowerParser,
  parseHeartRateMeasurement,
  parseIndoorBikeData,
  type SensorReading,
} from './measurements'

import { logLink, type LinkLog } from './controlLog'
import { featureReader, type TrainerFeatures } from './features'
import { createPowerControl, type PowerControl } from './power'
export { controlLog } from './controlLog'
export type { TrainerFeatures } from './features'
export {
  FIRST_TARGET_LIMIT_W,
  interruptedStroke,
  pedalWindowMs,
  fitTargetPower,
  PowerControlError,
} from './power'
export type {
  ActivationOptions,
  EndReason,
  Handback,
  PowerControl,
  PowerControlErrorCode,
  PowerRange,
  PowerSession,
  PowerSessionStatus,
  WorkoutPermission,
  PowerSupport,
  ReadOnlyReason,
  TargetOutcome,
} from './power'
export type { SensorReading } from './measurements'

export interface SensorConnection {
  name: string
  protocol: string
  readFeatures?: () => Promise<TrainerFeatures | undefined>
  /** Returns active power control first. Up to five seconds including a late Reset reply. */
  disconnect(): Promise<void>
  /** FTMS over Web Bluetooth only. Its presence does not mean that the trainer supports it.
   * Closes this connection if the trainer does not confirm the end of control. */
  powerControl?: PowerControl
  setGrade?: (gradePercent: number) => Promise<void>
  releaseControl?: () => Promise<void>
  /** Web Bluetooth only. Call from an explicit click after a loss. Never opens the chooser. */
  reconnect?: (onData: OnData, onDisconnect: () => void) => Promise<SensorConnection>
}

export type Discovery = 'cycling' | 'all'
type DeviceKind = keyof typeof profiles
type OnData = (reading: SensorReading) => void
type Parser = (data: DataView) => SensorReading | undefined
type Subscribe = (
  serviceId: number,
  characteristicId: number,
  parse: Parser,
  report: OnData,
) => Promise<void>

const FTMS = 0x1826
const CPS = 0x1818
const HRS = 0x180d
const CSC = 0x1816
const profiles = {
  Trainer: { services: [FTMS, CPS], check: t('FTMS oder Cycling Power', 'FTMS or Cycling Power') },
  Pulssensor: { services: [HRS], check: 'Heart Rate Service' },
  Trittfrequenzsensor: { services: [CSC], check: t('den Kadenzmodus (CSC)', 'cadence mode (CSC)') },
}
/** The kinds are keys. In German they double as their names. */
const kindText = (kind: keyof typeof profiles) =>
  kind === 'Trainer' ? 'trainer' : kind === 'Pulssensor' ? 'heart rate sensor' : 'cadence sensor'
const SETUP_TIMEOUT_MS = 15_000
const FALLBACK_DELAY_MS = 4_000
const AUXILIARY_WAIT_MS = 5_000
const inUse = new WeakSet<BluetoothDevice>()
/** An optional access that gave way to power control. It can be tried again afterwards. */
class Postponed extends Error {}

/** Call directly from the user gesture so Chrome can open the device picker. */
export function connectTrainer(
  onData: OnData,
  onDisconnect: () => void,
  discovery: Discovery = 'cycling',
): Promise<SensorConnection> {
  return connect('Trainer', onData, onDisconnect, discovery)
}

export function connectHeartRate(
  onData: OnData,
  onDisconnect: () => void,
  discovery: Discovery = 'cycling',
): Promise<SensorConnection> {
  return connect('Pulssensor', onData, onDisconnect, discovery)
}

/** Subscribe to crank cadence on a separate, explicitly chosen CSC sensor. */
export function connectCadence(
  onData: OnData,
  onDisconnect: () => void,
  discovery: Discovery = 'cycling',
): Promise<SensorConnection> {
  return connect('Trittfrequenzsensor', onData, onDisconnect, discovery)
}

async function selectDevice(kind: DeviceKind, discovery: Discovery) {
  if (globalThis.isSecureContext === false) {
    throw new Error(t('Bluetooth benötigt localhost oder HTTPS.', 'Bluetooth needs localhost or HTTPS.'))
  }
  if (!globalThis.navigator?.bluetooth?.requestDevice) {
    throw new Error(
      t(
        'Web Bluetooth ist nicht verfügbar. Öffne die App in Chrome.',
        'Web Bluetooth is not available. Open the app in Chrome.',
      ),
    )
  }
  const { services } = profiles[kind]
  try {
    if (discovery === 'all') {
      // The chooser is private to Chrome. Only the device chosen by the user reaches the page.
      return await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: services,
      })
    }
    return await navigator.bluetooth.requestDevice(
      kind === 'Trainer'
        ? {
            filters: [{ services: [FTMS] }, { services: [CPS] }, { namePrefix: 'VANRYSEL' }],
            optionalServices: services,
          }
        : {
            filters: [{ services }],
          },
    )
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'NotFoundError' || cause.name === 'AbortError')) {
      throw new Error(t('Kein Bluetooth-Gerät ausgewählt.', 'No Bluetooth device selected.'), { cause })
    }
    throw new Error(
      t(
        'Bluetooth-Zugriff fehlgeschlagen. Prüfe Bluetooth und die Berechtigung für Chrome in macOS.',
        'Bluetooth access failed. Check Bluetooth and Chrome’s permission in macOS.',
      ),
      { cause },
    )
  }
}

async function connect(
  kind: DeviceKind,
  onData: OnData,
  onDisconnect: () => void,
  discovery: Discovery = 'cycling',
): Promise<SensorConnection> {
  return openDevice(kind, await selectDevice(kind, discovery), onData, onDisconnect)
}

/** One GATT session on a device the user has already chosen, for the first link and for reconnects. */
async function openDevice(
  kind: DeviceKind,
  device: BluetoothDevice,
  onData: OnData,
  onDisconnect: () => void,
): Promise<SensorConnection> {
  const server = device.gatt
  if (!server)
    throw new Error(
      t(
        'Dieses Gerät bietet keine Bluetooth-LE-Verbindung an.',
        'This device does not offer a Bluetooth LE connection.',
      ),
    )
  if (inUse.has(device) || server.connected)
    throw new Error(t('Dieses Gerät ist bereits verbunden.', 'This device is already connected.'))
  inUse.add(device)

  const session = new AbortController()
  const { signal } = session
  let ready = false
  let leaving = false
  let log: LinkLog | undefined
  const interruptedError = new Error(
    t(
      `Verbindung zum ${kind} beim Aufbau unterbrochen. Versuche es erneut.`,
      `Connection to the ${kindText(kind)} dropped while setting up. Try again.`,
    ),
  )
  const timeoutError = new Error(
    t(
      `${kind} antwortet nicht. Prüfe, ob das Gerät wach und in der Nähe ist.`,
      `The ${kindText(kind)} does not respond. Check that the device is awake and nearby.`,
    ),
  )

  function close() {
    if (signal.aborted) return
    session.abort() // Remove device and characteristic listeners, including any fallback.
    inUse.delete(device)
    log?.closed()
    if (ready) onDisconnect()
  }

  const disconnect = () => {
    if (signal.aborted) return
    log?.cut()
    try {
      // Ends all GATT subscriptions. Older Chrome versions ignore it during a pending connect.
      server.disconnect()
    } finally {
      close()
    }
  }

  let power: ReturnType<typeof createPowerControl> | undefined
  // Before `ready`, nothing else uses GATT. Afterwards every step takes its own turn, so a step
  // that settles late cannot run into a command. Power control always goes first.
  const step = <T>(work: () => Promise<T>) => {
    signal.throwIfAborted()
    if (!ready) return work()
    return auxiliary(async () => {
      signal.throwIfAborted()
      if (power?.busy()) throw new Postponed()
      return work()
    })
  }

  const subscribe: Subscribe = async (serviceId, characteristicId, parse, report) => {
    const service = await step(() => server.getPrimaryService(serviceId))
    const characteristic = await step(() => service.getCharacteristic(characteristicId))
    await step(() => characteristic.startNotifications())
    signal.throwIfAborted()
    characteristic.addEventListener(
      'characteristicvaluechanged',
      () => {
        if (!ready || leaving || !server.connected || !characteristic.value) return
        const reading = parse(characteristic.value)
        if (reading) report(reading)
      },
      { signal },
    )
  }

  // Browsers can reject a second concurrent GATT operation on a device.
  // Serialize the optional jobs and power control after the FTMS stream is ready.
  // A job that never settles gives up its turn after a while, or on disconnect.
  let pending: Promise<void> | undefined
  function auxiliary<T>(work: () => Promise<T>) {
    const task = pending ? pending.then(work) : work()
    const turn = new Promise<void>((resolve) => {
      const release = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', release)
        if (pending === turn) pending = undefined
        resolve()
      }
      const timer = setTimeout(release, AUXILIARY_WAIT_MS)
      signal.addEventListener('abort', release, { once: true })
      void task.then(release, release)
    })
    pending = turn
    return task
  }

  const start = async () => {
    await server.connect()
    // The attempt was given up, but the link came up anyway. Left open, it would
    // block every retry. A newer session on the same device keeps its connection.
    if (signal.aborted && !inUse.has(device)) server.disconnect()
    signal.throwIfAborted()
    if (kind === 'Pulssensor') {
      await subscribe(HRS, 0x2a37, parseHeartRateMeasurement, onData)
      return 'HRS'
    }
    if (kind === 'Trittfrequenzsensor') {
      await subscribe(CSC, 0x2a5b, createCscCadenceParser(), onData)
      return 'CSC'
    }

    return startTrainer(subscribe, signal, onData, device.name)
  }

  let timeout: ReturnType<typeof setTimeout> | undefined
  const interrupted = new Promise<never>((_, reject) => {
    device.addEventListener(
      'gattserverdisconnected',
      () => {
        close()
        reject(interruptedError)
      },
      { signal },
    )
    timeout = setTimeout(() => reject(timeoutError), SETUP_TIMEOUT_MS)
  })

  try {
    const protocol = await Promise.race([start(), interrupted])
    if (signal.aborted || !server.connected) throw interruptedError
    ready = true
    const read = protocol === 'FTMS' ? featureReader(server, signal) : undefined
    const readFeatures = read && (() => auxiliary(read))
    if (readFeatures) {
      log = logLink(server)
      power = createPowerControl({ server, signal, gatt: auxiliary, readFeatures, disconnect, log })
    }
    return {
      name: device.name?.trim() || kind,
      protocol,
      readFeatures,
      powerControl: power?.control,
      disconnect: async () => {
        const handback = power?.close()
        if (handback) {
          leaving = true
          await handback
        }
        disconnect()
      },
      // The closure is the only reference to the device and is gone with the tab.
      reconnect: (data, lost) => openDevice(kind, device, data, lost),
    }
  } catch (cause) {
    disconnect()
    if (cause === timeoutError || cause === interruptedError) throw cause
    if (cause instanceof Error && (cause.name === 'SecurityError' || cause.name === 'NotAllowedError')) {
      throw new Error(
        t(
          `Chrome erlaubt den Zugriff auf den ${kind} nicht mehr. Wähle das Gerät neu aus.`,
          `Chrome no longer allows access to the ${kindText(kind)}. Select the device again.`,
        ),
        {
          cause,
        },
      )
    }
    throw new Error(
      t(
        `${kind} konnte nicht verbunden werden. Prüfe ${profiles[kind].check} und trenne andere Trainings-Apps.`,
        `The ${kindText(kind)} could not be connected. Check ${profiles[kind].check} and disconnect other training apps.`,
      ),
      { cause },
    )
  } finally {
    clearTimeout(timeout)
  }
}

async function startTrainer(subscribe: Subscribe, signal: AbortSignal, onData: OnData, name?: string) {
  const subscribePower = (report: OnData) => subscribe(CPS, 0x2a63, createCyclingPowerParser(), report)
  let powerAt = -Infinity
  let cadenceAt = -Infinity
  try {
    await subscribe(
      FTMS,
      0x2ad2,
      (packet) => parseIndoorBikeData(packet, name),
      (reading) => {
        const now = performance.now()
        if (reading.powerW !== undefined) powerAt = now
        if (reading.cadenceRpm !== undefined) cadenceAt = now
        onData(reading)
      },
    )
  } catch (ftmsError) {
    signal.throwIfAborted()
    try {
      await subscribePower(onData)
      return 'CPS'
    } catch (cpsError) {
      throw new AggregateError(
        [ftmsError, cpsError],
        t('FTMS und CPS nicht verfügbar.', 'FTMS and CPS not available.'),
      )
    }
  }

  // Some trainers notify successfully but omit power or cadence over FTMS.
  // Try CPS once if needed, forwarding only the missing fields, never a cache.
  // Power control postpones the attempt until it has ended.
  signal.throwIfAborted()
  let trying = false
  const timer = setInterval(() => {
    if (trying || performance.now() - Math.min(powerAt, cadenceAt) < FALLBACK_DELAY_MS) return
    trying = true
    const done = () => clearInterval(timer)
    void subscribePower((reading) => {
      const now = performance.now()
      if (now - powerAt < FALLBACK_DELAY_MS) delete reading.powerW
      if (now - cadenceAt < FALLBACK_DELAY_MS) delete reading.cadenceRpm
      if (reading.powerW !== undefined || reading.cadenceRpm !== undefined) onData(reading)
    }).then(done, (cause) => {
      // CPS is optional. Keep the existing FTMS subscription.
      if (cause instanceof Postponed) trying = false
      else done()
    })
  }, FALLBACK_DELAY_MS)
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
  return 'FTMS'
}
