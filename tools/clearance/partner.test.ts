import { Texture, TextureLoader } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { circuits, type Circuit } from '../../src/world/course'
import { bankAngle, bendAt } from '../../src/world/cornering'
import { besideAt, FASTEST, figure } from '../../src/world/partnerLane'
import { offset, Path } from '../../src/world/path'
import { berlinVehicles, berlinVisitors } from '../encounters/berlin'
import { player } from '../encounters/bikes'
import { groundFor } from '../encounters/ground'
import { paderbornVisitors } from '../encounters/paderborn'
import { people } from '../encounters/people'
import { sweep, type Sweep } from '../encounters/sweep'
import { bridges, ferry, ships } from '../encounters/vehicles'
import { rider } from './inspection'

/*
 * The sweeps of tools/encounters along the line of a partner beside the player. Static scenery is covered
 * by photoRoom, which live.test.ts compares with every triangle. Run one course at a time with -t.
 * STROM_PARTNER_BANDS=1 prints the bands for `passers` in src/world/partnerLane.ts.
 */

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Right edge of the partner in the hardest lean. Zero where nobody rides beside the player. */
function edge(course: Circuit, s: number, bankedRight = Infinity) {
  const { right } = besideAt(course, s)
  if (!right) return 0
  const lean = -Math.sin(bankAngle(bendAt(course, s), FASTEST)) * figure.height
  // Adding helmet lean to the drinking hand puts the hand at helmet height.
  // For pedestrians use both bounds. partnerLane.test.ts checks the second
  // one per vertex across all bank angles, including stops and restarts.
  return right + Math.min(figure.right + Math.max(0, lean), bankedRight)
}

/** The swept corridor is as wide as the player's. Lay its right side along the partner's right edge.
 * The rest covers the partner's left and the space between both bikes. */
function corridor(course: Circuit, bankedRight = Infinity) {
  const n = Math.ceil(course.length / 2)
  return new Path(
    Array.from({ length: n }, (_, i) => {
      const s = (i * course.length) / n
      return offset(course.at(s, 3.8), Math.max(0, edge(course, s, bankedRight) - rider.right))
    }),
  )
}

/** Closest space used by anyone on the right of the riding line, for every metre of the lap. */
function closest(course: Circuit) {
  const n = Math.ceil(course.length)
  const near = new Float32Array(n).fill(Infinity)
  const cells = new Map<string, number[]>()
  const cell = (v: number) => Math.floor(v / 6)
  const line = Array.from({ length: n }, (_, i) => course.at((i * course.length) / n, 3.8))
  line.forEach((p, i) => {
    const key = cell(p.x) + ',' + cell(p.z)
    const list = cells.get(key)
    if (list) list.push(i)
    else cells.set(key, [i])
  })
  const walk: Sweep['walk'] = (_, a, b, radius) => {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.4) + 1
    for (let k = 0; k <= steps; k++) {
      const x = a.x + ((b.x - a.x) * k) / steps,
        y = a.y + ((b.y - a.y) * k) / steps,
        z = a.z + ((b.z - a.z) * k) / steps
      for (let u = -1; u <= 1; u++)
        for (let v = -1; v <= 1; v++)
          for (const i of cells.get(cell(x) + u + ',' + (cell(z) + v)) ?? []) {
            const p = line[i]
            const along = (x - p.x) * p.dx + (z - p.z) * p.dz
            const right = (z - p.z) * p.dx - (x - p.x) * p.dz
            // Another deck, another stretch of the lap or the left side of the path.
            if (right < 0 || Math.abs(along) > radius || Math.abs(y - p.y) > 2.5) continue
            // The closest point may lie between two metres of the lap.
            const beyond = Math.max(0, Math.abs(along) - 0.5)
            near[i] = Math.min(near[i], right - Math.sqrt(radius ** 2 - beyond ** 2))
          }
    }
  }
  return { near, walk }
}

function bands(near: Float32Array) {
  const list: [number, number, number][] = []
  near.forEach((d, i) => {
    if (d > 2.15) return
    const room = Math.floor(d * 20) / 20
    const last = list.at(-1)
    if (last && i - last[1] <= 14 && Math.abs(last[2] - room) <= 0.151) {
      last[1] = i
      last[2] = Math.min(last[2], room)
    } else list.push([i, i, room])
  })
  return list.map(([a, b, room]) => `[${a - 2}, ${b + 2}, ${room}]`).join(', ')
}

it('Haxterberg detects a runner entering only the second lane in the Almetal bend', () => {
  const course = circuits.haxterberg
  const p = course.ride(15420.6, 3.8)
  expect(besideAt(course, p.distance).clear).toBe(1)
  const both = corridor(course, player.right)
  // Follow the tangent at the runner's 3.40 m offset, then move the same segment
  // 20 cm inwards. It must still be safe for someone riding alone.
  const pass = (path: Path, right: number, up = -0.09) =>
    sweep(path, (test) =>
      test.walk('runner', offset(p, right, up, -1), offset(p, right, up, 1), 1.05, 2.2),
    )
  expect(() => pass(course, 3.2)).not.toThrow()
  expect(() => pass(both, 3.2)).toThrow(/runner/)
  expect(() => pass(both, 3.2, 4)).not.toThrow()
  expect(() => pass(both, 3.4)).not.toThrow()
})

describe.each(Object.values(circuits))('partner beside the player on $title', (course) => {
  it.runIf(course.region === 'paderborn' || course.id === 'grafenberg')(
    'keeps the second rider inside the bridge rails',
    () => {
      for (let d = 0; d < course.length; d += 1) expect(edge(course, d)).toBeLessThan(3.3 - 0.6)
    },
  )

  // The lake loop has cyclists but no pedestrian or vehicle stages.
  if (course.id === 'seentour') return
  it('stays clear of walkers, visitors and fans', async () => {
    const ground = await groundFor(course)
    vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture<HTMLImageElement>())
    const context = new Proxy({}, { get: () => () => {} })
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) })
    const { near, walk } = closest(course)
    let visited = 0
    sweep(corridor(course, player.right), (test) => {
      const both: Sweep = {
        place: test.place,
        walk(...step) {
          visited++
          walk(...step)
          // The sweep boxes in a path. For someone standing, its corners are far outside the circle.
          const [, a, b] = step
          if (a.x !== b.x || a.z !== b.z) test.walk(...step)
        },
      }
      if (course.id === 'havel') berlinVisitors(course, ground, both)
      else if (course.id === 'haxterberg') paderbornVisitors(course, both)
      else people(course, ground, both)
    })
    expect(visited).toBeGreaterThan(50)
    if (process.env.STROM_PARTNER_BANDS) console.info(course.id, bands(near))
    let least = Infinity,
      where = 0
    near.forEach((d, i) => {
      const s = (i * course.length) / near.length
      const right = edge(course, s, player.right)
      if (!right || d - right >= least) return
      least = d - right
      where = i
    })
    console.info(course.id, 'closest person', least.toFixed(3), 'm at', where)
    expect(Number.isFinite(least)).toBe(true)
    expect(least, `${where}`).toBeGreaterThan(-1e-3)
  }, 60_000)

  // Paderborn and Grafenberg have parked cars only. live.test.ts covers them with the other fixed objects.
  it.skipIf(course.region === 'paderborn' || course.id === 'grafenberg')(
    'stays clear of cars, trams, trains, the ferry and ships',
    async () => {
      const ground = await groundFor(course)
      const poses = sweep(corridor(course), (test) => {
        if (course.id === 'havel') return void berlinVehicles(course, ground, test)
        bridges(course, ground, test)
        if (course.id === 'long') ferry(course, ground, test)
        ships(course, test)
      })
      expect(Object.keys(poses).length).toBeGreaterThan(3)
    },
    60_000,
  )
})
