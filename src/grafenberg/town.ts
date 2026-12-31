import * as T from 'three'
import { route } from '../grafenberg-course'
import type { Twin } from '../twin'
import type { Checkpoint } from '../world/assembly'
import { disposeGroup } from '../world/geometry'
import { clamp, mix, offset, Path, seeded, type Section } from '../world/path'
import { lowBuilding, lowShell, paintFront } from './aaper'
import { gardenPaths, gardens, gardenWays } from './allotments'
import { b7Crossing } from './b7Crossings'
import { buildingGround } from './buildingGround'
import { duesselBridges } from './duesselBridges'
import { fahneburgWalk } from './fahneburgWalk'
import { mapped, estimated, residential } from './entrances.json'
import type { Field } from './field'
import { hillTracks, trackWidth } from './hillPaths'
import { knittkuhl } from './junction'
import { parkJunctions } from './parkJunctions'
import { PathSurface, pathProjector, terrainProjector } from './paths'
import { plotTriangles } from './pathsLawns'
import { returnSlopes } from './returnSlopes'
import { stadiumSteps } from './stadiumSteps'
import { grain } from './terrain'
import { xaverius } from './xaverius'
import { widths, links } from './streets.json'

const blockMetres = 360
const visibility = 1650
const shadowRange = 128
const streetBlock = 720
const maxStraight = 16
type Sites = { buildings: number[][]; streets: number[][] }

// Eight rows of windows above the door, shelter, garden front and wide gate.
const atlasRows = 9
const groundStep = 0.5
const maxThreshold = 0.14
const plinthHeight = 0.18
const sillAllowance = 0.15

/** One shared window atlas. The night mask illuminates individual rooms. */
function facade(emission: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128 * atlasRows
  const g = canvas.getContext('2d')!
  const random = seeded(153)
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = color
    g.fillRect(x, y, w, h)
  }
  rect(emission ? '#000' : '#f7f5ef', 0, 0, canvas.width, canvas.height)
  for (let j = 0; j < atlasRows; j++)
    for (let i = 0; i < 4; i++) {
      g.save()
      g.translate(i * 128, j * 128)
      const lit = random() > 0.52
      const blind = Math.round(random() ** 3 * 56)
      const curtains = random() > 0.58
      if (j === atlasRows - 1 && (i === 1 || i === 2)) {
        if (!emission) paintFront(g, i)
        g.restore()
        continue
      }
      if (!emission) {
        rect('#e6e3dd', 0, 1, 128, 3)
        rect('#d5cfc4', 29, 25, 74, 79)
        rect('#9e9688', 28, 23, 71, 77)
        rect('#eae8db', 30, 26, 67, 73)
        rect('#666056', 33, 28, 61, 68)
      }
      const glass = g.createLinearGradient(0, 29, 0, 97)
      glass.addColorStop(0, emission ? (lit ? '#fcaa65' : '#000') : '#697b8a')
      glass.addColorStop(1, emission ? (lit ? '#ffdc92' : '#000') : '#262d32')
      g.fillStyle = glass
      g.fillRect(35, 30, 57, 65)
      const trim = emission ? '#000' : '#e4dfd1'
      if (curtains) {
        rect('#e5dfcb73', 35, 30, 8, 65)
        rect('#e5dfcb73', 85, 30, 7, 65)
      }
      rect(trim, 62, 29, 3, 68)
      rect(trim, 33, 49, 61, 3)
      rect(emission ? '#000' : '#c3baae', 34, 29, 59, blind)
      if (!emission) {
        for (let y = 31; y < 29 + blind; y += 4) rect('#746e665e', 34, y, 59, 1)
        rect('#978d7e', 26, 99, 75, 4)
        rect('#fffefa', 25, 97, 76, 3)
      }
      if (j === atlasRows - 1 && (i === 0 || i === 3)) {
        const door = i === 0
        rect(emission ? '#000' : '#9d9281', door ? 23 : 9, 20, door ? 82 : 110, 108)
        rect(emission ? '#000' : '#e5dbc9', door ? 27 : 13, 23, door ? 74 : 102, 103)
        rect(emission ? '#000' : '#394547', door ? 31 : 17, 27, door ? 66 : 94, 102)
        g.fillStyle = glass
        g.fillRect(door ? 36 : 20, 31, door ? 56 : 88, door ? 22 : 64)
        if (door) {
          rect(emission ? '#000' : '#644237', 36, 58, 56, 70)
          rect(emission ? '#000' : '#82604e', 40, 62, 47, 51)
          if (!emission) rect('#dac499', 45, 84, 5, 3)
        } else {
          rect(emission ? '#000' : '#747470', 62, 28, 4, 71)
          rect(emission ? '#000' : '#ceb995', 12, 20, 104, 11)
        }
      }
      g.restore()
    }
  const map = new T.CanvasTexture(canvas)
  map.wrapS = T.RepeatWrapping
  map.anisotropy = 4
  map.colorSpace = T.SRGBColorSpace
  return map
}

const paint = [0xe8dcc8, 0xd3c2b1, 0xf5ebda, 0xc0ad95, 0xb8795b, 0xe6d7b8, 0xcdab93, 0xa98c7e, 0xeee7d9]
const tiles = [0x625958, 0x574e4c, 0x97553b, 0xa05132, 0x774838, 0x514f50]
type Point = T.Vector2
type Polygon = { vertices: number[]; colors: number[]; uv: number[] }
const empty = (): Polygon => ({ vertices: [], colors: [], uv: [] })

function vertex(mesh: Polygon, p: Point, y: number, color: T.Color, u: number, v: number) {
  mesh.vertices.push(p.x, y, p.y)
  mesh.colors.push(color.r, color.g, color.b)
  mesh.uv.push(u, v)
}

function mesh(root: T.Group, data: Polygon, material: T.Material, name: string) {
  if (!data.vertices.length) return
  const geometry = new T.BufferGeometry()
  for (const [key, values, n] of [
    ['position', data.vertices, 3],
    ['color', data.colors, 3],
    ['uv', data.uv, 2],
  ] as const)
    geometry.setAttribute(key, new T.Float32BufferAttribute(values, n))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  const part = new T.Mesh(geometry, material)
  part.name = name
  part.receiveShadow = part.castShadow = true
  root.add(part)
}

/** Sample the whole wall, including hollows between equal corners. */
function frontage(a: Point, b: Point, surface: Field['ground']) {
  const length = a.distanceTo(b)
  const columns = Math.max(1, Math.round(length / 3.15))
  const steps = Math.max(1, Math.ceil(length / groundStep))
  let low = Infinity,
    high = -Infinity
  for (let k = 0; k <= steps; k++) {
    const y = surface(mix(a.x, b.x, k / steps), mix(a.y, b.y, k / steps))
    low = Math.min(low, y)
    high = Math.max(high, y)
  }
  return { a, b, length, columns, low, high }
}

type Front = ReturnType<typeof frontage>
const floors = (height: number) => clamp(Math.round(height / 3.2), 1, atlasRows - 1)

const streetReach = 36
// Same local decimetres and outward azimuths as the detailed facades.
const hints = [...mapped, ...estimated, ...residential].map(([x, z, angle], i) => ({
  x: x / 10,
  z: z / 10,
  nx: Math.cos((angle * Math.PI) / 180),
  nz: Math.sin((angle * Math.PI) / 180),
  mapped: i < mapped.length,
}))

function spatialIndex<T>() {
  const cells = new Map<number, T[]>()
  const cell = (x: number) => Math.floor(x / streetReach)
  function add(item: T, x0: number, z0: number, x1: number, z1: number, pad = 0) {
    for (let i = cell(x0 - pad); i <= cell(x1 + pad); i++)
      for (let j = cell(z0 - pad); j <= cell(z1 + pad); j++) {
        const key = i * 65536 + j
        const list = cells.get(key)
        if (list) list.push(item)
        else cells.set(key, [item])
      }
  }
  return { add, at: (x: number, z: number) => cells.get(cell(x) * 65536 + cell(z)) ?? [] }
}

/** The riding line is omitted from sites.streets. Index both sets of
 * centrelines once, keeping the open ends of separate streets apart. */
function approaches({ streets, buildings }: Sites) {
  type Edge = { x: number; z: number; dx: number; dz: number; inv: number; width: number }
  const roads = spatialIndex<Edge>()
  function add(x: number, z: number, u: number, v: number, width: number) {
    const dx = u - x,
      dz = v - z
    if (!dx && !dz) return
    const edge = { x, z, dx, dz, inv: 1 / (dx * dx + dz * dz), width }
    roads.add(edge, Math.min(x, u), Math.min(z, v), Math.max(x, u), Math.max(z, v), streetReach)
  }
  for (const [i, a] of route.entries()) {
    const b = route[(i + 1) % route.length]
    add(a.x, a.z, b.x, b.z, 4)
  }
  for (const row of streets)
    for (let i = 3; i < row.length; i += 2)
      add(row[i - 2] / 10, row[i - 1] / 10, row[i] / 10, row[i + 1] / 10, row[0])

  // Include houses replaced by the photographic pack. An adjoining
  // building can conceal even the shortest route to a street.
  const lots = spatialIndex<number[]>()
  for (const row of buildings) {
    const box = new T.Box2()
    for (let i = 2; i < row.length; i += 2)
      box.expandByPoint(new T.Vector2(row[i] / 10, row[i + 1] / 10))
    lots.add(row, box.min.x, box.min.y, box.max.x, box.max.y)
  }
  function blocked(x: number, z: number) {
    for (const row of lots.at(x, z)) {
      let inside = false
      for (let i = 2, j = row.length - 2; i < row.length; j = i, i += 2) {
        const a = row[i + 1],
          b = row[j + 1]
        if (a > 10 * z !== b > 10 * z && 10 * x < row[i] + ((row[j] - row[i]) * (10 * z - a)) / (b - a))
          inside = !inside
      }
      if (inside) return true
    }
    return false
  }
  function facing(front: Front, nx: number, nz: number) {
    const { a, b, length, columns } = front
    const width = length / columns
    // Require a matching outward normal and a point away from either corner.
    for (const p of hints) {
      const x = p.x - a.x,
        z = p.z - a.y
      if (Math.abs(x * nx + z * nz) > 1.05 || p.nx * nx + p.nz * nz < 0.98) continue
      const along = (x * (b.x - a.x) + z * (b.y - a.y)) / length
      if (along >= 0.95 && along <= length - 0.95)
        return { rank: p.mapped ? -2 : -1, column: Math.floor(along / width), fixed: p.mapped }
    }
    const x = (a.x + b.x) / 2,
      z = (a.y + b.y) / 2
    let rank = Infinity
    for (const edge of roads.at(x, z)) {
      const u = edge.x - x,
        v = edge.z - z
      const t = clamp(-(u * edge.dx + v * edge.dz) * edge.inv, 0, 1)
      const dx = u + t * edge.dx,
        dz = v + t * edge.dz
      const out = dx * nx + dz * nz,
        side = Math.abs(dx * nz - dz * nx)
      if (out <= 0 || out > streetReach || side > out) continue
      // Prefer a road directly opposite over a more oblique one.
      rank = Math.min(rank, out + side + (edge.width === 2 ? 3 : 0))
    }
    return { rank, column: Math.floor((columns - 1) / 2), fixed: false }
  }
  return { facing, blocked }
}

/** Seat one bay on both terrain and yard, including a metre in front.
 * The far uphill end of the wall need only clear the window sills. */
function thresholdAt(
  { a, b, length, columns, high, low }: Front,
  bay: number,
  nx: number,
  nz: number,
  eaves: number,
  surface: Field['ground'],
  ground: Field['ground'],
) {
  const steps = Math.ceil(length / columns / groundStep)
  let min = Infinity,
    max = -Infinity
  for (let k = 0; k <= steps; k++) {
    const t = (bay + k / steps) / columns
    for (let j = 0; j <= 2; j++) {
      const x = mix(a.x, b.x, t) + (nx * j) / 2,
        z = mix(a.y, b.y, t) + (nz * j) / 2
      const mesh = surface(x, z),
        yard = ground(x, z)
      min = Math.min(min, mesh, yard)
      max = Math.max(max, mesh, yard)
      if (max - min > maxThreshold) return
    }
  }
  const threshold = Math.min(max + 0.03, min + maxThreshold)
  const bottom = Math.max(threshold, high - sillAllowance)
  const pitch = (eaves - bottom) / floors(eaves - bottom)
  // Preserve the downhill basement rows and keep the door on the ground floor.
  if (pitch >= 2.4 && pitch + bottom - threshold <= 3.75 && bottom - low < pitch) return threshold
}

function entrance(
  fronts: Front[],
  outside: number,
  eaves: number,
  surface: Field['ground'],
  ground: Field['ground'],
  approach: ReturnType<typeof approaches>,
) {
  const candidates = []
  for (const front of fronts) {
    const { a, b, length, columns } = front
    const width = length / columns
    if (width < 2.45 || width > 3.9) continue
    const nx = (outside * (b.y - a.y)) / length,
      nz = (outside * (a.x - b.x)) / length
    candidates.push({ front, nx, nz, ...approach.facing(front, nx, nz) })
  }
  candidates.sort((a, b) => a.rank - b.rank || b.front.length - a.front.length)
  for (const { front, nx, nz, rank, column, fixed } of candidates) {
    // Mapped entrances stay in their own bay. Use the longest wall only
    // for distant houses without any street or entrance information.
    const distant = !Number.isFinite(rank)
    if ((!fixed && candidates[0].fixed) || (distant && Number.isFinite(candidates[0].rank))) break
    const { a, b, columns } = front
    const bays =
      fixed || distant
        ? [column]
        : Array.from({ length: columns }, (_, i) => i).sort(
            (a, b) => Math.abs(a - column) - Math.abs(b - column),
          )
    for (const bay of bays) {
      const centre = (bay + 0.5) / columns
      if (approach.blocked(mix(a.x, b.x, centre) + nx, mix(a.y, b.y, centre) + nz)) continue
      const threshold = thresholdAt(front, bay, nx, nz, eaves, surface, ground)
      if (threshold !== undefined) return { front, bay, threshold, fixed }
    }
  }
}

/** A pitched roof over the actual footprint. Cut each roof triangle and
 * the two gables at the ridge, even for L-shaped houses and courtyards. */
function house(
  row: number[],
  ground: Field['ground'],
  surface: Field['ground'],
  approach: ReturnType<typeof approaches>,
  walls: Polygon,
  roof: Polygon,
  rand: () => number,
) {
  const [height, kind] = row
  const outline: Point[] = []
  for (let i = 2; i < row.length; i += 2) outline.push(new T.Vector2(row[i] / 10, row[i + 1] / 10))
  const cell = lowBuilding(row)
  if (cell) {
    const color = new T.Color()
    return lowShell(cell, outline, (p, h, tint, u, v) => {
      color.setHex(tint)
      if (u !== undefined && v !== undefined) vertex(walls, p, h, color, u / 4, v / atlasRows)
      else vertex(roof, p, h, color, p.x / 3, (p.y + h) / 3)
    })
  }
  const floor = outline.map((p) => ground(p.x, p.y))
  // Retain the original roof datum and fit the exposed storeys below it.
  const eaves = Math.max(...floor) + 0.21 + height / 10
  const masonry = new T.Color(0x9b9180)
  const color = new T.Color(kind === 2 ? 0xd4c0a3 : paint[Math.floor(rand() * paint.length)])
  const slate = new T.Color(kind === 2 ? 0x495855 : tiles[Math.floor(rand() * tiles.length)])
  const axis = new T.Vector2()
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i],
      b = outline[(i + 1) % outline.length]
    if (a.distanceToSquared(b) > axis.lengthSq()) axis.set(a.y - b.y, b.x - a.x)
  }
  axis.normalize()
  const cross = outline.map((p) => axis.dot(p))
  const low = Math.min(...cross),
    high = Math.max(...cross)
  const mid = (low + high) * 0.5
  const rise = kind === 0 ? 0 : Math.min((high - low) * 0.27, kind === 2 ? 8 : 4.7)
  const ridge = (p: Point) => axis.dot(p) - mid
  const top = (p: Point) => eaves + rise * (1 - Math.abs(ridge(p)) / Math.max(0.1, high - mid))
  function cut(a: Point, b: Point) {
    const d = ridge(a),
      e = ridge(b)
    return rise && d * e < 0 ? a.clone().lerp(b, d / (d - e)) : undefined
  }
  for (const tri of T.ShapeUtils.triangulateShape(outline, [])) {
    const pieces: Point[][] = [[], []]
    tri.forEach((v, k) => {
      const p = outline[v],
        q = outline[tri[(k + 1) % 3]]
      const at = ridge(p)
      if (!rise || at <= 0) pieces[0].push(p)
      if (rise && at >= 0) pieces[1].push(p)
      const cross = cut(p, q)
      if (cross) for (const face of pieces) face.push(cross)
    })
    for (const face of pieces)
      for (let k = 2; k < face.length; k++)
        for (const p of [face[0], face[k], face[k - 1]]) vertex(roof, p, top(p), slate, p.x / 5, p.y / 5)
  }
  const origin = Math.floor(rand() * 4)
  const outside = T.ShapeUtils.isClockWise(outline) ? -1 : 1
  const fronts = outline.map((a, i) => frontage(a, outline[(i + 1) % outline.length], surface))
  const access = entrance(fronts, outside, eaves, surface, ground, approach)
  for (const front of fronts) {
    const { a, b, length, columns, low, high } = front
    const entry = access?.front === front ? access : undefined
    if (length < 0.01) continue
    const base = low - 1.4
    const plinth = Math.min(entry?.threshold ?? Infinity, low + plinthHeight)
    // The sill starts 24 texels above the bottom of a 128-texel bay.
    // Carry the plaster below the sill down to the low stone plinth.
    const bottom = Math.max(entry?.threshold ?? plinth, high - sillAllowance)
    const storeys = floors(eaves - bottom)
    const pitch = (eaves - bottom) / storeys
    function strip(p: Point, q: Point, lower: number, upper: number, tint: T.Color) {
      for (const [v, h] of [
        [p, lower],
        [p, upper],
        [q, upper],
        [p, lower],
        [q, upper],
        [q, lower],
      ] as const)
        vertex(roof, v, h, tint, v.x / 3, h / 3)
    }
    strip(a, b, base, plinth, masonry)

    // Mörsenbroicher Weg. The adjoining footprint cuts through the
    // first bay on both floors. Sample the plain edge of the atlas there.
    const firstWindow = a.x === 3354 && a.y === -2264.8 && b.x === 3353.5 && b.y === -2272.2 ? 1 : 0
    function windows(from: number, to: number, door?: typeof access, upper = eaves, rows = storeys) {
      if (from === to) return
      const p = from === 0 ? a : a.clone().lerp(b, from / columns)
      const q = to === columns ? b : a.clone().lerp(b, to / columns)
      // Keep a wide gate where the old repeating atlas had one, except
      // at a mapped door. All other ground bays use the window rows.
      const u = door ? (!door.fixed && (origin + from) % 4 === 3 ? 3 : 0) : origin + from
      const span = length < 1.85 || to <= firstWindow ? 0 : to - from
      const row = door ? 0 : 1
      const lower = door?.threshold ?? upper - rows * pitch
      for (const [v, h, x, y] of [
        [p, lower, u, row],
        [p, upper, u, row + rows],
        [q, upper, u + span, row + rows],
        [p, lower, u, row],
        [q, upper, u + span, row + rows],
        [q, lower, u + span, row],
      ] as const)
        vertex(walls, v, h, color, x / 4, y / atlasRows)
    }
    if (entry) {
      const { bay, threshold } = entry
      windows(0, bay)
      windows(bay + 1, columns)
      if (threshold > plinth) strip(a, b, plinth, threshold, color)
      if (threshold < bottom) {
        // Extend just the door to its threshold. Leave the horizontal
        // courses over it aligned with the rest of the wall.
        if (storeys > 1) windows(bay, bay + 1, undefined, eaves, storeys - 1)
        windows(bay, bay + 1, entry, bottom + pitch, 1)
        if (bay > 0) strip(a, a.clone().lerp(b, bay / columns), threshold, bottom, color)
        if (bay + 1 < columns) strip(a.clone().lerp(b, (bay + 1) / columns), b, threshold, bottom, color)
      } else windows(bay, bay + 1, entry)
    } else {
      if (firstWindow) windows(0, firstWindow)
      windows(firstWindow, columns)
      // Continue the horizontal courses downhill only where an entire bay
      // clears the bank. The exposed basement never uses the entrance row.
      if (bottom - plinth >= pitch && columns > 1) {
        let p = a
        for (let k = 0; k < columns; k++) {
          const q = k + 1 === columns ? b : a.clone().lerp(b, (k + 1) / columns)
          const limit = Math.max(plinth, frontage(p, q, surface).high - sillAllowance)
          const rows = clamp(Math.floor((bottom - limit) / pitch), 0, atlasRows - 1)
          if (rows > 0) windows(k, k + 1, undefined, bottom, rows)
          strip(p, q, plinth, bottom - rows * pitch, color)
          p = q
        }
      } else if (bottom > plinth) strip(a, b, plinth, bottom, color)
    }

    function gable(p: Point, q: Point) {
      for (const [v, h] of [
        [p, eaves],
        [p, top(p)],
        [q, top(q)],
        [p, eaves],
        [q, top(q)],
        [q, eaves],
      ] as const)
        vertex(roof, v, h, color, v.x / 5, h / 5)
    }
    if (rise) {
      const m = cut(a, b)
      if (m) {
        gable(a, m)
        gable(m, b)
      } else gable(a, b)
    }
  }
}

const parallel = (a: Section, b: Section) => Math.abs(a.dx - b.dx) + Math.abs(a.dz - b.dz) < 1e-6

// Keep construction caches out of the ride's update closure.
type Road = {
  root: T.Group
  asphalt: T.MeshStandardMaterial
  junction?: { paving: T.Material; paint: T.Material }
}
async function streetNetwork(
  root: T.Group,
  field: Field,
  step: Checkpoint,
  streets: number[][],
  road: Road,
  surface: Field['ground'],
) {
  // Bound the visible road network independently of the more distant skyline.
  const project = pathProjector(field)
  const cover = terrainProjector(field)
  const patches = new Map<number, { roads: PathSurface; paths: PathSurface; dividers: PathSurface }>()
  const survey = new Map(widths.map(([i, dm, lanes]) => [i, { width: dm / 10, lanes }]))
  function street(w: number, lanes: number, coords: number[], foot = false) {
    const nodes = []
    for (let i = 0; i < coords.length; i += 2)
      nodes.push({ x: coords[i] / 10, z: coords[i + 1] / 10, y: 0 })
    // OSM 1128322199 links the path to the fork at the tram stop.
    const hardt =
      foot && coords[0] === 51239 && coords[1] === -11630 && coords[2] === 51331 && coords[3] === -11566
    if (hardt) nodes.push({ x: 5137.8, z: -1153.2, y: 0 })
    parkJunctions(nodes)
    const axis = new Path(nodes, false)
    const crossing = foot && b7Crossing(axis, project)
    const walk = returnSlopes(axis, w, field, surface) ?? (foot && fahneburgWalk(axis, field, surface))
    // OSM 277007121. Keep the two metres of paving on the street side
    // of the north portal, clear of the steep lip above the Düssel.
    const shift = foot && nodes[0].x === 3098.4 && nodes[0].z === -1467.8 ? -0.95 : 0
    const sections = axis.sections(w > 7 ? 1.8 : 2.5)
    let start = sections[0]
    for (let i = 1; i < sections.length; i++) {
      const a = sections[i - 1],
        b = sections[i]
      const key = Math.floor(b.x / streetBlock) * 100 + Math.floor(b.z / streetBlock)
      let patch = patches.get(key)
      if (!patch) {
        patch = {
          roads: new PathSurface(4, 0.042),
          paths: new PathSurface(4, 0.054),
          dividers: new PathSurface(1, 0.051),
        }
        patches.set(key, patch)
      }
      const { roads, paths, dividers } = patch
      // DOP 348/5679. Follow the curved edge at the turning circle
      // on Gutenbergstraße (OSM node 258860045).
      if (
        i === 1 &&
        coords[0] === 39812 &&
        coords[1] === -14059 &&
        coords[2] === 39902 &&
        coords[3] === -13955
      ) {
        const circle = [
          39764, -13960, 39772, -13940, 39791, -13943, 39815, -13938, 39853, -13935, 39876, -13941,
          39890, -13920, 39895, -13932, 39901, -13945, 39912, -13959, 39919, -13977, 39928, -14002,
          39924, -14026, 39913, -14052, 39894, -14068, 39855, -14093, 39832, -14130, 39776, -14105,
          39773, -14072, 39772, -14039, 39776, -13997,
        ]
        for (const triangle of plotTriangles(circle)) cover(triangle, roads)
        return
      }
      // Paved approach to the crossing, OSM 22725837. The south edge
      // follows the grass island and meets the asphalt beside the rails.
      if (i === sections.length - 1 && foot && b.x === 5103 && b.z === -1225.1) {
        const corner = (r: number, along = 0) => {
          const p = offset(b, r, 0, along)
          return [10 * p.x, 10 * p.z]
        }
        const kerb = [
          51072, -12238, 51008, -12231, 50978, -12226, 50975, -12221, 50966, -12223, 50954, -12220,
          50916, -12208,
        ]
        const apron = [
          50882,
          -12271,
          51023,
          -12275,
          ...corner(1),
          ...corner(-1),
          ...corner(-1, -4),
          ...kerb,
        ]
        for (const triangle of plotTriangles(apron)) cover(triangle, paths)
      }
      const paint = foot ? paths : roads
      // A straight run needs no intermediate seams. Bound the search
      // rectangle on long diagonals and keep every bend and dash.
      const next = sections[i + 1]
      if (
        !next ||
        b.distance - start.distance >= maxStraight ||
        !parallel(start, b) ||
        !parallel(b, next)
      ) {
        // The southern track runs in asphalt right up to the path.
        // Project both edges on the same sections along the platform.
        if (hardt) project(roads, start, b, -6.8, -1)
        if (crossing) crossing(start, b, paths, roads, dividers)
        else if (!walk || !walk(paint, start, b)) project(paint, start, b, shift - w / 2, shift + w / 2)
        start = b
      }
      if (i % 5 < 2 && a.distance > 2 && b.distance < axis.length - 2)
        for (let l = 1; l < lanes; l++) {
          const r = w * (l / lanes - 0.5)
          project(dividers, a, b, r - 0.066, r + 0.066)
        }
    }
  }
  for (const [i, [w, ...points]] of streets.entries()) {
    if (gardenWays.has(i)) continue
    const measured = survey.get(i)
    const track = hillTracks.get(i)
    if (!track) street(measured?.width ?? w, measured?.lanes ?? 0, points, w === 2)
    else if (track.length) street(trackWidth, 0, track, true)
    if ((i + 1) % 200 === 0) await step()
  }
  for (const [dm, lanes, ...points] of links) street(dm / 10, lanes, points)
  const white = new T.MeshStandardMaterial({ color: 0xe8e5db, side: T.DoubleSide })
  const pathGrain = grain(251, 0.51)
  const sand = new T.MeshStandardMaterial({
    color: 0xb9ac91,
    map: pathGrain,
    side: T.DoubleSide,
    roughness: 0.92,
  })
  // Side paths and lane markings cross the same pools of light as the
  // main road. Unlit strips otherwise cut through the lamp footprints.
  sand.userData.roadLight = true
  white.userData.roadLight = true
  // Junctions use the identical asphalt and normals. Attach them to the
  // road for single ownership and disposal, but cull with the local network.
  const network = duesselBridges(root, surface, pathGrain)
  if (streets[1516]) {
    const update = gardenPaths(road.root, road.junction?.paving ?? road.asphalt, streets, project)
    if (update) network.push(update)
    network.push(gardens(root, surface))
  }
  if (streets[198] && streets[906]) network.push(stadiumSteps(root, surface))
  if (road.junction) network.push(...knittkuhl(field, road.root, road.asphalt, road.junction))
  for (const { roads, paths, dividers } of patches.values()) {
    for (const update of [
      roads.build(road.root, road.asphalt, 'Nebenstraßen'),
      paths.build(root, sand, 'Fußwege'),
      dividers.build(root, white, 'Fahrstreifen'),
    ]) {
      if (update) network.push(update)
    }
  }
  return network
}

export async function district(
  field: Field,
  step: Checkpoint,
  { buildings, streets }: Sites,
  road: Road,
  twin?: Twin,
) {
  const root = new T.Group()
  root.name = 'Düsseltal, Grafenberg und Gerresheim'
  const material = new T.MeshStandardMaterial({
    map: facade(false),
    emissiveMap: facade(true),
    emissive: 0xffe6c6,
    emissiveIntensity: 0,
    roughness: 0.82,
    vertexColors: true,
    side: T.DoubleSide,
  })
  const slate = new T.MeshStandardMaterial({
    map: grain(238, 0.45),
    roughness: 0.94,
    vertexColors: true,
    side: T.DoubleSide,
  })
  const surface = buildingGround(field)
  const approach = approaches({ streets, buildings })
  const lots = new Map<number, number[][]>()
  let churchPacked: boolean | undefined
  for (const row of buildings) {
    const packed = twin?.covers(Math.round(row[2] / 10), Math.round(row[3] / 10))
    // The tower, nave and side chapel share this one OSM outline.
    if (row[2] === 23010 && row[3] === -23269) {
      churchPacked = packed ?? false
      continue
    }
    if (packed) continue
    const cell = Math.floor(row[2] / (blockMetres * 10)) * 100 + Math.floor(row[3] / (blockMetres * 10))
    const group = lots.get(cell)
    if (group) group.push(row)
    else lots.set(cell, [row])
  }
  try {
    let count = 0
    for (const group of lots.values()) {
      const wall = empty(),
        roof = empty()
      for (const row of group) {
        // A missing photographic tile must not recolour its neighbours.
        house(
          row,
          field.ground,
          surface,
          approach,
          wall,
          roof,
          seeded(Math.imul(row[2], 73856093) ^ row[3]),
        )
      }
      mesh(root, wall, material, 'Fassaden')
      mesh(root, roof, slate, 'Dächer')
      count += group.length
      if (count >= 480) {
        count = 0
        await step()
      }
    }
    const blocks = root.children.map((mesh) => {
      const sphere = (mesh as T.Mesh).geometry.boundingSphere!
      return { mesh, x: sphere.center.x, z: sphere.center.z, radius: sphere.radius }
    })
    const church = churchPacked === undefined ? undefined : xaverius(churchPacked)
    if (church) root.add(church.root)
    const network = await streetNetwork(root, field, step, streets, road, surface)
    return {
      root,
      update(x: number, z: number) {
        church?.update(x, z)
        for (const update of network) update(x, z)
        for (const b of blocks) {
          const d2 = (b.x - x) ** 2 + (b.z - z) ** 2
          b.mesh.visible = d2 < (visibility + b.radius) ** 2
          b.mesh.castShadow = b.mesh.receiveShadow = d2 < (shadowRange + b.radius) ** 2
        }
      },
      setDusk(enabled: boolean) {
        material.emissiveIntensity = enabled ? 0.74 : 0
      },
      dispose() {
        disposeGroup(root)
      },
    }
  } catch (e) {
    disposeGroup(root)
    throw e
  }
}

export { woodland } from './woodland'
