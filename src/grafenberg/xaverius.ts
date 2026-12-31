import * as T from 'three'
import { Surface } from '../world/geometry'
import { seeded } from '../world/path'
import { paint, point as p, site } from './site'

// LoD2 17/68013/43734. X follows the ridge towards the choir, Z faces the ride.
const anchor = p(2320.01, 11.2, -2314.62)
const heading = 0.7855
const skyline = 1500
const near = 255
const brick = 0x915e4c,
  reveal = 0x56372f,
  stone = 0xd7c9b0,
  slate = 0x494848,
  glass = 0x25282b

// Only the plain scene needs a shell. Keep the two staggered parapets,
// the hip over the choir and the low wing returning towards the street.
function shell({ root, faces }: ReturnType<typeof site>) {
  const walls = new Surface()
  function block(x: number, end: number, z: number, back: number, height: number) {
    const top = [p(x, height, z), p(end, height, z), p(end, height, back), p(x, height, back)]
    for (let i = 0; i < 4; i++) {
      const a = top[i],
        b = top[(i + 1) % 4]
      walls.vertical({ ...a, y: -1.5 }, a, b, { ...b, y: -1.5 }, 0, Math.hypot(a.x - b.x, a.z - b.z))
    }
    faces.quad(top[3], top[2], top[1], top[0], slate)
  }
  block(-4.95, 2.51, 0, 6.55, 44.46)
  block(0, 5.76, 0, 5.64, 45.28)
  block(-4.94, 51.19, -21.89, 0, 6.36)
  block(2.51, 42.18, 0, 6.09, 6.36)
  block(33.63, 42.18, 6.09, 7.94, 5.79)
  block(42.18, 51.14, 2.18, 18.23, 6.36)
  block(42.58, 50.65, 18.23, 21.2, 4.55)
  const west = -0.27,
    east = 51.49,
    eave = 14.39
  block(west, east, -17.55, 2.18, eave)
  const peak = p(west, 20.05, -7.68),
    hip = p(44.87, 20.05, -7.68)
  for (const z of [-17.55, 2.18]) {
    const a = p(west, eave, z),
      b = p(east, eave, z)
    faces.quad(a, b, hip, peak, slate)
    faces.triangle(a, peak, p(west, eave, -7.68), brick)
  }
  faces.triangle(hip, p(east, eave, -17.55), p(east, eave, 2.18), slate)
  faces.quad(p(2.51, 6.36, 6.09), p(42.18, 6.36, 6.09), p(46.68, 7.43, 2.18), p(2.51, 7.43, 2.18), slate)
  faces.quad(p(-4.94, 6.36, 0), p(-4.94, 6.36, -21.89), p(west, 7.5, -17.55), p(west, 7.5, 0), slate)
  faces.quad(
    p(-4.94, 6.36, -21.89),
    p(51.19, 6.36, -21.89),
    p(51.19, 7.5, -17.55),
    p(west, 7.5, -17.55),
    slate,
  )
  const random = seeded(734)
  const map = paint(256, 256, (g) => {
    g.fillStyle = '#b59580'
    g.fillRect(0, 0, 256, 256)
    const shades = ['#865342', '#986651', '#995b49', '#7d5042', '#925d4c']
    for (let row = 0; row < 48; row++)
      for (let col = -1; col < 16; col++) {
        g.fillStyle = shades[Math.floor(random() * shades.length)]
        g.fillRect(16 * col + (row % 2) * 8, (row * 256) / 48, 15.3, 4.7)
      }
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(0.25, 0.25)
  walls.build(
    root,
    new T.MeshStandardMaterial({ map, roughness: 0.92 }),
    'St. Franziskus · Backstein',
    true,
  )
}

type Wall = (u: number, y: number, d: number) => ReturnType<typeof p>

export function xaverius(packed: boolean) {
  const church = site('St. Franziskus Xaverius', anchor, heading, skyline, near)
  const { frame, trim, faces, ornaments, finish } = church
  if (!packed) shell(church)

  // Keep the arched silhouettes at a distance, switch the reveals and bars off.
  function arch(
    wall: Wall,
    u: number,
    bottom: number,
    spring: number,
    r: number,
    colour: number,
    rim: number,
    bars = 0,
  ) {
    const v = (x: number, y: number, d = 0.08) => wall(u + x, y, d)
    const arc = (i: number, radius: number, d: number) =>
      v(radius * Math.cos((i * Math.PI) / 6), spring + radius * Math.sin((i * Math.PI) / 6), d)
    const depth = 0.24
    faces.quad(v(-r, bottom), v(r, bottom), v(r, spring), v(-r, spring), colour)
    for (let i = 0; i < 6; i++) {
      faces.triangle(v(0, spring), arc(i, r, 0.08), arc(i + 1, r, 0.08), colour)
      ornaments.quad(
        arc(i, r, 0.08),
        arc(i + 1, r, 0.08),
        arc(i + 1, r, depth),
        arc(i, r, depth),
        reveal,
      )
      ornaments.quad(
        arc(i, r, depth),
        arc(i + 1, r, depth),
        arc(i + 1, r + 0.09, depth),
        arc(i, r + 0.09, depth),
        rim,
      )
      ornaments.quad(
        arc(i, r + 0.09, depth),
        arc(i + 1, r + 0.09, depth),
        arc(i + 1, r + 0.09, 0),
        arc(i, r + 0.09, 0),
        brick,
      )
    }
    for (const sign of [-1, 1]) {
      const x = sign * r,
        edge = sign * (r + 0.09)
      ornaments.quad(v(x, bottom), v(x, spring), v(x, spring, depth), v(x, bottom, depth), reveal)
      ornaments.quad(
        v(x, bottom, depth),
        v(x, spring, depth),
        v(edge, spring, depth),
        v(edge, bottom, depth),
        rim,
      )
      ornaments.quad(
        v(edge, bottom, depth),
        v(edge, spring, depth),
        v(edge, spring, 0),
        v(edge, bottom, 0),
        brick,
      )
    }
    for (let j = 1; j <= bars; j++) {
      const y = bottom + (j * (spring - bottom)) / (bars + 1)
      ornaments.quad(v(-r, y, 0.19), v(r, y, 0.19), v(r, y + 0.11, 0.12), v(-r, y + 0.11, 0.12), rim)
    }
  }

  const front: Wall = (u, y, d) => p(-4.95 - d, y, u)
  const side: Wall = (u, y, d) => p(u, y, 6.55 + d)
  const stair: Wall = (u, y, d) => p(5.77 + d, y, -u)
  for (let i = 0; i < 5; i++) arch(front, 1.04 + 1.12 * i, 34.3, 41.15, 0.34, 0x211c1c, brick, 7)
  for (let i = 0; i < 3; i++) arch(side, -3.78 + 1.26 * i, 34.3, 41.15, 0.34, 0x211c1c, brick, 7)
  for (let i = 0; i < 4; i++) {
    const y = 5.8 + i * 5.7
    arch(front, 3.28, y, y + 1.52, 0.16, reveal, brick)
    trim.box(front(3.28, y, 0.12), 0.34, 0.1, 0.36, 0, stone)
    const step = 17.45 + i * 6.24
    arch(stair, -2.72, step, step + 1.03, 0.14, reveal, brick)
  }
  frame.box(side(-1.26, 17.1, 0.07), 0.32, 34.4, 0.15, 0, reveal)
  frame.box(side(-1.06, 17.1, 0.11), 0.15, 34.4, 0.24, 0, brick)
  frame.box(p(-1.22, 44.4, 3.28), 7.64, 0.18, 6.71, 0, slate)
  frame.box(p(2.88, 45.22, 2.82), 5.91, 0.16, 5.79, 0, slate)
  frame.box(p(-1.25, 45.46, 3.28), 0.13, 3.3, 0.14, 0, 0x423e39)
  frame.box(p(-1.25, 46.1, 3.28), 0.13, 0.14, 1.95, 0, 0x423e39)
  for (const y of [28.8, 42.4]) trim.box(front(3.28, y, 0.36), 0.79, 0.49, 0.72, 0, stone)

  // Landing in the setback between the two tower faces.
  trim.box(p(4.02, 42, 5.96), 1.88, 0.16, 0.75, 0, stone)
  trim.box(p(4.02, 43.26, 6.3), 1.89, 0.07, 0.07, 0, slate)
  for (let i = 0; i <= 6; i++) trim.box(p(3.12 + i * 0.3, 42.64, 6.3), 0.05, 1.22, 0.05, 0, slate)

  const nave: Wall = (u, y, d) => p(u, y, 2.19 + d)
  const aisle: Wall = (u, y, d) => p(u, y, 6.1 + d)
  // Four clear clerestory bays in the oblique image. Do not extrapolate
  // through the tree canopy on the choir side.
  for (let i = 0; i < 4; i++) {
    const x = 8.84 + i * 5.56
    arch(nave, x, 8.35, 12.44, 0.52, glass, stone, 4)
    trim.box(nave(x, 8.3, 0.14), 1.35, 0.17, 0.36, 0, stone)
  }
  for (const x of [14.4, 19.96]) {
    for (const dx of [-1.12, 0, 1.12]) arch(aisle, x + dx, 3.8, 4.39, 0.42, 0x65443b, brick)
    trim.box(aisle(x, 3.73, 0.14), 3.42, 0.15, 0.37, 0, stone)
  }
  frame.box(aisle(18.07, 6.35, 0.1), 31.17, 0.23, 0.36, 0, stone)
  frame.box(nave(28.62, 14.33, 0.06), 45.79, 0.17, 0.25, 0, slate)
  trim.box(nave(17.27, 10.9, 0.13), 0.12, 6.87, 0.15, 0, 0x594638)

  // The DGM rises 0.66–0.77 m above the LoD2 datum across the five bays.
  trim.box(front(-8.23, 0.63, 0.68), 1.49, 0.41, 13.95, 0, 0xa59582)
  trim.box(front(-8.23, 0.88, 0.36), 0.88, 0.12, 13.95, 0, stone)
  for (let i = 0; i < 5; i++) {
    const u = -13.63 + i * 2.7
    faces.quad(
      front(u - 1.14, 0.9, 0.1),
      front(u + 1.14, 0.9, 0.1),
      front(u + 1.14, 4.25, 0.1),
      front(u - 1.14, 4.25, 0.1),
      glass,
    )
    for (const sign of [-1, 1]) trim.box(front(u + sign * 1.23, 2.59, 0.18), 0.45, 3.36, 0.2, 0, stone)
    trim.box(front(u, 4.36, 0.18), 0.45, 0.22, 2.66, 0, stone)
  }
  frame.box(front(-10.94, 6.33, 0.1), 0.38, 0.22, 21.88, 0, stone)
  // Stone wheel over the porch.
  const rose = (i: number, r: number, d: number) =>
    p(-0.3 - d, 10.95 + r * Math.cos((i * Math.PI) / 12), -8.1 + r * Math.sin((i * Math.PI) / 12))
  for (let i = 0; i < 24; i++) {
    faces.triangle(rose(i, 0, 0.06), rose(i, 2.43, 0.06), rose(i + 1, 2.43, 0.06), glass)
    faces.quad(
      rose(i, 2.43, 0.06),
      rose(i + 1, 2.43, 0.06),
      rose(i + 1, 2.84, 0.32),
      rose(i, 2.84, 0.32),
      stone,
    )
    if (i % 2 === 0)
      ornaments.triangle(rose(i - 1, 0.6, 0.18), rose(i + 1, 0.6, 0.18), rose(i, 2.45, 0.18), stone)
  }
  return finish()
}
