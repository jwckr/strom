import {
  BufferGeometry,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  ShapeUtils,
  Vector2,
  type Material,
} from 'three'
import { Builder, fabric, type P } from '../../kaiserswerth/fabric'
import type { Circuit } from '../../world/course'
import { seeded } from '../../world/path'
import type { Stage } from '../../world/renderer'
import type { Field } from '../field'
import { grain } from '../terrain'
import {
  ballast,
  decks,
  islands,
  lines,
  masts,
  paved,
  rails,
  surfaces,
  type Mesh as Baked,
  water,
} from './survey'

/** Metres from the middle of a site. Beyond `near`, posts, rails and wires are left out. */
export const ranges = { ring: { near: 230, far: 900 }, alme: { near: 170, far: 520 }, water: 700 }

/** Middle of the stretch that the riding line passes. */
const centres = { ring: [-2215, 1440], alme: [-2997, 3080] }
/** Where the loop crosses the Alme on its own bridges. Elsewhere the line of terrain.ts is enough. */
const banks = [centres.alme, [-2605, 5925]]

const SOLID = 0,
  DASH = 1,
  KERB = 2,
  STOP = 3,
  RAIL = 4,
  BIKE = 5,
  FENCE = 6
const width = [0.12, 0.12, 0.2, 0.5, 0, 1.5]
const white = [0.86, 0.85, 0.8],
  granite = [0.72, 0.7, 0.64],
  red = [0.4, 0.1, 0.08]
/** Three metres of paint, six metres of gap: the lane line of German towns. */
const DASHED = [3, 9]
/** Paint above the asphalt. */
const COAT = 0.012
/** Kerbs end here beside the riding line, and nothing upright comes closer. */
const RIDE = 2.95
const UPRIGHT = 3.25
const KERB_RISE = 0.1

const concrete = 0xb3afa4,
  steel = 0x8b9190,
  galvanized = 0xa3a8a6,
  copper = 0x4c4a45,
  rust = 0x6d5242,
  worn = 0x9a9892

class Coat {
  private position: number[] = []
  private color: number[] = []
  private uv: number[] = []
  private index: number[] = []

  polygon(points: P[], tone: number[], repeat = 3) {
    const start = this.position.length / 3
    for (const [x, y, z] of points) {
      this.position.push(x, y, z)
      this.color.push(...tone)
      this.uv.push(x / repeat, z / repeat)
    }
    const outline = points.map(([x, , z]) => new Vector2(x, z))
    const clockwise = ShapeUtils.isClockWise(outline)
    for (const [a, b, c] of ShapeUtils.triangulateShape(outline, []))
      this.index.push(start + a, start + (clockwise ? b : c), start + (clockwise ? c : b))
  }

  quad(points: P[], tone: number[], uv: number[]) {
    const n = this.position.length / 3
    for (const p of points) {
      this.position.push(...p)
      this.color.push(...tone)
    }
    this.uv.push(...uv)
    this.index.push(n, n + 1, n + 2, n + 2, n + 3, n)
  }

  mesh({ points, triangles }: Baked, tone: number[], repeat: number) {
    const start = this.position.length / 3
    for (let i = 0; i < points.length; i += 3) {
      this.position.push(points[i], points[i + 1], points[i + 2])
      this.color.push(...tone)
      this.uv.push(points[i] / repeat, points[i + 2] / repeat)
    }
    for (const i of triangles) this.index.push(start + i)
  }

  build(root: Group, material: Material, name: string) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.position, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.color, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    geometry.setIndex(this.index)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    mesh.receiveShadow = true
    root.add(mesh)
    return mesh
  }
}

/** Points every `step` metres along a line, with the direction of travel. */
function* walk(points: readonly (readonly [number, number])[], step: number) {
  let along = 0
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1],
      [bx, bz] = points[i]
    const length = Math.hypot(bx - ax, bz - az)
    const n = Math.max(1, Math.ceil(length / step))
    const dx = (bx - ax) / length,
      dz = (bz - az) / length
    for (let k = i === 1 ? 0 : 1; k <= n; k++)
      yield {
        x: ax + ((bx - ax) * k) / n,
        z: az + ((bz - az) * k) / n,
        dx,
        dz,
        s: along + (length * k) / n,
      }
    along += length
  }
}

/** Two metres of track: sleepers in the left half, plain ballast in the right half. */
function sleepers() {
  const w = 128,
    h = 128
  const random = seeded(2101)
  const pixels = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const across = Math.abs(x / (w / 2) - 0.5) * 3
      const wood = x < w / 2 && across < 1.3 && (y % (h / 3)) / (h / 3) < 0.42
      const stones = 0.62 + 0.38 * random()
      const base = wood ? [150, 141, 128] : [128, 112, 98]
      const light = wood ? 0.86 + 0.14 * random() : stones
      const i = (y * w + x) * 4
      for (let c = 0; c < 3; c++) pixels[i + c] = base[c] * light
      pixels[i + 3] = 255
    }
  const map = new DataTexture(pixels, w, h)
  map.wrapS = map.wrapT = RepeatWrapping
  map.magFilter = LinearFilter
  map.minFilter = LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 8
  map.colorSpace = 'srgb'
  map.needsUpdate = true
  return map
}

/** The road bridges of the loop with their junction, carriageways and railway. */
export function createCrossings(
  course: Circuit,
  { ground }: Field,
  asphalt: MeshStandardMaterial,
): Stage {
  const root = new Group()
  root.name = 'Paderborn · Straßen- und Bahnbrücken'
  const layer = (over: number) => ({
    vertexColors: true,
    roughness: 0.9,
    side: DoubleSide,
    polygonOffset: over > 0,
    polygonOffsetFactor: -over,
    polygonOffsetUnits: -2 * over,
  })
  const coat = new MeshStandardMaterial(layer(2))
  const stone = new MeshStandardMaterial({ ...layer(0), map: grain(311, 0.45) })
  const track = new MeshStandardMaterial({ ...layer(1), map: sleepers() })
  const { material: work, map: courses } = fabric()
  work.name = 'Paderborn · Brücken, Gleise und Masten'
  for (const m of [coat, stone, track]) m.userData.roadLight = true
  const clear = (x: number, z: number) => course.project({ x, z }).separation

  // The real width of the Alme beside and below the bridges, over the narrow line of terrain.ts
  const flood = new MeshStandardMaterial({ color: 0x537a78, roughness: 0.27, side: DoubleSide })
  const river = new Coat()
  river.mesh(water, [1, 1, 1], 6)
  const stream = river.build(root, flood, 'Alme')

  const sites = (['ring', 'alme'] as const).map((id) => {
    const group = new Group()
    group.name = id === 'ring' ? 'Heinz-Nixdorf-Ring' : 'Barkhauser Straße über die Alme'
    root.add(group)
    const level = paved[id]
    /** Beside the asphalt, a post stands as high as the nearest edge of the carriageway. */
    const edge = (x: number, z: number) => {
      for (const r of [0, 0.7, 1.6, 2.6])
        for (let i = 0; i < (r ? 8 : 1); i++) {
          const y = level(x + r * Math.cos((i * Math.PI) / 4), z + r * Math.sin((i * Math.PI) / 4))
          if (y !== undefined) return y
        }
      return ground(x, z)
    }
    const here = (x: number) => x > -2700 === (id === 'ring')
    const road = new Coat()
    road.mesh(surfaces[id], [1, 1, 1], 4)
    road.build(group, asphalt, 'Fahrbahn')

    const paint = new Coat()
    // Slender parts throw no shadow. That saves their second pass.
    const upright = new Builder(),
      slender = new Builder()
    for (const { kind, points } of lines) {
      if (!here(points[0][0])) continue
      if (kind === RAIL || kind === FENCE) {
        barrier(upright, slender, kind === FENCE, points, edge, clear)
        continue
      }
      const half = width[kind] / 2
      const tone = kind === BIKE ? red : kind === KERB ? granite : white
      const steps = kind === DASH ? 1 : 2.5
      let last: ReturnType<typeof sides> | undefined
      let from = 0
      function sides(p: { x: number; z: number; dx: number; dz: number }) {
        const side = (r: number): P | undefined => {
          const x = p.x - p.dz * r,
            z = p.z + p.dx * r
          const y = level(x, z)
          return y === undefined ? undefined : [x, y + COAT, z]
        }
        const a = side(-half),
          b = side(half)
        return a && b && (kind !== KERB || clear(p.x, p.z) > RIDE) ? { a, b } : undefined
      }
      for (const p of walk(points, steps)) {
        const next = sides(p)
        const drawn = kind !== DASH || ((from + p.s) / 2) % DASHED[1] < DASHED[0]
        if (last && next && drawn)
          paint.quad([last.a, last.b, next.b, next.a], tone, [0, 0, 1, 0, 1, 1, 0, 1])
        last = next
        from = p.s
      }
    }
    paint.build(group, coat, 'Markierungen')

    const solid = new Coat()
    for (const { depth, ring } of decks)
      if (here(ring[0][0])) bridge(upright, solid, depth, ring, ground)
    if (id === 'ring') {
      const tones = [
        [0.19, 0.185, 0.075],
        [0.5, 0.485, 0.44],
        [0.32, 0.21, 0.185],
      ]
      for (const { paint: k, ring } of islands) {
        solid.polygon(
          ring.map(([x, y, z]) => [x, y + KERB_RISE, z]),
          tones[k],
        )
        ring.forEach(([ax, ay, az], i) => {
          const [bx, by, bz] = ring[(i + 1) % ring.length]
          solid.quad(
            [
              [ax, ay + KERB_RISE, az],
              [ax, ay - 0.05, az],
              [bx, by - 0.05, bz],
              [bx, by + KERB_RISE, bz],
            ],
            granite,
            [0, 0, 0, 0.1, 0.3, 0.1, 0.3, 0],
          )
        })
      }
      solid.mesh(ballast, [0.2, 0.16, 0.135], 2)
      railway(group, track, upright, slender)
    }
    solid.build(group, stone, id === 'ring' ? 'Inseln, Schotter und Beton' : 'Beton')

    const built = new Mesh(upright.build().geometry, work)
    built.name = 'Überbau, Geländer und Masten'
    built.castShadow = built.receiveShadow = true
    const fittings = new Mesh(slender.build().geometry, work)
    fittings.name = 'Pfosten, Schienen und Oberleitung'
    fittings.receiveShadow = true
    group.add(built, fittings)
    return { group, fittings, center: centres[id], range: ranges[id] }
  })

  function update(x: number, z: number) {
    stream.visible = banks.some(([a, b]) => Math.hypot(x - a, z - b) < ranges.water)
    for (const { group, fittings, center, range } of sites) {
      const d = Math.hypot(x - center[0], z - center[1])
      group.visible = d < range.far
      fittings.visible = d < range.near
    }
  }
  update(course.points[0].x, course.points[0].z)
  return {
    root,
    update,
    dispose() {
      root.removeFromParent()
      root.traverse((node) => {
        if (node instanceof Mesh) node.geometry.dispose()
      })
      // The road owns its asphalt material and both of its textures.
      for (const m of [coat, stone, track]) {
        m.map?.dispose()
        m.normalMap?.dispose()
        m.dispose()
      }
      flood.dispose()
      work.dispose()
      courses.dispose()
      root.clear()
    },
  }
}

type Height = (x: number, z: number) => number

/** Crash barrier or railing along the edge of a carriageway. */
function barrier(
  m: Builder,
  slender: Builder,
  fence: boolean,
  points: [number, number][],
  level: Height,
  clear: (x: number, z: number) => number,
) {
  let last: P | undefined
  for (const { x, z } of walk(points, 4)) {
    if (clear(x, z) < UPRIGHT) {
      last = undefined
      continue
    }
    const p: P = [x, level(x, z), z]
    const lift = ([a, b, c]: P, h: number): P => [a, b + h, c]
    slender.beam(lift(p, -0.4), lift(p, fence ? 1.05 : 0.62), 0.07, steel)
    if (last) {
      if (fence) {
        m.beam(lift(last, 1.08), lift(p, 1.08), 0.07, steel)
        for (const h of [0.2, 0.62]) slender.beam(lift(last, h), lift(p, h), 0.035, steel)
      } else m.beam(lift(last, 0.6), lift(p, 0.6), 0.07, galvanized, 0.3)
    }
    last = p
  }
}

/** Slab with its edge beams and both abutments. The first half of the outline runs along one
 * side, the second half back along the other. */
function bridge(m: Builder, top: Coat, depth: number, ring: P[], ground: Height) {
  const n = ring.length
  top.polygon(
    ring.map(([x, y, z]) => [x, y - 0.08, z]),
    [0.66, 0.64, 0.58],
  )
  const under = ring.map(([x, y, z]): P => [x, y - depth, z])
  const outline = under.map(([x, , z]) => new Vector2(x, z))
  for (const [a, b, c] of ShapeUtils.triangulateShape(outline, []))
    m.face(0x8f8c84, under[a], under[b], under[c])
  for (let i = 0; i < n; i++) {
    const a = ring[i],
      b = ring[(i + 1) % n]
    if (i !== n / 2 - 1 && i !== n - 1) {
      m.face(concrete, [a[0], a[1] - 0.08, a[2]], under[i], under[(i + 1) % n], [
        b[0],
        b[1] - 0.08,
        b[2],
      ])
      continue
    }
    const foot = ([x, , z]: P): P => [x, ground(x, z) - 1.5, z]
    const low = Math.min(foot(a)[1], foot(b)[1], ground((a[0] + b[0]) / 2, (a[2] + b[2]) / 2) - 1.5)
    m.face(
      0xa19d93,
      [a[0], a[1] - 0.1, a[2]],
      [a[0], low, a[2]],
      [b[0], low, b[2]],
      [b[0], b[1] - 0.1, b[2]],
    )
  }
}

function railway(group: Group, material: Material, m: Builder, slender: Builder) {
  const beds = new Coat()
  const overhead = 5.5,
    rope = 6.9
  rails.forEach(({ points, wire }, k) => {
    let along = 0
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      const length = Math.hypot(b[0] - a[0], b[2] - a[2])
      const nx = (-(b[2] - a[2]) / length) * 1,
        nz = (b[0] - a[0]) / length
      const at = (p: P, r: number, h: number): P => [p[0] + nx * r, p[1] + h, p[2] + nz * r]
      const h = 0.05 + (k % 5) * 0.004
      const [u, v] = [along / 2, (along + length) / 2]
      beds.quad(
        [at(a, -1.5, h), at(a, 1.5, h), at(b, 1.5, h), at(b, -1.5, h)],
        [1, 1, 1],
        [0, u, 0.5, u, 0.5, v, 0, v],
      )
      for (const r of [-0.75, 0.75]) {
        const [o, i] = [r - 0.04, r + 0.04]
        slender.face(worn, at(a, o, 0.2), at(a, i, 0.2), at(b, i, 0.2), at(b, o, 0.2))
        for (const e of [o, i])
          slender.face(rust, at(a, e, 0.02), at(a, e, 0.2), at(b, e, 0.2), at(b, e, 0.02))
      }
      if (wire) {
        // The carrying rope dips below the slabs of the two bridges.
        const high = (p: P) => {
          const y = paved.ring(p[0], p[2])
          return y === undefined ? rope : Math.min(rope, y - 1.65 - p[1])
        }
        for (const [s, t] of [
          [overhead, overhead],
          [high(a), high(b)],
        ])
          slender.face(copper, at(a, 0, s), at(a, 0, s + 0.035), at(b, 0, t + 0.035), at(b, 0, t))
      }
      along += length
    }
  })
  beds.build(group, material, 'Gleise')

  const nearest = (x: number, z: number, reach: number) => {
    const found: P[] = []
    for (const { points, wire } of rails) {
      if (!wire) continue
      let best = reach,
        foot: P | undefined
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
          b = points[i]
        const dx = b[0] - a[0],
          dz = b[2] - a[2]
        const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz)))
        const p: P = [a[0] + dx * t, a[1] + (b[1] - a[1]) * t, a[2] + dz * t]
        const d = Math.hypot(x - p[0], z - p[2])
        if (d < best) {
          best = d
          foot = p
        }
      }
      if (foot) found.push(foot)
    }
    return found
  }
  masts.forEach(({ x, y, z, height }, i) => {
    m.box(x, y - 0.4, z, 0.7, 0.7, 0.7, concrete)
    m.beam([x, y, z], [x, y + height, z], 0.26, steel)
    // The four tall pairs carry ropes across all tracks.
    const partner = height > 10 ? masts[i % 2 ? i - 1 : i + 1] : undefined
    if (partner) {
      if (i % 2) return
      for (const h of [5.9, 7.1])
        slender.beam([x, y + h, z], [partner.x, partner.y + h, partner.z], 0.05, copper)
      const sag: P = [(x + partner.x) / 2, (y + partner.y) / 2 + 7.6, (z + partner.z) / 2]
      slender.beam([x, y + height - 0.3, z], sag, 0.05, copper)
      slender.beam(sag, [partner.x, partner.y + partner.height - 0.3, partner.z], 0.05, copper)
      return
    }
    for (const [a, b, c] of nearest(x, z, 5.2)) {
      slender.beam([x, y + 6.9, z], [a, b + rope, c], 0.06, steel)
      slender.beam([x, y + 5.7, z], [a, b + rope, c], 0.06, steel)
      slender.beam([x, y + 5.9, z], [a, b + overhead + 0.15, c], 0.045, steel)
    }
  })
}

/** Vegetation keeps off the carriageways and the ballast. */
export const exclusions: { x: number; z: number; radius: number }[] = []
for (const [mesh, radius] of [
  [surfaces.ring, 2.6],
  [surfaces.alme, 2.6],
  [ballast, 3],
  [water, 1],
] as const) {
  // One disc per patch of 3.5 m that holds a corner or the middle of a triangle.
  const seen = new Set<string>()
  const { points, triangles } = mesh
  const add = (x: number, z: number) => {
    const id = Math.round(x / 3.5) + ',' + Math.round(z / 3.5)
    if (seen.has(id)) return
    seen.add(id)
    exclusions.push({ x, z, radius })
  }
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => triangles[t + k] * 3)
    add((points[a] + points[b] + points[c]) / 3, (points[a + 2] + points[b + 2] + points[c + 2]) / 3)
    for (const k of [a, b, c]) add(points[k], points[k + 2])
  }
}

/** Does this module draw the carriageway here? Then the plain side street is left out. */
export const covers = (x: number, z: number) =>
  paved.ring(x, z) !== undefined || paved.alme(x, z) !== undefined
