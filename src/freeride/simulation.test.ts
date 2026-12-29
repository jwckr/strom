import { expect, it } from 'vitest'
import { START_GEAR, stepFreeRide, type FreeRideInput, type FreeRideState } from './index'

// Nur Prüfvektoren nach FTMS 1.0.1, Tabelle 4.20. Wind, Crr und Cw sind hier Platzhalter.
function vector(grade: number) {
  const raw = Math.round(grade * 100)
  if (!Number.isFinite(raw) || raw < -32768 || raw > 32767) throw new RangeError()
  const data = new Uint8Array(7)
  data[0] = 0x11
  new DataView(data.buffer).setInt16(3, raw, true)
  return [...data]
}

it('prüft Vorzeichen, Einheit und Bytefolge auch außerhalb der Modellgrenzen', () => {
  expect(vector(0)).toEqual([0x11, 0, 0, 0, 0, 0, 0])
  expect(vector(6)).toEqual([0x11, 0, 0, 0x58, 0x02, 0, 0])
  expect(vector(-4.6)).toEqual([0x11, 0, 0, 0x34, 0xfe, 0, 0])
  for (const bad of [NaN, Infinity, -Infinity, 328, -328]) expect(() => vector(bad)).toThrow()
})

// Eine simulierte Verbindung, synchrone Schreibbestätigung, getrennte Indication.
// Keine Rückgabe oder Übernahme von Altlasten. Nach Fehlern endet die Attrappe.
class Simulation {
  readonly log: number[][] = []
  indications = false
  state?: FreeRideState
  private pending?: { op: 0; at: number } | { op: 0x11; at: number; grade: number }
  private granted = false
  private closed = false
  private confirmation: FreeRideInput['confirmation'] = null
  private lastAt = -Infinity

  tick(nowMs: number, patch: Partial<FreeRideInput> = {}, reply?: number[]) {
    const open = this.pending
    if (open && nowMs - open.at >= 30000) this.closed = true
    if (reply) {
      if (!open || reply.length !== 3 || reply[0] !== 0x80 || reply[1] !== open.op || reply[2] !== 1)
        this.closed = true
      else if (open.op === 0) this.granted = true
      else this.confirmation = { at: nowMs, grade: open.grade }
      this.pending = undefined
    }
    const waiting = open || !this.granted || nowMs - this.lastAt < 1000
    this.state = stepFreeRide(this.state, {
      nowMs,
      powerAtMs: nowMs,
      powerW: 165,
      gear: START_GEAR,
      gradePercent: 5,
      enabled: true,
      running: true,
      mode: 'free',
      ...patch,
      confirmation: this.confirmation,
      // Eine Indication selbst darf keine neue Steigung auslösen.
      feedback: this.closed ? 'failed' : waiting ? 'pending' : 'ready',
    })
    const { status, requestedGradePercent: grade } = this.state
    if (status === 'blocked' || status === 'off') this.closed = true
    if (this.closed || !this.indications || grade === null || this.pending || reply) return
    if (!this.granted) {
      this.log.push([0]) // Request Control
      this.pending = { op: 0, at: nowMs }
    } else if (grade !== this.confirmation?.grade && nowMs - this.lastAt >= 1000) {
      this.log.push(vector(grade))
      this.lastAt = nowMs
      this.pending = { op: 0x11, at: nowMs, grade }
    }
  }

  status(event: 'disconnect' | 0xff) {
    if (event === 'disconnect' || event === 0xff) this.closed = true
  }
}

function waiting() {
  const s = new Simulation()
  s.indications = true
  s.tick(0)
  return s
}

function connected() {
  const s = waiting()
  s.tick(50, {}, [0x80, 0, 1])
  s.tick(100)
  return s
}

it('wartet auf die Erlaubnis und jede Antwort, ohne aufgestaute Schaltwünsche nachzusenden', () => {
  const s = new Simulation()
  s.tick(0)
  expect(s.log).toEqual([])
  s.indications = true
  s.tick(500)
  s.tick(1000)
  expect(s.log).toEqual([[0]])
  s.tick(1100, {}, [0x80, 0, 1])
  s.tick(1200)
  s.tick(2100, { gear: 13 })
  s.tick(3100, { gear: 13 })
  s.tick(3200, { gear: 1, gradePercent: -5 }, [0x80, 0x11, 1])
  expect(s.log).toEqual([[0], vector(0)])
  s.tick(3300, { gear: 1, gradePercent: -5 })
  expect(s.log).toEqual([[0], vector(0)])
  s.tick(4200, { gear: 1, gradePercent: -5 })
  expect(s.log).toEqual([[0], vector(0)])
})

it.each([2, 3, 4, 5, 0, 255])('beendet beide Verfahren dauerhaft bei Ergebnis %i', (code) => {
  for (const op of [0, 0x11]) {
    const s = op === 0 ? waiting() : connected()
    s.tick(200, {}, [0x80, op, code])
    s.tick(1200, {}, [0x80, op, 1])
    s.tick(2200)
    expect(s.state?.status).toBe('blocked')
    expect(s.log).toHaveLength(op === 0 ? 1 : 2)
  }
})

it('behandelt eine Antwort bei Fristablauf trotz frischer Leistungswerte als zu spät', () => {
  const s = connected()
  for (let i = 1; i <= 29; i++) s.tick(100 + i * 1000)
  expect(s.state?.status).toBe('active')
  s.tick(30100, {}, [0x80, 0x11, 1])
  s.tick(31100)
  expect(s.state?.status).toBe('blocked')
  expect(s.log).toEqual([[0], vector(0)])
})

it('lässt Abbruch, Wechsel, Pause und Signalverlust auch vor einer späten Antwort gelten', () => {
  for (const patch of [
    { enabled: false },
    { mode: 'target' as const },
    { running: false },
    { powerW: undefined },
  ]) {
    const s = connected()
    s.tick(200, patch)
    s.tick(300, {}, [0x80, 0x11, 1])
    s.tick(1500)
    expect(s.log).toEqual([[0], vector(0)])
    const idle = new Simulation()
    idle.indications = true
    idle.tick(0, patch)
    expect(idle.log).toEqual([])
  }
})

it('verwirft Antworten nach Control Permission Lost oder Verbindungsabbruch', () => {
  for (const event of [0xff, 'disconnect'] as const) {
    const s = waiting()
    s.status(event)
    s.tick(100, {}, [0x80, 0, 1])
    s.tick(1100)
    expect(s.log).toEqual([[0]])
    expect(s.state?.status).toBe('blocked')
  }
})

it('fordert beim Ausrollen auch nach einer Bestätigung keine Last an und startet wieder bei null', () => {
  const s = connected()
  s.tick(200, {}, [0x80, 0x11, 1])
  s.tick(1200)
  s.tick(1300, { powerW: 0 }, [0x80, 0x11, 1])
  s.tick(2200, { powerW: 0, gradePercent: -5 })
  expect(s.log).toEqual([[0], vector(0), vector(1)])
  s.tick(2300)
  expect(s.log.at(-1)).toEqual(vector(0))
})

it('überspringt die Null auch bei später Erlaubnis oder später Antwort im Freilauf nie', () => {
  const s = waiting()
  s.tick(2000, {}, [0x80, 0, 1])
  s.tick(2500)
  expect(s.log).toEqual([[0], vector(0)])
  s.tick(3000, {}, [0x80, 0x11, 1])
  s.tick(4000)
  s.tick(4250, { powerW: 0 })
  s.tick(4500)
  s.tick(6500, {}, [0x80, 0x11, 1])
  s.tick(6750)
  expect(s.log).toEqual([[0], vector(0), vector(1), vector(0)])
  s.tick(8750, {}, [0x80, 0x11, 1])
  s.tick(9750, { powerAtMs: 8750 })
  expect(s.log).toHaveLength(4)
  s.tick(10000)
  expect(s.log.at(-1)).toEqual(vector(1))
})
