import * as T from 'three'
import { Panels, point as p } from '../grafenberg/site'

const ivory = 0xfffcf4,
  signal = 0xe6381f,
  wheel = 0x29303a
const sections = 16

/** Club sailplane, +Z forward. Elliptical sections taper into the tail boom.
 * The dark cap is part of the shell so the canopy cannot flicker at distance. */
export function sailplane() {
  const root = new T.Group()
  const body = new Panels()
  const rings = [
    [-4.94, 0.82, 0.03, 0.035],
    [-4.5, 0.75, 0.085, 0.1],
    [-1.6, 0.7, 0.15, 0.17],
    [-0.55, 0.66, 0.275, 0.31],
    [0.01, 0.66, 0.37, 0.45],
    [0.68, 0.72, 0.39, 0.56],
    [1.32, 0.74, 0.38, 0.58],
    [1.84, 0.64, 0.34, 0.43],
    [2.41, 0.6, 0.23, 0.24],
    [2.78, 0.58, 0.11, 0.11],
    [2.89, 0.56, 0, 0],
  ]
  function ring(i: number, k: number) {
    const [z, y, w, h] = rings[i],
      a = (k * Math.PI * 2) / sections
    return p(w * Math.sin(a), y + h * Math.cos(a), z)
  }
  for (let i = 1; i < rings.length; i++)
    for (let k = 0; k < sections; k++) {
      const canopy = i > 4 && i < 9 && (k < 3 || k >= sections - 3)
      const tint = canopy ? (k === 0 || k === 15 ? 0x7697a9 : 0x273b4b) : ivory
      body.quad(ring(i - 1, k), ring(i - 1, k + 1), ring(i, k + 1), ring(i, k), tint)
    }
  for (const sign of [-1, 1]) {
    const stations = [
      [0, 0.87, 0.72, -0.47],
      [4.4, 1.04, 0.59, -0.36],
      [7.9, 1.27, 0.23, -0.23],
      [8.95, 1.42, 0.12, -0.17],
      [9, 1.91, -0.06, -0.16],
    ]
    const foil = (i: number, j: number) => {
      const [x, y, a, b] = stations[i],
        depth = 0.11 * (a - b)
      return [
        p(x * sign, y, a),
        p(x * sign, y + depth, (2 * a + b) / 3),
        p(x * sign, y, b),
        p(x * sign, y - depth * 0.36, (2 * a + b) / 3),
      ][j % 4]
    }
    for (let i = 0; i < stations.length - 1; i++)
      for (let j = 0; j < 4; j++)
        body.quad(
          foil(i, j),
          foil(i, j + 1),
          foil(i + 1, j + 1),
          foil(i + 1, j),
          i >= 2 ? signal : ivory,
        )
    const w = sign * 0.047
    body.quad(p(w, 0.72, -4.91), p(w, 0.72, -4.08), p(w, 2.18, -4.63), p(w, 2.18, -5.12), ivory)
    body.quad(
      p(0, 2.17, -4.49),
      p(1.37 * sign, 2.16, -4.74),
      p(1.37 * sign, 2.16, -5.1),
      p(0, 2.17, -5.19),
      ivory,
    )
    body.quad(
      p(1.37 * sign, 2.16, -4.74),
      p(1.65 * sign, 2.16, -4.86),
      p(1.65 * sign, 2.16, -5.04),
      p(1.37 * sign, 2.16, -5.1),
      signal,
    )
    for (let k = 0; k < 14; k++) {
      const axle = (j: number) =>
        p(
          sign * 0.078,
          0.2 + 0.2 * Math.sin((j * Math.PI) / 7),
          0.52 + 0.2 * Math.cos((j * Math.PI) / 7),
        )
      body.triangle(p(sign * 0.078, 0.2, 0.52), axle(k), axle(k + 1), wheel)
      if (sign > 0)
        body.quad(axle(k), { ...axle(k), x: -0.078 }, { ...axle(k + 1), x: -0.078 }, axle(k + 1), wheel)
    }
  }
  body.build(root, 'Segler · 18 m')
  return root
}

// A broad coordinated turn in a thermal over the meadow. The vertical
// velocity changes continuously, and the bank follows v²/(g·radius).
const radius = 255,
  speed = 24
export function thermal(seconds: number) {
  const omega = speed / radius
  const a = omega * seconds + 0.71
  return {
    x: 5890 + radius * Math.cos(a),
    z: -3676 + radius * Math.sin(a),
    y: 207 + 14 * Math.sin(a),
    yaw: -a,
    pitch: -Math.atan((14 * Math.cos(a)) / radius),
    bank: Math.atan(speed ** 2 / (9.81 * radius)),
  }
}
