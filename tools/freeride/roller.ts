import { stepFreeRide, type FreeRideInput, type FreeRideState } from '../../src/freeride'
import { development, standardGearing } from '../../src/training/cadence'

export const tickMs = 250
export const metres = development({ ...standardGearing, rearTeeth: 19 })
const efficiency = 0.97

export type Setup = {
  rearTeeth: number
  inertiaKg: number // Auf die Umfangsgeschwindigkeit bezogene Schwungmasse
  brakeSeconds: number
  catchUpRpmPerSecond: number
}

// Eigene, passive Modellbremse. Ausschließlich der bestätigte Wert wirkt auf die Rolle.
function dragN(speed: number, grade: number, mass: number) {
  return mass * 9.81 * (0.004 + grade / 100) + 0.196 * speed ** 2
}

export function steadyWatts(grade: number, rpm = 85, mass = 80, rollout = metres) {
  const speed = (rpm * rollout) / 60
  return (dragN(speed, grade, mass) * speed) / efficiency
}

export class Roller {
  speed = 0
  rpm = 0
  brake = 0
  held = 0 // Letzte angenommene Last kann auch ohne Anforderung weiter wirken.

  private readonly rollout: number
  private readonly setup: Setup

  constructor(options: Partial<Setup> = {}) {
    this.setup = { rearTeeth: 19, inertiaKg: 12, brakeSeconds: 0.8, catchUpRpmPerSecond: 40, ...options }
    this.rollout = development({ ...standardGearing, rearTeeth: this.setup.rearTeeth })
  }

  // Zeit des ältesten Anteils der Kurbelarbeit, unabhängig von der Zustellung.
  measure(pedalling: boolean, endMs: number) {
    return { ...this.turn(pedalling), powerAtMs: endMs - tickMs }
  }

  turn(pedalling: boolean) {
    const { inertiaKg, brakeSeconds, catchUpRpmPerSecond } = this.setup
    const dt = tickMs / 1000 / 5
    let joules = 0
    for (let i = 0; i < 5; i++) {
      this.brake += (this.held - this.brake) * (1 - Math.exp(-dt / brakeSeconds))
      // Im Freilauf muss die Kurbel erst das Schwungrad einholen.
      const coupledRpm = (this.speed * 60) / this.rollout
      this.rpm = pedalling ? Math.min(coupledRpm, this.rpm + catchUpRpmPerSecond * dt) : 0
      const torque =
        pedalling && this.rpm === coupledRpm ? Math.min(34, Math.max(0, 20 + 0.55 * (85 - this.rpm))) : 0
      const drive = (torque * 2 * Math.PI) / this.rollout
      const force = drive * efficiency - dragN(this.speed, this.brake, 80)
      const next = Math.max(0, this.speed + (dt * force) / inertiaKg)
      joules += ((drive * (this.speed + next)) / 2) * dt
      this.speed = next
      if (torque > 0) this.rpm = (next * 60) / this.rollout
    }
    return { powerW: (joules * 1000) / tickMs, speedKmh: this.speed * 3.6, cadenceRpm: this.rpm }
  }
}

// Eine bereits freigegebene Modellsitzung. Keine Protokollbytes oder Geräteobjekte.
// Nach Abbruch ist für einen neuen Versuch eine neue Instanz nötig.
export class Trial {
  state?: FreeRideState
  private confirmation: FreeRideInput['confirmation'] = null
  get confirmed() {
    return this.confirmation?.grade ?? null
  }
  pending?: { at: number; grade: number }
  private lastAt = -Infinity

  constructor(public delayMs: number) {}

  tick(
    input: Omit<FreeRideInput, 'feedback' | 'confirmation'>,
    fault?: 'foreign' | 'rejected' | 'disconnect',
  ) {
    const { nowMs } = input
    const open = this.pending
    const age = open ? nowMs - open.at : 0
    const failed = fault || age >= 30_000 || this.state?.status === 'off'
    const waiting = open || nowMs - this.lastAt < 1000
    this.state = stepFreeRide(this.state, {
      ...input,
      confirmation: this.confirmation,
      feedback: failed ? 'failed' : waiting ? 'pending' : 'ready',
    })
    const { status, requestedGradePercent: grade } = this.state
    if (status === 'blocked' || status === 'off') {
      this.pending = undefined
      this.confirmation = null
    } else if (open) {
      if (age >= this.delayMs) {
        this.confirmation = { at: nowMs, grade: open.grade }
        this.pending = undefined
      }
    } else if (grade !== null && grade !== this.confirmed && nowMs - this.lastAt >= 1000) {
      this.pending = { at: nowMs, grade }
      this.lastAt = nowMs
    }
    return this.state
  }
}
