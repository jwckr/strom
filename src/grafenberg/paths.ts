import * as T from 'three'
import { circuits } from '../world/course'
import { clamp, mix, offset, type XYZ, type Section } from '../world/path'
import type { Field } from './field'
import { lawns } from './pathsLawns'
import { profile } from './road'

const streetRange = 545
// Fifteen bins along a 720 m street block, still one draw per material.
const binSize = 48
const asphaltLift = 0.042
const minimumGap = 0.006

// Match to half a millimetre, about one Float32 step here.
const key = (p: XYZ) => Math.round(p.x * 2048) * 2 ** 26 + Math.round(p.z * 2048)

// Keep the normal lifts over gardens, paving and parking. Close to the
// riding line the lowest verge is only 25 mm above the bed. Set the
// approaches down on the same 2 m nodes as the terrain so lane markings
// inherit the same slope as the street underneath.
const drop = 0.034
const gridKey = (x: number, z: number) => x + z * 16384
function approaches(field: Field) {
  const lowering = new Map<number, number>()
  const bridge = circuits.grafenberg.geography.spans[0]
  for (const p of circuits.grafenberg.sections(1, 3.8)) {
    const section = profile(p.distance)
    const nearDeck = Math.abs(p.distance - bridge.to) < 8
    for (let z = Math.ceil((p.z - 7) / 2) * 2; z <= p.z + 7; z += 2)
      for (let x = Math.ceil((p.x - 7) / 2) * 2; x <= p.x + 7; x += 2) {
        const dx = x - p.x,
          dz = z - p.z
        const d2 = dx * dx + dz * dz
        if (d2 > 49) continue
        const col = dz * p.dx - dx * p.dz < 0 ? 1 : 2
        const walk = section[col + 2]
        const width = section[col] / 10
        // At a low, closed verge include the half-diagonal of a 2 m cell. Otherwise
        // interpolation lifts the path through the outside of the last panel.
        const r =
          walk < 0
            ? Math.max(4.65, width + 0.5)
            : walk
              ? width
              : Math.max(3.75 + Math.SQRT2, width + 0.5)
        // The eastern lawn at the Zoopark bridge follows the same grid
        // with 24 mm of lift. Lower the path only across the flared deck.
        const reach = nearDeck && col === 1 ? 3.8 : r
        const amount = (walk < 0 ? 0.022 : drop) * clamp(1 + reach - Math.sqrt(d2), 0, 1)
        if (amount <= 0) continue
        const k = gridKey(x, z)
        if (amount > (lowering.get(k) ?? 0)) lowering.set(k, amount)
      }
  }
  // The mapped finishes share the terrain planes. Limit the drop at
  // all three nodes of every touched triangle, so the entire intersection
  // clears the highest finish without a second, overlapping road mesh.
  const limits = new Map<number, number>()
  const layers = lawns()
  const {
    grid: { x, z, step },
    width,
    depth,
  } = field
  const project = terrainProjector({ ...field, ground: () => 0 })
  layers(x, x + width * step, z, z + depth * step, (outline, lift) => {
    const limit = asphaltLift - minimumGap - lift
    project(outline, {
      add(_, nodes) {
        for (const p of nodes) {
          const k = gridKey(p.x, p.z)
          if ((limits.get(k) ?? lowering.get(k) ?? 0) > limit) limits.set(k, limit)
        }
      },
    })
  })
  // Compress the paint and path offsets from 9/12 to 3/4 mm at
  // the lowest verge. Interpolate on the same nodes as the asphalt.
  return (key: number, lift: number) => {
    const amount = lowering.get(key) ?? 0
    return (limits.get(key) ?? amount) + (lift - asphaltLift) * (2 / 3) * (amount / drop)
  }
}

/** One indexed mesh per material and street block. World-space grain and
 * shared vertices keep junctions continuous across clipped strips. */
export class PathSurface {
  private positions: number[] = []
  private uv: number[] = []
  private bins = new Map<number, { i: number; j: number; box: T.Box3; indices: number[] }>()
  private point = new T.Vector3()
  private vertices = new Map<number, number>()

  constructor(
    private repeat: number,
    readonly lift: number,
  ) {}

  private vertex(p: XYZ) {
    const k = key(p)
    const found = this.vertices.get(k)
    if (found !== undefined) return found
    const index = this.positions.length / 3
    this.vertices.set(k, index)
    this.positions.push(p.x, p.y + this.lift, p.z)
    this.uv.push(p.x / this.repeat, p.z / this.repeat)
    return index
  }

  add(face: XYZ[]) {
    const i = Math.floor(face[0].x / binSize),
      j = Math.floor(face[0].z / binSize)
    const k = gridKey(i, j)
    let bin = this.bins.get(k)
    if (!bin) {
      bin = { i, j, box: new T.Box3(), indices: [] }
      this.bins.set(k, bin)
    }
    const a = this.vertex(face[0])
    let b = this.vertex(face[1])
    for (let n = 2; n < face.length; n++) {
      const c = this.vertex(face[n])
      if (a !== b && b !== c && c !== a) bin.indices.push(a, b, c)
      b = c
    }
    for (const p of face) bin.box.expandByPoint(this.point.set(p.x, p.y, p.z))
  }

  build(root: T.Group, material: T.Material, name: string, tint?: (x: number, z: number) => number) {
    if (!this.bins.size) return
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    if (material.vertexColors && tint) {
      // Only a lightened surface needs factors above the normalised byte range.
      const color = new T.Float32BufferAttribute(this.positions.length, 3)
      for (let i = 0; i < color.count; i++) {
        const value = tint(this.positions[3 * i], this.positions[3 * i + 2])
        color.setXYZ(i, value, value, value)
      }
      geometry.setAttribute('color', color)
    } else if (material.vertexColors)
      geometry.setAttribute(
        'color',
        new T.Uint8BufferAttribute(new Uint8Array(this.positions.length).fill(255), 3, true),
      )
    geometry.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    // Order bins along the long axis. One contiguous draw per material
    // skips the distant ends even where a block follows an entire bend.
    geometry.computeBoundingBox()
    const size = geometry.boundingBox!.getSize(new T.Vector3())
    const bins = [...this.bins.values()].sort((a, b) =>
      size.x > size.z ? a.i - b.i || a.j - b.j : a.j - b.j || a.i - b.i,
    )
    const indices: number[] = []
    const ranges = bins.map(({ box, indices: chunk }) => {
      const start = indices.length
      for (const i of chunk) indices.push(i)
      return { start, end: indices.length, box }
    })
    if (!indices.length) return
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const mesh = new T.Mesh(geometry, material)
    mesh.name = name
    mesh.receiveShadow = true
    root.add(mesh)
    const { center, radius } = geometry.boundingSphere!
    return (x: number, z: number) => {
      let from = Infinity,
        to = 0
      if ((center.x - x) ** 2 + (center.z - z) ** 2 < (streetRange + radius) ** 2)
        for (const { start, end, box } of ranges) {
          const dx = Math.max(0, box.min.x - x, x - box.max.x)
          const dz = Math.max(0, box.min.z - z, z - box.max.z)
          if (dx * dx + dz * dz < streetRange ** 2) {
            from = Math.min(from, start)
            to = end
          }
        }
      mesh.visible = to > 0
      if (to) geometry.setDrawRange(from, to - from)
    }
  }
}

function side(a: XYZ, b: XYZ, p: XYZ) {
  return (b.z - a.z) * (p.x - a.x) - (b.x - a.x) * (p.z - a.z)
}

// Clip the terrain, interpolating elevation on its edges, including at the
// corners of the road. Sampling the bilinear field again would leave gaps.
function clip(face: XYZ[], outline: XYZ[]) {
  let a = outline[outline.length - 1]
  for (const b of outline) {
    const result: XYZ[] = []
    let p = face[face.length - 1],
      d = side(a, b, p)
    for (const q of face) {
      const e = side(a, b, q)
      if (d * e < 0) {
        const t = d / (d - e)
        result.push({ x: mix(p.x, q.x, t), y: mix(p.y, q.y, t), z: mix(p.z, q.z, t) })
      }
      if (e >= 0) result.push(q)
      p = q
      d = e
    }
    if (result.length < 3) return
    face = result
    a = b
  }
  return face
}

/** Mirror terrain.ts's near index only at touched cells, including the
 * transition fan where a neighbour supplies an extra edge vertex. */
export function terrainProjector(field: Field, lowering?: (key: number) => number) {
  const {
    grid: { x: west, z: north, step },
    subdivisions,
  } = field
  const samples = new Map<number, XYZ>()
  function vertex(x: number, z: number) {
    const key = gridKey(x, z)
    let p = samples.get(key)
    if (!p) {
      p = { x, z, y: field.ground(x, z) - (lowering?.(key) ?? 0) }
      samples.set(key, p)
    }
    return p
  }

  return (outline: XYZ[], surface: { add(face: XYZ[], nodes: XYZ[]): void }) => {
    const xs = outline.map((p) => p.x),
      zs = outline.map((p) => p.z)
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      z0 = Math.min(...zs),
      z1 = Math.max(...zs)

    function triangle(a: XYZ, b: XYZ, c: XYZ) {
      const nodes = [a, b, c]
      const cut = clip(nodes, outline)
      if (cut) surface.add(cut, nodes)
    }
    for (let j = Math.floor((z0 - north) / step); north + j * step < z1; j++)
      for (let i = Math.floor((x0 - west) / step); west + i * step < x1; i++) {
        const n = subdivisions(i, j),
          size = step / n
        const u = west + i * step,
          v = north + j * step
        const left = subdivisions(i - 1, j) > n,
          right = subdivisions(i + 1, j) > n
        const top = subdivisions(i, j - 1) > n,
          bottom = subdivisions(i, j + 1) > n
        for (let z = v; z < v + step && z < z1; z += size) {
          if (z + size <= z0) continue
          for (let x = u; x < u + step && x < x1; x += size) {
            if (x + size <= x0) continue
            const nw = vertex(x, z),
              sw = vertex(x, z + size),
              se = vertex(x + size, z + size),
              ne = vertex(x + size, z)
            const rim = [nw]
            if (left && x === u) rim.push(vertex(x, z + size / 2))
            rim.push(sw)
            if (bottom && z + size === v + step) rim.push(vertex(x + size / 2, z + size))
            rim.push(se)
            if (right && x + size === u + step) rim.push(vertex(x + size, z + size / 2))
            rim.push(ne)
            if (top && z === v) rim.push(vertex(x + size / 2, z))
            if (rim.length === 4) {
              triangle(nw, sw, se)
              triangle(nw, se, ne)
            } else {
              const centre = vertex(x + size / 2, z + size / 2)
              for (let k = 0; k < rim.length; k++) triangle(centre, rim[k], rim[(k + 1) % rim.length])
            }
          }
        }
      }
  }
}

export function pathProjector(field: Field) {
  const lower = approaches(field)
  const projectors = new Map<number, ReturnType<typeof terrainProjector>>()
  return (surface: PathSurface, from: Section, to: Section, left: number, right: number) => {
    const lift = surface.lift
    let project = projectors.get(lift)
    if (!project) {
      project = terrainProjector(field, (k) => lower(k, lift))
      projectors.set(lift, project)
    }
    const a = offset(from, left),
      b = offset(from, right),
      c = offset(to, right),
      d = offset(to, left)
    // The inside edge can fold back at a very tight turn.
    const convex = side(a, b, c) > 0 && side(b, c, d) > 0 && side(c, d, a) > 0 && side(d, a, b) > 0
    if (convex) project([a, b, c, d], surface)
    else {
      project(side(a, b, c) > 0 ? [a, b, c] : [a, c, b], surface)
      project(side(a, c, d) > 0 ? [a, c, d] : [a, d, c], surface)
    }
  }
}
