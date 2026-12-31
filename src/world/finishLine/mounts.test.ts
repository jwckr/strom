import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import streets from '../../eichkamp/streets.json'
import { track } from '../../eichkamp/pavement'
import { circuits, type Circuit } from '../course'
import { wrap, type XYZ } from '../path'
import { photoRoom } from '../photoCamera'
import { rideCamera } from '../rideCamera'
import { trafficSpace } from './traffic.fixture'
import { mounts } from './mounts'
import { strip } from './model'
import { banner, plate, readMounts, type Mount, type Side } from './placement'
import { carriageway } from './profile'
import { finishSurveys } from './terrain.fixture'

// Needs the result of survey.test.ts. STROM_FINISH_WRITE=1 replaces the table, otherwise it is checked.
const folder = process.env.STROM_FINISH_OUT ?? ''
const cells = 320,
  step = 0.05,
  low = 1,
  high = 2,
  overhead = 4

/** What the triangles leave free, minus road, traffic, pedestrians and every path of a camera. */
function occupancy(course: Circuit, name: string) {
  const read = (kind: string) => readFileSync(join(folder, `${name}.${kind}`))
  const solid = new Uint8Array(read('solid'))
  const heights = (kind: string) => new Float32Array(new Uint8Array(read(kind)).buffer)
  const floor = heights('floor'),
    deck = heights('deck')
  const people: number[][] = JSON.parse(read('people').toString())
  const n = course.points.length
  function mark(i: number, from: number, to: number, bits = low | high) {
    const row = wrap(i, n) * cells
    const a = Math.max(0, Math.floor(from / step + cells / 2))
    const b = Math.min(cells, Math.ceil(to / step + cells / 2))
    for (let j = a; j < b; j++) solid[row + j] |= bits
  }
  // Riding line in 8 m cells, to find the segments beside a point.
  const near = new Map<string, number[]>()
  course.points.forEach((p, i) => {
    for (const dx of [-8, 0, 8])
      for (const dz of [-8, 0, 8]) {
        const key = Math.floor((p.x + dx) / 8) + ',' + Math.floor((p.z + dz) / 8)
        const list = near.get(key)
        if (list) list.push(i)
        else near.set(key, [i])
      }
  })
  function body({ x, z }: Pick<XYZ, 'x' | 'z'>, half: number) {
    for (const i of near.get(Math.floor(x / 8) + ',' + Math.floor(z / 8)) ?? []) {
      const p = course.points[i],
        q = course.points[(i + 1) % n]
      const length = Math.hypot(q.x - p.x, q.z - p.z)
      const dx = (q.x - p.x) / length,
        dz = (q.z - p.z) / length
      const along = (x - p.x) * dx + (z - p.z) * dz
      if (along < -0.6 || along > length + 0.6) continue
      const right = (z - p.z) * dx - (x - p.x) * dz
      mark(i, right - half, right + half)
    }
  }
  for (let i = 0; i < n; i++)
    for (const s of [course.distances[i], (course.distances[i] + course.distances[i + 1]) / 2]) {
      const { left, right } = carriageway(course, s)
      // The railings leave less room on a bridge. Hug them, and keep clear of the cars behind them.
      const bridge = course.viaduct(s)
      const reserve = bridge ? -0.25 : 0.15
      mark(i, left - reserve, right + reserve)
      if (bridge) {
        const edge = {
          city: 2.8,
          north: 2.8,
          long: 2.4,
          havel: 3.6,
          haxterberg: 3.6,
          grafenberg: 3.6,
          seentour: 3.6,
        }[course.id]
        mark(i, -8, -edge)
        mark(i, edge, 8)
      } else {
        mark(i, -8, left - 4.2)
        mark(i, right + 4.2, 8)
      }
      mark(i, -photoRoom(course, s, false) - 0.1, photoRoom(course, s, true) + 0.1)
    }
  for (const view of ['chase', 'side', 'wide'] as const)
    for (const reduced of [false, true])
      for (let s = 0, i = 0; s < course.length; s++) {
        const p = course.at(s)
        const { eye } = rideCamera(course, s, view, reduced)
        const at = s + (eye.x - p.x) * p.dx + (eye.z - p.z) * p.dz
        const q = course.at(at)
        const right = (eye.z - q.z) * q.dx - (eye.x - q.x) * q.dz
        while (course.distances[i + 1] <= wrap(at, course.length)) i++
        while (course.distances[i] > wrap(at, course.length)) i--
        mark(i, right - 0.18, right + 0.18)
      }
  trafficSpace(course).forEach((row, i) => {
    for (const { left, right } of row) mark(i, left, right)
  })
  for (const line of people)
    for (let k = 0; k < line.length; k += 2) {
      const [x, z, u = x, v = z] = line.slice(k)
      const count = Math.ceil(Math.hypot(u - x, v - z)) + 1
      for (let t = 0; t < count; t++)
        body({ x: x + ((u - x) * t) / count, z: z + ((v - z) * t) / count }, 0.45)
    }
  // Cars around Eichkamp. The first two streets carry both directions.
  if (course.id === 'havel')
    streets.paths.forEach((coords, i) => {
      const path = track(coords)
      for (let s = 0; s < path.length; s += 1.5) body(path.position(s), [4.1, 2.6, 1.3, 1.3][i])
    })
  const range = (i: number, from: number, to: number, bits: number) => {
    const a = Math.floor(from / step + cells / 2 + 1e-6),
      b = Math.ceil(to / step + cells / 2 - 1e-6)
    if (a < 0 || b > cells) return false
    for (let j = a; j < b; j++) if (solid[i * cells + j] & bits) return false
    return true
  }
  const built = (i: number) => {
    const s = course.distances[wrap(i, n)]
    return course.viaduct(s) || course.quayside(s)
  }
  /** Lowest surface beneath the base plate. */
  function support(heights: Float32Array, row: number, pole: number) {
    let least = Infinity
    const last = Math.floor((pole + plate.half) / step + cells / 2)
    for (let j = Math.floor((pole - plate.half) / step + cells / 2); j <= last; j++)
      least = Math.min(least, heights[row * cells + j] ?? -9)
    return least
  }
  /** Whether a mast may stand anywhere in this segment, with the next ones as reserve. */
  function free(i: number, side: Side, { centre, width, raised, lowered }: Mount) {
    if (lowered && course.id !== 'seentour') return false
    const upper = lowered ? high : high | overhead
    const c = side * centre,
      half = width / 2 + 0.05
    const pole = c + (raised ? -side : side) * (width / 2 + banner.pole)
    for (const d of [-1, 0, 1]) {
      const row = wrap(i + d, n)
      if (!range(row, c - half, c + half, raised ? upper : low | upper)) return false
      if (!range(row, pole - 0.05, pole + 0.05, low | upper)) return false
      if (support(floor, row, pole) < (raised ? -0.3 : -2)) return false
      // On a bridge, its ramps and the quay the foot is level with the road. The terrain beside them
      // does not count: it lies lower, and differs without the data package.
      // One segment beyond has to carry as well, as the paving of the quay tapers off at its ends.
      if ([-1, 0, 1, 2].some((k) => built(row + k)) && support(deck, row, pole) < -plate.down)
        return false
    }
    return true
  }
  return { n, free, floor }
}

const kinds = [
  { kind: 'w', width: banner.wide, raised: false, cost: 0 },
  { kind: 's', width: banner.slim, raised: false, cost: 0.35 },
  { kind: 'r', width: banner.slim, raised: true, cost: 1.5 },
  { kind: 'u', width: banner.slim, raised: false, lowered: true, cost: 2 },
]
const options = kinds.flatMap(({ cost, ...kind }) =>
  Array.from({ length: 58 }, (_, i) => {
    const centre = (17 + i) / 10
    return { ...kind, centre, from: 0, cost: cost + 0.35 * Math.max(0, centre - 3) }
  }),
)

/** Cheapest sequence of places along the lap: near the road, and with few changes. */
function plan(
  course: Circuit,
  side: Side,
  { n, free }: Pick<ReturnType<typeof occupancy>, 'n' | 'free'>,
) {
  const none = options.length,
    change = 9
  let costs = new Float64Array(none + 1)
  const back: Int16Array[] = []
  for (let i = 0; i < n; i++) {
    let best = 0
    for (let k = 1; k <= none; k++) if (costs[k] < costs[best]) best = k
    const next = new Float64Array(none + 1),
      from = new Int16Array(none + 1)
    for (let k = 0; k <= none; k++) {
      const own = k === none ? 40 : free(i, side, options[k]) ? options[k].cost : Infinity
      const stay = costs[k] <= costs[best] + change
      from[k] = stay ? k : best
      next[k] = own + (stay ? costs[k] : costs[best] + change)
    }
    back.push(from)
    costs = next
  }
  let k = costs.indexOf(Math.min(...costs))
  const row: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    row[i] = k === none ? '-' : Math.round(options[k].centre * 10) + options[k].kind
    k = back[i][k]
  }
  return row
    .map((entry, i) => (entry === row[i - 1] ? '' : Math.round(course.distances[i]) + ':' + entry))
    .filter(Boolean)
    .join(' ')
}

const write = !!folder && !!process.env.STROM_FINISH_WRITE
const found: Record<string, Record<string, string>> = {}
describe.each(Object.values(circuits))('$title', (course) => {
  it.skipIf(!existsSync(join(folder, course.id + '.solid')))(
    'keeps every mast in surveyed free space',
    () => {
      const surveys = finishSurveys(course).map((name) => occupancy(course, name))
      const survey = {
        n: course.points.length,
        free: (i: number, side: Side, mount: Mount) => surveys.every((s) => s.free(i, side, mount)),
      }
      if (write) found[course.id] = { left: plan(course, -1, survey), right: plan(course, 1, survey) }
      const tables = write ? found[course.id] : mounts[course.id]
      for (const [name, side] of [
        ['left', -1],
        ['right', 1],
      ] as const) {
        const list = readMounts(tables[name])
        list.forEach((mount, k) => {
          if (!mount.width) return
          const to = list[k + 1]?.from ?? course.length
          course.distances.slice(0, -1).forEach((s, i) => {
            if (s >= mount.from - 0.5 && s < to - 0.5)
              expect(survey.free(i, side, mount), `${name} ${s.toFixed(0)} m`).toBe(true)
          })
        })
      }
      // The strip follows the pavement of the course. Nothing else may lie on top of it.
      let peak = -9
      for (let i = 0; i < survey.n; i++) {
        const road = carriageway(course, course.distances[i])
        for (let r = road.left + strip.sides; r < road.right - strip.sides; r += step)
          for (const { floor } of surveys)
            peak = Math.max(peak, floor[i * cells + Math.floor(r / step + cells / 2)] - road.height(r))
      }
      expect(peak).toBeLessThan(strip.relief)
    },
  )
})
// Like the crowd survey, allow refreshing one course with -t.
if (write)
  afterAll(() => {
    if (!Object.keys(found).length) return
    const rows = Object.entries({ ...mounts, ...found }).map(([id, sides]) => {
      const text = (list: string) =>
        list
          .replace(/(.{1,88})(?: |$)/g, (_, part) => `      '${part} ' +\n`)
          .replace(/ ' \+\n$/, "',\n")
      return `  ${id}: {\n    left:\n${text(sides.left)}    right:\n${text(sides.right)}  },\n`
    })
    const file = new URL('./mounts.ts', import.meta.url)
    writeFileSync(
      file,
      `import type { RouteId } from '../course'\n\n` +
        `// Generated by mounts.test.ts from a survey of the complete scenes. See README.md.\n` +
        `export const mounts: Record<RouteId, { left: string; right: string }> = {\n${rows.join('')}}\n`,
    )
  })
