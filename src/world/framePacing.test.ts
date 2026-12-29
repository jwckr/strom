import { describe, expect, it } from 'vitest'
import { autoLimit, displayLimit, FramePacing } from './framePacing'
const FRAME = 1000 / 60
function drive(p: FramePacing, ms: number, interval: number, cpu = 4, ceiling = 1.24) {
  for (let t = 0; t < ms; t += interval) p.record(interval, cpu, ceiling)
}
/** Ride on a GPU that holds 60 Hz up to `limit`. Above it every fourth to second
 * frame misses its deadline, more often the further the scale is above it.
 * Returns the changes with their time since the start. */
function ride(p: FramePacing, ms: number, limit = Infinity) {
  const changes: { at: number; scale: number }[] = []
  for (let t = 0, i = 0; t < ms; i++) {
    const excess = p.scale - limit
    const every = excess > 0.2 ? 2 : excess > 0.1 ? 3 : 4
    const gap = excess > 0.001 && i % every === 0 ? 1000 / 30 : 1000 / 60
    t += gap
    if (p.record(gap, 5, 1.24)) changes.push({ at: t, scale: p.scale })
  }
  return changes
}
/** Sustained pressure: 1.24 fails right after every raise. */
function pressed() {
  const p = new FramePacing()
  ride(p, 900000, 1.12)
  if (p.scale > 1.2) ride(p, 10000, 1.12)
  expect(p.scale).toBeCloseTo(1.12)
  return p
}
/** Time until a light ride is back on the top level. */
const recovery = (p: FramePacing) => ride(p, 400000).find(({ scale }) => scale > 1.23)?.at ?? Infinity

/** Ride at a frame cost of `ms` at CSS resolution. The `fixed` share does not depend
 * on the resolution. Returns the changes and the mean frame rate. */
function work(p: FramePacing, duration: number, ms: number, fixed: number, ceiling = 1.24) {
  const changes: { at: number; scale: number }[] = []
  let frames = 0
  let t = 0
  for (let debt = 0; t < duration; frames++) {
    debt += ms * (fixed + (1 - fixed) * Math.min(p.scale, ceiling) ** 2)
    const gap = (Math.max(1, Math.ceil(debt / FRAME - 1 - 1e-9)) * 1000) / 60
    debt = Math.max(0, debt - gap)
    t += gap
    if (p.record(gap, 4, ceiling)) changes.push({ at: t, scale: p.scale })
  }
  return { changes, fps: (1000 * frames) / t }
}
/** A controller that already knows its window, like the renderer after the first frame. */
function windowed(width: number, height: number, density: number) {
  const p = new FramePacing()
  p.changeDisplay(width, height, density)
  return p
}

describe('frame pacing on a 60 Hz display', () => {
  // One measured window of 85 display ticks (1.416 s). Keep the last tick
  // separate so none of the calls can straddle two controller windows.
  function ticks(p: FramePacing, frames: number) {
    for (let i = 0; i < frames; i++) p.record(i < 85 - frames ? 33.32 : 16.66, 5, 1.24)
  }

  it('lets a failed full-size probe fall back without blocking cuts on the next climb', () => {
    const p = windowed(1920, 1080, 2)
    const trace = work(p, 180000, 30, 0.3)
    expect(p.scale).toBeCloseTo(0.72)
    expect(trace.fps).toBeGreaterThan(48)
    const back = trace.changes.filter(({ at }) => at > 20000)
    expect(back.length).toBeLessThanOrEqual(6)
    for (const [i, change] of back.entries()) {
      if (change.scale === 1) {
        expect(back[i + 1]?.scale).toBeCloseTo(0.72)
        expect(back[i + 1].at - change.at).toBeLessThan(1500)
      }
    }
    work(p, 120000, 22, 1)
    expect(p.scale).toBe(1)
    expect(work(p, 12000, 45, 0.25).changes.some(({ scale }) => scale < 0.92)).toBe(true)
  })

  it.each([18.5, 20, 22, 27, 38])(
    'recovers from a climb when %d ms frames no longer depend on resolution',
    (cost) => {
      const p = windowed(1920, 1080, 2)
      work(p, 7000, cost, 1)
      work(p, 30000, 45, 0.25)
      expect(p.scale).toBeLessThan(0.99)
      const { changes, fps } = work(p, 360000, cost, 1)
      expect(changes.find(({ scale }) => scale >= 1)?.at ?? Infinity).toBeLessThan(110000)
      expect(fps).toBeCloseTo(1000 / cost, 1)
      expect(p.scale).toBe(1)
      expect(changes.length).toBeLessThan(16)
    },
  )

  it('rolls back a raise that halves a previously smooth 60 Hz cadence', () => {
    const p = windowed(1920, 1080, 2)
    let elapsed = 0,
      missed = 0,
      streak = 0,
      longest = 0
    // No frame queue: just missing a refresh produces an exact 30 Hz trace.
    // 0.91 fits the budget, 0.97 does not. This is not a fixed display cap.
    while (elapsed < 300000) {
      const cost = 17.5 * (0.25 + 0.75 * p.scale ** 2)
      const gap = Math.ceil(cost / FRAME) * FRAME
      elapsed += gap
      if (gap > FRAME) {
        missed += gap
        streak += gap
        longest = Math.max(longest, streak)
      } else streak = 0
      p.record(gap, 5, 1.24)
    }
    expect(longest).toBeLessThan(4000)
    expect(missed).toBeLessThan(22000)
  })

  /** Without a frame queue a frame that just misses a refresh waits for the next
   * one. During `limit` the display shows 30 Hz regardless of the frame cost. */
  function limited(p: FramePacing, duration: number, ms: number, limit: [number, number], fixed = 0.25) {
    const changes: { at: number; scale: number }[] = []
    let streak = 0,
      longest = 0
    for (let t = 0; t < duration;) {
      const capped = t >= limit[0] && t < limit[1]
      const cost = ms * (fixed + (1 - fixed) * p.scale ** 2)
      const gap = Math.max(capped ? 2 : 1, Math.ceil(cost / FRAME - 1e-9)) * FRAME
      t += gap
      streak = gap > 20 && t > limit[1] ? streak + gap : 0
      longest = Math.max(longest, streak)
      if (p.record(gap, 5, 1.24)) changes.push({ at: t, scale: p.scale })
    }
    return { changes, longest }
  }

  it.each([20, 21, 22])('tries a lower level after a smooth stretch turns into %i ms frames', (ms) => {
    const p = windowed(1920, 1080, 2)
    // An unbuffered 60 Hz display misses every other refresh. At the old
    // level this looks exactly like a display that is limited to 30 Hz.
    const uncapped: [number, number] = [0, 0]
    limited(p, 40000, 17.5, uncapped)
    expect(p.scale).toBeCloseTo(0.91)
    const { longest, changes } = limited(p, 120000, ms, uncapped)
    expect(changes[0]?.scale).toBeCloseTo(0.82)
    expect(longest).toBeLessThan(4500)
  })

  it.each([0, 1300])('resumes an inconclusive reduction after a menu at %i ms', (offset) => {
    const p = windowed(1920, 1080, 2)
    // A hard 30 Hz display mode starts during a ride. A smaller frame cannot help.
    const capped = 1000 / 30
    drive(p, 3000 + offset, capped, 5)
    expect(p.scale).toBeCloseTo(0.91)
    p.restart()
    drive(p, 5000, FRAME, 3, 0)
    p.restart()
    drive(p, 3100, capped, 5)
    expect(p.scale).toBeCloseTo(1)
    drive(p, 12000, capped, 5)
    expect(p.scale).toBeCloseTo(1)
  })
  it('keeps the lower resolution if it makes the first seconds after a menu fluent', () => {
    const p = windowed(1920, 1080, 2)
    drive(p, 3200, 1000 / 30, 5)
    expect(p.scale).toBeCloseTo(0.91)
    p.restart()
    drive(p, 3500, FRAME, 5)
    expect(p.scale).toBeCloseTo(0.91)
  })
  it('never restores an old display trial in a smaller drawing budget', () => {
    const p = windowed(1920, 1080, 2)
    drive(p, 3200, 1000 / 30, 5)
    p.changeDisplay(3840, 2160, 2)
    const limit = autoLimit(3840, 2160, 2)
    drive(p, 12000, 1000 / 30, 5, limit)
    expect(p.scale).toBeLessThanOrEqual(limit)
  })

  it.each([5, 6, 7])('can undo a raise after a brief %i s display limit', (seconds) => {
    const p = windowed(1920, 1080, 2)
    const start = 60000,
      end = start + seconds * 1000
    // A lower level cannot help during the limit. Once it ends, the usual
    // higher-resolution trial can fail again for a different reason.
    const { longest, changes } = limited(p, end + 180000, 17.5, [start, end])
    expect(changes.some(({ at, scale }) => at > end && scale > 0.95)).toBe(true)
    expect(longest).toBeLessThan(4500)
  })

  it('rides smoothly again long before a temporary 30 Hz limit has lasted twice as long', () => {
    const streaks: number[] = []
    for (let duration = 60000; duration < 480000; duration += 45000) {
      for (let start = 21000; start < 100000; start += 19000) {
        const p = windowed(1920, 1080, 2)
        const end = start + duration
        const { changes, longest } = limited(p, end + 215000, 17.5, [start, end])
        const run = `limit of ${duration} ms from ${start} ms`
        // Full detail is back during the limit, the smaller smooth level after it.
        expect(
          changes.some(({ at, scale }) => at > start && at < end && scale === 1),
          run,
        ).toBe(true)
        expect(longest, run).toBeLessThan(35000 + 0.25 * duration)
        streaks.push(longest)
      }
    }
    // How long it takes depends on when the limit ends between two trials.
    expect(streaks.reduce((sum, ms) => sum + ms, 0) / streaks.length).toBeLessThan(45000)
  })

  it('still tries less and less often if the 30 Hz limit stays after a smooth smaller level', () => {
    const p = windowed(1920, 1080, 2)
    const { changes } = limited(p, 2400000, 17.5, [65000, Infinity])
    const cuts = changes.filter(({ at, scale }) => at > 100000 && scale < 1).map(({ at }) => at)
    const waits = cuts.slice(1).map((at, i) => at - cuts[i])
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBeGreaterThan(waits[i - 1] * 0.99)
    expect(waits.at(-1)).toBeGreaterThan(200000)
    expect(changes.filter(({ at }) => at > 65000 && at < 1265000).length).toBeLessThanOrEqual(26)
    expect(p.scale).toBe(1)
  })

  it('keeps the longer waits if full detail or another window was the smooth one', () => {
    const count = (p: FramePacing) => limited(p, 1200000, 17.5, [0, Infinity]).changes.length
    const fresh = count(windowed(1920, 1080, 2))
    const sharp = windowed(1920, 1080, 2)
    limited(sharp, 60000, 17.5, [Infinity, Infinity])
    expect(sharp.scale).toBeLessThan(1)
    drive(sharp, 60000, FRAME, 5, 1)
    expect(sharp.scale).toBe(1)
    expect(count(sharp)).toBeLessThanOrEqual(fresh)
    const resized = windowed(1920, 1080, 2)
    limited(resized, 60000, 17.5, [Infinity, Infinity])
    resized.changeDisplay(1280, 720, 2)
    expect(resized.scale).toBe(1)
    expect(count(resized)).toBeLessThanOrEqual(fresh)
  })

  it('does not reallocate on every short stretch of a ride capped at 30 Hz', () => {
    const p = windowed(1920, 1080, 2)
    let debt = 0,
      frames = 0,
      changes = 0,
      elapsed = 0,
      area = 0
    // Repeatedly reaches full detail for just a few seconds. Forgetting the
    // previous probe on each straight forces a resize on every bend.
    while (elapsed < 1800000) {
      const cost = elapsed % 17000 < 8500 ? 14 : 45
      debt += cost * (0.25 + 0.75 * p.scale ** 2)
      const gap = Math.max(2, Math.floor(debt / FRAME + 1e-8)) * FRAME
      debt = Math.max(0, debt - gap)
      elapsed += gap
      frames++
      area += gap * p.scale ** 2
      if (p.record(gap, 5, 1.24)) changes++
    }
    expect(changes).toBeLessThan(96)
    expect((1000 * frames) / elapsed).toBeGreaterThan(29.3)
    expect(area / elapsed).toBeGreaterThan(0.6)
  })

  it.each([0, 7000, 12500])(
    'recovers detail on a fixed 30 Hz display after temporary load at %d ms',
    (start) => {
      for (const duration of [1150, 2000, 2200, 2500, 3200, 4600, 5500, 7000]) {
        const p = windowed(638, 396, 1)
        let changes = 0,
          below = 0,
          lowest = 1
        for (let t = 0; t < 600000;) {
          const dt = t >= start && t < start + duration ? 50 : 1000 / 30
          if (p.scale < 0.99) below += dt
          lowest = Math.min(lowest, p.scale)
          t += dt
          if (p.record(dt, 5, 1)) changes++
        }
        expect(p.scale, 'load for ' + duration + 'ms').toBe(1)
        expect(below, 'total downscaled time').toBeLessThan(35000)
        if (start === 7000 && duration === 2200) expect(lowest).toBeCloseTo(0.91)
        expect(changes).toBeLessThan(24)
      }
    },
  )
  it.each([36, 38, 50])(
    'returns to an affordable fixed 30 Hz if full resolution costs %d ms',
    (cost) => {
      const p = windowed(1920, 1080, 2)
      let above = 0,
        changes = 0
      for (let t = 0; t < 600000;) {
        const overloaded = p.scale > 0.92
        const dt = overloaded ? cost : 1000 / 30
        if (overloaded) above += dt
        t += dt
        if (p.record(dt, 5, 1.24)) changes++
      }
      expect(p.scale).toBeCloseTo(0.91)
      expect(above).toBeLessThan(8000)
      expect(changes).toBeLessThan(20)
    },
  )

  it.each([36, 40, 45])(
    'tries full detail again when a %d ms stretch outlasts the first test at 30 Hz',
    (cost) => {
      for (const duration of [15000, 30000, 60000, 95000]) {
        const p = windowed(1920, 1080, 2)
        // The display presents on alternate vsyncs. A busy GPU sometimes needs
        // a third tick, but its spare time is invisible once the stretch ends.
        const tick = 1000 / 60
        let debt = 0,
          blurred = 0
        const after = duration > 60000 ? 220000 : 100000
        for (let t = 0; t < after + 80000;) {
          const workload = t >= 7000 && t < 7000 + duration ? cost : 22
          debt += workload * (0.25 + 0.75 * p.scale ** 2)
          const gap = Math.max(2, Math.floor(debt / tick + 1e-8)) * tick
          debt = Math.max(0, debt - gap)
          if (t >= after && p.scale < 0.99) blurred += gap
          t += gap
          p.record(gap, 5, 1.24)
        }
        // Once sharp again, allow at most two short probes in the final 80s.
        expect(blurred, 'load for ' + duration + 'ms').toBeLessThan(6000)
      }
    },
  )

  it('returns to the native pixel cap after a stall with jitter on a 4K monitor', () => {
    const p = windowed(3840, 2160, 1)
    const cap = autoLimit(3840, 2160, 1)
    let i = 0
    for (let t = 0; t < 27000;) {
      const dt = (t >= 7582 && t < 11682 ? 50 : 1000 / 30) + Math.sin(i++ * 1.721) * 0.43
      t += dt
      p.record(dt, 5, cap)
      if (t > 1500) expect(p.scale).toBeLessThanOrEqual(cap)
    }
    expect(p.scale).toBeCloseTo(cap)
  })

  it('does not credit a drop for a startup spike that ended before the trial', () => {
    const p = windowed(1920, 1080, 2)
    for (const n of [62, 69, 69, 69]) ticks(p, n)
    expect(p.scale).toBe(1)
    for (let i = 0; i < 10; i++) ticks(p, 69)
    expect(p.scale).toBe(1)
  })
  it('restores CSS resolution when a slow start settles at a fixed 30 Hz', () => {
    const p = windowed(1920, 1080, 2)
    drive(p, 1150, 50, 5)
    drive(p, 600000 - 1150, 1000 / 30, 5)
    expect(p.scale).toBe(1)
  })
  it('recognises gains in the first of two different trial windows', () => {
    const p = windowed(1920, 1080, 2)
    for (const n of [64, 69, 74, 70]) ticks(p, n)
    expect(p.scale).toBeCloseTo(0.82)
  })

  it('keeps a useful reduction when one half of the 1080p trial gets busier', () => {
    const p = windowed(1920, 1080, 2)
    // M1 approaching the bridge at dusk. The two middle windows were the
    // best ones. Comparing just the last window at each level loses the gain.
    ticks(p, 64)
    ticks(p, 69)
    expect(p.scale).toBeCloseTo(0.91)
    ticks(p, 75)
    ticks(p, 70)
    expect(p.scale).toBeLessThan(1)
    work(p, 12000, 25, 0.25)
    expect(p.scale).toBeLessThan(0.9)
    expect(work(p, 120000, 10, 0.2).changes.some(({ scale }) => scale >= 1)).toBe(true)
  })

  it('rechecks after two clearly heavier windows even during the first lockout', () => {
    const p = windowed(1920, 1080, 2)
    for (let i = 0; i < 4; i++) ticks(p, 69)
    expect(p.scale).toBe(1)
    ticks(p, 51)
    ticks(p, 69) // a short spike must not count twice
    ticks(p, 51)
    expect(p.scale).toBe(1)
    ticks(p, 51)
    expect(p.scale).toBeLessThan(1)
  })

  it('does not count the first window twice across a pause or a display change', () => {
    for (const reset of ['pause', 'resize']) {
      const p = windowed(1920, 1080, 2)
      for (let i = 0; i < 4; i++) ticks(p, 69)
      ticks(p, 51)
      if (reset === 'pause') p.restart()
      else p.changeDisplay(1918, 1080, 2)
      ticks(p, 51)
      expect(p.scale).toBe(1)
      ticks(p, 51)
      expect(p.scale).toBeLessThan(1)
    }
  })

  it('gives the detail back on an unchanged, uneven display even after a single stall', () => {
    const p = windowed(1920, 1080, 2)
    ticks(p, 69)
    p.record(385, 4, 1.24)
    // Finish the second window at the same cadence as the first one.
    for (let i = 0; i < 51; i++) p.record(i < 11 ? 33.32 : 16.66, 4, 1.24)
    expect(p.scale).toBeCloseTo(0.91)
    ticks(p, 69)
    ticks(p, 69)
    expect(p.scale).toBe(1)
    for (let i = 0; i < 16; i++) ticks(p, 69)
    expect(p.scale).toBe(1)
  })

  it('backs off immediately after a rejected upgrade instead of repeating it at 22 s', () => {
    const p = new FramePacing()
    const first = ride(p, 44000, 1.12)
    expect(first.map(({ scale }) => scale)).toEqual([1.12, 1.24, 1.12])
    expect(ride(p, 20000, 1.12).some(({ scale }) => scale > 1.2)).toBe(true)
  })

  it('respects native density and the four-megapixel drawing buffer', () => {
    expect(displayLimit(1440, 820, 2)).toBeCloseTo(Math.sqrt(4000000 / (1440 * 820)))
    expect(displayLimit(1440, 820, 1)).toBe(1)
    expect(autoLimit(1440, 820, 2)).toBe(1.24)
    expect(autoLimit(2560, 1440, 2)).toBeCloseTo(1.04167, 4)
    expect(autoLimit(3840, 2160, 1)).toBeCloseTo(0.69444, 4)
  })

  it.each([
    [2560, 1440],
    [2560, 1530],
    [3840, 2160],
  ])('actually reduces a capped drawing buffer under GPU load at %i × %i', (width, height) => {
    const p = new FramePacing()
    const limit = autoLimit(width, height, 2)
    drive(p, 12000, 1000 / 60, 4, limit)
    expect(p.scale).toBeCloseTo(limit, 4)
    drive(p, 3000, 24, 4, limit)
    expect(p.scale).toBeLessThanOrEqual(limit - 0.0899)
    drive(p, 9000, 1000 / 60, 4, limit)
    expect(p.scale).toBeLessThan(limit)
    expect(p.stats.fps).toBe(60)
  })

  it('forgets failed upgrades when changing to a smaller window', () => {
    const p = pressed()
    p.changeDisplay(1120, 700, 2)
    drive(p, 10000, 1000 / 60, 4, autoLimit(1120, 700, 2))
    expect(p.scale).toBeCloseTo(1.24)
  })

  it.each([1, 2])(
    'is sharp at once after leaving a capped 4K window, even in a menu (density %i)',
    (density) => {
      const p = windowed(3840, 2160, density)
      drive(p, 10000, 1000 / 60, 4, autoLimit(3840, 2160, density))
      expect(p.scale).toBeCloseTo(0.694, 3)
      p.changeDisplay(1440, 820, density)
      const limit = autoLimit(1440, 820, density)
      expect(Math.min(p.scale, limit)).toBe(1)
      drive(p, 60000, 50, 4, 0)
      expect(Math.min(p.scale, limit)).toBe(1)
      drive(p, 10000, 1000 / 60, 4, limit)
      expect(p.scale).toBe(limit)
    },
  )

  it('keeps an affordable high level when only the window size changes', () => {
    const p = windowed(1440, 820, 2)
    drive(p, 10000, 1000 / 60)
    p.changeDisplay(1440, 819, 2)
    expect(p.scale).toBeCloseTo(1.24)
  })

  it('stays within the limit of a larger window and still reaches it', () => {
    const p = windowed(1440, 820, 2)
    drive(p, 10000, 1000 / 60)
    p.changeDisplay(3840, 2160, 2)
    const limit = autoLimit(3840, 2160, 2)
    drive(p, 2000, 1000 / 60, 4, limit)
    expect(p.scale).toBe(limit)
  })

  it.each([
    [2560, 1320],
    [2560, 1340],
    [2560, 1440],
    [2560, 1530],
  ])('returns to CSS resolution while the level above it stays locked at %i × %i', (width, height) => {
    const p = new FramePacing()
    const limit = autoLimit(width, height, 2)
    const upgrades: number[] = []
    let below = 0
    let longest = 0
    let total = 0
    let run = 0
    const go = (ms: number, holds: number) => {
      for (let t = 0, i = 0; t < ms; i++) {
        const gap = p.scale > holds + 0.001 && i % 4 === 0 ? 1000 / 30 : 1000 / 60
        t += gap
        total += gap
        run = p.scale < 1 ? run + gap : 0
        below += p.scale < 1 ? gap : 0
        longest = Math.max(longest, run)
        if (p.record(gap, 5, limit) && p.scale > holds) upgrades.push(total)
      }
    }
    // CSS resolution always holds. Only the step up to the limit is too costly.
    go(1800000, 1)
    expect(longest).toBeLessThan(32000)
    expect(below / total).toBeLessThan(0.2)
    // The attempts at the costly level must still become rarer.
    expect(upgrades.length).toBeLessThanOrEqual(9)
    const waits = upgrades.slice(1).map((at, i) => at - upgrades[i])
    expect(Math.max(...waits)).toBeGreaterThan(300000)
    run = 0
    longest = 0
    go(400000, Infinity)
    expect(longest).toBeLessThan(32000)
    expect(p.scale).toBeCloseTo(limit)
  })

  it('returns to CSS resolution after each of several load changes on a capped display', () => {
    const p = new FramePacing()
    const limit = autoLimit(2560, 1440, 2)
    const go = (ms: number, holds: number) => {
      for (let t = 0, i = 0; t < ms; i++) {
        const gap = p.scale > holds + 0.001 && i % 4 === 0 ? 1000 / 30 : 1000 / 60
        t += gap
        p.record(gap, 5, limit)
      }
    }
    go(20000, Infinity)
    for (let i = 0; i < 10; i++) {
      const holds = i % 2 ? 1 : 0.96
      go(12000, holds)
      // Where CSS resolution itself is affordable, there is nothing to reduce.
      if (holds < 1) expect(p.scale).toBeLessThan(1)
      go(32000, Infinity)
      expect(p.scale).toBeGreaterThanOrEqual(1)
    }
  })

  it.each([
    [1920, 1080, 1, 2000],
    [3440, 1440, 1, 2000],
    [3840, 2160, 1, 2000],
    [1440, 820, 2, 2000],
    // From the top level the steps reach 0.76, not 0.73, above the lowest one.
    [1440, 820, 2, 30000],
  ])(
    'settles under lasting overload at %i × %i @%i after %i ms of light riding',
    (width, height, density, warmup) => {
      const p = new FramePacing()
      const limit = autoLimit(width, height, density)
      const floor = 0.72 * Math.min(1, limit)
      drive(p, warmup, 1000 / 60, 4, limit)
      const levels = [Math.min(p.scale, limit)]
      // 60 % of the frame cost does not depend on the resolution.
      for (let t = 0, debt = 0; t < 600000;) {
        debt += 24 * (0.6 + 0.4 * (p.scale / Math.min(1, limit)) ** 2)
        const gap = (Math.max(1, Math.round(debt / (1000 / 60))) * 1000) / 60
        debt -= gap
        t += gap
        if (p.record(gap, 4, limit)) levels.push(p.scale)
      }
      expect(p.scale).toBeCloseTo(floor)
      expect(levels.length).toBeLessThanOrEqual(6)
      for (let i = 1; i < levels.length; i++) expect(levels[i - 1] - levels[i]).toBeGreaterThan(0.0599)
    },
  )

  it('climbs from the lowest level to CSS resolution without a last step too small to be drawn', () => {
    for (const load of [2000, 4000, 6000, 9000, 15000]) {
      const p = new FramePacing()
      // Alternate load and relief so that the levels leave their usual grid.
      for (let i = 0; i < 40; i++) {
        let previous = p.scale
        const watch = (ms: number, gap: number) => {
          for (let t = 0; t < ms; t += gap) {
            if (!p.record(gap, 4, 1)) continue
            expect(Math.abs(p.scale - previous)).toBeGreaterThan(0.0199)
            previous = p.scale
          }
        }
        // The heavier the load, the longer the frames. Every reduction helps.
        for (let t = 0; t < load;) {
          const gap = 17 + 12 * p.scale ** 2
          t += gap
          watch(gap, gap)
        }
        watch(23000 + ((i * 4300) % 17000), 1000 / 60)
      }
      drive(p, 60000, 1000 / 60, 4, 1)
      expect(p.scale).toBe(1)
    }
  })

  it('only raises resolution after sustained headroom and respects the display limit', () => {
    const p = new FramePacing()
    drive(p, 3500, 1000 / 60)
    expect(p.scale).toBe(1)
    drive(p, 18000, 1000 / 60)
    expect(p.scale).toBeCloseTo(1.24)
    drive(p, 10000, 1000 / 60, 3, 1)
    expect(p.scale).toBeLessThanOrEqual(1)
  })
  it('backs off at persistently uneven 48 fps and locks out repeated upgrades', () => {
    const p = new FramePacing()
    drive(p, 4700, 1000 / 60)
    const high = p.scale
    expect(high).toBeGreaterThan(1)
    for (let i = 0; i < 190; i++) p.record(i % 4 === 0 ? 1000 / 30 : 1000 / 60, 5, 1.24)
    expect(p.scale).toBeLessThan(high)
    const down = p.scale
    drive(p, 10000, 1000 / 60)
    expect(p.scale).toBe(down)
    drive(p, 36000, 1000 / 60)
    expect(p.scale).toBeGreaterThan(down)
  })
  it('records a long hitch without downscaling or hiding it from the report', () => {
    const p = new FramePacing()
    drive(p, 1000, 1000 / 60)
    p.record(610, 3, 1.24)
    expect(p.stats.maxMs).toBe(610)
    expect(p.stats.over50).toBe(1)
    expect(p.stats.fps).toBeLessThan(45)
    expect(p.stats.p95).toBeCloseTo(16.7)
    expect(p.scale).toBe(1)
  })
  it('keeps detail on a CPU-bound scene, in intentionally throttled menus and on a capped display', () => {
    const p = new FramePacing()
    drive(p, 15000, 23, 21)
    expect(p.scale).toBe(1)
    p.restart()
    for (let i = 0; i < 30; i++) p.record(250, 4, 0)
    expect(p.stats.fps).toBe(4)
    expect(p.scale).toBe(1)
    p.restart()
    drive(p, 18000, 1000 / 30)
    expect(p.scale).toBe(1)
  })
  it('retains a lower scale when the trial speeds up the actual frames', () => {
    const p = new FramePacing()
    drive(p, 3000, 27)
    expect(p.scale).toBeLessThan(1)
    drive(p, 4400, 20)
    expect(p.scale).toBeLessThan(0.92)
    expect(p.scale).toBeGreaterThanOrEqual(0.72)
  })
  it('reaches the display limit in two changes within nine seconds', () => {
    const p = new FramePacing()
    const changes: [number, number][] = []
    for (let t = 0; t < 60000; t += 1000 / 60)
      if (p.record(1000 / 60, 4, 1.24)) changes.push([t, p.scale])
    expect(changes.map(([, scale]) => scale)).toEqual([1.12, 1.24])
    expect(changes[1][0]).toBeLessThan(9000)
  })
  it('returns to the proven level and retries a level that is too costly less and less often', () => {
    const p = new FramePacing()
    const drops: number[] = []
    let changes = 0
    // 1.12 holds 60 Hz. At 1.24 every fourth frame misses its deadline.
    for (let t = 0, i = 0; t < 1200000; i++) {
      const ms = p.scale > 1.2 && i % 4 === 0 ? 1000 / 30 : 1000 / 60
      t += ms
      const before = p.scale
      if (!p.record(ms, 5, 1.24)) continue
      changes++
      if (p.scale < before) {
        expect(p.scale).toBeCloseTo(1.12)
        drops.push(t)
      }
    }
    const waits = drops.slice(1).map((t, i) => t - drops[i])
    expect(waits.length).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < 4; i++) expect(waits[i]).toBeGreaterThan(waits[i - 1] * 1.5)
    expect(Math.max(...waits)).toBeLessThan(370000)
    expect(changes).toBeLessThanOrEqual(16)
    expect(p.scale).toBeGreaterThanOrEqual(1.12)
  })
  it.each([false, true])('restores CSS resolution promptly after heavier load (pause: %s)', (pause) => {
    const p = pressed()
    // Repeated failed upgrades have made another high-resolution attempt expensive.
    // The following, heavier section forces the resolution below one physical pixel per CSS pixel.
    ride(p, 18000, 0.95)
    expect(p.scale).toBeLessThan(1)
    if (pause) p.restart()
    const changes = ride(p, 45000)
    expect(changes.some(({ scale }) => scale >= 1)).toBe(true)
  })

  it('keeps the proven level through a pause', () => {
    const p = new FramePacing()
    drive(p, 9000, 1000 / 60)
    expect(p.scale).toBeCloseTo(1.24)
    p.restart()
    drive(p, 2000, 48, 4, 0)
    p.restart()
    expect(p.scale).toBeCloseTo(1.24)
    for (let i = 0; p.scale > 1.2 && i < 400; i++) p.record(i % 4 === 0 ? 1000 / 30 : 1000 / 60, 5, 1.24)
    expect(p.scale).toBeCloseTo(1.12)
  })
  it('returns to the top level soon after each of several separate heavy stretches', () => {
    const p = new FramePacing()
    ride(p, 200000)
    for (let i = 0; i < 6; i++) {
      ride(p, 10000, 1.12)
      expect(p.scale).toBeCloseTo(1.12)
      expect(recovery(p)).toBeLessThan(30000)
    }
    // A longer stretch that reaches below CSS resolution, then a light ride.
    ride(p, 60000, 0.95)
    expect(p.scale).toBeLessThan(1)
    expect(recovery(p)).toBeLessThan(45000)
  })
  it('forgets the long wait of sustained pressure once the top level has held for a minute', () => {
    const p = pressed()
    expect(recovery(p)).toBeLessThan(370000)
    expect(p.scale).toBeCloseTo(1.24)
    ride(p, 65000)
    ride(p, 10000, 1.12)
    expect(p.scale).toBeCloseTo(1.12)
    expect(recovery(p)).toBeLessThan(30000)
  })
  it('does not lengthen the wait when a pause cuts the check of a reduction short', () => {
    const p = pressed()
    expect(recovery(p)).toBeLessThan(370000)
    // Three seconds of throttling lower the level. The rider pauses at once.
    for (let i = 0; p.scale > 1.2 && i < 400; i++) p.record(1000 / 30, 5, 1.24)
    expect(p.scale).toBeCloseTo(1.12)
    p.restart()
    drive(p, 5000, 48, 4, 0)
    p.restart()
    expect(recovery(p)).toBeLessThan(30000)
  })
  it('keeps the long wait through a pause once the reduction has proven right', () => {
    const p = pressed()
    p.restart()
    drive(p, 5000, 48, 4, 0)
    p.restart()
    expect(ride(p, 60000, 1.12)).toEqual([])
  })
  it('gives the top level back in a fixed 30 Hz mode without lengthening later waits', () => {
    const p = new FramePacing()
    ride(p, 100000)
    const levels: number[] = []
    for (let t = 0; t < 300000; t += 1000 / 30) if (p.record(1000 / 30, 5, 1.24)) levels.push(p.scale)
    // One short trial and its return at most every 30 seconds.
    expect(levels.length).toBeGreaterThanOrEqual(2)
    expect(levels.length).toBeLessThanOrEqual(20)
    levels.forEach((scale, i) => expect(scale).toBeCloseTo(i % 2 ? 1.24 : 1.12))
    ride(p, 40000)
    expect(p.scale).toBeCloseTo(1.24)
    ride(p, 10000, 1.12)
    expect(p.scale).toBeCloseTo(1.12)
    expect(recovery(p)).toBeLessThan(30000)
  })
  it('keeps the finer steps for a GPU below CSS resolution', () => {
    const p = new FramePacing()
    drive(p, 3000, 27)
    expect(p.scale).toBeCloseTo(0.91)
    drive(p, 3000, 1000 / 60)
    expect(p.scale).toBeCloseTo(0.91)
    drive(p, 21000, 1000 / 60)
    expect(p.scale).toBeCloseTo(0.97)
  })
  it('tolerates restarts and invalid clock deltas', () => {
    const p = new FramePacing()
    for (const delta of [0, -5, Infinity, NaN]) p.record(delta, 0, 1.24)
    expect(p.stats.fps).toBe(0)
    drive(p, 2500, 1000 / 60)
    p.restart()
    drive(p, 2500, 1000 / 60)
    expect(p.scale).toBe(1)
    expect(p.stats.fps).toBe(60)
  })

  it.each([
    [24, 0.8],
    [20, 0.9],
    [34, 1],
  ])('tries reductions without effect less and less often (%d ms, fixed share %d)', (ms, fixed) => {
    const p = new FramePacing()
    const { changes } = work(p, 600000, ms, fixed)
    expect(changes.length).toBeGreaterThanOrEqual(2)
    expect(changes.length).toBeLessThanOrEqual(10)
    expect(p.scale).toBe(1)
    // The long wait belongs to that load. After relief a GPU load is reduced again.
    work(p, 6000, 10, 0.3)
    expect(work(p, 15000, 30, 0.1).changes.some(({ scale }) => scale < 1)).toBe(true)
  })

  it('reduces a clearly heavier load soon, even after many reductions without effect', () => {
    const p = new FramePacing()
    work(p, 600000, 24, 0.9)
    expect(p.scale).toBe(1)
    expect(work(p, 40000, 45, 0.1).changes.some(({ scale }) => scale < 1)).toBe(true)
    expect(p.scale).toBeLessThan(0.9)
  })

  it('responds when missed frames become common even though p90 stays at 33 ms', () => {
    const p = windowed(1440, 820, 2)
    work(p, 600000, 20, 0.9)
    expect(p.scale).toBe(1)
    // 50 -> 33 fps without an easy stretch. p90 alone sees no change.
    const { changes, fps } = work(p, 60000, 30, 0.1)
    expect(changes.some(({ scale }) => scale < 0.8)).toBe(true)
    expect(fps).toBeGreaterThan(50)
  })

  it('rechecks the GPU within four minutes even if the new bottleneck costs the same', () => {
    const p = windowed(1440, 820, 2)
    work(p, 600000, 30, 1)
    expect(p.scale).toBe(1)
    const { changes } = work(p, 240000, 30, 0.1)
    expect(changes.some(({ scale }) => scale < 0.8)).toBe(true)
  })

  it('does not mistake single long pauses for a change in sustained frame cost', () => {
    const p = windowed(1440, 820, 2)
    let changes = 0
    for (let minute = 0; minute < 20; minute++) {
      for (let third = 0; third < 3; third++) {
        changes += work(p, 19700, 20, 1).changes.length
        if (p.record(300, 4, 1.24)) changes++
      }
    }
    expect(changes).toBeLessThanOrEqual(18)
  })

  it('does not try more often than every 30 seconds when a frame limit comes and goes', () => {
    const p = new FramePacing()
    work(p, 20000, 8, 0.3)
    let changes = 0
    for (let i = 0; i < 30; i++) {
      for (let t = 0; t < 10000; t += 1000 / 30) changes += p.record(1000 / 30, 4, 1.24) ? 1 : 0
      changes += work(p, 10000, 8, 0.3).changes.length
    }
    expect(changes).toBeLessThanOrEqual(2 * 20 + 2)
  })

  it.each([
    [25, 0.2],
    [24, 0.4],
    [26, 0.3],
    [28, 0.2],
  ])('settles below CSS resolution instead of swinging (%d ms, fixed share %d)', (ms, fixed) => {
    const p = new FramePacing()
    work(p, 120000, ms, fixed)
    const settled = work(p, 480000, ms, fixed)
    expect(settled.changes.length).toBeLessThanOrEqual(12)
    expect(settled.fps).toBeGreaterThan(55)
    expect(p.scale).toBeLessThan(1)
    // Sixty frames per second look the same with and without headroom. The next
    // attempt must therefore come soon enough on its own.
    const back = work(p, 120000, 9, 0.3).changes.find(({ scale }) => scale >= 1)
    expect(back?.at ?? Infinity).toBeLessThan(115000)
  })

  it('returns to the last level that held below CSS resolution', () => {
    const p = new FramePacing()
    work(p, 12000, 30, 0.3)
    expect(p.scale).toBeCloseTo(0.72)
    const levels = ride(p, 60000, 0.8).map(({ scale }) => Math.round(scale * 100) / 100)
    expect(levels.slice(0, 3)).toEqual([0.78, 0.84, 0.78])
    expect(p.scale).toBeCloseTo(0.78)
  })

  it('does not count a heavy stretch below CSS resolution as a failed raise', () => {
    const p = new FramePacing()
    for (let i = 0; i < 6; i++) {
      work(p, 18000, 25, 0.2)
      expect(p.scale).toBeLessThan(0.9)
      const back = work(p, 60000, 9, 0.3).changes.find(({ scale }) => scale >= 1)
      expect(back?.at ?? Infinity).toBeLessThan(45000)
    }
  })

  it('keeps reducing when a heavy stretch starts right after a raise', () => {
    for (let delay = 500; delay < 9000; delay += 850) {
      const p = new FramePacing()
      work(p, 12000, 32, 0.2)
      expect(p.scale).toBeLessThan(0.9)
      let before = p.scale
      for (let i = 0; p.scale <= before && i < 600; i++) {
        before = Math.min(before, p.scale)
        work(p, 100, 8, 0.3)
      }
      work(p, delay, 8, 0.3)
      expect(work(p, 40000, 24, 0.6).fps).toBeGreaterThan(47)
      expect(p.scale).toBeLessThan(0.8)
    }
  })

  it('keeps the affordable pixel count of a weak GPU when the window changes by one pixel', () => {
    const p = windowed(1440, 820, 2)
    work(p, 120000, 30, 0.3)
    expect(p.scale).toBeCloseTo(0.72)
    p.changeDisplay(1440, 819, 2)
    expect(p.scale).toBeCloseTo(0.72, 2)
    const after = work(p, 10000, 30, 0.3)
    expect(after.fps).toBeGreaterThan(48)
    expect(after.changes).toEqual([])
  })

  it('does not climb while a window is dragged smaller and larger again', () => {
    const p = windowed(1440, 820, 2)
    work(p, 120000, 30, 0.3)
    for (let i = 0; i < 40; i++) {
      p.changeDisplay(i % 2 ? 1440 : 1200, 820, 2)
      work(p, 500, 30, 0.3)
      expect(p.scale * Math.sqrt(i % 2 ? 1 : 1200 / 1440)).toBeLessThan(0.73)
    }
    expect(p.scale).toBeCloseTo(0.72)
  })

  it.each([1, 2])('is sharp at once when a weak GPU leaves a 4K window (density %i)', (density) => {
    const p = windowed(3840, 2160, density)
    work(p, 60000, 60, 0.3, autoLimit(3840, 2160, density))
    expect(p.scale).toBeCloseTo(0.5)
    p.changeDisplay(1440, 820, density)
    expect(p.scale).toBe(1)
  })
})
