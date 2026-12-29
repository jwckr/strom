import type { Vector3 } from 'three'
import { type Alignment, Frame } from './alignment'
import type { Fixtures } from './dusk'
import type { Batch, Spans } from './geometry'
import { asphalt, curb as concrete, metal } from './surface'

const fascia = 0xe7e5d9
const joint = 0x33363a
const paint = 0xdcdad0
const margin = 2.62

// Railings of the free ramps in world/road.ts, right and left of the lane.
const ramp = { side: 2.15, bars: [0.23, 0.54, 0.82, 1.1] }

export const detailLength = 24

function carriageway(g: Batch, line: Alignment, a: Frame, b: Frame, s: number, cap: boolean) {
  const { roadway, depth } = line.profile
  const bottom = -depth - 0.18
  g.profile(
    a,
    b,
    [
      [-roadway, -0.18],
      [roadway, -0.18],
      [roadway, -0.65],
      [-roadway, -0.65],
    ],
    [asphalt, concrete, 0x514f4b, concrete],
    cap,
  )
  if (line.kind === 'central') {
    g.profile(
      a,
      b,
      [
        [-10.6, -0.64],
        [10.6, -0.64],
        [8.65, bottom],
        [-8.65, bottom],
      ],
      [-1, 0x41494f, 0x30363c, 0x41494f],
    )
  } else {
    const d = line.kind === 'knee' ? 9.25 : 8.3
    for (const sign of [-1, 1]) {
      const x = d * sign
      // The west ramp joins below road level. Set the outboard flange below the slab.
      const top = line.kind === 'north' && sign > 0 && s < 150 ? -1.32 : -0.45
      g.profile(
        a,
        b,
        [
          [x - 1.08, -0.45],
          [x + 1.08, top],
          [x + 1, bottom],
          [x - 1, bottom],
        ],
        [0x42484a, 0x434a50, 0x303639, 0x434a50],
      )
    }
  }
}

function edgeBeam(
  g: Batch,
  medium: Batch,
  a: Frame,
  b: Frame,
  sign: number,
  inner: number,
  outer: number,
  end: boolean,
) {
  const d = ((inner + outer) / 2) * sign
  const w = (outer - inner) / 2
  g.profile(
    a,
    b,
    [
      [d - w, -0.05],
      [d + w, -0.05],
      [d + w, -0.64],
      [d - w, -0.64],
    ],
    [concrete, sign > 0 ? fascia : concrete, 0x68665e, sign < 0 ? fascia : concrete],
    end,
  )
  const offset = (outer - 0.22) * sign
  medium.box(a, b, offset, 1.08, 0.15, 0.09, metal, end)
  const p = a.at(offset, -0.05),
    q = b.at(offset, -0.05)
  const n = Math.ceil(p.distanceTo(q) / 4)
  for (let i = 0; i < n; i++) {
    const bottom = p.clone().lerp(q, i / n)
    const top = bottom.clone()
    top.y += 1.13
    medium.rod(bottom, top, 0.068, metal, 4)
  }
}

function deckExtension(line: Alignment, g: Batch, spans: Spans, fixtures: Fixtures) {
  const { side, roadway } = line.profile
  // The cantilever follows the actual cycle path in elevation and plan, including the flared exits.
  // Stop at the ramp seam. The riding surface itself is supplied by the host.
  for (let i = 1; i < line.ride.length; i++) {
    const a = line.ride[i - 1],
      b = line.ride[i]
    const wing = (s: number, f: Frame) => {
      const inner = line.at(s)
      return [
        inner.at(side * roadway, -0.18),
        f.at(-2.68, -0.18),
        f.at(-2.68, -0.73),
        inner.at(side * roadway, -0.65),
      ]
    }
    const cap = i === 1 || i === line.ride.length - 1
    const colors = [concrete, -1, 0x625e56, -1]
    if (side > 0) g.sweep(wing(a.s, a.frame), wing(b.s, b.frame), colors, cap)
    else g.sweep(wing(b.s, b.frame), wing(a.s, a.frame), colors, cap)
    const p = side > 0 ? a.frame : b.frame,
      q = side > 0 ? b.frame : a.frame
    g.profile(
      p,
      q,
      [
        [-2.68, -0.18],
        [2.82, -0.18],
        [2.82, -0.73],
        [-2.68, -0.73],
      ],
      [0x85817a, fascia, 0x625e56, concrete],
      cap,
    )
    const medium = spans.at(a.s)
    medium.light.use(fixtures.road, () => medium.box(p, q, margin, 0.99, 0.15, 0.095, metal, cap), true)
    medium.rod(p.at(margin, -0.02), p.at(margin, 0.96), 0.065, metal, 4)
    if (i === (side > 0 ? line.ride.length - 1 : 1))
      medium.rod(q.at(margin, -0.02), q.at(margin, 0.96), 0.065, metal, 4)
    // Low impact barrier against the adjacent traffic.
    medium.profile(
      p,
      q,
      [
        [-2.75, 0.25],
        [-2.52, 0.25],
        [-2.52, 0.04],
        [-2.455, -0.057],
        [-2.455, -0.18],
        [-2.75, -0.18],
      ],
      [0x94948e, 0x6a6b69, 0x858481, 0x514f4b, -1, 0x6a6b69],
      cap,
    )
    medium.box(p, q, margin, -0.086, 0.32, 0.19, 0xaaa79c)
    medium.light.use(
      fixtures.road,
      () => medium.box(p, q, -margin, 0.26, 0.28, 0.055, 0xaaa79c, cap),
      true,
    )
    medium.box(p, q, margin, 0.11, 0.078, 0.064, metal)
  }
}

/** Whether the ramp leaves the deck beside the outer railing, not at an abutment. */
function open(line: Alignment, s: number, d: number) {
  const { side, width } = line.profile
  return s > 0 && s < line.length && side * d - margin > width - 0.22
}

/** Open corners of the Theodor-Heuss-Brücke and the Rheinkniebrücke. The outer railing of the bridge
 * stops where the cycle ramp leaves the deck, several metres beside the ramp and 8 to 13 m above the ground. */
function corners(line: Alignment) {
  const { side, width, roadway } = line.profile
  const [first, last] = [line.ride[0], line.ride.at(-1)]
  if (!first || !last || first === last) return []
  const rail = width - 0.22
  return [first, last]
    .filter(({ s, d }) => open(line, s, d))
    .map(({ s, frame }) => {
      const deck = line.at(s)
      const curb = deck.at(side * roadway, -0.18),
        slab = frame.at(-2.68, -0.18)
      // Both posts stand on the front edge of the cantilever between curb and slab.
      const a = deck.at(side * rail, 1.08),
        b = frame.at(-margin, 1.1)
      const t = Math.hypot(a.x - curb.x, a.z - curb.z) / Math.hypot(slab.x - curb.x, slab.z - curb.z)
      const foot = (p: Vector3, y: number) => p.clone().setY(y)
      return {
        s,
        top: [a, b],
        foot: [foot(a, curb.y + (slab.y - curb.y) * Math.min(1, t)), foot(b, slab.y)],
      }
    })
}

/** Joins the bridge railing to both railings of the ramp. Nothing reaches over the lane. */
function closeCorners(line: Alignment, spans: Spans, fixtures: Fixtures) {
  for (const { s, top, foot } of corners(line)) {
    const medium = spans.at(s)
    const rail = (a: Vector3, b: Vector3, w: number, h: number) =>
      medium.box(new Frame(a, a, b), new Frame(b, a, b), 0, 0, w, h, metal, true)
    const raised = foot.map((p) => p.clone().setY(p.y + 0.16))
    medium.light.use(fixtures.road, () => rail(top[0], top[1], 0.15, 0.09), true)
    rail(raised[0], raised[1], 0.078, 0.064)
    for (const i of [0, 1]) medium.rod(foot[i], top[i], 0.068, metal, 4)
  }
  const [first, last] = [line.ride[0], line.ride.at(-1)]
  if (!first || !last || first === last) return
  for (const { s, d, frame } of [first, last]) {
    const medium = spans.at(s)
    // Stations run eastward. The ride crosses the Rheinkniebrücke westward.
    const entry = s === (line.profile.side > 0 ? first : last).s
    // At an abutment no corner post stands beside the traffic, as on the Löricker Runde.
    if (!open(line, s, d)) medium.rod(frame.at(-margin, -0.18), frame.at(-margin, 1.1), 0.036, metal)
    for (const sign of [-1, 1]) {
      // The ramp has a post at the start of each of its edges, so only its last one ends open.
      if (entry)
        medium.rod(frame.at(sign * ramp.side, -0.17), frame.at(sign * ramp.side, 1.1), 0.036, metal)
      for (const h of ramp.bars) {
        const end = h < 1 ? h : sign > 0 ? 0.99 : h
        // The impact barrier already fills the lowest gap on the left.
        if (sign < 0 && h < 0.3) continue
        medium.rod(
          frame.at(sign * ramp.side, h),
          frame.at(sign * margin, end),
          h < 1 ? 0.018 : 0.04,
          metal,
        )
      }
    }
  }
}

function markings(g: Batch, line: Alignment, a: Frame, b: Frame) {
  const { roadway, median } = line.profile
  for (const sign of [-1, 1]) {
    g.strip(a, b, sign * (roadway - 0.28), -0.158, 0.15, paint)
    g.strip(a, b, sign * (median + 0.18), -0.158, 0.12, paint)
    if (line.kind === 'central') {
      for (const marking of [12.13, 12.37]) g.strip(a, b, sign * marking, -0.154, 0.114, paint)
      g.box(a, b, sign * 4.86, 0.155, 0.29, 0.66, 0xb7b5ab)
      for (const rail of [-0.718, 0.718]) g.box(a, b, sign * 3.22 + rail, -0.016, 0.11, 0.17, 0x94948e)
    }
  }
}

export function deck(g: Batch, spans: Spans, line: Alignment, fixtures: Fixtures) {
  const { width, roadway, median, side, lanes } = line.profile
  const tram = line.kind === 'central'
  const start = line.ride[0]?.s ?? 0,
    end = line.ride.at(-1)?.s ?? 0
  const steps = Math.ceil(line.length / 19)
  const sections = Array.from({ length: steps + 1 }, (_, i) => (i * line.length) / steps)
  if (end > start) sections.push(start, end)
  sections.sort((a, b) => a - b)
  for (let i = 1; i < sections.length; i++) {
    const s = sections[i - 1],
      t = sections[i]
    if (t <= s) continue
    const a = line.at(s),
      b = line.at(t)
    const medium = spans.at(s)
    g.light.use(fixtures.road, () => carriageway(g, line, a, b, s, s === 0 || t === line.length), true)
    if (tram) g.strip(a, b, 0, -0.146, 9.7, 0x72685a)
    else medium.box(a, b, 0, 0.174, 0.5, 0.71, 0x858481)
    for (const sign of [-1, 1]) {
      if (sign !== side || !line.onRide((s + t) / 2))
        edgeBeam(
          g,
          medium,
          a,
          b,
          sign,
          roadway,
          width,
          s === 0 || t === line.length || s === end || t === start,
        )
    }
    medium.light.use(fixtures.road, () => markings(medium, line, a, b), true)
  }
  g.light.use(fixtures.road, () => deckExtension(line, g, spans, fixtures), true)
  closeCorners(line, spans, fixtures)
  const laneWidth = ((tram ? 12.2 : roadway) - median) / lanes
  for (let s = 4; s < line.length - 6; s += 18) {
    for (const sign of [-1, 1]) {
      for (let j = 1; j < lanes; j++) {
        const batch = spans.at(s)
        batch.light.use(fixtures.road, () =>
          batch.strip(line.at(s), line.at(s + 6), sign * (median + j * laneWidth), -0.158, 0.155, paint),
        )
      }
    }
  }
}

function balusters(g: Batch, a: Frame, b: Frame, d: number, h: number, dense: boolean) {
  const p = a.at(d, h),
    q = b.at(d, h)
  const count = Math.ceil(p.distanceTo(q) / (dense ? 0.148 : 0.61))
  const f = new Frame(p, p, q)
  for (let i = dense ? 1 : 0; i < count; i++) {
    f.center.lerpVectors(p, q, i / count)
    const w = i === 0 ? 0.075 : dense ? 0.028 : 0.046
    // Open ends disappear into the two horizontal rails.
    const bar = (y: number) => [
      f.at(-w / 2, y, -0.024),
      f.at(-w / 2, y, 0.024),
      f.at(w / 2, y, 0.024),
      f.at(w / 2, y, -0.024),
    ]
    g.sweep(bar(0.956), bar(0.109), metal)
  }
}

export function detail(g: Batch, line: Alignment, s0: number, s1: number) {
  const { width, side, depth, roadway } = line.profile
  for (let i = 1; i < line.ride.length; i++) {
    const a = line.ride[i - 1],
      b = line.ride[i]
    if (a.s < s0 || a.s >= s1) continue
    balusters(g, a.frame, b.frame, margin, 0, true)
    g.block(a.frame, margin, 0.063, 0.153, 0.163, 0.126, 0x464d51)
    g.block(a.frame, -margin, 0.087, 0.024, 0.251, 0.387, joint)
    g.block(a.frame, margin, 0.99, 0.047, 0.16, 0.105, 0x3c474d)
    if (i % 6 === 0) {
      // Recessed amber reflector and zinc mounting plate.
      g.block(a.frame, -2.509, 0.145, 0.25, 0.05, 0.105, 0x393e40)
      g.block(a.frame, -2.479, 0.145, 0.17, 0.019, 0.064, 0xe99d47)
    }
  }
  for (const { s, top, foot } of corners(line)) {
    if (s < s0 || s >= s1) continue
    const count = Math.ceil(Math.hypot(top[1].x - top[0].x, top[1].z - top[0].z) / 0.148)
    for (let i = 1; i < count; i++) {
      const bottom = foot[0].clone().lerp(foot[1], i / count)
      bottom.y += 0.16
      g.rod(bottom, top[0].clone().lerp(top[1], i / count), 0.018, metal, 4)
    }
  }
  for (let s = s0; s < s1; s += 4) {
    const f = line.at(s),
      b = line.at(Math.min(line.length, s + 4))
    for (const sign of [-1, 1]) {
      if (sign === side && line.onRide(s + 2)) continue
      balusters(g, f, b, (width - 0.22) * sign, 0.1, false)
      g.box(f, b, (width - 0.22) * sign, 0.196, 0.064, 0.067, metal)
    }
    if (line.kind === 'central') {
      for (let j = 0; j < 6; j++) {
        const sleeper = line.at(s + (j * 2) / 3)
        for (const sign of [-1, 1]) g.block(sleeper, sign * 3.22, -0.105, 0.24, 2.48, 0.117, 0x48433d)
      }
    }
    if (line.kind !== 'central') {
      const deep = s % 12 === 0
      const h = deep ? 1.34 : 0.59
      g.block(f, 0, -0.64 - h / 2, 0.157, 18.75, h, 0x484e56)
      g.block(f, 0, -0.64 - h, 0.32, 18.75, 0.074, 0x646b71)
    }
    const inner = line.kind === 'central' ? 10.37 : line.kind === 'knee' ? 10.17 : 9.25
    for (const sign of [-1, 1]) {
      const ridden = side === sign && line.onRide(s)
      const outer = ridden ? (line.kind === 'knee' ? 14.52 : 12.48) : width - 0.33
      const h = ridden ? -0.74 : -0.64
      // The exceptionally low west ramp is carried by the transverse beams alone.
      if (ridden && line.kind === 'north' && s < 150) continue
      g.profile(
        line.at(s - sign * 0.072),
        line.at(s + sign * 0.072),
        [
          [inner * sign, h],
          [outer * sign, h],
          [outer * sign, h - 0.125],
          [inner * sign, h - 0.84],
        ],
        [0x454b51, 0x555d64, 0x646b71, 0x454b51],
        true,
      )
      if (s % 12 === 0) g.block(f, sign * 8.46, -depth - 0.14, 0.56, 2.4, 0.16, 0x515961)
    }
    if (s % 72 === 0) g.block(f, 0, -0.182, 0.134, roadway * 2, 0.047, joint)
  }
}
