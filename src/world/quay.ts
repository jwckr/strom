import * as THREE from 'three'
import { quayRange } from '../quayside/sections'
import { QuayBatches } from '../quayside/batches'
import { stations, atLevel, type Side } from '../quayside/profile'
import { ceramic, riverWall, staircase } from '../quayside/burgplatz'
import { riverfront, upperVisitors } from '../quayside/riverfront'
import { terraces } from '../quayside/terraces'
import { lowerWalk } from '../quayside/paving'
import { pegelturm } from '../quayside/pegeluhr'
import { floodSection } from '../quayside/stonework'
import { berth } from '../quayside/landungsbruecke'
import { walks } from '../quayside/walks'
import { landings } from '../riverlife/landings'
import { riverEast, type Circuit } from './course'
import { bakedSurface, disposeGroup, StreetObjects, Surface, surfaceMaterial } from './geometry'
import { mix, offset, type XYZ } from './path'

export type Walker = XYZ & { action: 'walk' | 'stand' | 'run' | 'sit'; heading: number; path?: XYZ[] }

function waterside(a: Side, b: Side, bar: StreetObjects, disabled: boolean, i: number) {
  if (disabled) return
  const { from, to } = berth.platform
  const span = b.p.distance - a.p.distance
  if (b.p.distance <= from || a.p.distance >= to) return railSection(a, b, bar, i, 0, 1)
  // The landing stage has its own double gate. Keep both short end panels
  // even when a different sampling pitch puts both posts in the same bay.
  if (from > a.p.distance) railSection(a, b, bar, i, 0, (from - a.p.distance) / span)
  if (to < b.p.distance) railSection(a, b, bar, i, (to - a.p.distance) / span, 1)
}

function railSection(a: Side, b: Side, bar: StreetObjects, i: number, start: number, end: number) {
  const rail = 0x354549
  const p = { ...a.water, y: a.p.y },
    q = { ...b.water, y: b.p.y }
  const dx = Math.hypot(p.x - q.x, p.z - q.z) * (end - start)
  if (dx <= 0.01) return
  const parts = Math.max(1, Math.round(dx / 2))
  const here = (t: number, y: number, out = -0.32) => ({
    x: mix(p.x - p.dz * out, q.x - q.dz * out, t),
    y: mix(p.y, q.y, t) + y,
    z: mix(p.z + p.dx * out, q.z + q.dx * out, t),
  })
  // Return the rail from the landward edge of the kerb to the gate hinges.
  const tie = (t: number, direction: number) => {
    const hinge = t + (0.05 * direction) / (b.p.distance - a.p.distance)
    if (direction > 0) bar.beam(here(t, -0.12), here(t, 1.05), 0.047, rail, false)
    for (const h of [0.12, 0.55, 0.99])
      bar.beam(here(t, h), here(hinge, h, 0.08), h > 0.9 ? 0.041 : 0.022, rail, false)
  }
  if (start > 0 || a.p.distance === berth.platform.to) tie(start, -1)
  if (end < 1 || b.p.distance === berth.platform.from) tie(end, 1)
  for (let n = 0; n < parts; n++) {
    const from = mix(start, end, n / parts),
      to = mix(start, end, (n + 1) / parts)
    bar.beam(here(from, -0.12), here(from, 1.05), 0.047, rail, false)
    for (const h of [0.12, 0.55, 0.99])
      bar.beam(here(from, h), here(to, h), h > 0.9 ? 0.041 : 0.022, rail, false)
    for (let k = 1; k <= 5; k++) {
      const t = mix(from, to, k / 6)
      bar.beam(here(t, 0.11), here(t, 0.98), 0.012, 0x596568, false)
    }
    if (i % 6 === 1 && n === 0) bar.beam(here(from, 0.01), here(from, 0.19), 0.111, rail, false)
  }
}

function upperWalk(
  a: Side,
  b: Side,
  i: number,
  stone: Surface,
  cap: Surface,
  tiles: Surface,
  mosaic: Surface,
  objects: StreetObjects,
  people: Walker[],
) {
  const strip = (target: Surface, near: number, far: number, h: number, k = h, tint = 1) => {
    target.quad(
      atLevel(a, near, h),
      atLevel(a, far, k),
      atLevel(b, far, k),
      atLevel(b, near, h),
      near,
      a.p.distance,
      Math.hypot(far - near, h - k),
      4,
      tint,
      tint,
    )
  }

  strip(tiles, 0.4, 6.65, 0.018, 0.018, 1.08)
  strip(tiles, 6.65, 14.4, -0.01, -0.01, 1.3)
  strip(cap, 14.4, 14.4, 0, -3.3)
  if (a.step) {
    staircase(a, b, i, stone, cap, mosaic, objects, people)
  } else {
    const tiled = i >= -11 && i < 12
    if (tiled) riverWall(a, b, mosaic)
    floodSection(
      a.p.distance,
      b.p.distance,
      a.top,
      b.top,
      (s, d, h) => atLevel(s === a.p.distance ? a : b, d, h),
      stone,
      cap,
      tiled,
    )
    const length = Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z)
    const yaw = Math.atan2(a.p.dx, a.p.dz)
    if (!tiled)
      objects.box(atLevel(a, -0.087, -a.top / 2, length / 2), 0.23, a.top + 0.23, 0.67, yaw, 0x887f73)
    objects.box(atLevel(a, 0.24, 0.9, length / 2), 0.76, 0.2, 0.79, yaw, 0xb7b2a5)
    objects.box(atLevel(a, 0.2, 0.6, length / 2), 0.65, 0.6, 0.62, yaw, 0x958e83)
  }
}

const quayFadeWidth = 128

/** Seen through the trees across the Rhine, the two walks and their walls still
 * span hundreds of pixels at the terrain limit. Fade only those permanent
 * surfaces, inside the range where their bed has already been prepared. */
function fadeBank(bank: THREE.Group) {
  const materials = new Set<THREE.MeshStandardMaterial>()
  for (const mesh of bank.children) {
    if (mesh instanceof THREE.Mesh && mesh.material instanceof THREE.MeshStandardMaterial) {
      materials.add(mesh.material)
      mesh.material.forceSinglePass = true
      mesh.material.blending = THREE.NoBlending
    }
  }
  let previous = 1
  return (distance2: number) => {
    const opacity =
      1 - THREE.MathUtils.smoothstep(distance2, (quayRange - quayFadeWidth) ** 2, quayRange ** 2)
    if (opacity === previous) return
    previous = opacity
    for (const material of materials) {
      material.opacity = opacity
      material.transparent = opacity < 1
      // Keep the near meshes in the opaque pass. Explicit NoBlending there
      // keeps the same alpha-capable Three.js shader on both sides of the fade.
      material.blending = opacity < 1 ? THREE.NormalBlending : THREE.NoBlending
    }
  }
}

export function createQuay(course: Circuit, manager?: THREE.LoadingManager) {
  const root = new THREE.Group()
  root.name = 'Kasematten · Rheinwerft'
  const upper = new Surface(4),
    stones = new Surface(4),
    base = new Surface(4)
  const wall = new Surface(4),
    kerb = new Surface(3.5),
    mosaic = new Surface(4)
  const people: Walker[] = []
  const lamps: XYZ[] = []
  const detail: { group: THREE.Group; center: XYZ; range: number }[] = []
  const metal = new THREE.MeshStandardMaterial({ roughness: 0.71, metalness: 0.1 })
  const quays = landings(course.geography).map((p) => riverEast.project(p).distance)
  const { first, last, at } = stations(course)
  const props = new QuayBatches()
  const clock = pegelturm(course, props.finish)
  root.add(clock.group)
  for (let j = first; j < last; j += 24) {
    const group = new THREE.Group(),
      distant = new THREE.Group()
    const bars = new StreetObjects(),
      fitter = new StreetObjects()
    const stop = Math.min(j + 24, last)
    const center = at(Math.floor((j + stop) / 2)).p
    for (let i = j; i < stop; i++) {
      const a = at(i),
        b = at(i + 1),
        p = a.p,
        q = b.p
      const edgeA = { ...a.water, y: p.y },
        edgeB = { ...b.water, y: q.y }
      wall.vertical(
        { ...a.water, y: -0.54 },
        edgeA,
        edgeB,
        { ...b.water, y: -0.54 },
        a.water.distance,
        b.water.distance,
        0.66,
      )
      kerb.quad(
        edgeA,
        offset(a.water, -0.47, p.y + 0.049),
        offset(b.water, -0.47, q.y + 0.049),
        edgeB,
        0,
        a.water.distance,
        0.47,
        b.water.distance - a.water.distance,
      )
      const blocked = quays.some((s) => s >= a.water.distance - 2.2 && s <= b.water.distance + 2.2)
      waterside(a, b, bars, blocked, i)
      upperWalk(a, b, i, stones, base, upper, mosaic, fitter, people)
      upperVisitors(a, i, props, people, lamps)
      if (!blocked && quays.every((s) => Math.abs(s - a.water.distance) > 3.6))
        riverfront(a, i, props, people, lamps)
    }
    bars.build(group, metal)
    fitter.build(distant, metal)
    root.add(group, distant)
    detail.push({ group, center, range: 205 }, { group: distant, center, range: 316 })
  }
  const cafes = new THREE.Group()
  const pendants: XYZ[] = []
  terraces(at, cafes, props, people, pendants)
  walks(at, people)
  root.add(cafes)
  detail.push({ group: cafes, center: clock.point, range: 435 })
  props.build(root)
  const bank = new THREE.Group()
  const tiles = mosaic.build(bank, ceramic(), 'Burgplatz · Keramik', true)!.geometry
  // Use world height to avoid shearing the mosaic on the sloping stair walls.
  const tileHeight = tiles.getAttribute('position')
  const tileUV = tiles.getAttribute('uv')
  for (let i = 0; i < tileHeight.count; i++) tileUV.setY(i, (tileHeight.getY(i) - 5) / 4)
  upper.build(bank, bakedSurface('basalt', 0.68, manager), 'Wellenpflaster')
  bank.add(lowerWalk({ first, last, at }))
  const masonry = bakedSurface('masonry', 0.88, manager)
  wall.build(bank, masonry, 'Kaikante', true)
  stones.build(bank, masonry, 'Hochwassermauer', true)
  base.build(bank, surfaceMaterial('', 0xaca898), 'Mauerkronen', true)
  kerb.build(bank, bakedSurface('setts', 0.77, manager), 'Kaiabdeckung')
  root.add(bank)
  const fade = fadeBank(bank)
  root.traverse((node) => {
    if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshStandardMaterial)
      node.material.userData.roadLight = true
  })
  return {
    root,
    people,
    lamps,
    pendants,
    // At the far bank's visibility limit all the paving, brick and normal
    // maps are first used together. Upload them on the loading pass instead.
    warmup: () => bank.children,
    update(x: number, z: number) {
      // Skip the entire quay on remote parts of the circuit.
      const distance2 = (x - clock.point.x) ** 2 + (z - clock.point.z) ** 2
      root.visible = distance2 < quayRange ** 2
      fade(distance2)
      props.update(x, z)
      for (const { group, center, range } of detail)
        group.visible = (x - center.x) ** 2 + (z - center.z) ** 2 < range * range
      clock.group.visible = distance2 < 680 ** 2
      if (clock.group.visible) clock.redraw()
    },
    dispose() {
      disposeGroup(root)
      props.clear()
      detail.length = 0
      clock.group.clear()
    },
  }
}
