import { facadeCodes } from './facadeCodes'
import { BufferGeometry, Float32BufferAttribute, MeshLambertMaterial, Texture } from 'three'
import { expect, it } from 'vitest'
import { estimated, mapped } from './entrances.json'
import { courses, sampleAtlas } from './elevations'

function wall(relief = false, skirt = true) {
  // Two storeys, an asymmetric gable and a skirt extending below ground.
  // The roof and a separate, very narrow return share the corner at (6, 8).
  const p = [
    [0, 2, 0],
    [6, 2, 0],
    [6, 8, 0],
    [0, 8, 0],
    [2, 11, 0],
    [0, -4, 0],
    [6, -4, 0],
    [6, 2, -1],
    [6, 8, -1],
  ]
  const indices = [0, 1, 2, 0, 2, 3, 3, 2, 4, 5, 6, 1, 5, 1, 0, 1, 7, 8, 1, 8, 2, 2, 8, 4]
  if (!skirt) indices.splice(9, 6)
  const g = new BufferGeometry()
  g.setAttribute(
    'position',
    new Float32BufferAttribute(
      indices.flatMap((i) => p[i]),
      3,
    ),
  )
  g.setAttribute(
    'uv',
    new Float32BufferAttribute(
      indices.flatMap((i) => [0.14 + (p[i][0] - p[i][2]) * 0.1, Math.max(2, p[i][1]) * 0.07]),
      2,
    ),
  )
  if (relief)
    g.setAttribute(
      'lightUV',
      new Float32BufferAttribute(
        indices.flatMap(() => [0.65, 0.3]),
        2,
      ),
    )
  g.computeVertexNormals()
  return g
}

it('keeps roof, blind return, gable and buried skirt out of the window grid', () => {
  const g = wall()
  const original = g.attributes.position
  courses(g)
  const { position, normal, courses: rows } = g.attributes
  expect(position).toBe(original)
  expect(normal.normalized).toBe(true)
  expect(normal.getZ(0)).toBe(1)
  expect(rows.getX(0)).toBe(0)
  expect(rows.getX(1)).toBe(256)
  expect(rows.getY(2)).toBe(256)
  expect(rows.getY(8)).toBeGreaterThan(256)
  expect(rows.getY(9)).toBeLessThan(0)
  for (let i = 0; i < 15; i++) {
    expect(rows.getZ(i)).toBe(2)
    expect(rows.getW(i)).toBe(rows.getW(0))
  }
  expect(rows.getZ(15)).toBe(0)
  expect(rows.getW(15)).toBeGreaterThan(0)
  expect(rows.getW(21)).toBe(0)
  expect(normal.array.byteLength + rows.array.byteLength).toBeLessThan(12 * position.count)
  g.dispose()
})

it('does not light a second set of windows behind surveyed glazing', () => {
  const g = wall(true)
  courses(g)
  expect(g.attributes.courses.getZ(0)).toBe(0)
  g.dispose()
})

it('takes the dominant wall tint from the atlas and works without a canvas', () => {
  const material = new MeshLambertMaterial({ map: new Texture() })
  expect(sampleAtlas(material)).toBeUndefined()
  const pixels = new Uint8ClampedArray(1024 * 1024 * 4)
  pixels.fill(221)
  const g = wall()
  courses(g, pixels)
  expect(Math.floor(g.attributes.courses.getW(1) / 1024)).toBe(6)
  g.dispose()
  material.map!.dispose()
  material.dispose()
})

it('raises a level grid over the bank between corners without moving the eaves or counting the skirt', () => {
  const g = wall()
  const bank = (x: number) => 4.75 - Math.abs(x - 2)
  courses(g, undefined, bank)
  const rows = g.attributes.courses
  expect(rows.getZ(0)).toBe(1)
  expect(rows.getY(0)).toBe(Math.round((128 * (2 - 4.75)) / 3.25))
  expect(rows.getY(1)).toBe(rows.getY(0))
  expect(rows.getY(2)).toBe(128)
  expect(rows.getY(8)).toBeGreaterThan(128)
  expect(rows.getY(9)).toBeLessThan(rows.getY(0))
  g.dispose()
})

it('leaves a low wall blind when only the gable clears the terrain', () => {
  const g = wall()
  courses(g, undefined, () => 6)
  expect(g.attributes.courses.getZ(0)).toBe(0)
  g.dispose()
})

// Like the Benderstraße gable at 8,511 m. The two bottom corners recede
// 19.5 cm, turning the outside triangles by just over three degrees.
function twistedGable(recess = 0.195) {
  const points = [
    [0, 0, 0],
    [3.55, 0, -recess],
    [3.55, 13.9, 0],
    [0, 17.1, 0],
    [-3.55, 13.9, 0],
    [-3.55, 0, -recess],
    [6.55, 0, -recess],
    [6.55, 13.9, 0],
  ]
  const indices = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 1, 6, 7, 1, 7, 2]
  const g = new BufferGeometry()
  g.setAttribute(
    'position',
    new Float32BufferAttribute(
      indices.flatMap((i) => points[i]),
      3,
    ),
  )
  g.setAttribute(
    'uv',
    new Float32BufferAttribute(
      indices.flatMap((i) => [0.5 + points[i][0] / 20, points[i][1] / 20]),
      2,
    ),
  )
  g.computeVertexNormals()
  return g
}

it('continues the same grid across twisted diagonals but stops at a vertical corner', () => {
  const g = twistedGable()
  courses(g)
  const rows = g.attributes.courses
  for (let i = 0; i < 12; i++) {
    expect(rows.getZ(i)).toBe(4)
    expect(rows.getW(i)).toBe(rows.getW(0))
  }
  expect(rows.getX(0)).toBe(128)
  expect(rows.getX(1)).toBe(256)
  expect(rows.getY(2)).toBe(512)
  expect(rows.getY(5)).toBeGreaterThan(512)
  expect(rows.getX(11)).toBe(0)
  expect(rows.getX(12)).toBe(0)
  g.dispose()
})

it('propagates surveyed relief across a diagonal even if the outer triangle leans', () => {
  const g = twistedGable(0.23)
  const light = new Float32BufferAttribute(new Float32Array(2 * g.attributes.position.count), 2)
  light.setX(4, 0.65)
  g.setAttribute('lightUV', light)
  courses(g)
  const rows = g.attributes.courses
  for (let i = 0; i < 12; i++) {
    expect(rows.getZ(i)).toBe(0)
    expect(rows.getW(i)).toBe(rows.getW(4))
  }
  g.dispose()
})

it('stops the rows under a valley between taller eaves', () => {
  const g = twistedGable()
  for (const i of [5, 7]) g.attributes.position.setY(i, 7)
  g.computeVertexNormals()
  courses(g)
  const rows = g.attributes.courses
  expect(rows.getZ(0)).toBe(2)
  expect(rows.getY(5)).toBe(256)
  expect(rows.getY(2)).toBeGreaterThan(256)
  g.dispose()
})

it('leaves a diagonal cutout blank when its neighbour belongs to another photo', () => {
  const g = twistedGable()
  // Only one endpoint of the shared edge still has the same atlas address.
  g.attributes.uv.setX(2, 0.9)
  courses(g)
  const rows = g.attributes.courses
  for (let i = 0; i < 12; i++) expect(rows.getZ(i)).toBe(0)
  g.dispose()
})

function foldedWall(points: number[][], indices: number[]) {
  const g = new BufferGeometry()
  g.setAttribute(
    'position',
    new Float32BufferAttribute(
      indices.flatMap((i) => points[i]),
      3,
    ),
  )
  g.setAttribute(
    'uv',
    new Float32BufferAttribute(
      indices.flatMap((i) => [(points[i][0] + 12) / 24, (points[i][1] + 1) / 12]),
      2,
    ),
  )
  g.computeVertexNormals()
  return g
}

it('reserves the first bay for the annex only on the matching east wall', () => {
  function eastWall(shift: number) {
    const g = foldedWall(
      [
        [3354.65, 11.39, -2264.88],
        [3354.18, 11.39, -2272.21 + shift],
        [3354.18, 15.83, -2272.21 + shift],
        [3354.65, 15.82, -2264.88],
      ],
      [0, 1, 2, 0, 2, 3],
    )
    courses(g)
    g.dispose()
    return g.attributes.courses
  }
  const grid = eastWall(0)
  const other = eastWall(0.1)
  for (let i = 0; i < grid.count; i++) {
    expect(grid.getZ(i)).toBe(32751)
    expect(other.getZ(i)).toBe(1)
    expect(grid.getX(i)).toBe(other.getX(i))
    expect(grid.getY(i)).toBe(other.getY(i))
  }
  expect(grid.getX(0)).toBe(0)
  expect(grid.getX(1)).toBe(256)
})

// Hansaplatz, in local wall coordinates. A 19 cm setback at one foot
// tilts the narrow middle triangle by 17.5° along an eight-metre diagonal.
function steppedFoot(depth: number) {
  const points = [
    [0, 8.12, 0],
    [0, 0, 0],
    [7.77, 0, 0],
    [8.34, -0.03, -depth],
    [8.34, 8.12, 0],
  ]
  return foldedWall(points, [0, 1, 2, 0, 2, 3, 0, 3, 4])
}

it('keeps both storeys and the wall lighting continuous across the narrow fold at Hansaplatz', () => {
  const g = steppedFoot(0.19)
  courses(g)
  const { courses: rows, normal, position } = g.attributes
  expect(position.getZ(5)).toBeCloseTo(-0.19)
  expect(rows.getW(0)).toBeGreaterThan(0)
  for (let i = 0; i < 9; i++) {
    expect(rows.getW(i)).toBe(rows.getW(0))
    expect(rows.getZ(i)).toBe(2)
    expect(normal.getZ(i)).toBe(1)
    expect(normal.getY(i)).toBe(0)
  }
  expect(rows.getX(8)).toBe(384)
  expect(rows.getY(8)).toBe(256)
  g.dispose()
})

it('does not continue the window grid across a deep fold in the same photograph', () => {
  const g = steppedFoot(0.6)
  courses(g)
  expect(g.attributes.courses.getZ(0)).toBe(0)
  expect(g.attributes.courses.getW(3)).toBe(0)
  g.dispose()
})

it('keeps the three-storey wing separate below a shallow eaves step on Benderstraße', () => {
  const g = foldedWall(
    [
      [0, 10.26, 0],
      [-11, 10.14, 0.36],
      [-3.02, 10, 0],
      [-3.02, 0, 0],
      [0, 0, 0],
    ],
    [0, 1, 2, 0, 2, 3, 0, 3, 4],
  )
  courses(g)
  const rows = g.attributes.courses
  expect(rows.getZ(3)).toBe(3)
  expect(rows.getX(3)).toBe(128)
  expect(rows.getX(4)).toBe(0)
  g.dispose()
})

// Place a synthetic two-bay wall at a known OSM anchor. Its left bay
// faces the approach and its original window datum is y=2.
function frontage([x, z, angle]: number[], relief = false, skirt = true) {
  const turn = Math.PI / 2 - (angle * Math.PI) / 180
  const g = wall(relief, skirt)
    .translate(-1.5, 0, 0)
    .rotateY(turn)
    .translate(x / 10, 0, z / 10)
  const along = (u: number, v: number) => (u - x / 10) * Math.cos(turn) - (v - z / 10) * Math.sin(turn)
  const out = (u: number, v: number) => (u - x / 10) * Math.sin(turn) + (v - z / 10) * Math.cos(turn)
  return { g, along, out }
}

it('seats one entrance on the buried skirt without shifting the upper storey', () => {
  const { g } = frontage(mapped[0])
  courses(
    g,
    undefined,
    () => 1.65,
    () => 1.68,
  )
  const { courses: rows, position, normal } = g.attributes
  const packed = -rows.getZ(0)
  expect(packed % 8).toBe(2)
  expect(Math.floor(packed / 8) % 16).toBe(0)
  const sill = 2 + (3 * (Math.floor(packed / 128) - 192)) / 256
  expect(Math.abs(sill - 1.745)).toBeLessThan(0.007)
  for (let i = 0; i < 15; i++) expect(rows.getZ(i)).toBe(-packed)
  expect(rows.getY(2)).toBe(256)
  expect(rows.getZ(15)).toBe(0)
  expect(rows.array.byteLength + normal.array.byteLength).toBe(11 * position.count)
  g.dispose()
})

it('moves only estimates to the next safe bay when there is a dip between jambs', () => {
  for (const anchor of [mapped[0], estimated[0]]) {
    const { g, along } = frontage(anchor)
    courses(g, undefined, (x, z) => (Math.abs(along(x, z)) < 0.32 ? 1.64 : 2))
    const packed = -g.attributes.courses.getZ(0)
    if (anchor === mapped[0]) expect(packed).toBe(2)
    else {
      expect(packed).toBeGreaterThan(128)
      expect(Math.floor(packed / 8) % 16).toBe(1)
    }
    g.dispose()
  }
})

it('keeps only a plinth above a deep bank or a steep approach on either ground surface', () => {
  for (const kind of ['bank', 'mesh', 'yard']) {
    const { g, out } = frontage(estimated[0])
    const level = () => (kind === 'bank' ? 1 : 2)
    const bank = (x: number, z: number) => 2 + 0.36 * out(x, z)
    courses(g, undefined, kind === 'mesh' ? bank : level, kind === 'yard' ? bank : level)
    expect(g.attributes.courses.getZ(0)).toBe(-2)
    g.dispose()
  }
})

it('rejects suspended walls and leaves the surveyed relief alone even at a mapped entrance', () => {
  for (const relief of [false, true]) {
    const { g } = frontage(mapped[0], relief, false)
    courses(g, undefined, () => 1.8)
    expect(g.attributes.courses.getZ(0)).toBe(relief ? 0 : -2)
    g.dispose()
  }
})

it('packs each facade shader into a separate contiguous Int16 interval', () => {
  let previous = 0
  for (const group of Object.values(facadeCodes)) {
    const values: number[] = Object.values(group)
    expect(values[0]).toBeGreaterThan(previous)
    for (let i = 0; i < values.length; i++) {
      expect(values[i]).toBe(values[0] + i)
      expect(new Int16Array([values[i]])[0]).toBe(values[i])
    }
    previous = values[values.length - 1]
  }
})
