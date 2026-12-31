import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { bays, outlet } from '../../golzheim/profile'
import { underpasses } from '../../havel-course'
import { loadField } from '../../terrain/field'
import { north, rhine } from '../../terrain/grid'
import { scatter, strips, stride } from '../../verge/meadow'
import { clearance, forest } from '../../waldgrund/clearance'
import * as undergrowth from '../../waldgrund/scatter'
import { circuits, type Circuit } from '../course'
import { placement, plate } from '../finishLine/placement'
import { finishSurveys, terrain } from '../finishLine/terrain.fixture'
import { trafficSpace } from '../finishLine/traffic.fixture'
import { carriageway } from '../finishLine/profile'
import { havelSites } from '../havelSites'
import { offset, wrap, type Section, type XYZ } from '../path'
import { photoRoom } from '../photoCamera'
import { rideCamera } from '../rideCamera'
import { body, gather, nearest, readPointOffsets, readZones, writePoint, type Side } from './sites'
import { across, columns, grid, reach, slice, span, starts, track } from './survey.fixture'
import { obstacle, soil } from './openGround.fixture'
import { points, tracks, zones } from './zones'

const folder = process.env.STROM_CROWD_OUT ?? ''
type Place = Pick<XYZ, 'x' | 'z'>
/** Tallest plants below the feet, in metres. */
const herb = 0.2,
  sward = 0.3

/** Lists by square cell, for the few things around a point. */
function buckets<T>(size: number) {
  const cells = new Map<string, T[]>()
  return {
    add(x: number, z: number, item: T, around = 0) {
      for (let i = Math.floor((x - around) / size); i <= Math.floor((x + around) / size); i++)
        for (let j = Math.floor((z - around) / size); j <= Math.floor((z + around) / size); j++) {
          const list = cells.get(i + ',' + j)
          if (list) list.push(item)
          else cells.set(i + ',' + j, [item])
        }
    },
    at: (x: number, z: number) => cells.get(Math.floor(x / size) + ',' + Math.floor(z / size)) ?? [],
  }
}

/** Offsets of a filled disc, 10 cm apart, with their distance to the centre. */
const margin = 0.1
const disc = Array.from({ length: 15 * 15 }, (_, i) => [
  ((i % 15) - 7) / 10,
  (Math.floor(i / 15) - 7) / 10,
])
  .map(([x, z]) => ({ x, z, r: Math.hypot(x, z) }))
  .filter(({ r }) => r <= body.reach + margin + 0.01)
  .sort((a, b) => a.r - b.r)

async function site(course: Circuit, name: string, reasons: Record<string, number>) {
  const read = (kind: string) => new Uint8Array(readFileSync(join(folder, `${name}.${kind}`)))
  const solid = new Uint32Array(read('solid').buffer),
    deck = new Float32Array(read('deck').buffer)
  const people: { action: string; line: number[] }[] = JSON.parse(
    readFileSync(join(folder, `${name}.people`), 'utf8'),
  )
  const ground = await terrain(course, 'DGM1')
  const n = course.points.length
  const bikes = trafficSpace(course)
  const first = starts(course)
  const edges = buckets<number>(8)
  const frames = course.points.map((p, i) => {
    const q = course.points[(i + 1) % n]
    const length = Math.hypot(q.x - p.x, q.z - p.z)
    edges.add((p.x + q.x) / 2, (p.z + q.z) / 2, i, 12)
    return { p, dx: (q.x - p.x) / length, dz: (q.z - p.z) / length, rise: (q.y - p.y) / length, length }
  })
  /** Every cell of the survey that covers a point, with the height of its riding line. */
  function* cells({ x, z }: Place, around = edges.at(x, z)) {
    for (const i of around) {
      const { p, dx, dz, rise, length } = frames[i]
      const along = (x - p.x) * dx + (z - p.z) * dz
      const overlap = span / 2 + Math.min(along, length - along)
      if (overlap < 0) continue
      const right = (z - p.z) * dx - (x - p.x) * dz
      if (Math.abs(right) >= reach) continue
      const row = Math.min(first[i + 1] - first[i] - 1, Math.max(0, Math.floor(along / span)))
      yield {
        i,
        right,
        overlap,
        base: p.y + along * rise,
        cell: (first[i] + row) * columns + Math.floor((right + reach) / across),
      }
    }
  }

  // Plants that are too tall to stand in: every herb above the ankle, a sward only above half the shin.
  const plants = buckets<Place & { r: number }>(1)
  function plant(x: number, z: number, r: number, h: number, grass: boolean) {
    if (h > (grass ? sward : herb)) plants.add(x, z, { x, z, r }, r + 0.25)
  }
  let green: (x: number, z: number) => boolean
  const meadow = buckets<{ i: number; side: number; inner: number; outer: number }>(8)
  if (course.id === 'havel') {
    const { verges } = havelSites(course, ground)
    const clear = clearance(course, verges)
    for (let s = undergrowth.stripLength / 2; s < course.length; s += undergrowth.stripLength) {
      const data = undergrowth.scatter(course, s, ground, clear)
      for (let k = 0; k < data.length; k += undergrowth.stride)
        plant(
          data[k],
          data[k + 2],
          Math.hypot(data[k + 4], data[k + 5]),
          data[k + 8] >= undergrowth.litter ? 0.03 : data[k + 3],
          data[k + 8] < 4,
        )
    }
    green = (x, z) => clear(x, z, 0.1)
  } else if (course.region === 'paderborn' || course.id === 'grafenberg') {
    // All uncovered ground is walkable. The survey includes the paving, side roads
    // and vegetation as meshes, so the deck and solid checks below exclude them.
    green = () => true
  } else {
    for (const strip of strips(course.geography)) {
      const { x, z } = course.points[strip.index]
      const data = scatter(course.points, strip, ground, [])
      for (let k = 0; k < data.length; k += stride)
        plant(data[k], data[k + 2], 0.35, data[k + 3] * (data[k + 10] ? 1.6 : 1.2) - 0.05, !data[k + 10])
      meadow.add(x, z, { i: strip.index, ...strip }, 14)
    }
    if (course.id === 'long')
      green = (x, z) =>
        meadow.at(x, z).some(({ i, side, inner, outer }) => {
          const { p, dx, dz, length } = frames[i]
          const along = (x - p.x) * dx + (z - p.z) * dz
          const right = side * ((z - p.z) * dx - (x - p.x) * dz)
          return along >= -0.3 && along <= length + 0.3 && right > inner - 0.6 && right < outer
        })
    else {
      const area = course.id === 'north' ? north : rhine
      vi.stubGlobal(
        'fetch',
        async (path: string) =>
          new Response(new Uint8Array(readFileSync(join(process.env.STROM_ASSETS ?? 'public', path)))),
      )
      const { rgba } = await loadField(area)
      vi.unstubAllGlobals()
      green = (x, z) => {
        const u = Math.floor((x - area.X) / area.texel),
          v = Math.floor((z - area.Z) / area.texel)
        const k = 4 * (v * area.textureWidth + u)
        return rgba[k] > 110
      }
    }
  }

  // Corridors of everyone who is there already.
  const paths = buckets<Place>(2)
  for (const { line } of people)
    for (let k = 0; k < line.length; k += 2) {
      const [x, z, u = x, v = z] = line.slice(k, k + 4)
      const count = Math.ceil(Math.hypot(u - x, v - z) / 0.25) + 1
      for (let t = 0; t < count; t++) {
        const p = { x: x + ((u - x) * t) / count, z: z + ((v - z) * t) / count }
        paths.add(p.x, p.z, p, 2)
      }
    }
  const eyes = buckets<Place>(2)
  for (const view of ['chase', 'wide', 'side'] as const)
    for (const reduced of [false, true])
      for (let s = 0; s < course.length; s += 0.5) {
        const { eye } = rideCamera(course, s, view, reduced)
        eyes.add(eye.x, eye.z, eye, 1)
      }
  const spans =
    'spans' in course.geography
      ? [...course.geography.spans, ...(course.id === 'havel' ? underpasses : [])]
      : []
  const bridge = (s: number) =>
    course.viaduct(s - 30) ||
    course.viaduct(s + 30) ||
    spans.some(({ from, to }) => s > from - 30 && s < to + 30)

  const no = (why: string) => {
    reasons[why] = (reasons[why] ?? 0) + 1
    return false
  }
  type Column = { section: Section; closed: string; rooms: number[] }
  const known = new Map<number, Column>()
  function columnAt(s: number) {
    let column = known.get(s)
    if (column) return column
    if (known.size > 200) known.clear()
    const closed = bridge(s) ? 'bridge' : course.id === 'havel' && !forest(s) ? 'town' : ''
    column = {
      section: course.at(s, 3.8),
      closed,
      rooms: closed === 'bridge' ? [] : [photoRoom(course, s, false), photoRoom(course, s, true)],
    }
    known.set(s, column)
    return column
  }
  /** Whether someone can stand there. The plan asks for some more room than the check. */
  function free(s: number, right: number, spare = 0, single = false) {
    const { section, closed, rooms } = columnAt(s)
    if (closed === 'bridge') return no(closed)
    const centre = offset(section, right)
    // Only individual surveyed places may extend past the generic forest/verge limits.
    const lawn = single && soil(course.id, centre.x, centre.z)
    if (closed && !lawn) return no(closed)
    // Walls and paths extend beyond the grass polygon used to relax the surface check.
    if (single && obstacle(course.id, centre.x, centre.z)) return no('obstacle')
    const room = rooms[right > 0 ? 1 : 0]
    if (Math.abs(right) < room + body.reach + spare / 4) return no('photo')
    if (
      eyes
        .at(centre.x, centre.z)
        .some((p) => Math.hypot(p.x - centre.x, p.z - centre.z) < 0.18 + body.reach + spare / 2)
    )
      return no('camera')
    // Every pass of the course, also the way back along the dike.
    for (const i of edges.at(centre.x, centre.z)) {
      const { p, dx, dz, length } = frames[i]
      const along = (centre.x - p.x) * dx + (centre.z - p.z) * dz
      if (along < -0.6 || along > length + 0.6) continue
      const lateral = (centre.z - p.z) * dx - (centre.x - p.x) * dz
      const road = carriageway(course, course.distances[i] + along)
      if (lateral > road.left - 0.8 - spare && lateral < road.right + 0.8 + spare) return no('road')
      const clearance = body.reach + spare
      for (const { left, right } of bikes[i])
        if (lateral > left - clearance && lateral < right + clearance) return no('bike')
    }
    for (const p of paths.at(centre.x, centre.z))
      if (Math.hypot(p.x - centre.x, p.z - centre.z) < body.reach + 0.55 + spare) return no('people')
    // The few edges that can reach the space of this person.
    const around = edges.at(centre.x, centre.z).filter((i) => {
      const { p, dx, dz, length } = frames[i]
      const along = (centre.x - p.x) * dx + (centre.z - p.z) * dz
      return along > -1.3 && along < length + 1.3
    })
    const quay = course.quayside(s)
    if (quay && (!course.quayside(s - 3) || !course.quayside(s + 3))) return no('quay end')
    let level = 0
    if (quay) {
      let low = Infinity,
        high = -Infinity
      for (const d of disc) {
        let top = -9
        const p = { x: centre.x + d.x, z: centre.z + d.z }
        for (const { cell, base } of cells(p, around))
          if (deck[cell] > -9) top = Math.max(top, deck[cell] + base)
        if (d.r > body.feet + margin + 0.01) {
          // No edge of the quay within reach.
          if (top < section.y - 0.3) return no('edge')
          continue
        }
        low = Math.min(low, top)
        high = Math.max(high, top)
      }
      if (high - low > 0.03 || Math.abs(high - section.y) > 0.026 || Math.abs(low - section.y) > 0.026)
        return no('paving')
      level = high
    } else {
      for (const p of plants.at(centre.x, centre.z))
        if (Math.hypot(p.x - centre.x, p.z - centre.z) < p.r + 0.12 + spare) return no('plants')
      if (!lawn && !green(centre.x, centre.z)) return no('green')
      level = ground(centre.x, centre.z)
      if (level < 1 || Math.abs(level - section.y + 0.05) > 0.5 - spare / 4) return no('height')
      for (const [x, z] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [0.7, 0.7],
        [-0.7, 0.7],
        [0.7, -0.7],
        [-0.7, -0.7],
      ]) {
        const near = ground(centre.x + 0.35 * x, centre.z + 0.35 * z),
          opposite = ground(centre.x - 0.35 * x, centre.z - 0.35 * z)
        if (
          Math.abs(near - level) > 0.35 * 0.2 - spare / 8 ||
          Math.abs(near + opposite - 2 * level) > 0.05 - spare / 8
        )
          return no('slope')
        if (Math.abs(ground(centre.x + 0.9 * x, centre.z + 0.9 * z) - level) > 0.36 - spare / 4)
          return no('bank')
        const px = centre.x + (0.45 + spare) * x,
          pz = centre.z + (0.45 + spare) * z
        if (!green(px, pz) && !(lawn && soil(course.id, px, pz))) return no('green')
      }
    }
    for (const d of disc) {
      let seen = false
      for (const { cell, base, overlap } of cells({ x: centre.x + d.x, z: centre.z + d.z }, around)) {
        // On the outside of a bend the rows fan apart. Reserve half a sampling
        // interval here too, so no place between samples falls outside the survey.
        if (overlap >= spare / 2) seen = true
        const inner = d.r < body.feet + margin + 0.01
        if (!quay && inner && deck[cell] > -9 && deck[cell] + base > level - 0.3) return no('path')
        const from = slice(level - base + (inner ? 0.12 : 0.8)),
          to = slice(level - base + body.height)
        for (let k = Math.max(0, from + 1); k <= Math.min(31, to); k++)
          if (solid[cell] & (1 << k)) return no('solid')
      }
      if (!seen) return no('gap')
    }
    // Nothing between the road and the face.
    const side = Math.sign(right)
    for (let r = 2; r < Math.abs(right); r += 0.1)
      for (const { cell, base } of cells(offset(section, side * r)))
        for (let k = slice(level - base + 1.25); k <= slice(level - base + 1.7); k++)
          if (solid[cell] & (1 << k)) return no('sight')
    return true
  }
  return { free, ground }
}

/** The front row is never further away, and the group needs no deeper space. */
const deepest = 6.4,
  depth = 0.8
const length = 1,
  shortest = 4

/** For every metre of the course the space nearest to the road, then joined to longer stretches. */
function plan(course: Circuit, side: Side, free: (s: number, right: number, spare: number) => boolean) {
  const list: { near: number; far: number }[] = []
  const rows = Array.from({ length: Math.floor(10 * deepest - 29) / 2 + 1 }, (_, i) => 29 + 2 * i)
  // Most places are ruled out by the first sample. Only what is left deserves the fine pitch.
  const steps = [0, 4, 2, 6, 1, 3, 5, 7].map((k) => k / 8)
  let next = new Map<number, boolean>()
  for (let s = 0; s < course.length; s += length) {
    const start = next
    next = new Map()
    const open = rows.map((r) => {
      const at = (side * r) / 10
      if (!(start.get(r) ?? free(s, at, 0.12))) return false
      const end = free(s + length, at, 0.12)
      next.set(r, end)
      return end && steps.every((t) => !t || free(s + t * length, at, 0.12))
    })
    const first = open.indexOf(true)
    let end = first
    while (open[end + 1]) end++
    list.push(
      first < 0
        ? { near: 0, far: 0 }
        : { near: rows[first], far: Math.min(rows[end], rows[first] + 10 * depth) },
    )
  }
  const parts: string[] = []
  for (let i = 0, j = 0; i < list.length; i = j) {
    let { near, far } = list[i]
    const enough = Math.min(2, far - near)
    for (j = i + 1; j < list.length; j++) {
      const next = list[j]
      if (!near !== !next.near) break
      if (!near) continue
      const a = Math.max(near, next.near),
        b = Math.min(far, next.far)
      if (b - a < enough || a > near + 6) break
      near = a
      far = b
    }
    // A short gap between two trees is not worth an entry.
    const text = near && j - i >= shortest ? `${near}-${far}` : '-'
    if (text !== '-' || !parts.at(-1)?.endsWith(':-')) parts.push(`${i * length}:${text}`)
  }
  return parts.join(' ')
}

/** Courses whose plants leave few long strips, but many single places between them. */
const loose: readonly string[] = ['long', 'havel']

/** Steps of 10 cm behind the first free place, so that nobody lines up like a fence. */
const stagger = [0, 3, 1, 4, 2]
/** Shifts along the course and sideways that a single place has to bear. */
const around = [-0.1, -0.05, 0, 0.05, 0.1].flatMap((a) => [-0.05, 0, 0.05].map((b) => [a, b]))
/** At every full metre a free place close to the road. */
function pick(course: Circuit, side: Side, free: (s: number, right: number, spare: number) => boolean) {
  let text = '',
    empty = 0
  for (let s = 0; s < course.length; s++) {
    // In Golzheim only look beside the two ends of the curving walk.
    // Use half-open metre intervals like the zone tables. Keep the whole wall clear.
    if (course.id === 'city') {
      const first = course.length - bays[0].from
      const last = course.length - bays[bays.length - 1].to
      if (
        s < Math.floor(first - outlet) ||
        s >= Math.floor(last + outlet) ||
        (s >= first && s <= last)
      ) {
        empty++
        continue
      }
    }
    // At Schmetterlingsplatz the lawn behind the pavement is just within the 8 m survey.
    const edge = course.id === 'havel' && side > 0 && course.length - s < 45 ? 7.2 : deepest
    const rows = Math.round(10 * (edge - nearest)) + 1
    const open = (row: number) => free(s, side * (nearest + row / 10), 0.12)
    // Nobody stands on the last centimetre: the places around it have to be free as well.
    const safe = (row: number) =>
      around.every(([a, b]) => free(s + a, side * (nearest + row / 10 + b), 0))
    let row = -1
    for (let first = 0; first < rows && row < 0; first++) {
      if (!open(first)) continue
      let end = first
      while (end < first + stagger[s % stagger.length] && end + 1 < rows && open(end + 1)) end++
      for (let k = end; k >= first && row < 0; k--) if (safe(k)) row = k
      first = end
    }
    if (row < 0) empty++
    else {
      text += (empty || '') + writePoint(row)
      empty = 0
    }
  }
  return text
}

const write = !!folder && !!process.env.STROM_CROWD_WRITE
/** Renews the single places and keeps the strips. */
const only = process.env.STROM_CROWD_WRITE === 'points'
const found: Record<string, Record<string, string>> = {}
const single: Record<string, Record<string, string>> = {}
describe.each(Object.values(circuits))('$title', (course) => {
  it.skipIf(!existsSync(join(folder, course.id + '.solid')))(
    'keeps every zone in surveyed free space',
    // When rebuilding, each candidate must clear every installed scene variant.
    { timeout: write ? 900_000 * finishSurveys(course).length : 900_000 },
    async () => {
      const reasons: Record<string, number> = {}
      const checks = await Promise.all(finishSurveys(course).map((name) => site(course, name, reasons)))
      const { ground } = checks[0]
      const free = (s: number, right: number, spare = 0) =>
        checks.every(({ free }) => free(s, right, spare))
      const spot = (s: number, right: number, spare = 0) =>
        checks.every(({ free }) => free(s, right, spare, true))
      // Strips of an older course would stay behind.
      if (only) expect(track(course)).toBe(tracks[course.id])
      if (write && !only)
        found[course.id] = { left: plan(course, -1, free), right: plan(course, 1, free) }
      if (write && loose.includes(course.id))
        single[course.id] = { left: pick(course, -1, spot), right: pick(course, 1, spot) }
      if (write && course.id === 'city') {
        // Leave the sightline to the rear face open too. Stay outside the
        // pole and its plate even when the flag is level with the spectator.
        const right = pick(course, 1, (s, r, spare) => {
          if (!spot(s, r, spare)) return false
          const mast = placement(course, s, ground).masts.find((m) => m.side === 1)
          return !mast || r > mast.pole + plate.half + body.reach + spare
        })
        single.city = { left: '', right }
      }
      const tables = found[course.id] ?? zones[course.id]
      const blocked: string[] = []
      let covered = 0,
        standing = 0
      for (const [name, side] of [
        ['left', -1],
        ['right', 1],
      ] as const) {
        const list = readZones(tables[name])
        list.forEach(({ from, near, far }, k) => {
          if (near === Infinity) return
          const to = Math.min(course.length, list[k + 1]?.from ?? Infinity)
          covered += to - from
          // Other samples than those of the plan.
          for (let s = from + 0.2; s < to; s += 0.7)
            for (const r of [near, (near + far) / 2, far]) {
              const before = { ...reasons }
              if (free(s, side * r)) continue
              const why = Object.keys(reasons).find((key) => reasons[key] !== before[key])
              blocked.push(`${name} ${s.toFixed(1)} m, ${r} m: ${why}`)
            }
        })
      }
      const places = single[course.id] ?? points[course.id]
      let loners = 0
      for (const [name, side] of [
        ['left', -1],
        ['right', 1],
      ] as const)
        readPointOffsets(places?.[name] ?? '', course.length).forEach((dm, s) => {
          const right = dm / 10
          if (!right) return
          loners++
          // Also a little beside the place that the plan has looked at.
          for (const [a, b] of [
            [0, 0],
            [0.07, 0.03],
            [-0.07, 0.03],
            [0.07, -0.03],
            [-0.07, -0.03],
          ])
            if (!spot(s + a, side * (right + b))) blocked.push(`${name} point ${s} m, ${right} m`)
        })
      // The people themselves, at the places where the groups end up.
      if (!write) {
        const ground = await terrain(course, 'DGM1')
        const finishes: number[] = []
        for (let s = 11; s < course.length; s += 13) finishes.push(s)
        // The offline survey alone placed four spectators behind the textured wall.
        if (course.id === 'grafenberg') finishes.push(3720)
        for (const s of finishes)
          for (const p of gather(course, s, ground)) {
            standing++
            if (!spot(s + p.along, p.right)) blocked.push(`person ${p.member} at ${s} m`)
          }
      }
      console.info(
        course.id,
        `${((50 * covered) / course.length).toFixed(1)} % der Ränder`,
        reasons,
        blocked.length,
        loners,
        standing,
      )
      expect(blocked).toEqual([])
    },
  )
})
/** Writes the courses of this run and keeps the others, so that `-t` can renew a single one. */
if (write)
  afterAll(() => {
    const block = (id: string, sides: Record<string, string>, text: (list: string) => string) => {
      if (!sides.left) return `  ${id}: { left: '', right: '${sides.right}' },\n`
      return `  ${id}: {\n    left:\n${text(sides.left)}    right:\n${text(sides.right)}  },\n`
    }
    const rows = Object.entries({ ...zones, ...found }).map(([id, sides]) =>
      block(id, sides, (list) =>
        list
          .replace(/(.{1,88})(?: |$)/g, (_, part) => `      '${part} ' +\n`)
          .replace(/ ' \+\n$/, "',\n"),
      ),
    )
    const loners = Object.entries({ ...points, ...single }).map(([id, sides]) =>
      block(id, sides, (list) =>
        list.replace(/.{1,92}/g, (part) => `      '${part}' +\n`).replace(/ \+\n$/, ',\n'),
      ),
    )
    writeFileSync(
      new URL('./zones.ts', import.meta.url),
      `import type { RouteId } from '../course'\n\n` +
        `// Generated by zones.test.ts from a survey of the complete scenes. See README.md.\n` +
        `export const zones: Record<RouteId, { left: string; right: string }> = {\n${rows.join('')}}\n\n` +
        `// Single places at full metres, for the gaps between the zones. sites.ts explains the letters.\n` +
        `export const points: Partial<Record<RouteId, { left: string; right: string }>> = {\n${loners.join('')}}\n\n` +
        `// Checksums of the courses that were surveyed.\n` +
        `export const tracks: Record<RouteId, number> = {\n` +
        Object.values(circuits)
          .map((course) => `  ${course.id}: ${found[course.id] ? track(course) : tracks[course.id]},\n`)
          .join('') +
        `}\n`,
    )
  })
