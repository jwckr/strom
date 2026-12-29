import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { MeshLambertMaterial, type BufferAttribute, type Mesh } from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { banks } from '../parlamentsufer/profile'
import { gaugePoint, quayRange } from '../quayside/sections'
import { atLevel, between, stations } from '../quayside/profile'
import { circuits, riverEast, type Circuit } from '../world/course'
import { relief } from '../world/fallback/relief'
import { offset, Path } from '../world/path'
import { decodeField, groundSampler } from './field'
import { blendWidth, north, rhine } from './grid'
import { createTerrain } from './index'
import { buildMesh } from './mesh'
import { cutting } from './promenade'
import { cutTerrace, onTerrace } from '../golzheim/terrace'
import { cutWall } from './wall'

// The real loading path of the app. Only the shader needs a browser.
vi.mock('./material', () => ({
  loadDetailImages: () => [],
  makeMaterial: async () => new MeshLambertMaterial(),
}))

type Ground = (x: number, z: number) => number
type Hit = { s: number; right: number; excess: number }
const assets = process.env.STROM_ASSETS ?? 'public'

/** Outer edge and height of the promenade slabs, as laid in world/road.ts. */
function slabs(course: Circuit, s: number) {
  const p = course.at(s, 4.4)
  const outer = Math.max(2.4, Math.min(riverEast.project(p).separation - 0.35, 6.6))
  const height = (right: number) => p.y + 0.014 - (0.049 * Math.max(0, right - 2.15)) / (outer - 2.15)
  return { p, outer, height }
}
const paved = (course: Circuit, s: number) => course.quayside(s) && !course.werft(s)

/** Highest terrain above the slabs on the river side, one entry per station. */
function piercings(course: Circuit, ground: Ground) {
  const found: Hit[] = []
  for (let s = 0; s < course.length; s += 0.5) {
    if (!paved(course, s)) continue
    const { p, outer, height } = slabs(course, s)
    let worst: Hit = { s, right: 0, excess: -Infinity }
    for (let right = 0; right <= outer; right += 0.1) {
      const q = offset(p, right)
      const excess = ground(q.x, q.z) - height(right)
      if (excess > worst.excess) worst = { s, right, excess }
    }
    found.push(worst)
  }
  return found.sort((a, b) => b.excess - a.excess)
}

/** Fails with station, offset and height of the worst place. */
function expectClear(found: Hit[], limit: number) {
  const over = found.filter((h) => h.excess > limit)
  const span = over.length ? [Math.min(...over.map((h) => h.s)), Math.max(...over.map((h) => h.s))] : []
  expect({ stations: over.length, span, worst: over[0] }).toEqual({
    stations: 0,
    span: [],
    worst: undefined,
  })
}

// Follow the straight wall bays, including the end of the lap. The centre
// line offset interpolated at an arbitrary station is not the drawn edge.
function wallGaps(course: Circuit, ground: Ground, from = -Infinity, to = Infinity) {
  const { first, last, at } = stations(course)
  let worst = -Infinity
  for (let i = first; i < last; i++) {
    const a = at(i),
      b = at(i + 1)
    if (b.p.distance < from || a.p.distance > to) continue
    for (const right of [0, 0.25, 1, 2.5, 3.5]) {
      const start = atLevel(a, -right, -a.top)
      const end = atLevel(b, -right, -b.top)
      for (let j = 0; j <= 40; j++) {
        const p = between(start, end, j / 40)
        worst = Math.max(worst, ground(p.x, p.z) - p.y)
      }
    }
  }
  return worst
}

function check(course: Circuit, ground: () => Ground, lawn: number) {
  it('keeps the entire flood wall and apron clear across the lap seam', () => {
    expect(wallGaps(course, ground())).toBeLessThan(-0.1)
  })

  it('keeps the ground below the slabs on the river side', () => {
    const found = piercings(course, ground())
    expect(found.length).toBeGreaterThan(1500)
    // The slabs lie 12 to 17 cm above the prepared bed.
    expectClear(found, -0.05)
  })

  it('never lets the ground through the lane itself', () => {
    const found: Hit[] = []
    for (let s = 0; s < course.length; s++) {
      const p = course.at(s, 4.4)
      for (let right = -2.2; right <= 2.2; right += 0.4) {
        const q = offset(p, right)
        found.push({ s, right, excess: ground()(q.x, q.z) - p.y })
      }
    }
    expectClear(
      found.sort((a, b) => b.excess - a.excess),
      -0.05,
    )
  })

  it('runs the lawn out level with the slabs instead of a wave above them', () => {
    const list = banks(course, ground()).filter((b) => b.p.distance >= 960 && b.p.distance <= 1040)
    expect(list.length).toBeGreaterThan(38)
    for (const [i, b] of list.entries()) {
      const top = Math.max(...b.lawn.map(([, y]) => y)) - b.p.y
      expect(top, b.p.distance + ' m').toBeLessThan(lawn)
      if (!i) continue
      for (const [j, [, y]] of b.lawn.entries())
        expect(Math.abs(y - list[i - 1].lawn[j][1]), b.p.distance + ' m').toBeLessThan(0.3)
    }
  })
}

it('keeps the cut behind the face as the last metre-wide triangles collapse', () => {
  const grid = {
    ...rhine, X: 0, Z: 0, W: 128, H: 128, stride: 129, vertices: 129 ** 2,
    chunkWidth: 128, chunkDepth: 128,
  }
  const heights = Int16Array.from({ length: grid.vertices }, (_, k) => (k % grid.stride > 66 ? 800 : 484))
  const wall = [8, 120].map((z) => ({ x: 66.3, y: 5, z }))
  cutWall(heights, grid, wall)
  const material = new MeshLambertMaterial()
  const mesh = buildMesh(heights, material, grid, [], wall)
  try {
    for (const z of [60, 17, 12, 9, 7, 2]) {
      mesh.update(42, z)
      const drawn = rendered(mesh.root.children as Mesh[], 42, z)
      for (let s = 48; s <= 78; s += 0.25) expect(drawn(66.3, s)).toBeCloseTo(4.84)
    }
  } finally {
    mesh.dispose()
    material.dispose()
  }
})

it('protects the toe through the last visible bay and releases it on the remote leg', () => {
  const W = 4096, H = 256
  const grid = {
    ...rhine, X: -128, Z: 384, W, H, stride: W + 1, vertices: (W + 1) * (H + 1),
    chunkWidth: 512, chunkDepth: 128,
  }
  // The wall crosses a tile and chunk edge at z=512. Ride away from the
  // gauge in four-metre segments, then come back across the visibility limit.
  const heights = Int16Array.from({ length: grid.vertices }, (_, k) => (k % grid.stride > 130 ? 800 : 484))
  const wall = [392, 630].map(z => ({ x: 2.3, y: 5, z }))
  const out = Array.from({ length: 950 }, (_, i) => ({ x: 6.91 + 4 * i, z: 502.18, y: 8.16 }))
  const route = [...out, ...out.slice(1, -1).reverse()]
  cutWall(heights, grid, wall)
  const material = new MeshLambertMaterial()
  const mesh = buildMesh(heights, material, grid, route, wall)
  const ordinary = buildMesh(heights, material, grid, route)
  const count = (m: typeof mesh) => m.root.children.reduce((n, o) => n + (o as Mesh).geometry.drawRange.count, 0)
  const { x, z } = gaugePoint(new Path(route))
  try {
    for (const distance of [3500, quayRange + 4, quayRange - 0.1, quayRange - 6, 20, 3500]) {
      mesh.update(x + distance, z)
      ordinary.update(x + distance, z)
      if (distance > quayRange + 500) expect(count(mesh)).toBe(count(ordinary))
      if (distance >= quayRange) continue
      const drawn = rendered(mesh.root.children as Mesh[], x + distance, z, 2.3)
      for (let s = 497; s <= 527; s += 0.25) expect(drawn(2.3, s)).toBeCloseTo(4.84)
    }
  } finally {
    ordinary.dispose()
    mesh.dispose()
    material.dispose()
  }
})

for (const id of ['city', 'north'] as const) {
  const course = circuits[id]
  const grid = id === 'city' ? rhine : north
  const file = join(assets, 'terrain', grid.file)

  describe(id + ' · Ersatzgelände', () => {
    const ground = relief(course).ground
    // Its flat bank rises gently to the river walk, 26 cm at most.
    check(course, () => ground, 0.3)
  })

  describe.skipIf(!existsSync(file))(id + ' · DGM1', () => {
    let terrain: Awaited<ReturnType<typeof createTerrain>>
    beforeAll(async () => {
      vi.stubGlobal('fetch', async () => new Response(new Uint8Array(await readFile(file))))
      try {
        terrain = await createTerrain(course.geography)
      } finally {
        vi.unstubAllGlobals()
      }
    }, 30000)
    afterAll(() => terrain?.dispose())
    check(course, () => terrain.ground, 0.02)

    it('keeps the wall clear during approach, mesh rebuilds and the LOD blend', () => {
      for (const view of [-375, -40, 305, 510, 593, 618.9, 619, 619.1, 639, 652, 708, 770]) {
        const eye = course.at(view, 4.4)
        terrain.update(eye.x, eye.z)
        const drawn = rendered(terrain.root.children as Mesh[], eye.x, eye.z)
        expect(wallGaps(course, drawn, view - 5, view + 75), view + ' m').toBeLessThan(-0.1)
      }
    })

    it('preserves the lane, river and upper landing around the wall cut', async () => {
      const { heights } = decodeField(gunzipSync(await readFile(file)), grid)
      const raw = groundSampler(heights, grid)
      const { first, last, at } = stations(course)
      expect(wallGaps(course, raw, 630, 655)).toBeGreaterThan(0.1)
      for (let i = first; i <= last; i++) {
        const a = at(i)
        for (const p of [a.p, a.water, atLevel(a, 3, 0)]) {
          expect(terrain.ground(p.x, p.z)).toBe(raw(p.x, p.z))
        }
      }
    })

    it('changes nothing but the leftover ridge when levelling the promenade', async () => {
      const { heights } = decodeField(gunzipSync(await readFile(file)), grid)
      // Compare both fields with the same independent cut at the Rheinwerft.
      if ('lowerQuay' in course.geography) cutWall(heights, grid, course.geography.lowerQuay)
      // Likewise at the flood wall in the Rheinpark, tested in src/golzheim.
      cutTerrace(heights, grid, course.geography.route)
      const raw = onTerrace(groundSampler(heights, grid), course.geography.route)
      let lowered = 0
      for (let s = 900; s <= 1100; s += 0.5) {
        const p = course.at(s, 4.4)
        for (let right = -24; right <= 28; right += 0.5) {
          const q = offset(p, right)
          const change = terrain.ground(q.x, q.z) - raw(q.x, q.z)
          if (Math.abs(change) < 1e-9) continue
          expect(change).toBeLessThan(0)
          // City side, lane, retaining wall and river bank stay as surveyed.
          expect(right, s + ' m').toBeGreaterThan(2)
          expect(right, s + ' m').toBeLessThan(10.5)
          expect(s).toBeGreaterThan(cutting.from - cutting.ease)
          expect(s).toBeLessThan(cutting.to + cutting.ease)
          lowered++
        }
      }
      expect(lowered).toBeGreaterThan(200)
      // Everywhere else the two fields are identical.
      const start = course.at(1000, 4.4)
      for (let s = 0; s < course.length; s += 3)
        for (const right of [-14, -7, 0, 7, 14]) {
          const q = offset(course.at(s, 4.4), right)
          if (Math.hypot(q.x - start.x, q.z - start.z) > 80)
            expect(terrain.ground(q.x, q.z)).toBe(raw(q.x, q.z))
        }
    })

    it('limits the foot of the city embankment to the outer slabs', () => {
      let from = Infinity,
        top = 0
      for (let s = 772; s < 1040; s += 0.5) {
        const p = course.at(s, 4.4)
        for (let left = 0; left <= 6.25; left += 0.05) {
          const q = offset(p, -left)
          const excess = terrain.ground(q.x, q.z) - p.y
          if (excess > 0) from = Math.min(from, left)
          top = Math.max(top, excess)
        }
      }
      // Known overlap from 960 to 1,039 m. The slope is surveyed.
      expect(from).toBeGreaterThan(4.9)
      expect(top).toBeLessThan(0.75)
    })

    it('draws nothing through the slabs from the approach', () => {
      for (const view of [900, 930, 956, 975, 1000, 1020]) {
        const eye = course.at(view, 4.4)
        terrain.update(eye.x, eye.z)
        const drawn = rendered(terrain.root.children as Mesh[], eye.x, eye.z)
        const found: Hit[] = []
        for (let s = view - 4; s < view + 70; s++) {
          if (!paved(course, s)) continue
          const { p, outer, height } = slabs(course, s)
          for (let right = 2.2; right <= outer; right += 0.4) {
            const q = offset(p, right)
            found.push({ s, right, excess: drawn(q.x, q.z) - height(right) })
          }
        }
        expectClear(
          found.sort((a, b) => b.excess - a.excess),
          0,
        )
      }
    })
  })
}

/** Height of the triangles as drawn, including the morph of the vertex shader. */
function rendered(chunks: Mesh[], x: number, z: number, centreX = x): Ground {
  const reach = 90,
    cell = 4
  const bins = new Map<string, number[][]>()
  const { position, terrainMorph } = chunks[0].geometry.attributes as Record<string, BufferAttribute>
  const index = chunks[0].geometry.index!
  const vertex = (k: number) => {
    const i = index.getX(k),
      vx = position.getX(i),
      vz = position.getZ(i),
      radius = terrainMorph.getX(i)
    const t = Math.min(1, Math.max(0, (Math.hypot(vx - x, vz - z) - radius + blendWidth) / blendWidth))
    return [vx, position.getY(i) + (radius ? terrainMorph.getY(i) * 0.005 * t * t * (3 - 2 * t) : 0), vz]
  }
  for (const { geometry } of chunks) {
    const { start, count } = geometry.drawRange
    for (let k = start; k < start + count; k += 3) {
      const t = [vertex(k), vertex(k + 1), vertex(k + 2)]
      const [x0, x1] = [Math.min(...t.map((v) => v[0])), Math.max(...t.map((v) => v[0]))]
      const [z0, z1] = [Math.min(...t.map((v) => v[2])), Math.max(...t.map((v) => v[2]))]
      if (x0 > centreX + reach || x1 < centreX - reach || z0 > z + reach || z1 < z - reach) continue
      for (let i = Math.floor(Math.max(x0, centreX - reach) / cell); i * cell <= Math.min(x1, centreX + reach); i++)
        for (
          let j = Math.floor(Math.max(z0, z - reach) / cell);
          j * cell <= Math.min(z1, z + reach);
          j++
        ) {
          const key = i + ',' + j
          bins.set(key, [...(bins.get(key) ?? []), t.flat()])
        }
    }
  }
  return (px, pz) => {
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of bins.get(
      Math.floor(px / cell) + ',' + Math.floor(pz / cell),
    ) ?? []) {
      const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az)
      const v = ((px - ax) * (cz - az) - (cx - ax) * (pz - az)) / area
      const w = ((bx - ax) * (pz - az) - (px - ax) * (bz - az)) / area
      if (v >= -1e-9 && w >= -1e-9 && v + w <= 1 + 1e-9) return ay + v * (by - ay) + w * (cy - ay)
    }
    throw new Error('No terrain triangle at ' + px + ', ' + pz)
  }
}
