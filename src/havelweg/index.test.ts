import { describe, expect, it } from 'vitest'
import { Mesh, MeshStandardMaterial, ShaderLib, type Texture } from 'three'
import { route, sections, spans } from '../havel-course'
import { mix, Path } from '../world/path'
import { roadWidth } from './profile'
import { createHavelweg } from './index'

const path = new Path(route)
const width = roadWidth(sections, spans)

describe('Berliner Fahrbahn', () => {
  it('keeps the wheel trace on the right, with a continuous radius through each change of use', () => {
    for (const [s, left, right] of [
      [11, -3, 1.5],
      [2100, -3.15, 1.65],
      [7100, -5.8, 1.7],
      [21000, -3, 1.5],
    ]) {
      const road = width(s)
      expect(road.left).toBeCloseTo(left, 4)
      expect(road.right).toBeCloseTo(right, 4)
    }
    let previous = width(0),
      maxShift = 0
    for (const s of path.distances) {
      const current = width(s)
      maxShift = Math.max(
        maxShift,
        Math.abs(current.left - previous.left),
        Math.abs(current.right - previous.right),
      )
      previous = current
    }
    expect(maxShift).toBeLessThan(0.31)
    for (const { from, to } of spans)
      for (let d = from; d <= to; d += 8) {
        expect(width(d).shoulder).toBeCloseTo(0.002, 5)
        expect(width(d).bridge).toBe(1)
      }
  })
  it('draws one uphill-facing ribbon along every section and aligns normals at all seams', () => {
    const road = createHavelweg(path, () => -1)
    const meshes = road.root.children as Mesh[]
    let strips = 0,
      minArea = Infinity,
      minNormal = 1,
      largestCrossfall = 0
    for (const [k, { geometry: g }] of meshes.entries()) {
      const p = g.attributes.position
      const next = meshes[(k + 1) % meshes.length].geometry
      const end = p.count - 16
      const rows = g.drawRange.count / 42
      expect(end).toBe((rows + 1) * 8)
      for (const name of ['position', 'normal', 'paving']) {
        const a = g.attributes[name],
          b = next.attributes[name],
          n = a.itemSize
        expect(a.array.slice(end * n, (end + 8) * n)).toEqual(b.array.slice(8 * n, 16 * n))
      }
      for (let j = 8; j < end; j += 8) {
        const i = j + 3
        function twiceArea(a: number, b: number, c: number) {
          return (
            (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) -
            (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a))
          )
        }
        minArea = Math.min(minArea, twiceArea(i, i + 1, i + 8), twiceArea(i + 1, i + 9, i + 8))
        largestCrossfall = Math.max(largestCrossfall, Math.abs(p.getY(i + 1) - p.getY(i)))
        minNormal = Math.min(minNormal, g.attributes.normal.getY(i), g.attributes.normal.getY(i + 1))
        strips++
      }
    }
    expect(strips).toBeGreaterThanOrEqual(path.points.length)
    expect(strips).toBeLessThan(path.points.length * 1.25)
    expect(largestCrossfall).toBe(0)
    expect(minArea).toBeGreaterThan(1)
    expect(minNormal).toBeGreaterThan(0.97)
    road.dispose()
  })
  it('carries the lane along the riding line in bends', () => {
    const road = createHavelweg(path, () => -1)
    const stations = new Set<number>()
    let sag = 0
    for (const { geometry: g } of road.root.children as Mesh[]) {
      const { position: p, uv } = g.attributes
      // Both edges of the asphalt at the wheel trace, half way between two rows.
      const lane = (i: number) => {
        const w = width(uv.getY(i)),
          t = -w.left / (w.right - w.left)
        return [mix(p.getX(i + 3), p.getX(i + 4), t), mix(p.getZ(i + 3), p.getZ(i + 4), t)]
      }
      for (let i = 8; i < p.count - 16; i += 8) {
        stations.add(uv.getY(i))
        const [a, b] = [lane(i), lane(i + 8)]
        const q = path.ride((uv.getY(i) + uv.getY(i + 8)) / 2)
        sag = Math.max(sag, Math.hypot((a[0] + b[0]) / 2 - q.x, (a[1] + b[1]) / 2 - q.z))
      }
    }
    // Undivided, the lane swings by up to 7 cm beside the wheels.
    expect(sag).toBeLessThan(0.008)
    expect(path.distances.slice(0, -1).every((s) => stations.has(Math.fround(s)))).toBe(true)
    road.dispose()
  })
  it('holds every turn in view, culls far sections and releases all paint and textures once', () => {
    const stage = createHavelweg(path, () => 0)
    const meshes = stage.root.children as Mesh[]
    for (let k = 0; k < path.points.length; k += 60) {
      const p = path.points[k]
      stage.update(p.x, p.z, 0)
      expect(meshes[Math.floor(k / 84)].visible).toBe(true)
      expect(meshes.filter((m) => m.visible).length).toBeLessThan(meshes.length / 2)
    }
    const material = meshes[0].material as MeshStandardMaterial
    let disposed = 0
    const shader = { ...ShaderLib.standard, uniforms: {} } as Parameters<
      typeof material.onBeforeCompile
    >[0]
    material.onBeforeCompile(shader, null!)
    expect(shader.fragmentShader).toContain('windfall')
    expect(shader.vertexShader).toContain('carriage=paving')
    for (const key of ['minerals', 'routeStencil', 'windfall']) {
      const texture = shader.uniforms[key].value as Texture
      texture.addEventListener('dispose', () => disposed++)
    }
    stage.dispose()
    expect(stage.root.children.length).toBe(0)
    expect(disposed).toBe(3)
  })
})
