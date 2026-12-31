import {
  Bone,
  type MeshStandardMaterial,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Uint8BufferAttribute,
  Vector3,
} from 'three'
import { wash } from '../bridges/dusk'
import { Batch } from '../bridges/geometry'
import { bogies } from './tramMotion'

// NF8 proportions. Published length, width, five sections, five doors and eight axles:
// https://infoportal.mobil.nrw/technik/stadt-strassenbahn/niederflurstrassenbahnwagen-nf8.html
// Section lengths, roof, glazing, skirts, lights and interior estimated by eye:
// https://commons.wikimedia.org/wiki/File:Rheinbahn_NF8-_2202.JPG
// https://commons.wikimedia.org/wiki/File:Straßenbahn_Düsseldorf_706_2215_Landtag-Kniebrücke_2005291053.jpg
const silver = 0xbfc4c6,
  rim = 0x92999e,
  rubber = 0x191f24,
  steel = 0x515960
// A broad highlight on dark glass. The polished bridge glazing washed out
// the whole windscreen in the afternoon sun along Grafenberger Allee.
const glass = 0x293d4b,
  red = 0xc52c31
const v = (x: number, y: number, z: number) => new Vector3(x, y, z)
export const centres = [-12, -6, 0, 6, 12]
export const axles = bogies.flatMap((x) => [x - 0.9, x + 0.9])
const radius = 0.29

function rectangle(s: number, y: number, z: number, h: number, w: number) {
  return [
    v(s, y + h / 2, z - w / 2),
    v(s, y + h / 2, z + w / 2),
    v(s, y - h / 2, z + w / 2),
    v(s, y - h / 2, z - w / 2),
  ]
}

function box(g: Batch, x: number, y: number, z: number, l: number, h: number, w: number, color: number) {
  g.sweep(rectangle(x - l / 2, y, z, h, w), rectangle(x + l / 2, y, z, h, w), color, true)
}

function cab(g: Batch, dir: number) {
  // The bumper projects beyond the recessed lights. Chamfer the two
  // corners and keep the destination recess blank.
  const row = (y: number, tip: number, w: number) => [
    v(dir * 14.05, y, -w),
    v(dir * (tip - 0.12), y, -1.02),
    v(dir * tip, y, -0.92),
    v(dir * tip, y, 0.92),
    v(dir * (tip - 0.12), y, 1.02),
    v(dir * 14.05, y, w),
  ]
  const rows = [
    row(0.2, 14.95, 1.16),
    row(0.48, 15, 1.2),
    row(0.64, 14.73, 1.2),
    row(1.16, 14.73, 1.2),
    row(2.62, 14.67, 1.2),
    row(3.06, 14.65, 1.17),
    row(3.14, 14.63, 1.14),
    row(3.25, 14.44, 0.95),
  ]
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1],
      b = rows[i]
    for (let j = 0; j < 5; j++) {
      const c = j === 2 && i === 4 ? glass : j === 2 && i === 5 ? rubber : i === 1 ? rim : silver
      const face = [a[j], a[j + 1], b[j + 1], b[j]]
      g.face(dir > 0 ? face.reverse() : face, c)
    }
  }
  g.face(dir > 0 ? rows[0] : [...rows[0]].reverse(), rubber)
  g.face(dir > 0 ? [...rows[7]].reverse() : rows[7], rim)
  for (const z of [-0.8, 0.8]) {
    const light = (y: number, r: number, c: number) =>
      g.rod(v(dir * 14.73, y, z), v(dir * 14.755, y, z), r, c, 8, r, true)
    g.light.use(dir === 1 ? 'front' : 'tail', () => light(1.01, 0.066, dir === 1 ? 0xfff3d9 : red))
    light(0.84, 0.055, rubber)
  }
  if (dir > 0) {
    // Wiper arm and blade, seen against the lower half of the glass.
    const tip = v(14.725, 1.93, 0.74)
    g.rod(v(14.77, 1.09, 0.04), tip, 0.023, rubber, 5)
    g.rod(v(14.752, 1.38, 0.22), tip, 0.026, rubber, 5)
    box(g, 13.95, 3.35, 0, 1.1, 0.24, 1.5, steel)
    g.light.use('front', () =>
      g.rod(v(14.5, 3.35, 0), v(14.52, 3.35, 0), 0.055, 0xfff3d9, 8, 0.055, true),
    )
  }
}

function body(g: Batch, x: number) {
  const a = x === -12 ? -14.05 : x - 2.81,
    b = x === 12 ? 14.05 : x + 2.81
  const roof = (s: number) => [
    v(s, 2.62, -1.2),
    v(s, 3.06, -1.17),
    v(s, 3.14, -1.14),
    v(s, 3.25, -0.95),
    v(s, 3.25, 0.95),
    v(s, 3.14, 1.14),
    v(s, 3.06, 1.17),
    v(s, 2.62, 1.2),
  ]
  g.sweep(roof(a), roof(b), [silver, rim, silver, rim, silver, rim, silver, rubber], true)
  box(g, (a + b) / 2, 0.29, 0, b - a, 0.18, 2.32, rubber)
  for (const side of [-1, 1]) {
    const panel = (l: number, r: number, y: number, h: number, c: number, depth = 1.2) => {
      const p = (u: number, t: number) => v(u, t, side * depth)
      const points = [p(l, y), p(r, y), p(r, h), p(l, h)]
      g.face(side > 0 ? points : points.reverse(), c)
    }
    const window = (l: number, r: number) => {
      panel(l, r, 0.2, 0.34, rim)
      panel(l, r, 0.34, 1.16, silver)
      panel(l, l + 0.07, 1.16, 2.62, rubber)
      panel(r - 0.07, r, 1.16, 2.62, rubber)
      panel(l + 0.07, r - 0.07, 2.31, 2.62, glass)
      panel(l + 0.07, r - 0.07, 2.26, 2.31, rubber)
    }
    // Reflected light falls off down the lining. Only the ceiling strips
    // have the full cabin brightness.
    panel(b, a, 0.34, 1.16, 0x353c42, 1.14)
    g.light.use(wash(2.62, -3.3), () => panel(b, a, 1.16, 2.62, 0x59666e, 1.14))
    // A one-way car: the cyclist sees the continuous left window band.
    let l = a,
      r = b
    if (Math.abs(x) === 12) {
      const dir = Math.sign(x)
      const end = dir * 14.05
      const stripe = dir * 13.23
      const inner = dir * 12.61
      panel(Math.min(inner, end), Math.max(inner, end), 0.2, 1.16, silver)
      panel(Math.min(stripe, end), Math.max(stripe, end), 1.16, 2.62, glass)
      panel(Math.min(inner, stripe), Math.max(inner, stripe), 1.16, 2.62, red)
      if (dir > 0) r = inner
      else l = inner
    }
    if (side > 0) {
      const door = x > 0 ? l + 0.13 : r - 1.53
      panel(door, door + 1.4, 0.2, 0.3, rubber)
      for (const u of [door, door + 0.7]) {
        panel(u, u + 0.7, 0.3, 0.76, rim)
        panel(u, u + 0.07, 0.76, 2.62, rubber)
        panel(u + 0.07, u + 0.63, 0.76, 2.62, glass)
        panel(u + 0.63, u + 0.7, 0.76, 2.62, rubber)
      }
      if (x > 0) {
        panel(l, door, 0.2, 2.62, silver)
        l = door + 1.4
      } else {
        panel(door + 1.4, r, 0.2, 2.62, silver)
        r = door
      }
    }
    const n = Math.ceil((r - l) / 1.95)
    for (let i = 0; i < n; i++) window(l + ((r - l) * i) / n, l + ((r - l) * (i + 1)) / n)
  }
  // At grazing angles most sightlines meet a section end before the far wall.
  // Light only its inward face and keep the bellows dark.
  for (const u of [a, b]) {
    const left = rectangle(u - 0.0125, 1.48, 0, 2.54, 2.39)
    const right = rectangle(u + 0.0125, 1.48, 0, 2.54, 2.39)
    g.sweep(left, right, rubber)
    left.reverse()
    g.face(u === a ? left : right, rubber)
    g.light.use(wash(2.75, -2.54), () => g.face(u === a ? right : left, 0x384653))
  }
  if (x === -12 || x === 12) cab(g, Math.sign(x))
  if (x !== 12) {
    const fold = (i: number) => {
      const s = x + 2.78 + i * 0.055,
        w = i % 2 ? 1.09 : 1.16
      return [v(s, 3.13, -w), v(s, 3.13, w), v(s, 0.26, w), v(s, 0.26, -w)]
    }
    for (let i = 0; i < 8; i++) g.sweep(fold(i), fold(i + 1), i % 2 ? rubber : steel)
  }
}

function roofGear(g: Batch) {
  for (const x of [-11, 0, 11]) box(g, x, 3.34, 0, 2.5, 0.18, 1.55, steel)
  const elbow = v(9.32, 4.23, 0)
  g.rod(v(10.55, 3.43, 0), elbow, 0.055, rubber)
  for (const side of [-1, 1]) {
    g.rod(elbow, v(10.32, 5.25, 0.46 * side), 0.031, steel)
    g.rod(v(10.32, 5.25, 0.55 * side), v(10.32, 5.07, 0.82 * side), 0.021, rubber)
  }
  box(g, 10.32, 5.25, 0, 0.14, 0.075, 1.12, rubber)
}

export function tramCar(material: MeshStandardMaterial) {
  const g = new Batch()
  for (const x of centres) body(g, x)
  roofGear(g)
  const shell = g.geometry().index!.count
  for (const x of centres) {
    for (const z of [-0.7, 0.7]) {
      for (const dx of [-1.85, -0.95, 0, 0.95, 1.85]) {
        if (Math.abs(x + dx) > 12.5) continue
        box(g, x + dx, 1.05, z, 0.085, 0.66, 0.82, 0x474755)
        if ((dx === 0 && z > 0) || (dx === 0.95 && z < 0)) {
          box(g, x + dx + 0.19, 1.1, z, 0.28, 0.59, 0.39, 0x354352)
          box(g, x + dx + 0.19, 1.5, z, 0.2, 0.23, 0.17, 0x967668)
        }
      }
      g.rod(v(x + 0.55, 0.35, z), v(x + 0.55, 2.65, z), 0.023, 0xb6984b, 4)
      g.light.use('cabin', () => box(g, x, 2.59, z, 4.7, 0.055, 0.15, 0xcac9be))
    }
  }
  const wheels = g.geometry().attributes.position.count
  // Lowest facet touches y=0, including in the low-poly wheel profile.
  for (const x of axles)
    for (const sign of [-1, 1]) {
      const r = radius / Math.cos(Math.PI / 12)
      g.rod(v(x, radius, sign * 0.68), v(x, radius, sign * 0.81), r, rubber, 12, r, true)
    }
  const near = g.geometry()
  const detail = near.index!.count
  for (const x of centres) box(g, x, 1.68, 0, 5.65, 2.88, 2.18, rubber)
  const geometry = g.geometry()
  const p = geometry.attributes.position
  const indices = new Uint8BufferAttribute(p.count * 4, 4)
  const weights = new Uint8BufferAttribute(p.count * 4, 4, true)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    if (i >= wheels && i < near.attributes.position.count) {
      indices.setX(i, centres.length + axles.findIndex((a) => Math.abs(a - x) < 0.4))
      weights.setX(i, 1)
    } else {
      // Only the bellows blend between adjacent rigid sections.
      const k = Math.min(4, Math.max(0, Math.floor((x + 15.19) / 6)))
      const t = Math.max(0, Math.min(1, (centres[k] - 2.81 - x) / 0.38))
      indices.setXY(i, k, Math.max(0, k - 1))
      weights.setXY(i, 1 - t, t)
    }
  }
  geometry.setAttribute('skinIndex', indices)
  geometry.setAttribute('skinWeight', weights)
  const mesh = new SkinnedMesh(geometry, material)
  mesh.boundingSphere = new Sphere(v(0, 2.6, 0), 16)
  const bones = [...centres, ...axles].map((x) => {
    const bone = new Bone()
    bone.position.x = x
    mesh.add(bone)
    return bone
  })
  mesh.bind(new Skeleton(bones))
  let drawn = shell
  geometry.setDrawRange(0, drawn)
  mesh.onBeforeShadow = () => geometry.setDrawRange(detail, geometry.index!.count - detail)
  mesh.onAfterShadow = () => geometry.setDrawRange(0, drawn)
  return {
    mesh,
    bones,
    show(near: boolean) {
      drawn = near ? detail : shell
      geometry.setDrawRange(0, drawn)
    },
  }
}
