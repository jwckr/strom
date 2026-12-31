import { expect, it } from 'vitest'
import { RideEngine } from '../ride'
import { BRAKING } from '../ride/physics'
import { LATERAL } from './cornerSpeed'
import { circuits, limitFrom, type Circuit } from './course'
import { horizontal } from './path'

const config = { weightKg: 75, bikeKg: 9, ftp: 220 }
const loop = circuits.haxterberg

function sideways(loop: Circuit, at: number, speed: number) {
  const a = loop.position(at - 7),
    b = loop.position(at),
    c = loop.position(at + 7)
  const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2
  return area < 1e-6
    ? 0
    : (speed ** 2 * 4 * area) / (horizontal(a, b) * horizontal(b, c) * horizontal(a, c))
}

it.each([
  { id: 'haxterberg', startM: 0, open: 60, bend: undefined },
  { id: 'haxterberg', startM: 6300, open: 60, bend: undefined },
  { id: 'grafenberg', startM: 15900, open: 60, bend: { at: 18502, min: 35, max: 40 } },
  { id: 'seentour', startM: 20700, open: 40, bend: { at: 21864, min: 28, max: 33 } },
] as const)(
  'brakes before tight bends on $id, starting at $startM m',
  ({ id, startM, open, bend }) => {
    const loop = circuits[id]
    const ride = new RideEngine(config, (d) => loop.gradeAt(startM + d), limitFrom(loop, startM))
    let fastest = 0
    let atBend = 0
    while (ride.frame.distanceM < loop.length + 200) {
      const before = ride.frame
      const now = ride.advance(0.25, { powerW: 250 })
      expect(before.speedMps - now.speedMps).toBeLessThan((BRAKING + 0.9) * 0.25)
      expect(sideways(loop, startM + now.distanceM, now.speedMps)).toBeLessThan(LATERAL * 1.08)
      if (bend && startM + before.distanceM < bend.at && startM + now.distanceM >= bend.at)
        atBend = now.speedMps * 3.6
      fastest = Math.max(fastest, now.speedMps)
    }
    // Limit the approach to the bend while keeping the open road fast.
    expect(fastest * 3.6).toBeGreaterThan(open)
    if (bend) {
      expect(atBend).toBeGreaterThan(bend.min)
      expect(atBend).toBeLessThan(bend.max)
    }
  },
  30_000,
)

it('leaves the four recorded loops alone', () => {
  for (const id of ['city', 'north', 'long', 'havel'] as const)
    expect(limitFrom(circuits[id], 0)).toBeUndefined()
})

it('slows a ride restored above the limit gradually and repeats exactly', () => {
  const free = new RideEngine(config, loop.gradeAt)
  while (free.frame.distanceM < 9030) free.advance(1, { powerW: 250 })
  const saved = JSON.parse(JSON.stringify(free.snapshot()))
  const rides = [0, 1].map(() => RideEngine.restore(saved, loop.gradeAt, [], loop.limitAt))
  const speed = rides[0].frame.speedMps
  for (const ride of rides) ride.advance(1, { powerW: 250 })
  expect(speed - rides[0].frame.speedMps).toBeGreaterThan(1)
  expect(speed - rides[0].frame.speedMps).toBeLessThan(BRAKING + 0.01)
  expect(rides[1].frame).toEqual(rides[0].frame)
  expect(rides[0].frame.workKj - free.frame.workKj).toBeCloseTo(0.25, 9)
})
