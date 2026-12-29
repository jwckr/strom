import * as THREE from 'three'
import { type Circuit, riverEast } from './course'
import { bridgeRailMask } from '../bridges'
import { disposeGroup, StreetObjects, Surface, surfaceMaterial } from './geometry'
import { citySurface, vergeWeight, type Widths } from './pathSurface'
import { bendSteps, mix, offset, type Section, type XYZ } from './path'

type Ground = (x: number, z: number) => number

function bench(objects: StreetObjects, p: Section, right: number, height: number, side: number) {
  const pos = (across: number, dy: number, fwd: number) =>
    offset(p, right + across * side, height + dy - p.y, fwd)
  const angle = Math.atan2(p.dx, p.dz)
  for (const z of [-0.67, 0.67]) {
    for (const x of [-0.2, 0.2]) objects.beam(pos(x, -0.1, z), pos(x, 0.44, z), 0.034, 0x354347, false)
    objects.beam(pos(-0.25, 0.4, z), pos(0.31, 0.4, z), 0.03, 0x37484e, false)
    objects.beam(pos(0.23, 0.4, z), pos(0.32, 0.89, z), 0.034, 0x3e4949, false)
  }
  for (let i = 0; i < 5; i++)
    objects.box(pos(-0.21 + i * 0.107, 0.455, 0), 0.089, 0.041, 1.94, angle, i % 2 ? 0xa1643e : 0xb4774c)
  for (let i = 0; i < 3; i++)
    objects.box(pos(0.225 + i * 0.022, 0.595 + i * 0.116, 0), 0.048, 0.095, 1.94, angle, 0x995936)
}

function lamp(objects: StreetObjects, p: Section, right: number, height: number) {
  const pos = (h: number, r = 0) => offset(p, right + r, height + h - p.y)
  const angle = Math.atan2(p.dx, p.dz)
  objects.beam(pos(-0.5), pos(0.23), 0.17, 0x4c575c)
  objects.beam(pos(0.18), pos(1.02), 0.107, 0x323d44)
  objects.beam(pos(0.94), pos(5.1), 0.061, 0x45535b)
  objects.beam(pos(4.65), pos(5.14, 0.54), 0.038, 0x47535a)
  objects.beam(pos(5.04), pos(5.21, 0.86), 0.042, 0x47535a)
  objects.box(pos(5.18, 1.02), 0.85, 0.102, 0.28, angle, 0x344447)
  objects.box(pos(5.11, 1.02), 0.73, 0.05, 0.22, angle, 0xffedc4)
  objects.beam(pos(1.05), pos(1.08), 0.079, 0xe8ecde)
  return pos(5.07, 1.02)
}

function guard(
  objects: StreetObjects,
  p: Section,
  q: Section,
  lateral: number,
  last: boolean,
  height = 1.1,
) {
  const a = offset(p, lateral),
    b = offset(q, lateral)
  const metal = 0x5d7076
  for (const post of last ? [a, b] : [a])
    objects.beam({ ...post, y: post.y - 0.17 }, { ...post, y: post.y + height }, 0.036, metal, false)
  for (const y of [0.23, 0.54, 0.82, height]) {
    objects.beam({ ...a, y: a.y + y }, { ...b, y: b.y + y }, y === height ? 0.04 : 0.018, metal)
  }
}

function descentPier(objects: StreetObjects, p: Section, ground: Ground) {
  const floor = ground(p.x, p.z)
  if (p.y - floor < 1.6) return
  const bottom = offset(p, 0, floor - p.y - 1)
  const top = offset(p, 0, -0.7)
  const yaw = Math.atan2(p.dx, p.dz)
  objects.beam(bottom, top, 0.65, 0xa9a69d)
  objects.box(top, 3.8, 0.56, 1.12, yaw, 0x92918a)
}

function shoulder(course: Circuit, p: Section) {
  if (course.viaduct(p.distance)) return { left: 2.24, right: 2.24 }
  if (course.quayside(p.distance)) {
    const gap = riverEast.project(p).separation
    return { left: 6.25, right: Math.max(2.4, Math.min(gap - 0.35, 6.6)) }
  }
  const meadow = 1 - vergeWeight(course, p.distance)
  const ripple = (phase: number) =>
    0.066 * Math.sin(p.distance * 0.21 + phase) + 0.047 * Math.cos(p.distance * 0.57 - phase)
  return { left: 2.35 + meadow * ripple(1), right: 2.35 + meadow * ripple(4.5) }
}

export function createRoad(course: Circuit, ground: Ground, manager?: THREE.LoadingManager) {
  const bridgeDeck = bridgeRailMask(course.geography)
  const root = new THREE.Group()
  const lamps: XYZ[] = []
  root.name = 'Rheinrunde'
  const path = citySurface(course)
  const paving = surfaceMaterial('paving', 0xfff9f1, manager)
  paving.userData.roadLight = true
  const deck = surfaceMaterial('', 0x7f8889)
  const metal = new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.18 })
  const blocks: { center: XYZ; group: THREE.Group }[] = []
  const points = course.distances.map((d) => course.at(d, 4.4))
  const margins = points.map((p) => ({ ...shoulder(course, p), deck: +course.viaduct(p.distance) }))
  const pavers = new Surface(2.8),
    support = new Surface()
  /** Riding surface with its shoulders and the sides below them. */
  function lane(p: Section, q: Section, a: Widths, b: Widths, onBridge: boolean, onQuay: boolean) {
    path.add(p, q, a, b, onQuay)
    for (const s of [-1, 1] as const) {
      const first = s < 0 ? a.left : a.right
      const second = s < 0 ? b.left : b.right
      if (onQuay)
        pavers.quad(
          offset(p, 2.15 * s, 0.014),
          offset(p, first * s, -0.035),
          offset(q, second * s, -0.035),
          offset(q, 2.15 * s, 0.014),
          0.1,
          p.distance,
          first - 2.15,
          q.distance - p.distance,
        )
      const depth = onBridge ? 0.52 : 0.7
      support.quad(
        offset(p, s * first, -0.035),
        offset(p, s * first, -depth),
        offset(q, s * second, -depth),
        offset(q, s * second, -0.035),
        0,
        0,
        1,
        1,
      )
    }
    if (onBridge) support.strip(p, q, -2.24, 2.24, -0.52)
  }
  for (let base = 0; base < points.length - 1; base += 64) {
    const group = new THREE.Group()
    const stop = Math.min(base + 64, points.length - 1)
    const center = points[Math.floor((base + stop) * 0.5)]
    blocks.push({ center, group })
    const detail = new StreetObjects()
    for (let i = base; i < stop; i++) {
      const p = points[i],
        q = points[i + 1],
        a = margins[i],
        b = margins[i + 1]
      if (course.werft(p.distance)) continue
      const onBridge = course.viaduct(p.distance)
      const onQuay = course.quayside(p.distance)
      const steps = bendSteps(p, q)
      let from = p,
        wide = a
      for (let k = 1; k <= steps; k++) {
        const u = k / steps
        const to = k === steps ? q : course.ride(mix(p.distance, q.distance, u), 4.4)
        const next = {
          left: mix(a.left, b.left, u),
          right: mix(a.right, b.right, u),
          deck: mix(a.deck, b.deck, u),
        }
        lane(from, to, wide, next, onBridge, onQuay)
        from = to
        wide = next
      }
      if (onBridge) {
        if (!bridgeDeck[i]) {
          // On the bridges the railing continues. Only the foot of a ramp ends in the open.
          for (const s of [-1, 1]) guard(detail, p, q, s * 2.15, !course.viaduct(q.distance))
          if (i % 5 === 1) descentPier(detail, p, ground)
        }
      } else {
        const side = onQuay ? -4.1 : -3.3
        const base = offset(p, side)
        const level = onQuay ? p.y - 0.01 : ground(base.x, base.z)
        if (
          i % 8 === 2 &&
          !onBridge &&
          (onQuay || p.distance < 2150 || p.distance > course.length - 2300)
        )
          lamps.push(lamp(detail, p, side, level))
        if (i % 21 === 5 && (onQuay || p.distance > course.length - 2150))
          bench(detail, p, side - 0.36, level, -1)
        if (onQuay && a.right > 4.35 && i % 4 === 0) {
          const y = a.right - 0.51
          detail.beam(offset(p, y, -0.09), offset(p, y, 0.53), 0.12, 0x4d5657)
          detail.beam(offset(p, y, 0.47), offset(p, y, 0.55), 0.15, 0x39464a)
          detail.beam(offset(p, y, 0.4), offset(p, y, 0.45), 0.123, 0xe4ddca)
        }
      }
    }
    detail.build(group, metal)
    root.add(group)
  }
  path.build(root)
  pavers.build(root, paving, 'Promenade')
  support.build(root, deck, 'Böschungen und Rampen', true)
  return {
    root,
    lamps,
    update(x: number, z: number) {
      for (const { center, group } of blocks) {
        group.visible = (x - center.x) ** 2 + (z - center.z) ** 2 < 455 ** 2
      }
    },
    dispose() {
      disposeGroup(root)
    },
  }
}
