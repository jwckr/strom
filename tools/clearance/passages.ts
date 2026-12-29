import {
  Box3,
  BufferAttribute,
  type BufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Triangle,
  Vector3,
  type InterleavedBufferAttribute,
  type Object3D,
} from 'three'
import { type Path, type XYZ } from '../../src/world/path'

interface Edge {
  a: XYZ
  dx: number
  dz: number
  rise: number
  length: number
  at: number
  bounds: Box3
}
export interface Corridor {
  left: number
  right: number
  floor: number
  height: number
}

const size = 20
const cell = (x: number) => Math.floor(x / size)

/** Edges by 20 m cell, stored densely so that rejecting a triangle takes no
 * hashing. Cell c lists edges[start[c]] up to start[c + 1], in path order.
 * Six numbers per cell in `bounds` enclose all of these edges. */
function grid(edges: Edge[]) {
  const all = new Box3()
  for (const e of edges) all.union(e.bounds)
  const x0 = cell(all.min.x),
    z0 = cell(all.min.z)
  const columns = edges.length ? Math.max(0, cell(all.max.x) - x0 + 1) : 0
  const rows = edges.length ? Math.max(0, cell(all.max.z) - z0 + 1) : 0
  const start = new Uint32Array(columns * rows + 1)
  function each(e: Edge, add: (c: number) => void) {
    const { min, max } = e.bounds
    for (let x = cell(min.x); x <= cell(max.x); x++)
      for (let z = cell(min.z); z <= cell(max.z); z++) add((x - x0) * rows + z - z0)
  }
  for (const e of edges) each(e, (c) => start[c + 1]++)
  for (let c = 0; c < columns * rows; c++) start[c + 1] += start[c]
  const next = start.slice()
  const items = new Uint32Array(start[columns * rows])
  const bounds = new Float64Array(6 * columns * rows)
  for (let i = 0; i < bounds.length; i++) bounds[i] = i % 6 < 3 ? Infinity : -Infinity
  edges.forEach((e, i) =>
    each(e, (c) => {
      items[next[c]++] = i
      e.bounds.min.toArray().forEach((v, k) => (bounds[6 * c + k] = Math.min(bounds[6 * c + k], v)))
      e.bounds.max
        .toArray()
        .forEach((v, k) => (bounds[6 * c + 3 + k] = Math.max(bounds[6 * c + 3 + k], v)))
    }),
  )
  return { x0, z0, columns, rows, start, items, bounds }
}

type Attribute = BufferAttribute | InterleavedBufferAttribute

/** The numbers behind an attribute, unless it has to decode them. */
const raw = (a: Attribute) =>
  a.getX === BufferAttribute.prototype.getX && !a.normalized ? a.array : undefined

/** Every triangle in drawing order. Ignores drawRange. Reading past the end
 * gives undefined, then NaN, and such a triangle never touches anything. */
function reader(geometry: BufferGeometry) {
  const position: Attribute = geometry.getAttribute('position')
  const indices = geometry.getIndex()
  const xyz = raw(position),
    ids = indices && raw(indices)
  const stride = position.itemSize
  return {
    count: indices?.count ?? position.count,
    vertices: Math.ceil(xyz ? xyz.length / stride : position.count),
    vertex: (i: number) => (ids ? ids[i] : indices ? indices.getX(i) : i),
    x: (v: number) => (xyz ? xyz[v * stride] : position.getX(v)),
    y: (v: number) => (xyz ? xyz[v * stride + 1] : position.getY(v)),
    z: (v: number) => (xyz ? xyz[v * stride + 2] : position.getZ(v)),
    // Everything the hulls depend on, if it can be compared byte by byte.
    source: xyz && (ids || !indices) ? { xyz, ids, stride } : undefined,
  }
}
type Reader = ReturnType<typeof reader>

const run = 32

/** Local bounds of the whole geometry, then of every 32 triangles. Bounds
 * stored in the geometry may be out of date. */
function hulls({ count, vertex, x, y, z }: Reader) {
  const corners = 3 * Math.ceil(count / 3)
  const bounds = new Float64Array(6 * (1 + Math.ceil(corners / 3 / run)))
  const whole = new Box3(),
    box = new Box3()
  for (let from = 0, k = 6; from < corners; from += 3 * run, k += 6) {
    const { min, max } = box.makeEmpty()
    for (let i = from; i < Math.min(corners, from + 3 * run); i++) {
      const v = vertex(i)
      const px = x(v),
        py = y(v),
        pz = z(v)
      // NaN fails every comparison, so it cannot hide its neighbours.
      if (px < min.x) min.x = px
      if (px > max.x) max.x = px
      if (py < min.y) min.y = py
      if (py > max.y) max.y = py
      if (pz < min.z) min.z = pz
      if (pz > max.z) max.z = pz
    }
    min.toArray(bounds, k)
    max.toArray(bounds, k + 3)
    whole.union(box)
  }
  whole.min.toArray(bounds, 0)
  whole.max.toArray(bounds, 3)
  return bounds
}

const bytes = ({ buffer, byteOffset, byteLength }: ArrayBufferView) =>
  Buffer.from(buffer as ArrayBuffer, byteOffset, byteLength)
const known = new WeakMap<
  BufferGeometry,
  { kind: string; xyz: Buffer; ids: Buffer | null; bounds: Float64Array }
>()

/** Up to nine corridors look at the same geometry in turn. Share its hulls,
 * but compare every byte first. Arrays may change without a new version. */
function sharedHulls(geometry: BufferGeometry, mesh: Reader) {
  if (!mesh.source) return hulls(mesh)
  const { xyz, ids, stride } = mesh.source
  const kind = [mesh.count, stride, xyz.constructor.name, ids?.constructor.name].join()
  const a = bytes(xyz as Float32Array),
    b = ids && bytes(ids as Uint32Array)
  const last = known.get(geometry)
  if (last?.kind === kind && last.xyz.equals(a) && (!b || last.ids!.equals(b))) return last.bounds
  const bounds = hulls(mesh)
  known.set(geometry, { kind, xyz: Buffer.from(a), ids: b ? Buffer.from(b) : null, bounds })
  return bounds
}

// World positions of the current instance. A vertex is valid if its stamp is
// the current pass. test() takes the buffers and puts them back, so a visitor
// may start another check without overwriting them.
let spare = { world: new Float64Array(0), stamps: new Uint32Array(0), pass: 0 }

// Tight broad phase, then intersect each triangle against the entire four-metre
// segment in the local, grade-following frame. Thin pillars between nodes count.
// The early exits only drop what is certain to miss every edge's bounds. The
// order of the remaining triangles, cells and edges is part of the contract.
export function passages(
  path: Pick<Path, 'points' | 'distances'>,
  clearance: Corridor,
  visit?: (at: number, prism: Box3, triangle: Triangle) => void,
) {
  const list: Edge[] = []
  const { left, right, floor, height } = clearance
  const side = Math.max(left, right)
  const endCap = 0.32
  const padding = new Vector3(side + endCap, 0, side + endCap)
  for (let i = 0; i < path.distances.length - 1; i++) {
    const a = path.points[i],
      b = path.points[(i + 1) % path.points.length]
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    if (!len) continue
    const bounds = new Box3()
      .setFromPoints([new Vector3().copy(a), new Vector3().copy(b)])
      .expandByVector(padding)
    // Both ends continue along the grade. On the descent into Haxtergrund
    // even a 32 cm extension can drop more than four centimetres.
    const rise = (b.y - a.y) / len
    const extension = Math.max(0.04, endCap * Math.abs(rise))
    bounds.min.y += floor - extension
    bounds.max.y += height + extension
    // Undefined coordinates never touch anything.
    if ([...bounds.min, ...bounds.max].some(Number.isNaN)) continue
    list.push({
      a,
      dx: (b.x - a.x) / len,
      dz: (b.z - a.z) / len,
      rise,
      length: len,
      at: path.distances[i],
      bounds,
    })
  }
  const { x0, z0, columns, rows, start, items, bounds } = grid(list)
  const tri = new Triangle()
  const prism = new Box3(new Vector3(-left, floor, -endCap), new Vector3(right, height, 0))
  function local(target: Vector3, x: number, y: number, z: number, e: Edge) {
    x -= e.a.x
    z -= e.a.z
    const length = x * e.dx + z * e.dz
    target.set(z * e.dx - x * e.dz, y - e.a.y - length * e.rise, length)
  }

  /** Whether a box could touch any edge. */
  function near(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    const x1 = Math.min(cell(bx) - x0, columns - 1),
      z1 = Math.min(cell(bz) - z0, rows - 1)
    for (let x = Math.max(cell(ax) - x0, 0); x <= x1; x++)
      for (let z = Math.max(cell(az) - z0, 0); z <= z1; z++) {
        const c = 6 * (x * rows + z)
        if (
          bx >= bounds[c] &&
          by >= bounds[c + 1] &&
          bz >= bounds[c + 2] &&
          ax <= bounds[c + 3] &&
          ay <= bounds[c + 4] &&
          az <= bounds[c + 5]
        )
          return true
      }
    return false
  }

  function test(root: Object3D, include: (mesh: Mesh) => boolean = () => true) {
    const conflicts = new Map<string, Set<number>>()
    root.updateWorldMatrix(true, true)
    const mat = new Matrix4()
    let { world, stamps, pass } = spare
    spare = { world: new Float64Array(0), stamps: new Uint32Array(0), pass: 0 }
    root.traverse((node) => {
      if (!(node instanceof Mesh) || !include(node)) return
      const { geometry } = node
      const name = node.name || node.parent?.name || root.name
      const overlap = conflicts.get(name) ?? new Set<number>()
      const instances = node instanceof InstancedMesh ? node.count : 1
      if (!(instances > 0)) return
      const mesh = reader(geometry)
      const { count, vertices, vertex } = mesh
      if (stamps.length < vertices) {
        world = new Float64Array(3 * vertices)
        stamps = new Uint32Array(vertices)
        pass = 0
      }
      const hull = sharedHulls(geometry, mesh)
      const e = mat.elements
      const from = [0, 0, 0],
        to = [0, 0, 0]
      // Whether all triangles in hull k are certain to miss every edge.
      function outside(k: number) {
        // A projective matrix does not map a box into the box of its corners.
        if (e[3] !== 0 || e[7] !== 0 || e[11] !== 0 || e[15] !== 1) return false
        for (let i = 0; i < 3; i++) {
          const t = e[12 + i]
          let min = t,
            max = t,
            sum = Math.abs(t)
          for (let j = 0; j < 3; j++) {
            const a = e[4 * j + i] * hull[k + j],
              b = e[4 * j + i] * hull[k + j + 3]
            min += Math.min(a, b)
            max += Math.max(a, b)
            sum += Math.max(Math.abs(a), Math.abs(b))
          }
          if (!Number.isFinite(sum)) return false
          // Thousands of times the rounding error of either calculation.
          from[i] = min - 1e-12 * sum
          to[i] = max + 1e-12 * sum
        }
        return !near(from[0], from[1], from[2], to[0], to[1], to[2])
      }
      function place(v: number) {
        const x = mesh.x(v),
          y = mesh.y(v),
          z = mesh.z(v)
        // Same order of operations as Vector3.applyMatrix4.
        const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15])
        world[3 * v] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w
        world[3 * v + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w
        world[3 * v + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w
        stamps[v] = pass
      }

      for (let j = 0; j < instances; j++) {
        if (node instanceof InstancedMesh) {
          node.getMatrixAt(j, mat)
          mat.premultiply(node.matrixWorld)
        } else mat.copy(node.matrixWorld)
        if (outside(0)) continue
        pass++
        for (let i = 0; i < count; i += 3) {
          if (i % (3 * run) === 0 && hull.length > 12 && outside(6 + (2 * i) / run)) {
            i += 3 * run - 3
            continue
          }
          const a = vertex(i),
            b = vertex(i + 1),
            c = vertex(i + 2)
          // Also skips undefined corners.
          if (!(a < vertices && b < vertices && c < vertices)) continue
          if (stamps[a] !== pass) place(a)
          if (stamps[b] !== pass) place(b)
          if (stamps[c] !== pass) place(c)
          const ax = world[3 * a],
            ay = world[3 * a + 1],
            az = world[3 * a + 2]
          const bx = world[3 * b],
            by = world[3 * b + 1],
            bz = world[3 * b + 2]
          const qx = world[3 * c],
            qy = world[3 * c + 1],
            qz = world[3 * c + 2]
          const minX = Math.min(ax, bx, qx),
            maxX = Math.max(ax, bx, qx)
          const minZ = Math.min(az, bz, qz),
            maxZ = Math.max(az, bz, qz)
          const toX = Math.min(cell(maxX) - x0, columns - 1),
            toZ = Math.min(cell(maxZ) - z0, rows - 1)
          const fromX = Math.max(cell(minX) - x0, 0),
            fromZ = Math.max(cell(minZ) - z0, 0)
          if (!(fromX <= toX && fromZ <= toZ)) continue
          const minY = Math.min(ay, by, qy),
            maxY = Math.max(ay, by, qy)
          for (let x = fromX; x <= toX; x++)
            for (let z = fromZ; z <= toZ; z++) {
              const bin = x * rows + z,
                k = 6 * bin
              if (!(
                maxX >= bounds[k] &&
                maxY >= bounds[k + 1] &&
                maxZ >= bounds[k + 2] &&
                minX <= bounds[k + 3] &&
                minY <= bounds[k + 4] &&
                minZ <= bounds[k + 5]
              ))
                continue
              for (let n = start[bin]; n < start[bin + 1]; n++) {
                const edge = list[items[n]]
                const { min, max } = edge.bounds
                if (!(
                  maxX >= min.x &&
                  minX <= max.x &&
                  maxY >= min.y &&
                  minY <= max.y &&
                  maxZ >= min.z &&
                  minZ <= max.z
                ))
                  continue
                if (!visit && overlap.has(edge.at)) continue
                local(tri.a, ax, ay, az, edge)
                local(tri.b, bx, by, bz, edge)
                local(tri.c, qx, qy, qz, edge)
                prism.max.z = edge.length + endCap
                if (prism.intersectsTriangle(tri)) {
                  if (visit) visit(edge.at, prism, tri)
                  else overlap.add(edge.at)
                }
              }
            }
        }
      }
      if (overlap.size) conflicts.set(name, overlap)
    })
    spare = { world, stamps, pass }
    return Array.from(conflicts, ([name, hits]) => ({
      name,
      metres: [...hits].sort((a, b) => a - b).map(Math.round),
    }))
  }
  return test
}
