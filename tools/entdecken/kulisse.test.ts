import { describe, expect, it } from 'vitest'
import { mapSound } from '../../src/ambience/places'
import { circuits } from '../../src/world/course'
import { listenAt, envelope, padding, rate } from './kulisse'

describe('Sound of the product film', () => {
  it('starts on the same road, in the same gear as the tracked camera', () => {
    const first = listenAt('trikot')(51)
    expect(first.distance).toBeCloseTo(525 + (9.3 * 51) / 30, 8)
    expect(first.seconds).toBeCloseTo(199 + 51 / 30, 8)
    expect(first.cadenceRpm).toBe(94)
    expect(first.powerW).toBeCloseTo((200 * 0.71) / 0.67, 7)
    const sprint = listenAt('sprint')(239)
    expect(sprint.distance).toBeCloseTo(9080, 1)
    expect(sprint.cadenceRpm).toBe(102)
    expect(() => listenAt('unbekannt')(12)).toThrow()
  })

  it('includes the lead-in removed from the loop and the Havel bus approaching on the left', () => {
    const frame = listenAt('fahrt-havel')
    const sound = mapSound(circuits.havel)
    let initial = 0,
      last = 0
    for (let k = 0; k < 249; k++) {
      const reading = frame(k)
      if (k === 114) {
        expect(reading.seconds).toBeCloseTo(227 + 0.8 + 114 / 30, 7)
        expect(reading.distance).toBeGreaterThan(8740)
      }
      if (k < 114) continue
      const coach = sound(reading.distance, reading.speedMps, reading.seconds).coach
      expect(coach?.side).toBeLessThan(0)
      if (k === 114) initial = coach!.level
      last = coach!.level
    }
    // The edit cuts away about 12 m before the stop. The bus is still
    // approaching, its loudest point lies outside this part of the take.
    expect(initial).toBeGreaterThan(0)
    expect(last).toBeGreaterThan(5 * initial)
    expect(last).toBeCloseTo(0.285, 2)
  })

  it('keeps the edit on sample boundaries and crossfades at equal power', () => {
    expect(rate % 30).toBe(0)
    const n = 123 * (rate / 30)
    for (const i of [0, 1, 69, padding, 2 * padding - 1, 2 * padding]) {
      const head = envelope(i - padding, n)
      const tail = envelope(n + i - padding, n)
      expect(head ** 2 + tail ** 2).toBeCloseTo(1, 7)
    }
    expect(envelope(-padding, n)).toBeCloseTo(0)
    expect(envelope(n + padding, n)).toBeCloseTo(0)
    expect(envelope(n / 2, n)).toBe(1)
  })
})
