import { point as p, site } from '../grafenberg/site'
import { pitch, straight } from './footprint'

const range = 1080,
  close = 365,
  lanes = 6,
  steps = 48
const chalk = 0xe6e1d7,
  steel = 0x9ca39e
const lamps = [
  [-51, -47],
  [52, -46],
  [-52, 44],
  [51, 44],
]

export function waldstadion() {
  const { frame, trim, faces, ornaments, finish } = site(
    'Rather Waldstadion',
    pitch,
    pitch.angle,
    range,
    close,
  )
  // Two straights and equal-radius bends. Paint the lane lines within
  // the mesh instead of stacking two nearly coplanar surfaces.
  function rim(r: number, i: number) {
    const half = steps / 2 + 1
    const a = (Math.PI * (i % half)) / (steps / 2)
    const sign = i < half ? 1 : -1
    return p(sign * (straight + r * Math.sin(a)), 0, sign * r * Math.cos(a))
  }
  for (let i = 0; i < steps + 2; i++) {
    const j = (i + 1) % (steps + 2)
    faces.triangle(p(0, 0, 0), rim(36.5, i), rim(36.5, j), 0x6a913b)
    for (let k = 0; k <= lanes; k++) {
      const r = 36.5 + k * 1.22
      faces.quad(rim(r, i), rim(r + 0.07, i), rim(r + 0.07, j), rim(r, j), chalk)
      if (k < lanes)
        faces.quad(rim(r + 0.07, i), rim(r + 1.22, i), rim(r + 1.22, j), rim(r + 0.07, j), 0xb55642)
    }
  }
  for (const sign of [-1, 1]) {
    const end = 52.5 * sign
    for (const z of [-3.66, 3.66]) {
      frame.box(p(end, 1.22, z), 0.11, 2.44, 0.11, 0, chalk)
      trim.beam(p(end, 2.44, z), p(end + sign * 1.62, 0.12, z), 0.042, steel)
    }
    frame.box(p(end, 2.44, 0), 0.11, 0.11, 7.44, 0, chalk)
    for (const d of [0, 5.5, 16.5]) {
      const u = (52.5 - d) * sign,
        v = d ? 3.66 + d : 34
      trim.box(p(u, 0.015, 0), 0.14, 0.02, v * 2, 0, chalk)
      if (d) for (const edge of [-v, v]) trim.box(p((end + u) / 2, 0.015, edge), d, 0.02, 0.14, 0, chalk)
    }
    trim.box(p(0, 0.015, sign * 34), 105, 0.018, 0.14, 0, chalk)
  }
  trim.box(p(0, 0.015, 0), 0.14, 0.018, 68, 0, chalk)
  for (let i = 0; i < steps; i++) {
    const at = (k: number, r: number) =>
      p(Math.cos((k * Math.PI) / 24) * r, 0.02, Math.sin((k * Math.PI) / 24) * r)
    ornaments.quad(at(i, 9.1), at(i, 9.22), at(i + 1, 9.22), at(i + 1, 9.1), chalk)
  }
  // The four 28 m peaks in DOM1 enclose the running track.
  for (const [x, z] of lamps) {
    frame.beam(p(x, -2, z), p(x, 27.28, z), 0.165, steel)
    frame.box(p(x, 27.38, z), 3.89, 1.53, 0.32, 0, 0x474e51)
    for (let k = 0; k < 5; k++)
      for (const h of [27.03, 27.73])
        trim.box(p(x + (k - 2) * 0.73, h, z - Math.sign(z) * 0.18), 0.63, 0.52, 0.12, 0, 0xe8eddf)
  }
  // Covered stand opposite the road. The lower rows continue past both ends.
  for (let i = 0; i < 7; i++) {
    frame.box(p(0, -0.5 + i * 0.17, 45.1 + i * 0.77), 43.4, 1.51 + i * 0.34, 0.78, 0, 0xb7b4ad)
    if (i > 1) trim.box(p(0, 0.31 + i * 0.34, 45.2 + i * 0.77), 35, 0.14, 0.47, 0, 0x455679)
  }
  for (const x of [-18, -9, 0, 9, 18]) frame.box(p(x, 2.18, 50.2), 0.27, 6.18, 0.23, 0, 0x36393c)
  frame.box(p(0, 5.25, 48.9), 38, 0.23, 6.6, 0, 0x484c52)
  return finish()
}
