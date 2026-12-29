import { describe, expect, it, vi } from 'vitest'
import { Telemetry } from './telemetry'
import { signalWindowMs, PowerTrace } from './signal'

describe('fresh measurements for control', () => {
  it('keeps the pulse timestamp and stream separate from power and display refreshes', () => {
    const feed = new Telemetry()
    feed.trainer.ingest({ powerW: 125, heartRateBpm: 138 }, 100)
    const bike = feed.forControl(100).heartRatePacket!
    expect(bike.atMs).toBe(100)
    feed.trainer.ingest({ powerW: 135 }, 300)
    expect(feed.forControl(310).heartRatePacket).toEqual(bike)
    feed.heart.ingest({ heartRateBpm: 138 }, 400)
    const strap = feed.forControl(450).heartRatePacket!
    expect(strap.source).not.toBe(bike.source)
    feed.heart.ingest({ heartRateBpm: 138 }, 500)
    expect(feed.forControl(550).heartRatePacket).toEqual({ source: strap.source, atMs: 500 })
    feed.heart.clear()
    expect(feed.forControl(560).heartRatePacket).toEqual(bike)
    feed.heart.ingest({ heartRateBpm: 138 }, 600)
    expect(feed.forControl(600).heartRatePacket!.source).not.toBe(strap.source)
  })
  it('only refreshes the transmitted channel after a pause of the steady clock', () => {
    vi.useFakeTimers()
    try {
      const feed = new Telemetry()
      feed.trainer.ingest({ powerW: 170, heartRateBpm: 142 }, 0)
      vi.setSystemTime(Date.now() + 4499)
      const heartRateWallMs = Date.now()
      feed.trainer.ingest({ cadenceRpm: 73, heartRateBpm: 129 }, 2000)
      expect(feed.forControl(2000)).toEqual({
        powerW: 170,
        heartRateBpm: 129,
        heartRateAgeSeconds: 0,
        heartRateWallMs,
        heartRatePacket: { source: expect.anything(), atMs: 2000 },
      })
      vi.setSystemTime(Date.now() + 1)
      expect(feed.forControl(2001).powerW).toBeUndefined()
      expect(feed.read(2001).powerW).toBe(170)
      feed.trainer.ingest({ powerW: 90 }, 2001)
      expect(feed.forControl(2001)).toEqual({
        powerW: 90,
        heartRateBpm: 129,
        heartRateAgeSeconds: 0.001,
        heartRateWallMs,
        heartRatePacket: { source: expect.anything(), atMs: 2000 },
      })
      vi.setSystemTime(Date.now() - 10_000)
      expect(feed.forControl(5001).heartRateAgeSeconds).toBe(3.001)
      expect(feed.forControl(6501).powerW).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('live power trace', () => {
  it('keeps individual observed zeroes, never infers watts from cadence or speed, and forgets them on disconnect', () => {
    const signals = new Telemetry()
    signals.trainer.ingest({ powerW: 3, speedKmh: 2.03 }, 0)
    signals.trainer.ingest({ cadenceRpm: 66 }, 250)
    signals.cadence.ingest({ powerW: 130, cadenceRpm: 67 }, 350)
    signals.trainer.ingest({ speedKmh: 3.6 }, 500)
    signals.trainer.ingest({ powerW: NaN }, 750)
    signals.trainer.ingest({ powerW: 0 }, 1000)
    signals.trainer.ingest({ powerW: 9000 }, 1250)
    expect(signals.powerTrace.view(2000)).toEqual({
      dots: [
        { age: 1000, watts: 0 },
        { age: 2000, watts: 3 },
      ],
      max: 3,
      lastMs: 1000,
      limited: false,
    })
    expect(signals.powerTrace.view(signalWindowMs).dots).toEqual([{ age: 14000, watts: 0 }])
    expect(signals.powerTrace.view(signalWindowMs + 1000).dots).toEqual([])
    signals.trainer.clear()
    expect(signals.powerTrace.view(21_000).lastMs).toBeUndefined()
  })
  it('retains a bounded recent suffix of a high rate feed in reverse order', () => {
    const trace = new PowerTrace()
    for (let i = 0; i < 1300; i++) trace.push(i, i)
    const { dots, limited, max } = trace.view(1300)
    expect(limited).toBe(true)
    expect(max).toBe(1299)
    expect(dots.length).toBeLessThan(600)
    expect(dots.every(({ watts, age }, i) => watts === 1299 - i && age === i + 1)).toBe(true)
    trace.clear()
    trace.push(1800, 7)
    expect(trace.view(1801).dots).toEqual([{ age: 1, watts: 7 }])
  })
})
