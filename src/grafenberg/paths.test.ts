import { Color, Mesh, Ray, Raycaster, Vector3, Triangle, Group, MeshStandardMaterial } from 'three'
import { expect, it, vi } from 'vitest'
import { offset, Path } from '../world/path'
import { links, plots } from './streets.json'
import { terrainProjector } from './paths'
import { plotTriangles } from './pathsLawns'
import { buildingGround } from './buildingGround'
import { pillebach } from './parkingSites'
import { course, field, cost } from './site.fixture'
import { kind } from '../paderborn/life/kit'
import { createHillRoad } from './road'
import { streets } from './sites.json'
import { streetLife } from './streetLife'
import { landscape } from './terrain'
import { district } from './town'

vi.mock('../pack', () => ({ baseOnly: true }))
const step = async () => {}
async function network() {
  const road = { root: new Group(), asphalt: new MeshStandardMaterial({ vertexColors: true }) }
  const town = await district(field, step, { buildings: [], streets }, road)
  // Measure all three materials in one traversal, including shared asphalt.
  town.root.add(...road.root.children.slice())
  return town
}

it('bounds active side streets, paths and lane markings along the whole ride', async () => {
  const town = await network()
  const total = cost(town.root)
  let triangles = 0,
    draws = 0,
    bytes = 0
  for (const m of town.root.children) {
    if (!(m instanceof Mesh)) continue
    if (m.name === 'Fußwege' || m.name === 'Fahrstreifen')
      expect(m.material.userData.roadLight, m.name).toBe(true)
    for (const name in m.geometry.attributes) bytes += m.geometry.attributes[name].array.byteLength
    bytes += m.geometry.index!.array.byteLength
  }
  for (const p of course.sections(6)) {
    town.update(p.x, p.z)
    let active = 0,
      calls = 0
    for (const m of town.root.children)
      if (m instanceof Mesh && m.visible) {
        active += m.geometry.drawRange.count / 3
        calls++
      }
    triangles = Math.max(triangles, active)
    draws = Math.max(draws, calls)
  }
  console.info({ total, triangles, draws, bytes })
  town.update(-2000, -5000)
  expect(cost(town.root).draws).toBe(0)
  town.dispose()
  expect(triangles).toBeLessThan(55000)
  expect(draws).toBeLessThanOrEqual(16)
  expect(bytes).toBeLessThan(12000000)
}, 15000)

function faces(mesh: Mesh, visit: (face: Triangle, vertex: number) => void) {
  const {
    index,
    attributes: { position },
  } = mesh.geometry
  const face = new Triangle()
  for (let i = 0; i < index!.count; i += 3) {
    const a = index!.getX(i)
    face.setFromAttributeAndIndices(position, a, index!.getX(i + 1), index!.getX(i + 2))
    visit(face, a)
  }
}

it('carries the junction and lane paint above the covered Düssel at Graf-Recke-Straße', async () => {
  const town = await network()
  const p = new Vector3()
  let asphalt = 0,
    paint = 0,
    walk = 0,
    lowest = Infinity,
    steepest = 0
  for (const mesh of town.root.children) {
    if (!(mesh instanceof Mesh) || !['Nebenstraßen', 'Fahrstreifen', 'Fußwege'].includes(mesh.name))
      continue
    faces(mesh, (face) => {
      const { x, y, z } = face.getMidpoint(p)
      if (x < 3064 || x > 3136 || z < -1472 || z > -1432) return
      if (mesh.name === 'Fußwege') {
        // Only the footway crossing the north portal.
        if (x < 3074 || x > 3091 || z < -1464 || z > -1454) return
        walk++
      } else if (mesh.name === 'Fahrstreifen') paint++
      else asphalt++
      lowest = Math.min(lowest, y)
      const { a, b, c } = face
      for (const [u, v] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const run = Math.hypot(u.x - v.x, u.z - v.z)
        if (run > 0.05) steepest = Math.max(steepest, Math.abs(u.y - v.y) / run)
      }
    })
  }
  town.dispose()
  expect(asphalt).toBeGreaterThan(1500)
  expect(paint).toBeGreaterThan(180)
  expect(walk).toBeGreaterThan(50)
  expect(lowest).toBeGreaterThan(11.1)
  expect(steepest).toBeLessThan(0.08)
  // Open channel immediately outside each portal, below the 10 m water plane.
  expect(field.ground(3079, -1461)).toBeLessThan(9.5)
  expect(field.ground(3116, -1425)).toBeLessThan(9.5)
}, 15000)

it('keeps the Wildpark parking surface on the terrace above the bank', () => {
  const lot = plots.find(([type, x, z]) => type === 0 && x === 48894 && z === -17655)!
  const project = terrainProjector(field)
  let area = 0,
    steepest = 0
  for (const outline of plotTriangles(lot.slice(1))) {
    const [a, b, c] = outline.map((p) => new Vector3(p.x, 0, p.z))
    area += new Triangle(a, b, c).getArea()
    project(outline, {
      add(_, nodes) {
        const [u, v, w] = nodes.map((p) => new Vector3(p.x, p.y, p.z))
        const normal = new Triangle(u, v, w).getNormal(new Vector3())
        steepest = Math.max(steepest, Math.hypot(normal.x, normal.z) / Math.abs(normal.y))
      },
    })
  }
  expect(steepest).toBeLessThan(0.1)
  expect(area).toBeGreaterThan(1200)
})

it('keeps the two stair flights at Rather Waldstadion above the projected footways', async () => {
  const town = await network()
  const ground = buildingGround(field)
  const ray = new Raycaster(new Vector3(), new Vector3(0, -1, 0))
  const steps = town.root.getObjectByName('Rather Waldstadion · Treppen')!
  try {
    const near = course.position(18905)
    town.update(near.x, near.z)
    expect(steps.parent!.visible).toBe(true)
    for (const [count, ...coords] of [
      [35, 3875.2, -3693.4, 3880.2, -3689.2, 3883.3, -3683.8, 3885.2, -3676.4],
      [20, 3826.8, -3708.4, 3835, -3708.4],
    ]) {
      const nodes = []
      for (let i = 0; i < coords.length; i += 2) nodes.push({ x: coords[i], z: coords[i + 1], y: 0 })
      const axis = new Path(nodes, false)
      const levels = new Set<number>()
      for (const p of axis.sections(0.08, 1).slice(1, -1)) {
        for (const r of [-0.85, 0, 0.85]) {
          const { x, z } = offset(p, r)
          ray.ray.origin.set(x, 100, z)
          const y = ray.intersectObject(steps)[0]?.point.y
          expect(y).toBeGreaterThan(ground(x, z) + 0.06)
          levels.add(Math.round(y * 1000))
        }
      }
      expect(levels.size).toBe(count)
    }
    const far = course.position(19559)
    town.update(far.x, far.z)
    expect(steps.parent!.visible).toBe(false)
  } finally {
    town.dispose()
  }
}, 15000)

type Sample = {
  p: Vector3
  base: number
  top: number
  road: number
  probe: 'network' | 'riding' | 'bay' | number
}
const bin = (x: number) => Math.floor(x / 4)
const key = (i: number, j: number) => i + j * 16384

it('checks the ground, plots, frontages, side streets and riding surface along the loop', async () => {
  const town = await network()
  const cells = new Map<number, Sample[]>()
  function sample(p: Vector3, top = -Infinity, probe: Sample['probe'] = 'network') {
    const k = key(bin(p.x), bin(p.z))
    if (!cells.has(k)) cells.set(k, [])
    cells.get(k)!.push({ p, base: -Infinity, top, road: Infinity, probe })
  }
  for (const mesh of town.root.children)
    if (mesh instanceof Mesh)
      faces(mesh, (t) => {
        const p = t.getMidpoint(new Vector3())
        sample(p, p.y)
      })
  // Test coverage independently. A missing piece has no triangle of its own.
  for (const points of [...streets.map((r) => r.slice(1)), ...links.map((r) => r.slice(2))]) {
    const nodes = []
    for (let i = 0; i < points.length; i += 2)
      nodes.push({ x: points[i] / 10, z: points[i + 1] / 10, y: 0 })
    const axis = new Path(nodes, false)
    const n = Math.ceil(axis.length / 2)
    for (let i = 0; i < n; i++) {
      const { x, z } = axis.position(((i + 0.5) * axis.length) / n)
      sample(new Vector3(x, 0, z))
    }
  }

  // Follow the mapped branches from the original node to the riding
  // strip, including the legs omitted when only part of a way was ridden.
  const approaches = [
    [636, 2313.8, -1892.6],
    [765, 2308.7, -1755.1, 2270.4, -1750.6],
    [983, 2541.1, -1763],
    [1292, 2658.9, -1470.9],
    [1364, 2612.2, -1420.1],
    [1375, 2610.3, -1401.1, 2612.3, -1396.2, 2612.6, -1392.2],
    [1437, 2549.3, -1381.9],
    [1487, 2534.2, -1326.6],
    [1619, 2439.4, -1251.6],
    [1691, 2375.7, -1207.5],
    [1738, 2385.5, -1158.2, 2390.1, -1140.7],
    [1762, 2401.8, -1147.2, 2390.1, -1140.7],
    [1762, 2411.6, -1153.4],
    [1785, 2422.3, -1141.9, 2378.2, -1112.1, 2375.7, -1106.3],
    [1815, 2465.4, -1172.4],
    [9563, 6585.4, -867.8, 6605.6, -871.9],
    // Rather Waldstadion: two separate junctions and steps on both banks.
    [18904.7, 3871.8, -3700.9, 3852.6, -3707.7, 3835, -3708.4, 3826.8, -3708.4, 3821.7, -3708.3],
    [
      18910.3, 3869.3, -3695.9, 3875.2, -3693.4, 3880.2, -3689.2, 3883.3, -3683.8, 3885.2, -3676.4,
      3884.8, -3674.5,
    ],
  ]
  for (const [station, ...points] of approaches) {
    const { x, z } = course.position(station)
    const nodes = [{ x, z, y: 0 }]
    for (let i = 0; i < points.length; i += 2) nodes.push({ x: points[i], z: points[i + 1], y: 0 })
    for (const p of new Path(nodes, false).sections(0.1))
      if (p.distance > 1) sample(new Vector3(p.x, 0, p.z))
  }

  // The missing gate link left a wedge against the right shoulder of the Boskampweg.
  const gate = new Path(
    [
      { x: 3764.8, z: -3086.7, y: 0 },
      { x: 3768.4, z: -3087.7, y: 0 },
    ],
    false,
  )
  for (const p of gate.sections(0.1))
    for (const r of [-1.25, 0, 1.25]) {
      const { x, z } = offset(p, r)
      sample(new Vector3(x, 0, z))
    }

  // Check the largest body at the centre and all four corners. The
  // mapped aisle crosses some of the rows visible in the orthophoto.
  const ground = buildingGround(field)
  for (const [a, b, yaw] of pillebach) {
    const p = { x: a / 10, y: 0, z: b / 10, dx: -Math.sin(yaw), dz: -Math.cos(yaw), distance: 0 }
    sample(new Vector3(p.x, 0, p.z), -Infinity, 'bay')
    for (const r of [-1.1, 1.1])
      for (const d of [-2.45, 2.45]) {
        const { x, z } = offset(p, r, 0, d)
        sample(new Vector3(x, 0, z), -Infinity, 'bay')
      }
  }

  // Cast vertically through actual indexed faces, independently of the
  // projection algorithm. Only compare faces and probes sharing a 4 m cell.
  const ray = new Ray(new Vector3(), new Vector3(0, -1, 0)),
    hit = new Vector3()

  // Identify each finish independently. Raised traffic islands intentionally
  // sit above the asphalt and are not part of this stack.
  const finishes = [
    [kind.lawn, 0x889352, 0.024],
    [kind.lawn, 0x87964e, 0.029],
    [kind.slabs, 0xb1a696, 0.029],
    [kind.matt, 0x787777, 0.032],
    [kind.slabs, 0xb4a693, 0.036],
  ].map(([material, hex, lift]) => ({
    material,
    color: new Color(hex).toArray().map((v) => Math.round(v * 255)),
    lift,
    count: 0,
    crossings: 0,
    low: Infinity,
    high: -Infinity,
    gap: Infinity,
  }))
  function scan(root: Group, layer: 'base' | 'road' | 'top') {
    for (const mesh of root.children) {
      if (!(mesh instanceof Mesh)) continue
      const surface = mesh.geometry.attributes.surface
      if (layer === 'base' && !surface && mesh.name !== 'Grafenberger Wald und Düsseltal') continue
      if (layer === 'road' && !['Asphalt', 'Pflaster', 'Bankett'].includes(mesh.name)) continue
      const color = mesh.geometry.attributes.color
      faces(mesh, (face, vertex) => {
        const { a, b, c } = face
        // Skirts close the pavement and gravel shoulders down into the
        // terrain. Only their top panels have to clear the network.
        if (layer === 'road' && color.getX(vertex) < 0.7) return
        if (surface) {
          const index = finishes.findIndex(
            (f) =>
              f.material === surface.getZ(vertex) &&
              f.color.every((v, i) => color.array[vertex * 3 + i] === v),
          )
          if (index < 0) return
          // Sample the actual paving in the opposite direction too. Road
          // centroids alone can miss a partially covered driveway.
          const p = face.getMidpoint(new Vector3())
          sample(p, -Infinity, index)
          if (surface.getZ(vertex) !== kind.lawn)
            for (const corner of [a, b, c]) sample(p.clone().lerp(corner, 0.4), -Infinity, index)
        }
        const x1 = bin(Math.max(a.x, b.x, c.x)),
          z1 = bin(Math.max(a.z, b.z, c.z))
        for (let i = bin(Math.min(a.x, b.x, c.x)); i <= x1; i++)
          for (let j = bin(Math.min(a.z, b.z, c.z)); j <= z1; j++) {
            const probes = cells.get(key(i, j))
            if (!probes) continue
            for (const q of probes) {
              if (
                typeof q.probe === 'number' &&
                (surface || layer === 'road' || (layer === 'top' && mesh.name !== 'Nebenstraßen'))
              )
                continue
              ray.origin.set(q.p.x, 200, q.p.z)
              if (ray.intersectTriangle(a, b, c, false, hit))
                q[layer] = layer === 'road' ? Math.min(q.road, hit.y) : Math.max(q[layer], hit.y)
            }
          }
      })
    }
  }
  const life = streetLife(course, field)
  scan(life.root, 'base')
  life.dispose()
  const land = await landscape(field, step)
  scan(land.root, 'base')
  land.dispose()
  const road = createHillRoad(course, undefined, field.ground)
  scan(road.root, 'road')
  road.dispose()
  // Include gravel and paving in the four-metre riding strip, even
  // on stretches with no overlapping asphalt or path centroid.
  for (const p of course.sections(1))
    for (const side of [-1.9, 0, 1.9]) {
      const { x, y, z } = offset(p, side)
      sample(new Vector3(x, y, z), -Infinity, 'riding')
    }
  scan(town.root, 'top')
  town.dispose()

  let low = Infinity,
    high = -Infinity,
    margin = Infinity,
    clearance = Infinity,
    crossings = 0,
    covered = 0,
    missing = 0,
    samples = 0
  for (const probes of cells.values())
    for (const q of probes) {
      if (typeof q.probe === 'number') {
        const f = finishes[q.probe]
        f.count++
        const h = q.p.y - q.base
        f.low = Math.min(f.low, h)
        f.high = Math.max(f.high, h)
        if (Number.isFinite(q.top)) {
          f.crossings++
          f.gap = Math.min(f.gap, q.top - q.p.y)
        }
        continue
      }
      if (q.probe === 'bay') {
        expect(q.base - ground(q.p.x, q.p.z)).toBeCloseTo(0.032, 3)
        expect(q.top).toBe(-Infinity)
        continue
      }
      if (q.probe === 'riding') {
        if (Number.isFinite(q.top)) {
          clearance = Math.min(clearance, q.p.y - q.top)
          crossings++
        }
        continue
      }
      samples++
      if (!Number.isFinite(q.top)) {
        missing++
        continue
      }
      const h = q.top - q.base
      low = Math.min(low, h)
      high = Math.max(high, h)
      if (Number.isFinite(q.road)) covered++
      margin = Math.min(margin, q.road - q.top)
    }
  console.info({ low, high, margin, covered, missing, samples, clearance, crossings, finishes })
  for (const f of finishes) {
    expect(f.count).toBeGreaterThan(1000)
    expect(f.crossings).toBeGreaterThan(0)
    expect(f.low).toBeGreaterThan(f.lift - 0.001)
    expect(f.high).toBeLessThan(f.lift + 0.001)
    expect(f.gap).toBeGreaterThan(0.005)
  }
  // The mapped squares, parking and paved yards must all intersect
  // enough actual asphalt to exercise the reverse coverage check.
  for (const f of finishes.filter((f) => f.material !== kind.lawn))
    expect(f.crossings).toBeGreaterThan(2000)
  expect(crossings).toBeGreaterThan(1000)
  expect(clearance).toBeGreaterThan(0.025)
  expect(missing).toBe(0)
  expect(covered).toBeGreaterThan(20000)
  expect(margin).toBeGreaterThan(0.001)
  expect(low).toBeGreaterThan(0.005)
  expect(high).toBeLessThan(0.056)
}, 30000)
