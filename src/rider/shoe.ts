import { Group } from 'three'
import type { Finishes } from './finishes'
import { Surface, Z, mix, sides, tau, tint, v } from './geometry'
import type { Paint } from './geometry'
import { ink, white } from './kit'

// Sections from the toe to the heel, in mm relative to the pedal spindle.
// Width is a half-width. The last column opens the collar around the ankle.
const last = [
  [-100, 4, 45, 54, 0],
  [-98, 21, 41, 58, 0],
  [-91, 36, 35, 65, 0],
  [-79, 45, 31, 72, 0],
  [-60, 49, 27, 77, 0],
  [-36, 51, 24, 81, 0],
  [-14, 51, 22, 85, 0],
  [9, 49, 22, 91, 0],
  [28, 46, 22, 100, 0],
  [51, 42, 24, 114, 0],
  [70, 39, 26, 127, 0],
  [77, 38, 26, 128, 0],
  [84, 37, 25, 122, 0.64],
  [95, 37, 24, 112, 1.01],
  [110, 36, 23, 106, 1.18],
  [128, 36, 22, 108, 1.14],
  [144, 35, 22, 111, 1.01],
  [156, 33, 23, 113, 0.74],
  [165, 28, 26, 115, 0.45],
  [170, 21, 32, 110, 0],
  [174, 13, 39, 101, 0],
  [176, 4, 48, 93, 0],
]

// Height of the spindle origin as the shoe rolls over the front tread,
// cleat and heel. Only these five profile points can support the shoe
// between tiptoe and flat. Coordinates are (z, y) in the shoe frame.
export function soleHeight(pitch: number) {
  const s = Math.sin(pitch),
    c = Math.cos(pitch)
  return Math.max(
    -0.08509 * s - 0.028146 * c,
    -0.07818 * s - 0.025146 * c,
    -0.01099 * s - 0.009101 * c,
    -0.007 * c,
    0.141 * s - 0.017 * c,
  )
}

export function shoe(parent: Group, side: number, materials: Finishes, upper: Paint = white) {
  const parts = new Surface(),
    sole = new Surface()
  const group = new Group()
  group.name = side > 0 ? 'Right shoe' : 'Left shoe'
  parent.add(group)
  const edge = tint(upper, 0.57)
  const trim = tint(upper, 0.81)

  // Evaluate panels, cables and perforations on the same curved last.
  function point(z: number, a: number, raise = 0, bottom = false) {
    const j = Math.max(
      1,
      last.findIndex((row) => row[0] >= z),
    )
    const [z0, w0, b0, h0] = last[j - 1],
      [z1, w1, b1, h1] = last[j]
    const t = (z - z0) / (z1 - z0)
    const w = w0 + (w1 - w0) * t,
      lo = b0 + (b1 - b0) * t,
      hi = h0 + (h1 - h0) * t
    const base = bottom ? lo : lo + Math.min(7, (hi - lo) * 0.36)
    const top = bottom ? lo + Math.min(14, (hi - lo) * 0.58) : hi
    const c = Math.cos(a),
      s = Math.sin(a)
    const x = (w + raise) * Math.sign(c) * Math.abs(c) ** 0.82 - side * Math.max(0, -z - 60) * 0.28
    const y = (base + top) / 2 + ((top - base) / 2 + raise) * Math.sign(s) * Math.abs(s) ** 0.67
    return v(x, y, z).multiplyScalar(0.001)
  }
  const outer = (z: number, a: number, h = 0) => point(z, side === 1 ? a : Math.PI - a, h)
  sole.loft(
    last.map(
      ([z]) =>
        (a) =>
          point(z, a, 0.6, true),
    ),
    (a) => tint(ink, 1.3 + 0.38 * Math.cos(2 * a)),
    20,
  )
  parts.grid(
    24,
    last.length,
    (u, j) => {
      const [z, , , , gap] = last[j]
      return point(z, Math.PI / 2 + gap + u * (tau - 2 * gap))
    },
    (u, j) => (j > 11 && j < 19 && (u === 0 || u === 1) ? edge : u > 0.66 || u < 0.34 ? upper : trim),
  )
  // End the upper at a rolled, padded collar with a recessed inner lining.
  for (const s of sides) {
    parts.tube(
      last.slice(11, 20).map(([z, , , , gap]) => point(z, Math.PI / 2 + s * gap)),
      0.0026,
      trim,
      7,
    )
    parts.grid(
      2,
      9,
      (u, i) => {
        const [z, , , , gap] = last[i + 11]
        return point(z, Math.PI / 2 + s * gap, -u * 3).add(v(s * 0.002 * u, -0.019 * u, 0))
      },
      (u) => (u === 0 ? edge : ink),
      false,
      s < 0,
    )
    const quarter = (z: number, a: number, h = 0) => point(z, s === 1 ? a : Math.PI - a, h)
    // Bonded heel counter and toe protector.
    parts.grid(
      5,
      11,
      (u, i) => {
        const z = last[11 + i][0]
        return quarter(z, -1.07 + u * (0.87 + 0.39 * ((z - 77) / 99) ** 2), 1.25)
      },
      (u) => (u === 1 ? edge : trim),
      false,
      s < 0,
    )
    parts.tube(
      [77, 84, 95, 110, 128, 144, 156, 165, 170, 174, 176].map((z) =>
        quarter(z, -0.2 + 0.39 * ((z - 77) / 99) ** 2, 1.4),
      ),
      0.0008,
      edge,
      5,
    )
    parts.tube(
      [-93, -81, -68, -54, -40, -27, -14, 0, 15, 34, 52, 68, 77].map((z) =>
        quarter(z, -0.56 - 0.17 * Math.cos(z * 0.035), 0.6),
      ),
      0.00078,
      edge,
      5,
    )
  }
  parts.grid(
    4,
    9,
    (u, i) => {
      const [z, , , , gap] = last[i + 11]
      const inside = (s: number) => point(z, Math.PI / 2 + s * gap, -3).add(v(s * 0.002, -0.019, 0))
      return mix(inside(1), inside(-1), u)
    },
    ink,
    false,
    true,
  )
  // Slim end caps, reflective heel transfers and tread blocks.
  parts.disc((a) => point(-100, a).addScaledVector(Z, 0.00008), trim, upper, 24, true)
  parts.disc((a) => point(176, a).addScaledVector(Z, -0.00008), trim, upper, 24)
  for (const z of [141, -67])
    sole.oval(v(0, z > 0 ? 0.023 : 0.03, z * 0.001), 0.025, 0.006, 0.02, ink, 10, 5)
  sole.tube([v(-0.026, 0.018, 0), v(0.026, 0.018, 0)], 0.011, 0x444956, 10, 1.7)
  for (const s of sides) {
    parts.line(v(0.021 * s, 0.012, -0.008), v(0.021 * s, 0.018, -0.008), 0.004, 0x848893, 8)
    parts.tube(
      [v(0.026 * s, 0.064, 0.167), v(0.014 * s, 0.065, 0.175), v(0, 0.067, 0.178)],
      0.0021,
      ink,
      6,
    )
    parts.tube(
      [v(0.025 * s, 0.057, 0.168), v(0.014 * s, 0.058, 0.175), v(0, 0.06, 0.178)],
      0.00125,
      0x969da4,
      5,
    )
  }

  // Recessed perforations on the vamp, with a tighter row along the outside.
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 6; j++) {
      const a = 0.05 + j * 0.36
      const z = -73 + i * 7 + (j % 2) * 3
      parts.disc(
        (t) => outer(z + 1.55 * Math.sin(t), a + 0.056 * Math.cos(t), 0.58),
        tint(upper, 0.18),
        edge,
        7,
        side < 0,
      )
    }
  }
  for (let i = 0; i < 3; i++) {
    parts.tube(
      [outer(-57 + i * 11, -0.38, 1), outer(-51 + i * 11, -0.06, 1), outer(-46 + i * 11, 0.18, 1)],
      0.0018,
      ink,
      6,
    )
  }
  // Lacing overlap under twin knurled tension dials.
  parts.grid(
    9,
    8,
    (u, j) => outer(-13 + j * 12 + 7 * u, 0.69 + 1.46 * u, 1.2),
    (u, j) => (u === 0 || u === 1 || j === 0 ? edge : upper),
    false,
    side < 0,
  )
  for (const z of [8, 48]) {
    const axis = v(side * 0.8, 0.58, -0.16).normalize()
    const center = outer(z, 0.51, -1)
    const dial = (mm: number) => center.clone().addScaledVector(axis, mm * 0.001)
    for (const s of sides) {
      const path = Array.from({ length: 11 }, (_, i) =>
        outer(z + s * (4 + Math.min(i * 2.7, 11)), 0.52 + i * 0.18, 2.4),
      )
      parts.tube(path, 0.0011, 0x656975, 6)
      const guide = path[10]
      parts.line(
        guide.clone().addScaledVector(Z, -0.004),
        guide.clone().addScaledVector(Z, 0.004),
        0.0025,
        ink,
        7,
      )
    }
    parts.tube(
      [dial(-4), dial(1), dial(3), dial(4), dial(9), dial(10)],
      [0.014, 0.014, 0.012, 0.011, 0.011, 0.0095],
      (_, j) => (j === 2 ? 0x777e89 : ink),
      18,
    )
    parts.line(dial(10), dial(10.5), 0.0068, 0x414754, 14)
    parts.line(dial(10.5), dial(11), 0.0027, 0xb6bac2, 6)
    const radial = Z.clone().cross(axis).normalize(),
      tangent = axis.clone().cross(radial)
    for (let i = 0; i < 16; i++) {
      const a = (i * tau) / 16
      const end = dial(8.7)
        .addScaledVector(radial, 0.011 * Math.cos(a))
        .addScaledVector(tangent, 0.011 * Math.sin(a))
      parts.line(end, end.clone().addScaledVector(axis, -0.004), 0.00068, 0x4c505c, 4)
    }
  }
  parts.standard(group, 'Shoes and cleats', 0.485, 0.035)
  sole.mesh(group, 'Carbon outsole', materials.carbon)
  return group
}
