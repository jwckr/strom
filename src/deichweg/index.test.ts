import { afterAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import * as geo from '../long-course'
import { Path, horizontal, offset, type XYZ } from '../world/path'
import { createDikeRoad } from './index'
import { profiles } from './profile'

const path = new Path(geo.route)
const road = createDikeRoad(geo, () => 4)
const meshes = road.root.children.slice() as THREE.Mesh<
  THREE.BufferGeometry,
  THREE.MeshStandardMaterial
>[]

type Vertex = XYZ & { id: number; edge: boolean }
type Triangle = [Vertex, Vertex, Vertex]
const orient = (a: XYZ, b: XYZ, c: XYZ) => (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)

// Reconstruct the actual float32 surface, welding identical points across
// draw calls. A missing triangle or T junction leaves an unmatched edge.
function wearingCourse() {
  const vertices = new Map<string, Vertex>()
  const triangles: Triangle[] = []
  for (const { geometry } of meshes) {
    const { position, paving, uv } = geometry.attributes
    const index = geometry.index!.array
    function vertex(i: number) {
      const x = position.getX(i),
        y = position.getY(i),
        z = position.getZ(i)
      const key = x + ',' + y + ',' + z
      let point = vertices.get(key)
      if (!point) {
        point = { x, y, z, id: vertices.size, edge: false }
        vertices.set(key, point)
      }
      point.edge ||= Math.abs(uv.getX(i)) === paving.getX(i)
      return point
    }
    for (let i = 0; i < index.length; i += 3) {
      if (paving.getX(index[i]) <= 0) continue
      triangles.push([vertex(index[i]), vertex(index[i + 1]), vertex(index[i + 2])])
    }
  }
  return triangles
}
const top = wearingCourse()

describe('Deichweg', () => {
  it('joins every interior edge and intersects only at two levels of the A44', () => {
    const boundary = new Map<number, [Vertex, Vertex]>()
    for (const tri of top) {
      if (!(orient(...tri) > 0)) throw new Error('inverted or invalid pavement')
      for (let i = 0; i < 3; i++) {
        const a = tri[i],
          b = tri[(i + 1) % 3]
        if (!boundary.delete(b.id * 1e6 + a.id)) {
          const key = a.id * 1e6 + b.id
          if (boundary.has(key)) throw new Error('duplicate pavement edge')
          boundary.set(key, [a, b])
        }
      }
    }
    const edges = Array.from(boundary.values(), ([a, b]) => ({
      a,
      b,
      min: Math.min(a.x, b.x),
      max: Math.max(a.x, b.x),
    })).sort((a, b) => a.min - b.min)
    expect(edges.every(({ a, b }) => a.edge && b.edge)).toBe(true)
    const crossings: number[] = []
    for (const [i, { a, b, max }] of edges.entries()) {
      for (let j = i + 1; j < edges.length && edges[j].min <= max; j++) {
        const { a: c, b: d } = edges[j]
        const s = orient(a, b, c),
          t = orient(a, b, d)
        const u = orient(c, d, a),
          v = orient(c, d, b)
        if (s * t >= 0 || u * v >= 0) continue
        const dy = a.y + ((b.y - a.y) * u) / (u - v) - c.y - ((d.y - c.y) * s) / (s - t)
        crossings.push(Math.abs(dy))
      }
    }
    // Both sides of the upper road cross both sides of the lower one.
    expect(crossings).toHaveLength(4)
    expect(Math.min(...crossings)).toBeGreaterThan(8)
  })

  it('covers each metre through lap closure at the route elevation, with a metre to either side', () => {
    const bins = new Map<number, Triangle[]>()
    const cell = (x: number) => Math.floor(x / 8)
    for (const tri of top) {
      const xs = tri.map((p) => cell(p.x)),
        zs = tri.map((p) => cell(p.z))
      for (let i = Math.min(...xs); i <= Math.max(...xs); i++) {
        for (let j = Math.min(...zs); j <= Math.max(...zs); j++) {
          const key = i * 1e5 + j
          if (!bins.has(key)) bins.set(key, [])
          bins.get(key)!.push(tri)
        }
      }
    }
    function error(p: XYZ) {
      let best = Infinity
      for (const [a, b, c] of bins.get(cell(p.x) * 1e5 + cell(p.z)) ?? []) {
        const u = orient(b, c, p),
          v = orient(c, a, p),
          w = orient(a, b, p)
        if (Math.min(u, v, w) < -1e-8) continue
        const height = (u * a.y + v * b.y + w * c.y) / (u + v + w)
        best = Math.min(best, Math.abs(height - p.y))
      }
      return best
    }
    let centre = 0,
      sides = 0
    for (let s = 0; s < path.length; s++) {
      const p = path.at(s)
      centre = Math.max(centre, error(p))
      sides = Math.max(sides, error(offset(p, 1)), error(offset(p, -1)))
    }
    expect(centre).toBeLessThan(0.0001)
    expect(sides).toBeLessThan(0.035)
  })

  it('renders the shared axis once, then two narrow arms and exact bridge profiles', () => {
    const [shared, loop, turn] = profiles(geo)
    const combined = shared.filter((r) => r.s >= 0)
    expect(combined.every((r) => Math.abs(horizontal(r.points[0], r.points[4]) - 5.4) < 0.001)).toBe(
      true,
    )
    expect([...loop, ...turn].every((r) => horizontal(r.points[0], r.points[2]) <= 3.201)).toBe(true)
    const length = [shared, loop, turn].reduce((sum, rows) => sum + rows.at(-1)!.s - rows[0].s, 0)
    expect(Math.abs(length - (path.length - (geo.shared[1].to - geo.shared[1].from)))).toBeLessThan(14)
    for (const { from, to } of geo.spans) {
      const bridge = loop.filter((r) => r.s >= from && r.s <= to)
      expect(bridge[0].s).toBe(from)
      expect(bridge.at(-1)!.s).toBe(to)
      expect(
        bridge.every((r) => r.bridge && Math.abs(horizontal(r.points[0], r.points[2]) - 3.2) < 1e-6),
      ).toBe(true)
    }
  })

  it('carries both wheel paths along the riding line in bends', () => {
    let sag = 0
    const [shared, ...arms] = profiles(geo)
    const check = (a: XYZ, b: XYZ, s: number) => {
      const p = path.ride(s)
      sag = Math.max(sag, Math.hypot((a.x + b.x) / 2 - p.x, (a.z + b.z) / 2 - p.z))
    }
    for (const rows of arms)
      for (let i = 1; i < rows.length; i++)
        check(rows[i - 1].points[1], rows[i].points[1], (rows[i - 1].s + rows[i].s) / 2)
    for (let i = 1; i < shared.length; i++) {
      const [a, b] = [shared[i - 1], shared[i]]
      check(a.points[3], b.points[3], (a.s + b.s) / 2)
      const middle = { x: (a.points[1].x + b.points[1].x) / 2, z: (a.points[1].z + b.points[1].z) / 2 }
      check(a.points[1], b.points[1], path.project(middle).distance)
    }
    // Undivided, both lanes swing by up to 6 cm beside the wheels.
    expect(sag).toBeLessThan(0.013)
    const rows = [shared, ...arms].flat()
    const stations = new Set(rows.map((r) => r.s))
    for (const s of path.distances.slice(0, path.distances.indexOf(geo.shared[1].from)))
      expect(stations.has(s)).toBe(true)
  })

  it('runs both edges into the forks without a corner', () => {
    const [, ...arms] = profiles(geo)
    let sharpest = 0
    for (const rows of arms)
      for (const end of [rows.slice(0, 8), rows.slice(-8)])
        for (const k of [0, 2])
          for (let i = 1; i < end.length - 1; i++) {
            const [a, b, c] = [end[i - 1].points[k], end[i].points[k], end[i + 1].points[k]]
            const turn = Math.atan2(c.x - b.x, c.z - b.z) - Math.atan2(b.x - a.x, b.z - a.z)
            sharpest = Math.max(sharpest, Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))))
          }
    // 7.8° on the undivided dike. A square row before the shared corner makes it 24°.
    expect((sharpest * 180) / Math.PI).toBeLessThan(9)
  })

  it('keeps the riding surface in both detail levels', () => {
    for (const mesh of meshes) {
      const { geometry: g } = mesh
      const { center, radius } = g.boundingSphere!
      road.update(center.x, center.z, 0)
      const nearEnd = g.drawRange.count
      if (!mesh.visible || g.drawRange.start !== 0) throw new Error('near range missing')
      road.update(center.x + radius + 360, center.z, 1)
      const farStart = g.drawRange.start
      if (!mesh.visible || g.drawRange.start + g.drawRange.count !== g.index!.count)
        throw new Error('far range missing')
      const paving = g.attributes.paving
      for (let i = 0; i < g.index!.count; i++) {
        const surface = paving.getX(g.index!.getX(i)) > 0
        if (surface !== (farStart <= i && i < nearEnd)) throw new Error('inconsistent detail levels')
      }
    }
  })

  it('shares one material, stays within the buffer budget and culls far sections', () => {
    const materials = new Set(meshes.map((m) => m.material))
    expect(materials.size).toBe(1)
    const bytes = meshes.reduce(
      (sum, { geometry: g }) =>
        sum +
        g.index!.array.byteLength +
        Object.values(g.attributes).reduce((s, a) => s + a.array.byteLength, 0),
      0,
    )
    expect(bytes).toBeLessThan(8 * 1024 * 1024)
    for (const { index } of geo.segments) {
      const { x, z } = geo.route[index]
      road.update(x, z, 0)
      expect(meshes.some((m) => m.visible)).toBe(true)
      expect(meshes.some((m) => !m.visible)).toBe(true)
    }
  })

  afterAll(() => {
    const material = meshes[0].material
    const shader = { vertexShader: '', fragmentShader: '', uniforms: {} } as Parameters<
      typeof material.onBeforeCompile
    >[0]
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
    const dispose = vi.fn()
    for (const m of meshes) m.geometry.addEventListener('dispose', dispose)
    material.addEventListener('dispose', dispose)
    shader.uniforms.minerals.value.addEventListener('dispose', dispose)
    road.dispose()
    road.dispose()
    expect(road.root.children).toHaveLength(0)
    expect(dispose).toHaveBeenCalledTimes(meshes.length + 2)
  })
})
