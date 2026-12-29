import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Triangle,
  Vector3,
  type Object3D,
} from 'three'
import { describe, expect, it } from 'vitest'
import { createBridges } from '../../src/bridges'
import { createCity } from '../../src/city'
import { circuits } from '../../src/world/course'
import { Path, seeded } from '../../src/world/path'
import { passages, type Corridor } from './passages'

type Visit = NonNullable<Parameters<typeof passages>[2]>

/** The definition without any shortcut: every triangle of every instance,
 * every 20 m cell, every edge. Deliberately shares no code with passages(). */
function reference(path: Path, { left, right, floor, height }: Corridor, visit?: Visit) {
  const side = Math.max(left, right) + 0.32
  const cells = new Map<string, { a: Vector3; b: Vector3; at: number; box: Box3 }[]>()
  function each(box: Box3, use: (key: string) => void) {
    for (let x = Math.floor(box.min.x / 20); x <= Math.floor(box.max.x / 20); x++)
      for (let z = Math.floor(box.min.z / 20); z <= Math.floor(box.max.z / 20); z++) use(x + ',' + z)
  }
  path.distances.slice(0, -1).forEach((at, i) => {
    const a = new Vector3().copy(path.points[i]),
      b = new Vector3().copy(path.points[(i + 1) % path.points.length])
    if (!Math.hypot(b.x - a.x, b.z - a.z)) return
    const box = new Box3().setFromPoints([a, b]).expandByVector(new Vector3(side, 0, side))
    const extension = Math.max(0.04, (0.32 * Math.abs(b.y - a.y)) / Math.hypot(b.x - a.x, b.z - a.z))
    box.min.y += floor - extension
    box.max.y += height + extension
    each(box, (key) => cells.set(key, [...(cells.get(key) ?? []), { a, b, at, box }]))
  })
  return (root: Object3D, include: (mesh: Mesh) => boolean = () => true) => {
    const found = new Map<string, Set<number>>()
    root.updateWorldMatrix(true, true)
    root.traverse((mesh) => {
      if (!(mesh instanceof Mesh) || !include(mesh)) return
      const position = mesh.geometry.getAttribute('position'),
        index = mesh.geometry.getIndex()
      const name = mesh.name || mesh.parent?.name || root.name
      for (let j = 0; j < (mesh instanceof InstancedMesh ? mesh.count : 1); j++) {
        const matrix = mesh.matrixWorld.clone()
        if (mesh instanceof InstancedMesh) {
          mesh.getMatrixAt(j, matrix)
          matrix.premultiply(mesh.matrixWorld)
        }
        for (let i = 0; i < (index?.count ?? position.count); i += 3) {
          const corners = [i, i + 1, i + 2].map((k) =>
            new Vector3().fromBufferAttribute(position, index ? index.getX(k) : k).applyMatrix4(matrix),
          )
          const box = new Box3().setFromPoints(corners)
          each(box, (key) => {
            for (const { a, b, at, box: bounds } of cells.get(key) ?? []) {
              if (!box.intersectsBox(bounds)) continue
              const length = Math.hypot(b.x - a.x, b.z - a.z)
              const dx = (b.x - a.x) / length,
                dz = (b.z - a.z) / length,
                rise = (b.y - a.y) / length
              const [p, q, r] = corners.map((v) => {
                const x = v.x - a.x,
                  z = v.z - a.z,
                  along = x * dx + z * dz
                return new Vector3(z * dx - x * dz, v.y - a.y - along * rise, along)
              })
              const triangle = new Triangle(p, q, r)
              const prism = new Box3(
                new Vector3(-left, floor, -0.32),
                new Vector3(right, height, length + 0.32),
              )
              if (!prism.intersectsTriangle(triangle)) continue
              if (visit) visit(at, prism, triangle)
              else found.set(name, (found.get(name) ?? new Set()).add(at))
            }
          })
        }
      }
    })
    return [...found].map(([name, hits]) => ({
      name,
      metres: [...hits].sort((a, b) => a - b).map(Math.round),
    }))
  }
}

/** Reported metres, plus every visit in order with all of its numbers. */
function compare(path: Path, corridor: Corridor, scenes: Object3D[]) {
  const run = (check: typeof passages | typeof reference) => {
    const visits: number[][] = []
    const plain = check(path, corridor),
      visiting = check(path, corridor, (at, { min, max }, { a, b, c }) =>
        visits.push([at, ...min, ...max, ...a, ...b, ...c]),
      )
    const hits = scenes.map((scene) => plain(scene))
    return { hits, silent: scenes.map((scene) => visiting(scene)), visits }
  }
  const expected = run(reference)
  expect(run(passages)).toEqual(expected)
  return expected
}

const material = new MeshBasicMaterial()
const rider = { left: 0.85, right: 0.85, floor: 0.09, height: 2.2 }
const straight = new Path(
  [
    { x: -30, y: 3, z: 5 },
    { x: 0, y: 3, z: 5 },
    { x: 50, y: 5, z: 5 },
  ],
  false,
)
const post = (x: number, y = 4, z = 5) => new BoxGeometry(0.1, 0.4, 0.1).translate(x, y, z)

describe('early rejection changes nothing', () => {
  it('matches the plain definition for random scenes on a closed, two-level loop', () => {
    const random = seeded(4711)
    const r = (a: number, b: number) => a + (b - a) * random()
    // A figure of eight: both levels share cells near the crossing.
    const loop = new Path(
      Array.from({ length: 90 }, (_, i) => {
        const t = (i / 90) * 2 * Math.PI
        return { x: 70 * Math.sin(t), y: 4 + 4 * Math.cos(t), z: 45 * Math.sin(2 * t) }
      }),
    )
    const root = new Group()
    root.position.set(3, 0.5, -2)
    root.rotation.y = 0.3
    function matrix() {
      const scale = new Vector3(r(0.2, 3), r(0.2, 3), r(-3, 3))
      return new Matrix4().compose(
        new Vector3(r(-90, 90), r(-3, 14), r(-60, 60)),
        new Quaternion().setFromEuler(new Euler(r(-3, 3), r(-3, 3), r(-3, 3))),
        scale,
      )
    }
    for (let i = 0; i < 12; i++) {
      // Triangles from centimetres to longer than the loop, more than one hull.
      const corners: number[] = []
      for (let k = 0; k < 120; k++) {
        const [x, y, z] = [r(-90, 90), r(-3, 14), r(-60, 60)]
        const reach = 10 ** r(-1.5, 2)
        for (let c = 0; c < 3; c++)
          corners.push(x + r(-reach, reach), y + r(-reach, reach) / 5, z + r(-reach, reach))
      }
      const soup = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(corners, 3))
      const mesh = new Mesh(soup, material)
      mesh.name = 'Netz ' + (i % 5)
      const rods = new InstancedMesh(new PlaneGeometry(0.3, 9, 2, 30), material, 40)
      for (let j = 0; j < rods.count; j++) rods.setMatrixAt(j, matrix())
      root.add(mesh, rods)
    }
    const corridors = [
      rider,
      { left: 4, right: 1.2, floor: -0.5, height: 2.55 },
      { left: 0.001, right: 0.001, floor: -0.001, height: 0.001 },
      { left: 0.85, right: 0.85, floor: 0.09, height: 200 },
    ]
    for (const corridor of corridors) {
      const { hits, visits } = compare(loop, corridor, [root])
      expect(hits[0].length).toBeGreaterThan(0)
      expect(visits.length).toBeGreaterThan(0)
    }
  })

  it('reads every index, whatever drawRange, storage or stored bounds claim', () => {
    const hidden = new Mesh(post(10), material)
    hidden.geometry.setDrawRange(0, 0)
    const stale = new Mesh(post(20), material)
    stale.geometry.boundingBox = new Box3(new Vector3(900, 900, 900), new Vector3(901, 901, 901))
    stale.visible = false
    const box = post(30, 5).toNonIndexed().getAttribute('position').array
    const packed = new BufferGeometry().setAttribute(
      'position',
      new InterleavedBufferAttribute(new InterleavedBuffer(new Float32Array([...box, 7]), 3), 3, 0),
    )
    const short = new BufferGeometry().setAttribute(
      'position',
      new BufferAttribute(
        new Int16Array(
          [...post(0, 0, 0).toNonIndexed().getAttribute('position').array].map((v) => v * 32767),
        ),
        3,
        true,
      ),
    )
    const quantized = new Mesh(short, material)
    quantized.position.set(40, 6, 5)
    // One broken vertex, an index past the end and an incomplete last triangle.
    const broken = post(-10)
    broken.getAttribute('position').setX(0, NaN)
    broken.setIndex([...broken.getIndex()!.array, 0, 1, 999, 2, 3])
    // Far from the lane until the perspective division halves it to (10, 3.8, 5).
    const projective = new Mesh(post(20, 7.6, 10), material)
    projective.matrixAutoUpdate = false
    projective.matrix.elements[3] = 0.05
    projective.matrixWorldNeedsUpdate = true
    const empty = new InstancedMesh(post(0), material, 3)
    empty.count = 0
    const meshes = [
      hidden,
      stale,
      new Mesh(packed, material),
      quantized,
      new Mesh(broken, material),
      projective,
    ]
    meshes.forEach((mesh, i) => (mesh.name = 'Teil ' + i))
    const { hits } = compare(straight, rider, [...meshes, empty])
    for (const found of hits.slice(0, meshes.length)) expect(found).toHaveLength(1)
  })

  it('notices edited vertices, indices and instances without a new version', () => {
    const mesh = new Mesh(post(10, 4, 40), material)
    const check = passages(straight, rider)
    expect(check(mesh)).toEqual([])
    const xyz = mesh.geometry.getAttribute('position')
    for (let i = 0; i < xyz.count; i++) xyz.array[3 * i + 2] -= 35
    expect(check(mesh)).toEqual([{ name: '', metres: [30] }])
    xyz.array[2] = 40
    const { array } = mesh.geometry.getIndex()!
    array.fill(0)
    expect(check(mesh)).toEqual([])
    array.fill(1)
    expect(check(mesh)).toEqual([{ name: '', metres: [30] }])
    const batch = new InstancedMesh(post(0, 0, 0), material, 1)
    batch.setMatrixAt(0, new Matrix4().makeTranslation(10, 4, 40))
    expect(check(batch)).toEqual([])
    batch.setMatrixAt(0, new Matrix4().makeTranslation(-10, 4, 5))
    expect(check(batch)).toEqual([{ name: '', metres: [0] }])
  })

  it('lets a visitor run another check', () => {
    const other = new Mesh(new PlaneGeometry(60, 60, 9, 9).rotateX(1.5).translate(0, 4, 5), material)
    const inner = passages(straight, rider)
    expect(inner(other)).toHaveLength(1)
    const seen: number[][] = [[], []]
    const scene = new Mesh(new BoxGeometry(70, 3, 3, 9, 2, 2).translate(5, 5, 5), material)
    ;[() => {}, () => inner(other)].forEach((extra, i) =>
      passages(straight, rider, (at, _, { a, b, c }) => {
        seen[i].push(at, ...a, ...b, ...c)
        // Once: later calls would mark the outer vertices as outdated again.
        if (seen[i].length === 10) extra()
      })(scene),
    )
    expect(seen[0].length).toBeGreaterThan(0)
    expect(seen[1]).toEqual(seen[0])
  })

  it('matches on 500 m of the real Rheinrunde with its city and bridges', () => {
    const course = circuits.city
    const points = course.points.filter((_, i) => Math.abs(course.distances[i] - 3000) < 250)
    const path = new Path(points, false)
    const city = createCity(course.geography),
      bridges = createBridges(course.geography)
    // Only the reference needs this: keep whole meshes within reach.
    const reach = new Box3().setFromPoints(points.map((p) => new Vector3().copy(p))).expandByScalar(60)
    const scene = (root: Object3D) => {
      root.updateWorldMatrix(true, true)
      const kept = new Group()
      root.traverse((node) => {
        if (!(node instanceof Mesh) || !new Box3().setFromObject(node).intersectsBox(reach)) return
        const copy = node.clone(false)
        copy.matrixAutoUpdate = false
        copy.matrix.copy(node.matrixWorld)
        copy.matrixWorldNeedsUpdate = true
        kept.add(copy)
      })
      return kept
    }
    try {
      const scenes = [scene(city.root), scene(bridges.root)]
      // Wide enough to hit facades, decks and pylons.
      const { hits, visits } = compare(path, { left: 14, right: 14, floor: -9, height: 12 }, scenes)
      expect(hits.flat().length).toBeGreaterThan(0)
      expect(visits.length).toBeGreaterThan(100)
    } finally {
      city.dispose()
      bridges.dispose()
    }
  }, 60000)
})
