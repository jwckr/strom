import { expect, test } from 'vitest'
import { brochure } from './brochure'
import { cycleFrames, framesPerSecond, lightFrame, nextBeat, rideClock } from '../../entdecken/film'
import { readTracks } from '../../entdecken/lights'
import { pose, rpm } from '../../entdecken/frame'
import { scenes } from '../../entdecken/scenes'
import routes from '../../entdecken/routes.json'

test('the seven outlines, starts, lengths and climbs come from the selectable rides', () => {
  expect(routes).toEqual(brochure())
  expect(routes.map((r) => r.id)).toEqual([
    'city',
    'north',
    'long',
    'havel',
    'haxterberg',
    'grafenberg',
    'seentour',
  ])
  for (const { x, y, d } of routes) {
    expect(d.startsWith('M' + x + ' ' + y + 'L')).toBe(true)
    expect(d.endsWith('Z')).toBe(true)
    const points = [...d.matchAll(/[ML](\d+) (\d+)/g)]
    expect(points.length).toBeGreaterThan(30)
    for (const [, u, v] of points) {
      expect(+u).toBeGreaterThan(8)
      expect(+u).toBeLessThan(472)
      expect(+v).toBeGreaterThan(8)
      expect(+v).toBeLessThan(372)
    }
  }
})

test('the road and the pedals meet again after each loop, including a skipped frame', () => {
  const seconds = cycleFrames / framesPerSecond
  expect((seconds * rpm) / 60).toBe(19)
  let time = 0
  for (let n = 0; n < cycleFrames * 3; n++) {
    if (n === cycleFrames - 1) continue
    time = nextBeat(time, (n % cycleFrames) / framesPerSecond)
    expect(time).toBeCloseTo(n / framesPerSecond, 8)
    expect(lightFrame((n % cycleFrames) / framesPerSecond)).toBe(n % cycleFrames)
  }
  expect(lightFrame(-0.01)).toBe(0)
  expect(lightFrame(seconds)).toBe(cycleFrames - 1)
})

test('a change of camera can start on any revolution without winding the rider back to the start', () => {
  for (const previous of [0, 0.38, 5.67, 14.99, 300.38, 601.4]) {
    for (const target of [0.1, 5, 14.35, 14.93]) {
      const chosen = nextBeat(previous, target)
      expect(Math.abs(chosen - previous)).toBeLessThanOrEqual(30 / rpm)
      expect(Math.cos(pose(chosen).phase)).toBeCloseTo(Math.cos(pose(target).phase), 8)
    }
  }
})

test('a bad light sample affects only its own shot', () => {
  const ok = {
    direction: [1, 0, 0],
    sun: [1, 2, 3],
    sky: [1, 1, 1],
    ground: [0.3, 0.3, 0.2],
    lamp: [0, 0, 0],
    lampDirection: [0, 1, 0],
    exposure: 1,
    tail: 0,
  }
  const track = () => Array.from({ length: cycleFrames }, () => ({ ...ok }))
  const data = Object.fromEntries(scenes.map(({ id }) => [id, track()]))
  data.rhein[2].direction = [Number.NaN, 0, 0]
  data.messedamm.pop()
  const result = readTracks(data)
  expect(result.map((r) => r?.length)).toEqual([undefined, 450, 450, undefined])
  expect(readTracks(null)).toEqual(scenes.map(() => undefined))
})

test('a late second camera cannot spin the pedals backwards, even across a loop', () => {
  const tick = rideClock()
  const b = {},
    a = {}
  let time = tick(a, 0)
  for (let i = 1; i < 510; i++) {
    const source = i < 22 ? a : b
    const stamp = ((i < 22 ? i : i - 10) % cycleFrames) / framesPerSecond
    const now = tick(source, stamp)
    const step = now - time
    expect(step).toBeGreaterThanOrEqual(0)
    expect(step).toBeLessThan(1.17 / framesPerSecond)
    if (i > 100) expect(Math.sin(pose(now).phase)).toBeCloseTo(Math.sin(pose(stamp).phase), 7)
    expect(tick(source, stamp)).toBe(now)
    time = now
  }
})

test('a new camera starts on its poster and picks up the outgoing pedal stroke', () => {
  // Opposite crank angles are the worst case for the transition. Sample
  // every possible handoff in one 15-second film, including the loop.
  let largestStep = 0,
    smallestStep = Infinity,
    error = 0
  for (let at = 0; at < cycleFrames; at++) {
    const next = {}
    const tick = rideClock()
    const previous = {}
    let time = tick(previous, 0)
    for (let i = 1; i <= at; i++) time = tick(previous, i / framesPerSecond)
    if (tick(next, 0) !== time) throw new Error('New camera moved the crank on frame zero')
    for (let i = 1; i <= 3 * framesPerSecond; i++) {
      const now = tick(next, i / framesPerSecond)
      largestStep = Math.max(largestStep, now - time)
      smallestStep = Math.min(smallestStep, now - time)
      time = now
    }
    error = Math.max(error, Math.abs(nextBeat(time, 3) - time))
  }
  expect(smallestStep).toBeGreaterThan(0.83 / framesPerSecond)
  expect(largestStep).toBeLessThan(1.17 / framesPerSecond)
  expect(error).toBeLessThan(1e-6)
})
