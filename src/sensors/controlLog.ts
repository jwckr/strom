import { t } from '../i18n'

/**
 * A log of the control traffic with the trainer, for finding out why it holds a load.
 * Off until the rider starts it. Lives in the memory of this page only, and nobody else reads it.
 *
 * It listens at the places where power control writes and hears anyway: no radio access, timer or
 * promise of its own. Nothing here may throw into power control, see `add`.
 * Names, error texts, raw bytes, readings and the time of day never get in.
 */

/** Three to four entries per change of the target. When full, the oldest go: the end matters most. */
export const LOG_CAPACITY = 8_192

type Kind = 'sent' | 'answer' | 'silent' | 'broken' | 'status' | 'open' | 'cut' | 'closed'
type Entry = {
  ms: number
  trainer: number
  link: number
  kind: Kind
  op: number
  /** Watts of a target, the result of an answer, or the parameter of a stop. */
  value?: number
  /** Only for answers: no command was waiting for it. */
  late?: boolean
}

export type LinkLog = {
  /** Call right before the write. */
  sent(command: readonly number[]): void
  answer(op: number, code: number, awaited: boolean): void
  /** The command was written, but the write failed or no answer came. */
  unanswered(op: number, writeFailed: boolean): void
  status(data: DataView): void
  /** The app itself is about to end the link. */
  cut(): void
  closed(): void
}

let recording = false
let startedAt = 0
let entries: Entry[] = []
let count = 0
let missed = 0
// Counted anew in every log. Weak, so the log keeps no trainer alive.
let trainers = new WeakMap<object, number>()
let links = new WeakMap<object, number>()
let trainerCount = 0
let linkCount = 0

function add(
  trainer: object,
  link: object,
  describe: () => Pick<Entry, 'kind' | 'op' | 'value' | 'late'>,
) {
  if (!recording) return
  try {
    const ms = performance.now() - startedAt
    const what = describe()
    if (!trainers.has(trainer)) trainers.set(trainer, ++trainerCount)
    if (!links.has(link)) links.set(link, ++linkCount)
    entries[count % LOG_CAPACITY] = {
      ms,
      trainer: trainers.get(trainer)!,
      link: links.get(link)!,
      ...what,
    }
    count++
  } catch {
    missed++ // The file says so. Control goes on as if there were no log.
  }
}

/** One per link. `trainer` only tells trainers apart and is not kept. */
export function logLink(trainer: object): LinkLog {
  const link = {}
  const note = (describe: Parameters<typeof add>[2]) => add(trainer, link, describe)
  note(() => ({ kind: 'open', op: 0 }))
  return {
    sent: (command) =>
      note(() => {
        const [op, low, high] = command
        if (op === 0x05) return { kind: 'sent', op, value: ((low | (high << 8)) << 16) >> 16 }
        // Whether the simulation asks for any load, without its values.
        if (op === 0x11) return { kind: 'sent', op, value: command.slice(1).some(Boolean) ? 1 : 0 }
        return { kind: 'sent', op, value: op === 0x08 ? low : undefined }
      }),
    answer: (op, code, awaited) => note(() => ({ kind: 'answer', op, value: code, late: !awaited })),
    unanswered: (op, writeFailed) => note(() => ({ kind: writeFailed ? 'broken' : 'silent', op })),
    status: (data) =>
      note(() => {
        const op = data.getUint8(0)
        let value: number | undefined
        if (op === 0x08 && data.byteLength >= 3) value = data.getInt16(1, true)
        if (op === 0x02 && data.byteLength >= 2) value = data.getUint8(1)
        if (op === 0x12 && data.byteLength >= 2) {
          value = 0
          for (let i = 1; i < data.byteLength; i++) if (data.getUint8(i)) value = 1
        }
        return { kind: 'status', op, value }
      }),
    cut: () => note(() => ({ kind: 'cut', op: 0 })),
    closed: () => note(() => ({ kind: 'closed', op: 0 })),
  }
}

const hex = (value: number) => '0x' + value.toString(16).padStart(2, '0')
const load = (value?: number) =>
  value === undefined ? '' : value ? t(' mit Werten', ' with values') : t(' ohne Last', ' without load')

function commandText(op: number, value?: number) {
  const watts = value === undefined ? '' : ' ' + value + ' W'
  const stop = value === 0x02 ? 'Pause' : t('Stopp', 'Stop')
  const names: Record<number, string> = {
    0x00: t('Steuerung anfordern', 'Request control'),
    0x01: 'Reset',
    0x05: t('Zielleistung', 'Target power') + watts,
    0x07: 'Start',
    0x08: stop,
    0x11: 'Simulation' + load(value),
  }
  return (names[op] ?? t('Befehl', 'Command')) + ' (' + hex(op) + ')'
}

function statusText(op: number, value?: number) {
  const names: Record<number, string> = {
    0x01: 'Reset',
    0x02:
      value === 0x02
        ? t('Pause', 'Paused')
        : value === 0x01
          ? t('Stopp', 'Stopped')
          : t('Stopp oder Pause', 'Stopped or paused'),
    0x03: t('Sicherheitsstopp', 'Safety stop'),
    0x04: t('Gestartet', 'Started'),
    0x05: t('Anderes Ziel: Tempo', 'Other target: speed'),
    0x06: t('Anderes Ziel: Neigung', 'Other target: incline'),
    0x07: t('Anderes Ziel: Widerstand', 'Other target: resistance'),
    0x08:
      t('Zielleistung', 'Target power') +
      (value === undefined ? t(' ohne Wattwert', ' without watts') : ' ' + value + ' W'),
    0x12: 'Simulation' + load(value),
    0x14: t('Kalibrierung', 'Spin-down'),
    0x15: t('Anderes Ziel: Trittfrequenz', 'Other target: cadence'),
    0xff: t('Steuerung entzogen', 'Control permission lost'),
  }
  return (names[op] ?? t('Andere Meldung', 'Other message')) + ' (' + hex(op) + ')'
}

const results: Record<number, string> = {
  0x01: 'OK',
  0x02: t('abgelehnt, nicht unterstützt', 'refused, not supported'),
  0x03: t('abgelehnt, ungültiger Wert', 'refused, invalid parameter'),
  0x04: t('abgelehnt, fehlgeschlagen', 'refused, operation failed'),
  0x05: t('abgelehnt, keine Freigabe', 'refused, control not permitted'),
}

function describe({ kind, op, value, late }: Entry) {
  switch (kind) {
    case 'sent':
      return 'Strom    ' + commandText(op, value)
    case 'answer':
      return (
        t('Antwort  ', 'Answer   ') +
        commandText(op) +
        ': ' +
        (results[value!] ?? t('abgelehnt, Code ', 'refused, code ') + value) +
        (late ? t(' · ohne offenen Befehl', ' · no command waiting') : '')
      )
    case 'silent':
      return t('Fehler   Keine Antwort auf ', 'Error    No answer to ') + commandText(op)
    case 'broken':
      return t('Fehler   Senden nicht bestätigt: ', 'Error    Write not confirmed: ') + commandText(op)
    case 'status':
      return 'Status   ' + statusText(op, value)
    case 'open':
      return t('Funk     Verbunden', 'Link     Connected')
    case 'cut':
      return t('Funk     Strom trennt', 'Link     Strom disconnects')
    case 'closed':
      return t('Funk     Verbindung beendet', 'Link     Connection ended')
  }
}

/** Minutes, seconds and milliseconds since the start of the log. */
function clock(ms: number) {
  const whole = Math.max(0, Math.round(ms))
  const pad = (value: number, length: number) => String(value).padStart(length, '0')
  return (
    pad(Math.floor(whole / 60_000), 3) +
    ':' +
    pad(Math.floor(whole / 1000) % 60, 2) +
    '.' +
    pad(whole % 1000, 3)
  )
}

function clear() {
  recording = false
  startedAt = 0
  entries = []
  count = missed = trainerCount = linkCount = 0
  trainers = new WeakMap()
  links = new WeakMap()
}

export const controlLog = {
  clear,
  get recording() {
    return recording
  },
  /** Something can be saved, also after `stop`. */
  get filled() {
    return count + missed > 0
  },
  /** Only from an explicit click. Discards the log before. */
  start() {
    clear()
    startedAt = performance.now()
    recording = true
  },
  /** Keeps what is there. */
  stop() {
    recording = false
  },
  text() {
    const from = Math.max(0, count - LOG_CAPACITY)
    const lines = [
      t('Strom · Rollenprotokoll', 'Strom · Trainer log'),
      t(
        'Zeit ab Protokollstart (min:s.ms). R = Rolle, V = Verbindung, je in der Reihenfolge ihres Auftretens.',
        'Time since the log started (min:s.ms). T = trainer, L = link, each in order of appearance.',
      ),
      t(
        'Die Rolle meldet Vorgaben, keinen gemessenen Widerstand.',
        'The trainer reports targets, not a measured resistance.',
      ),
    ]
    if (from) lines.push(t('Ältere Einträge verworfen: ', 'Older entries dropped: ') + from)
    if (missed) lines.push(t('Nicht aufgezeichnet: ', 'Not recorded: ') + missed)
    lines.push('')
    for (let i = from; i < count; i++) {
      const entry = entries[i % LOG_CAPACITY]
      const source = t(`R${entry.trainer} V${entry.link}`, `T${entry.trainer} L${entry.link}`)
      lines.push(`${clock(entry.ms)}  ${source}  ${describe(entry)}`)
    }
    if (!count) lines.push(t('Keine Einträge', 'No entries'))
    return lines.join('\n') + '\n'
  },
}
