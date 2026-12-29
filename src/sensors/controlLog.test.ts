import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { controlLog, LOG_CAPACITY, logLink } from './controlLog'

const bytes = (...values: number[]) => new DataView(Uint8Array.from(values).buffer)
const entries = (log = controlLog) => log.text().split('\n\n')[1].trimEnd().split('\n')

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  controlLog.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('clears a trace without rearming the old link', () => {
  controlLog.start()
  const link = logLink({})
  link.sent([0x05, 105, 0])
  controlLog.clear()
  link.status(bytes(0x08, 110, 0))
  expect(controlLog.recording).toBe(false)
  expect(controlLog.filled).toBe(false)
  expect(entries()).toEqual(['Keine Einträge'])
})

it('records only between start and stop, keeps the entries, and begins anew', () => {
  const link = logLink({})
  link.sent([0x01])
  expect(controlLog.filled).toBe(false)
  controlLog.start()
  vi.advanceTimersByTime(61_002)
  link.sent([0x01])
  controlLog.stop()
  link.sent([0x07])
  expect(entries()).toEqual(['001:01.002  R1 V1  Strom    Reset (0x01)'])
  controlLog.start()
  expect(controlLog.filled).toBe(false)
  expect(entries()).toEqual(['Keine Einträge'])
})

it('drops the oldest entries when full and says how many', () => {
  controlLog.start()
  const link = logLink({}) // The first entry.
  for (let watts = 1; watts <= LOG_CAPACITY + 4; watts++) link.sent([0x05, watts & 255, watts >> 8])
  const kept = entries()
  expect(kept).toHaveLength(LOG_CAPACITY)
  expect(kept[0]).toContain(' 5 W ')
  expect(kept.at(-1)).toContain(` ${LOG_CAPACITY + 4} W `)
  expect(controlLog.text()).toContain('Ältere Einträge verworfen: 5\n')
})

it('names the messages of the trainer, but no values other than target watts', () => {
  controlLog.start()
  const link = logLink({})
  link.status(bytes(0x02, 1))
  link.status(bytes(0x02, 2))
  link.status(bytes(0x02))
  link.status(bytes(0x03))
  link.status(bytes(0x08, 0xf6, 0xff))
  link.status(bytes(0x08, 150))
  link.status(bytes(0x09, 143)) // A target heart rate.
  link.status(bytes(0x12, 0, 0, 0, 0, 0, 0))
  link.status(bytes(0x12, 0, 0, 77, 0, 0, 0))
  link.status(bytes(0xff))
  link.answer(0x05, 0x63, true)
  link.sent([0x08, 0x01])
  expect(entries().map((line) => line.slice(19))).toEqual([
    'Funk     Verbunden',
    'Status   Stopp (0x02)',
    'Status   Pause (0x02)',
    'Status   Stopp oder Pause (0x02)',
    'Status   Sicherheitsstopp (0x03)',
    'Status   Zielleistung -10 W (0x08)',
    'Status   Zielleistung ohne Wattwert (0x08)',
    'Status   Andere Meldung (0x09)',
    'Status   Simulation ohne Last (0x12)',
    'Status   Simulation mit Werten (0x12)',
    'Status   Steuerung entzogen (0xff)',
    'Antwort  Zielleistung (0x05): abgelehnt, Code 99',
    'Strom    Stopp (0x08)',
  ])
  expect(controlLog.text()).not.toMatch(/143|77/)
})

it('survives an unreadable message and admits the gap', () => {
  controlLog.start()
  const link = logLink({})
  expect(() => link.status(bytes())).not.toThrow()
  link.sent([0x01])
  expect(entries()).toHaveLength(2)
  expect(controlLog.text()).toContain('Nicht aufgezeichnet: 1\n')
})

it('contains no time of day', () => {
  vi.setSystemTime(new Date('2031-05-17T21:43:00Z'))
  controlLog.start()
  logLink({}).sent([0x00])
  expect(controlLog.text()).not.toMatch(/2031|21:43|23:43/)
})

it('writes the file in English as well', async () => {
  vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'strom-sprache' ? 'en' : null) })
  vi.resetModules()
  const english = await import('./controlLog')
  english.controlLog.start()
  const link = english.logLink({})
  link.sent([0x05, 150, 0])
  link.answer(0x05, 5, true)
  link.status(bytes(0x08, 150, 0))
  expect(entries(english.controlLog as typeof controlLog)).toEqual([
    '000:00.000  T1 L1  Link     Connected',
    '000:00.000  T1 L1  Strom    Target power 150 W (0x05)',
    '000:00.000  T1 L1  Answer   Target power (0x05): refused, control not permitted',
    '000:00.000  T1 L1  Status   Target power 150 W (0x08)',
  ])
  expect(english.controlLog.text()).not.toMatch(/Rolle|Verbindung|[äöüß]/)
})
