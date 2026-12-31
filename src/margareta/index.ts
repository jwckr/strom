import * as T from 'three'
import { paint, plaque, point as p, site } from '../grafenberg/site'
import { westEnd } from './front'

// Coordinates measured about the crossing. The west portal faces local -X.
export const crossing = { x: 6474.09, z: -801.66, y: 30.6, angle: 0.0763 }
const distance = 1350,
  close = 290
const plaster = 0xfff3dd,
  stone = 0xb65f48,
  slate = 0x3e454f,
  glass = 0x252932
const ridge = 22.1,
  eave = 16.7,
  half = 5.7
const north = -12.5,
  south = 12.56
const west = -33,
  east = 12.12
const polar = (a: number, r: number, y: number) => p(Math.sin(a) * r, y, Math.cos(a) * r)

export function margareta() {
  const { frame, trim, faces, ornaments, detail, finish } = site(
    'Basilika St. Margareta',
    crossing,
    crossing.angle,
    distance,
    close,
  )
  frame.box(p((east + west) / 2, (eave - 2) / 2, 0), east - west, eave + 2, half * 2, 0, plaster)
  frame.box(p(0.02, (eave - 2) / 2, 0), 11.47, eave + 2, south - north, 0, plaster)
  frame.box(p(-13.65, 2.52, 0), 38.68, 9.05, 22.4, 0, plaster)
  frame.box(p(-13.65, -0.5, 0), 38.76, 2.58, 22.53, 0, 0x514342)
  // Two intersecting pitched roofs. The choir continues in a half round apse.
  for (const x of [west, east])
    faces.triangle(p(x, eave, -half), p(x, ridge, 0), p(x, eave, half), stone)
  for (const sign of [-1, 1]) {
    const z = sign * half
    const end = sign === 1 ? south : north
    faces.quad(
      p(west - 0.18, eave, z),
      p(east + 0.18, eave, z),
      p(east + 0.18, ridge, 0),
      p(west - 0.18, ridge, 0),
      slate,
    )
    faces.quad(p(z, eave, north), p(z, eave, south), p(0, ridge, south), p(0, ridge, north), slate)
    faces.triangle(p(-half, eave, end), p(0, ridge, end), p(half, eave, end), plaster)
    faces.quad(
      p(west - 0.08, 7.05, sign * 11.41),
      p(-5.65, 7.05, sign * 11.41),
      p(-5.65, 11.31, z),
      p(west - 0.08, 11.31, z),
      slate,
    )
    faces.triangle(p(west, 7.03, z), p(west, 7.03, sign * 11.2), p(west, 11.31, z), stone)
    for (const x of [west, -26.4, -19.5, -12.6, -5.85]) {
      const centre = x === west ? x + 0.23 : x
      trim.box(p(centre, 3.54, sign * 11.22), 0.49, 7.04, 0.22, 0, stone)
      trim.box(p(centre, 13.85, sign * 5.73), 0.45, 5.63, 0.23, 0, stone)
    }
    for (let k = 0; k < 4; k++) {
      const x = -29.74 + k * 6.86
      for (const u of [-0.94, 0.94]) {
        const a = x + u
        trim.box(p(a, 13.02, sign * 5.74), 1.11, 2.91, 0.088, 0, glass)
        for (let j = 0; j < 8; j++) {
          const tip = (i: number) =>
            p(
              a + 0.555 * Math.cos((i * Math.PI) / 8),
              14.475 + 0.555 * Math.sin((i * Math.PI) / 8),
              sign * 5.79,
            )
          ornaments.triangle(p(a, 14.475, sign * 5.79), tip(j), tip(j + 1), glass)
        }
      }
      const rosette = (i: number, r: number) =>
        p(x + r * Math.sin((i * Math.PI) / 6), 5.18 + r * Math.cos((i * Math.PI) / 6), sign * 11.23)
      for (let j = 0; j < 12; j++) {
        ornaments.triangle(rosette(j, 0), rosette(j, 0.88), rosette(j + 1, 0.88), glass)
        ornaments.quad(
          rosette(j, 0.88),
          rosette(j + 1, 0.88),
          rosette(j + 1, 1.05),
          rosette(j, 1.05),
          stone,
        )
      }
    }
    trim.beam(p(west - 0.1, eave, z), p(west - 0.1, ridge, 0), 0.12, slate, false)
    trim.beam(p(0, ridge, end), p(z, eave, end), 0.15, stone, false)
    for (const x of [-5.47, 5.47]) trim.box(p(x, 7.4, end), 0.6, 18.3, 0.43, 0, stone)
    for (const x of [-2.7, 0, 2.7]) trim.box(p(x, 10.96, end + sign * 0.12), 1.15, 5.45, 0.14, 0, glass)
  }
  for (const x of [-half, half]) trim.box(p(x, 13.82, 0), 0.4, 5.62, 25.24, 0, stone)
  frame.cone(p(east, 5.64, 0), 15.3, 5.55, 5.55, 0, plaster, 16)
  frame.cone(p(east, 16.02, 0), 5.5, 5.76, 0, 0, slate, 16)

  // Each tower facet has two belfry stages and a gable under the spire.
  const step = Math.PI / 4
  const windows = new T.Group()
  detail.add(windows)
  const clock = paintClock()
  for (let i = 0; i < 8; i++) {
    const a = step * i
    const v = (u: number, y: number, depth = 0) =>
      p(Math.sin(a) * (5.2 + depth) + Math.cos(a) * u, y, Math.cos(a) * (5.2 + depth) - Math.sin(a) * u)
    const left = polar(a - step / 2, 5.63, 32)
    const right = polar(a + step / 2, 5.63, 32)
    const peak = v(0, 35.6),
      apex = p(0, 49.4, 0)
    faces.quad(v(-2.16, 18.1), v(2.16, 18.1), right, left, plaster)
    faces.triangle(left, right, peak, plaster)
    faces.triangle(left, peak, apex, slate)
    faces.triangle(right, peak, apex, slate)
    frame.beam(p(left.x, 19, left.z), left, 0.26, stone, false)
    for (const h of [21.35, 26.86, 31.89]) frame.box(v(0, h), 4.42, 0.37, 0.25, a, stone)
    trim.beam(left, peak, 0.16, stone, false)
    trim.beam(right, peak, 0.16, stone, false)
    for (const y of [22.29, 27.44]) {
      if (i % 2 === 0 && y > 25) {
        plaque(windows, v(0, 29.3, 0.11), 3.55, 3.55, a, clock)
        continue
      }
      for (const u of [-0.54, 0.54]) {
        trim.box(v(u, y + 1.12, 0.058), 0.87, 2.26, 0.12, a, glass)
        for (let j = 0; j < 8; j++) {
          const arc = (k: number, r: number) =>
            v(u + Math.cos((k * Math.PI) / 8) * r, y + 2.25 + Math.sin((k * Math.PI) / 8) * r, 0.1)
          ornaments.triangle(v(u, y + 2.25, 0.1), arc(j, 0.44), arc(j + 1, 0.44), glass)
          ornaments.quad(arc(j, 0.44), arc(j + 1, 0.44), arc(j + 1, 0.62), arc(j, 0.62), stone)
        }
      }
    }
  }
  frame.beam(p(0, 48.9, 0), p(0, 51.25, 0), 0.059, 0xae854a)
  frame.beam(p(-0.67, 50.57, 0), p(0.67, 50.57, 0), 0.054, 0xbe9652)
  frame.globe(p(0, 49.4, 0), 0.31, 0xc7994f)
  // Cut the west painting to the measured roof contour.
  const outline = [
    [-11.2, 0],
    [11.2, 0],
    [11.2, 7.05],
    [5.7, 11.3],
    [5.7, eave],
    [0, ridge],
    [-5.7, eave],
    [-5.7, 11.3],
    [-11.2, 7.05],
  ].map(([u, y]) => new T.Vector2(u, y))
  const geo = new T.BufferGeometry()
  geo.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      outline.flatMap((v) => [west - 0.032, v.y, v.x]),
      3,
    ),
  )
  geo.setAttribute(
    'uv',
    new T.Float32BufferAttribute(
      outline.flatMap((v) => [0.5 + v.x / 22.4, v.y / 22.4]),
      2,
    ),
  )
  geo.setIndex(T.ShapeUtils.triangulateShape(outline, []).flat())
  geo.computeVertexNormals()
  const westFace = new T.Mesh(
    geo,
    new T.MeshStandardMaterial({ map: westEnd(), side: T.DoubleSide, roughness: 0.91 }),
  )
  westFace.name = 'Westportal'
  westFace.receiveShadow = true
  detail.add(westFace)
  for (const z of [-10.91, -5.22, 5.22, 10.91]) {
    const h = Math.abs(z) > 6 ? 7.2 : 16.55
    trim.box(p(west - 0.058, h / 2, z), 0.165, h, 0.47, 0, stone)
  }
  for (const z of [-2.63, -1.92, 1.92, 2.63])
    trim.beam(p(west - 0.06, 0, z), p(west - 0.06, 4.05, z), 0.118, 0xad9986)
  return finish()
}

function paintClock() {
  return paint(192, 192, (g) => {
    g.translate(96, 96)
    g.beginPath()
    g.arc(0, 0, 92, 0, Math.PI * 2)
    g.fillStyle = '#272325'
    g.fill()
    g.fillStyle = '#f8c865'
    for (let i = 0; i < 12; i++) {
      g.fillRect(-3, -82, 6, 16)
      g.rotate(Math.PI / 6)
    }
    g.rotate(-0.98)
    g.fillRect(-3, -48, 6, 55)
    g.rotate(2)
    g.fillRect(-2, -62, 4, 70)
  })
}
