import { treeClearOfTracks } from './trackClearance'
import {
  InstancedMesh,
  Matrix4,
  ShaderLib,
  Texture,
  Vector3,
  type Group,
  type Material,
  type WebGLRenderer,
} from 'three'
import { expect, it, vi } from 'vitest'
import { geometry } from '../grunewald/geometry'
import { model, species } from '../grunewald/growth'
import { specimen } from '../grunewald/render'
import { TreeLayout } from '../trees/progression'
import { distance } from '../paderborn/vegetation/plan'
import { createTrees, placement } from '../trees'
import { grow } from '../trees/forms'
import { geometry as streetGeometry } from '../trees/geometry'
import { Path } from '../world/path'
import { eastSteps } from './stadiumSteps'
import { buildingGround } from './buildingGround'
import { course, field } from './site.fixture'
import { trees } from './wood.json'
import { plan, span, stands, woodland } from './woodland'

// Node has no canvas. Geometry, materials and instance buffers stay real.
vi.mock('../trees/atlas', async (original) => ({
  ...(await original<typeof import('../trees/atlas')>()),
  paintAtlas: () => new Texture(),
}))
vi.mock('../grunewald/atlas', async (original) => ({
  ...(await original<typeof import('../grunewald/atlas')>()),
  atlas: async () => new Texture(),
}))

const { forest, open } = plan(field)

it('retains the surveyed plants except for the documented stem correction at the east steps', () => {
  const list = (plants: readonly { x: number; z: number; height: number }[]) =>
    plants.map(({ x, z, height }) => [x, z, height].join()).sort()
  const original = trees
    .filter(treeClearOfTracks)
    .map(([x, z, h]) => ({ x: x / 10, z: z / 10, height: h / 10 }))
  const plane = original.find((t) => t.x === 3882 && t.z === -3688.9)!
  expect(plane.height).toBe(20.1)
  Object.assign(plane, { x: 3882.5, z: -3689.2 })
  expect(list([...forest, ...open])).toEqual(list(original))
})

it('keeps the scaled trunk and root flare outside the full stair width', () => {
  const tree = open.find((t) => t.x === 3882.5 && t.z === -3689.2)!
  const axis = new Path(eastSteps, false)
  const { angle, width, variant } = placement(tree)
  const c = width * Math.cos(angle),
    s = width * Math.sin(angle)
  const form = grow(variant)
  for (const level of ['near', 'middle'] as const) {
    const trunk = streetGeometry({ ...form, limbs: form.limbs.slice(0, 1), sprays: [] }, variant, level)
    const p = trunk.attributes.position
    let gap = Infinity
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) * tree.height > 3) continue
      const x = tree.x + c * p.getX(i) + s * p.getZ(i)
      const z = tree.z - s * p.getX(i) + c * p.getZ(i)
      gap = Math.min(gap, axis.project({ x, z }).separation)
    }
    trunk.dispose()
    expect(gap).toBeGreaterThan(0.94 + 0.15)
    expect(gap).toBeLessThan(2)
  }
})

it('tells a closed stand from a street with a row on either side', () => {
  const street = Array.from({ length: 40 }, (_, i) => ({ x: i % 2 ? 9 : -9, z: Math.floor(i / 2) * 9 }))
  expect(stands(street).some(Boolean)).toBe(false)
  const wood = Array.from({ length: 100 }, (_, i) => ({ x: (i % 10) * 8, z: Math.floor(i / 10) * 8 }))
  expect(stands(wood).every(Boolean)).toBe(true)
})

it.each([5100, 5200, 5290, 6446, 6600, 6797, 10821, 11068, 17915])(
  'shows mostly forest trees beside the wood at %i m',
  (station) => {
    const p = course.at(station + 40)
    const close = (list: readonly { x: number; z: number; height: number }[]) =>
      list.filter((t) => t.height >= 4 && Math.hypot(t.x - p.x, t.z - p.z) < 50).length
    expect(close(forest)).toBeGreaterThan(close(open))
  },
)

it('buries the downhill side of trunks beside the route in the visible mesh', () => {
  let closest = -Infinity
  for (const { x, y, z, diameter } of forest) {
    if (course.project({ x, z }).separation > 15) continue
    for (const [a, b] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ]) {
      const u = x + (a * diameter) / 2,
        v = z + (b * diameter) / 2
      const i = 2 * Math.floor(u / 2),
        j = 2 * Math.floor(v / 2)
      const s = (u - i) / 2,
        t = (v - j) / 2,
        g = field.ground
      const surface =
        (1 - Math.max(s, t)) * g(i, j) +
        Math.min(s, t) * g(i + 2, j + 2) +
        Math.abs(s - t) * (s > t ? g(i + 2, j) : g(i, j + 2))
      closest = Math.max(closest, y - 0.12 - surface)
    }
  }
  expect(closest).toBeLessThan(0)
})

it('buries the open ends of all six forest roots, including the steep bank at 4902 m', () => {
  const terrain = buildingGround(field)
  const models = species.map((_, i) => model(i))
  const rims = models.map((form, variant) => {
    if (form.species !== 'L') return []
    const layout = new TreeLayout()
    const mesh = geometry(form, variant, 'near', layout)
    const points = []
    for (const { start, sides, count } of layout.wood.values()) {
      if (sides !== 6) continue
      for (let j = 0; j < sides; j++)
        points.push(new Vector3().fromBufferAttribute(mesh.attributes.position, start + count - 1 - j))
    }
    mesh.dispose()
    expect(points).toHaveLength(6 * 6)
    return points
  })
  let exposed = -Infinity
  for (const tree of forest) {
    const { x, y, z, height } = tree
    const { c, s, variant } = specimen(tree, models)
    const seed = x * 0.271 + z * 0.592
    for (const point of rims[variant]) {
      const bend = 0.032 * point.y * Math.sin(6.28 * (point.y + seed - Math.floor(seed)))
      const u = point.x + bend,
        v = point.z
      const soil = terrain(x + c * u + s * v, z - s * u + c * v)
      exposed = Math.max(exposed, y - 0.12 + point.y * height - soil)
    }
  }
  expect(exposed).toBeLessThan(-0.05)
})

it('beds both flared root rings of open trees into the roadside mesh through the LOD change', () => {
  const gap = distance(course, 26)
  const stems = open.filter((p) => p.kind !== 'bush' && gap(p.x, p.z) <= 25)
  const stage = createTrees(stems)
  const terrain = buildingGround(field)
  const matrix = new Matrix4()
  const a = new Vector3(),
    b = new Vector3(),
    point = new Vector3()
  function lowestPoint(mesh: InstancedMesh) {
    const { position, endPosition } = mesh.geometry.attributes
    let low = Infinity
    for (let j = 0; j + 1 < position.count && position.getY(j + 1) === 0; j++) {
      for (const fold of [0, 0.25, 0.5, 0.75, 1]) {
        a.fromBufferAttribute(position, j)
          .lerp(point.fromBufferAttribute(endPosition, j), fold)
          .applyMatrix4(matrix)
        b.fromBufferAttribute(position, j + 1)
          .lerp(point.fromBufferAttribute(endPosition, j + 1), fold)
          .applyMatrix4(matrix)
        for (let k = 0; k <= 8; k++) {
          point.lerpVectors(a, b, k / 8)
          low = Math.min(low, terrain(point.x, point.z))
        }
      }
    }
    return low
  }

  let checked = 0,
    exposed = -Infinity,
    excess = -Infinity
  // At the stem the near instance carries both its own ring and the target
  // hexagon. Use the uploaded width, angle and translation, including float rounding.
  for (const { x, z } of stems) {
    stage.update(x, z, 0)
    for (const mesh of stage.root.children as InstancedMesh[]) {
      if (!mesh.name.endsWith('-near')) continue
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix)
        if (Math.hypot(matrix.elements[12] - x, matrix.elements[14] - z) > 0.001) continue
        const low = lowestPoint(mesh)
        expect(Number.isFinite(low)).toBe(true)
        const base = matrix.elements[13]
        exposed = Math.max(exposed, base - low)
        excess = Math.max(excess, Math.min(field.ground(x, z) - 0.23, low) - base)
        checked++
      }
    }
  }
  stage.dispose()
  expect(checked).toBe(stems.length)
  expect(checked).toBeGreaterThan(1000)
  expect(exposed).toBeLessThan(0)
  expect(excess).toBeLessThan(0.06)
}, 15000)

it('gives forest trees slender stems', () => {
  for (const { height, diameter } of forest) {
    expect(diameter / height).toBeGreaterThan(0.012)
    expect(diameter / height).toBeLessThan(0.0215)
  }
  expect(span.broad).toBeLessThan(1)
})

it('keeps stems, branches and leaves of the forest out of the riding corridor', () => {
  // Largest crown the renderer can draw, turned towards the road, plus lean, curve and wind.
  const reach = (level: 'near' | 'middle', variant: number) => {
    const { position } = geometry(model(variant), variant, level).attributes
    return Array.from({ length: position.count }, (_, i) => [
      Math.hypot(position.getX(i), position.getZ(i)) +
        0.07 * Math.max(0, position.getY(i) - 0.22) +
        0.032,
      position.getY(i),
    ])
  }
  const outline = (['near', 'middle'] as const).flatMap((level) =>
    [2, 3].flatMap((v) => reach(level, v)),
  )
  let nearest = Infinity
  for (const { x, y, z, height } of forest) {
    const road = course.project({ x, z })
    if (road.separation > 25) continue
    const level = course.at(road.distance).y
    const width = span.broad * height * 1.17
    for (const [r, h] of outline) {
      if (y - 0.12 + h * height > level + 3.5) continue
      nearest = Math.min(nearest, road.separation - r * width)
    }
  }
  expect(nearest).toBeGreaterThan(3)
}, 30_000)

it('reveals one connected painted stem before the solid mesh contracts', async () => {
  const stages = await woodland(field)
  const mesh = stages[0].root.children.find((m) => m.name.endsWith(' middle')) as InstancedMesh
  const material = mesh.material as Material
  expect(material.defines?.SOLID_WOOD).toBe(1)
  const shader = { ...ShaderLib.lambert, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0]
  material.onBeforeCompile(shader, {
    getRenderTarget: () => ({ samples: 4 }),
  } as unknown as WebGLRenderer)
  for (const stage of stages) stage.dispose()

  // Use the shader's own binary decision, as in trees/coverage.test.ts.
  const gate = shader.fragmentShader.match(/if \(height < [^)]+\) treeBlend = [^;]+;/)![0]
  const reveal = new Function(
    'height',
    'visibility',
    `
    const step = (a,v) => Number(v >= a)
    let treeBlend = visibility
    ${gate}
    return treeBlend
  `,
  )
  expect(shader.vertexShader).toContain('visibility = coarse * (1.-step(1.,fade.y))')
  expect(shader.vertexShader).toContain('radius * smoothstep(.5,1.,fade.y)')
  for (let i = 0; i <= 100; i++) {
    const shaft = Array.from({ length: 40 }, (_, k) => reveal(k / 100, i / 100))
    expect(shaft.every((v, k) => (v === 0 || v === 1) && (!k || v <= shaft[k - 1]))).toBe(true)
    if (i >= 50) expect(shaft[39]).toBe(1)
  }
})

it('stays within the instance budget along the whole loop and clears both scenes', async () => {
  const stages = await woodland(field)
  let peak = 0,
    calls = 0,
    where = 0
  for (let m = 0; m < course.length; m += 50) {
    const p = course.at(m)
    let triangles = 0,
      draws = 0
    for (const stage of stages) {
      stage.update(p.x, p.z, m / 8, m)
      for (const mesh of (stage.root as Group).children as InstancedMesh[]) {
        if (!mesh.visible) continue
        const passes = mesh.castShadow ? 2 : 1
        expect(mesh.count).toBeLessThanOrEqual(mesh.instanceMatrix.count)
        triangles += (passes * mesh.count * mesh.geometry.index!.count) / 3
        draws += passes
      }
    }
    if (triangles > peak) [peak, where] = [triangles, m]
    calls = Math.max(calls, draws)
  }
  expect(peak).toBeLessThan(360_000)
  expect(calls).toBeLessThanOrEqual(30)
  for (const stage of stages) {
    stage.dispose()
    expect(stage.root.children).toHaveLength(0)
  }
}, 60_000)
