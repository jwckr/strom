import * as THREE from 'three'
import { blendWidth, rebuildStep, rhine } from './grid'
import { groundSampler } from './field'
import { wallReach } from './wall'
import type { Guard } from '../golzheim/terrace'

const tile = 128
const maxTriangles = 110_000
// Leave small or frequently changing tiles on the direct path.
const cacheVertices = 64
const cacheTravel = 4 * rebuildStep
// Both local courses fit in 32k vertices at the sampled viewpoints. Allow
// headroom for other camera positions and grow once for more complex fields.
const initialVertices = 40 * 1024

type Point = { x: number; z: number; y: number }

/**
 * Take a top-down walk of the same triangle tree as the renderer. If a
 * coarse triangle cuts through the riding surface, force that split even
 * at a distance. Below a crossing only the lower path constrains the fit.
 */
function* protectLane(
  radii: Uint16Array, h: Int16Array, grid: typeof rhine, route: Point[], wall: Point[], guards: Guard[],
) {
  const { X, Z, stride, W, H } = grid
  const diameter = Math.ceil(Math.hypot(W, H))
  const ground = groundSampler(h, grid)
  function probe(x: number, z: number, y: number, reach = diameter) {
    const onGround = y - ground(x + X, z + Z) < .20
    const ix = Math.floor(x / tile) * tile, iz = Math.floor(z / tile) * tile
    const u = (x - ix) / tile, v = (z - iz) / tile
    let a = ix + stride * iz, b = a + tile * (1 + stride)
    let c = a + (u > v ? tile : tile * stride)
    let wa = 1 - Math.max(u, v), wb = Math.min(u, v), wc = Math.abs(u - v)
    for (let level = tile; level > 1; level /= 2) {
      for (let split = 0; split < 2; split++) {
        const m = (a + b) / 2
        const gap = y - (wa * h[a] + wb * h[b] + wc * h[c]) * .01
        if (gap < .14 || (onGround && gap > .18)) {
          // The midpoint is within half the current square’s diagonal.
          // Finish its morph before the wall can become visible.
          const radius = Math.ceil(reach + level * Math.SQRT1_2 + blendWidth)
          radii[m] = Math.max(radii[m], Math.min(diameter, radius))
        }
        if (wa >= wb) {
          b = a
          a = c
          const next = 2 * wb
          wb = wa - wb
          wa = wc
          wc = next
        } else {
          a = b
          b = c
          const next = 2 * wa
          wa = wb - wa
          wb = wc
          wc = next
        }
        c = m
      }
    }
  }
  // Every triangle edge lies on an integer x, z, x+z or x-z line.
  // Between crossings both the wall foot and each LOD plane are linear.
  function* along(line: Point[], reach: (i: number) => number) {
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i]
      const dx = b.x - a.x, dz = b.z - a.z
      const range = reach(i)
      const at = (t: number) => probe(a.x - X + dx * t, a.z - Z + dz * t, a.y + (b.y - a.y) * t, range)
      const crossings = (u: number, v: number) => {
        for (let k = Math.floor(Math.min(u, v)) + 1; k < Math.max(u, v); k++) at((k - u) / (v - u))
      }
      at(0)
      crossings(a.x, b.x)
      crossings(a.z, b.z)
      crossings(a.x + a.z, b.x + b.z)
      crossings(a.x - a.z, b.x - b.z)
      at(1)
      yield
    }
  }
  const reach = wall.length && route.length > 1 ? wall.map(wallReach(route)) : null
  yield* along(wall, (i) => reach ? Math.max(reach[i - 1], reach[i]) : diameter)
  for (const guard of guards) yield* along(guard.line, () => guard.reach)
  for (let i = 0; i < route.length; i++) {
    const a = route[i], b = route[(i + 1) % route.length]
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz)
    const steps = Math.ceil(len)
    for (let j = 0; j < steps; j++) {
      const t = j / steps
      for (let offset = -3; offset <= 3; offset++) {
        probe(a.x - X + dx * t + offset * dz / len,
          a.z - Z + dz * t - offset * dx / len, a.y + (b.y - a.y) * t)
      }
    }
    yield
  }
}

// Integer centimetre errors repeat across millions of midpoints. Both
// bounds are integers, so rounding before clamping gives the same radius.
function fillRadii(table: Uint16Array, minimum: number, limit: number) {
  table.fill(limit)
  for (let error = 0; error < limit; error++) {
    table[error] = Math.min(limit, Math.max(minimum, Math.ceil(error * 1.65)))
  }
}

/**
 * Right-triangulated irregular network. Each edge midpoint owns a single
 * refinement radius, shared by both incident triangles, even across tiles.
 * Propagate child discs up the binary triangle hierarchy. Thus whenever a
 * child can split, both parents are already split. No skirts or T-junctions.
 *
 * Yields after every route segment and grid row, always between two calls of
 * the hot loops. The radii are only valid once the generator has finished.
 */
export function* refine(
  h: Int16Array, grid: typeof rhine, route: Point[], wall: Point[] = [],
  guards: Guard[] = [],
): Generator<void, Uint16Array, void> {
  const { W, H, stride, vertices } = grid
  const radii = new Uint16Array(vertices)
  yield* protectLane(radii, h, grid, route, wall, guards)
  // |2m - a - b| is at most twice the full Int16 range. Reuse a single
  // temporary table for all levels, with no clamp in the inner loops.
  const table = new Uint16Array(2 * 65535 + 1)

  // Keep the hot loops local to a row. Half the grid consists of leaf
  // edges with no children, so only protected lanes can override the table.
  function leafRow(z: number) {
    const start = z * stride
    const horizontal = z % 2 === 0
    const delta = horizontal ? 1 : stride
    for (let p = start + (horizontal ? 1 : 0); p <= start + W; p += 2) {
      const error = Math.abs(2 * h[p] - h[p - delta] - h[p + delta])
      radii[p] = Math.max(radii[p], table[error])
    }
  }

  function parentRow(z: number, step: number) {
    const pitch = 2 * step, row = step * stride
    const padding = Math.ceil(step * Math.SQRT1_2) + blendWidth
    const dz = row >> 1
    const start = z * stride
    const horizontal = z % pitch === 0
    const delta = horizontal ? step : row
    for (let x = horizontal ? step : 0; x <= W; x += pitch) {
      const p = start + x
      const error = Math.abs(2 * h[p] - h[p - delta] - h[p + delta])
      const left = p - (step >> 1), right = p + (step >> 1)
      // At the outer boundary only two diagonal children exist.
      const top = z === 0 ? 0 : Math.max(
        x > 0 ? radii[left - dz] : 0, x < W ? radii[right - dz] : 0)
      const bottom = z === H ? 0 : Math.max(
        x > 0 ? radii[left + dz] : 0, x < W ? radii[right + dz] : 0)
      radii[p] = Math.max(radii[p], table[error], padding + Math.max(top, bottom))
    }
  }

  // A diagonal's children are the four edges of its square. Using the
  // larger error of the two diagonals is conservative at alternating levels.
  function diagonalRow(z: number, step: number) {
    const pitch = 2 * step, row = step * stride
    const start = z * stride
    for (let p = start + step; p < start + W; p += pitch) {
      const error = Math.max(
        Math.abs(2 * h[p] - h[p - row - step] - h[p + row + step]),
        Math.abs(2 * h[p] - h[p - row + step] - h[p + row - step]))
      const children = Math.max(radii[p - step], radii[p + step], radii[p - row], radii[p + row])
      radii[p] = Math.max(radii[p], children + step + blendWidth, table[error])
    }
  }

  for (let step = 1; step <= tile / 2; step *= 2) {
    fillRadii(table, 19 * step, Math.min(52 * step, 650 + 3 * step))
    for (let z = 0; z <= H; z += step) {
      if (step === 1) leafRow(z)
      else parentRow(z, step)
      yield
    }
    fillRadii(table, 27 * step, Math.min(73 * step, 650 + 4 * step))
    for (let z = step; z < H; z += 2 * step) {
      diagonalRow(z, step)
      yield
    }
  }
  return radii
}

function splitRadii(h: Int16Array, grid: typeof rhine, route: Point[], wall: Point[], guards: Guard[]) {
  const work = refine(h, grid, route, wall, guards)
  let next = work.next()
  while (!next.done) next = work.next()
  return next.value
}

function allocate(capacity: number) {
  const positions = new THREE.BufferAttribute(new Float32Array(3 * capacity), 3)
  const normals = new THREE.BufferAttribute(new Int8Array(3 * capacity), 3, true)
  const morph = new THREE.BufferAttribute(new Int16Array(2 * capacity), 2)
  const coarseNormals = new THREE.BufferAttribute(new Int8Array(3 * capacity), 3, true)
  const IndexArray = capacity <= 65535 ? Uint16Array : Uint32Array
  const indices = new THREE.BufferAttribute(new IndexArray(3 * maxTriangles), 1)
  const buffers = [positions, normals, morph, coarseNormals, indices]
  for (const attr of buffers) attr.setUsage(THREE.DynamicDrawUsage)
  function bind(g: THREE.BufferGeometry) {
    g.setAttribute('position', positions)
    g.setAttribute('normal', normals)
    g.setAttribute('terrainMorph', morph)
    g.setAttribute('coarseNormal', coarseNormals)
    g.setIndex(indices)
  }
  return { positions, normals, morph, coarseNormals, indices, buffers, bind }
}

export function buildMesh(
  heights: Int16Array, material: THREE.Material, grid = rhine, route: Point[] = [], wall: Point[] = [],
  guards: Guard[] = [],
) {
  const radii = splitRadii(heights, grid, route, wall, guards)
  return meshFromRadii(heights, radii, material, grid)
}

/** Takes the finished result of refine() for the same heights and grid. */
export function meshFromRadii(heights: Int16Array, radii: Uint16Array, material: THREE.Material, grid = rhine) {
  const { X, Z, W, H, stride } = grid
  const root = new THREE.Group()
  root.name = 'Rhein · DGM1'
  let storage = allocate(initialVertices)

  // Shared buffers with separate draw ranges permit ordinary Three.js
  // view-frustum culling without needing access to the app's camera.
  const chunks: THREE.BufferGeometry[] = []
  const width = grid.chunkWidth, depth = grid.chunkDepth
  for (let z = 0; z < H; z += depth) {
    for (let x = 0; x < W; x += width) {
      const g = new THREE.BufferGeometry()
      storage.bind(g)
      g.boundingBox = new THREE.Box3(
        new THREE.Vector3(x + X, -3, z + Z),
        new THREE.Vector3(x + X + width, 20, z + Z + depth))
      g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere())
      const mesh = new THREE.Mesh(g, material)
      mesh.receiveShadow = true
      mesh.matrixAutoUpdate = false
      root.add(mesh)
      chunks.push(g)
    }
  }

  const lookup = new Int32Array((tile + 1) ** 2)
  let cx = Infinity, cz = Infinity, baseX = 0, baseZ = 0
  let firstVertex = 0, nextVertex = 0, nextIndex = 0

  function grow() {
    if (storage.positions.count !== initialVertices) throw new Error('Terrain triangle budget exceeded')
    // A split adds one triangle and at most one vertex beyond the four
    // corners of each tile. Preserve all vertices and indices built so far.
    const next = allocate(maxTriangles + 4 * W * H / (tile * tile))
    storage.buffers.forEach((attr, i) => next.buffers[i].array.set(attr.array))
    // r188 cannot resize an uploaded attribute. Retire all VAOs referencing
    // the same buffers before publishing their replacements.
    for (const g of chunks) g.dispose()
    for (const g of chunks) next.bind(g)
    storage = next
  }

  function vertex(x: number, z: number, radius = 0, a = 0, b = 0) {
    const slot = x - baseX + (z - baseZ) * (tile + 1)
    if (lookup[slot] >= firstVertex) return lookup[slot]
    const id = nextVertex++
    if (id === storage.positions.count) grow()
    const { positions, normals, morph, coarseNormals } = storage
    lookup[slot] = id
    const p = x + stride * z
    positions.setXYZ(id, x + X, heights[p] * .01, z + Z)
    const dx = heights[x ? p - 1 : p] - heights[x < W ? p + 1 : p]
    const dz = heights[z ? p - stride : p] - heights[z < H ? p + stride : p]
    const scale = 127 / Math.sqrt(dx * dx + dz * dz + 40000)
    const n = normals.array
    n[id * 3] = Math.round(dx * scale)
    n[id * 3 + 1] = Math.round(200 * scale)
    n[id * 3 + 2] = Math.round(dz * scale)
    // The disappearing midpoint lies exactly on its coarser edge. Its
    // residual uses half-centimetres so an odd sum is still representable.
    if (radius) {
      const parent = positions.array[3 * a + 1] + positions.array[3 * b + 1]
      morph.setXY(id, radius, Math.round(100 * parent) - 2 * heights[p])
      for (let k = 0; k < 3; k++) {
        coarseNormals.array[3 * id + k] = (n[3 * a + k] + n[3 * b + k]) >> 1
      }
    } else {
      morph.setXY(id, 0, 0)
    }
    return id
  }

  // Reuse a tile only while every split decision still holds. Distance
  // to the nearest tested split circle bounds travel in any direction.
  // Morphing within that disc continues in the shader as usual.
  let margin = Infinity
  function saveTile(start: number) {
    const { positions, normals, morph, coarseNormals, indices } = storage
    const a = firstVertex, b = nextVertex
    return {
      cx, cz, margin, firstVertex,
      positions: positions.array.slice(3 * a, 3 * b),
      normals: normals.array.slice(3 * a, 3 * b),
      morph: morph.array.slice(2 * a, 2 * b),
      coarse: coarseNormals.array.slice(3 * a, 3 * b),
      indices: indices.array.slice(start, nextIndex),
    }
  }
  const saved: (ReturnType<typeof saveTile> | undefined)[] = []
  function reuse(t: ReturnType<typeof saveTile>) {
    const count = t.positions.length / 3
    if (nextVertex + count > storage.positions.count) grow()
    const { positions, normals, morph, coarseNormals, indices } = storage
    positions.array.set(t.positions, 3 * nextVertex)
    normals.array.set(t.normals, 3 * nextVertex)
    morph.array.set(t.morph, 2 * nextVertex)
    coarseNormals.array.set(t.coarse, 3 * nextVertex)
    const offset = nextVertex - t.firstVertex
    for (let i = 0; i < t.indices.length; i++) indices.array[nextIndex++] = t.indices[i] + offset
    nextVertex += count
  }

  function triangle(ax: number, az: number, bx: number, bz: number, tx: number, tz: number,
    a: number, b: number, c: number) {
    // a-b is the hypotenuse. Odd sums mean a terminal one-metre cell.
    if (!((ax + bx) & 1)) {
      const mx = (ax + bx) >> 1, mz = (az + bz) >> 1
      const r = radii[mx + mz * stride]
      // Admit the next strip early. The shader interpolates it every
      // frame, while index buffers only change after rebuildStep metres.
      const d2 = (mx - cx) ** 2 + (mz - cz) ** 2
      if (margin >= cacheTravel) margin = Math.min(margin, Math.abs(Math.sqrt(d2) - (r + rebuildStep)))
      if (d2 < (r + rebuildStep) ** 2) {
        const m = vertex(mx, mz, r, a, b)
        triangle(tx, tz, ax, az, mx, mz, c, a, m)
        triangle(bx, bz, tx, tz, mx, mz, b, c, m)
        return
      }
    }
    const { indices } = storage
    indices.array[nextIndex++] = a
    indices.array[nextIndex++] = b
    indices.array[nextIndex++] = c
  }

  function update(x: number, z: number) {
    if ((x - X - cx) ** 2 + (z - Z - cz) ** 2 < rebuildStep ** 2) return
    cx = x - X
    cz = z - Z
    lookup.fill(-1)
    nextVertex = nextIndex = 0
    let chunk = 0, slot = 0
    for (let j = 0; j < H; j += depth) {
      for (let i = 0; i < W; i += width) {
        const start = nextIndex
        for (baseZ = j; baseZ < j + depth; baseZ += tile) {
          for (baseX = i; baseX < i + width; baseX += tile) {
            const old = saved[slot++]
            if (old && (old.cx - cx) ** 2 + (old.cz - cz) ** 2 < old.margin ** 2) {
              reuse(old)
              continue
            }
            margin = Infinity
            const firstIndex = nextIndex
            firstVertex = nextVertex
            const right = baseX + tile, bottom = baseZ + tile
            const a = vertex(baseX, baseZ), b = vertex(right, bottom)
            triangle(baseX, baseZ, right, bottom, right, baseZ, a, b, vertex(right, baseZ))
            triangle(right, bottom, baseX, baseZ, baseX, bottom, b, a, vertex(baseX, bottom))
            saved[slot - 1] = nextVertex - firstVertex >= cacheVertices && margin >= cacheTravel
              ? saveTile(firstIndex) : undefined
          }
        }
        chunks[chunk++].setDrawRange(start, nextIndex - start)
      }
    }
    const { buffers, indices } = storage
    if (nextIndex > indices.count) throw new Error('Terrain triangle budget exceeded')
    for (const attr of buffers) {
      attr.clearUpdateRanges()
      attr.addUpdateRange(0, attr === indices ? nextIndex : nextVertex * attr.itemSize)
      attr.needsUpdate = true
    }
  }

  function dispose() {
    saved.length = 0
    root.removeFromParent()
    root.clear()
    for (const g of chunks) g.dispose()
  }
  return { root, update, dispose }
}
