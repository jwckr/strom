import { BufferGeometry, Color, Float32BufferAttribute, Uint8BufferAttribute, Vector3 } from 'three'
import type { Style } from './traffic'

export type Point = [x: number, y: number, z: number]
export type Detail = 0 | 1 | 2
export enum Joint {
  frame,
  front,
  rear,
  crank,
  torso,
  head,
  leftHip,
  leftKnee,
  leftAnkle,
  leftPedal,
  rightHip,
  rightKnee,
  rightAnkle,
  rightPedal,
  forearm,
  fingers,
}
export const sides = [-1, 1] as const
export const tau = 2 * Math.PI
export const axle = 0.35,
  crankY = 0.285,
  crankZ = 0.078,
  arm = 0.17
export const legX = 0.112

type Kit = [
  jersey: number,
  trim: number,
  trousers: number,
  frame: number,
  skin: number,
  hair: number,
  helmet: number,
]
const wardrobe: Record<Style, Kit[]> = {
  market: [
    [0xe8a232, 0xbc3c35, 0x284465, 0x3e9994, 0xdb906a, 0x6d3221, 0],
    [0x79a99d, 0xf2c67b, 0x583743, 0x97444b, 0xb87759, 0x322321, 0],
    [0xb44b62, 0xfee4b6, 0x423e53, 0x25445d, 0xe2a179, 0x553729, 0],
  ],
  commuter: [
    [0x167875, 0xf9bd37, 0x887565, 0x344d66, 0x995738, 0x241d1c, 0x22344a],
    [0x2d5692, 0xa0e0df, 0x44424c, 0xddb156, 0xd1936c, 0x65432e, 0xe9e1d3],
    [0xb35a35, 0xe0dec9, 0x314356, 0x326c65, 0xac6c50, 0x322327, 0x39464d],
  ],
  // The trim is also the colour of the delivery box.
  courier: [
    [0x34404f, 0x86c5e8, 0x2c3140, 0xd8dcd6, 0x8f5236, 0x231c1b, 0xe9e6dc],
    [0x2b3a3b, 0x0d9a68, 0x3a3d47, 0xc9b78f, 0xd99c74, 0x5a3a27, 0x2a3138],
    [0x2d3d55, 0xf0701c, 0x33353f, 0x3d6f80, 0xb87858, 0x33241f, 0xe6e0d2],
    [0x4a3f4c, 0xd59c18, 0x29303d, 0x497062, 0xe0a67d, 0x6b4630, 0x333842],
  ],
  gravel: [
    [0x9567b2, 0xffbe94, 0x242636, 0xd67a47, 0xbf7857, 0x452a22, 0xedece3],
    [0x1e8a7a, 0xbbe8a4, 0x232e43, 0x8c633f, 0xe3aa81, 0x59322b, 0x233d43],
    [0xedd9a6, 0x537a92, 0x283550, 0x893e44, 0x8a4b33, 0x302320, 0xebae63],
  ],
  road: [
    [0x173b58, 0x8cdfb8, 0x242636, 0x41949c, 0xe1a27f, 0x6b4936, 0x9aead2],
    [0x69364e, 0xf6b989, 0x222334, 0xc3b796, 0xa16342, 0x211d1e, 0xece7df],
    [0x3266aa, 0xfacf59, 0x1f314c, 0x413b46, 0xd39872, 0x553524, 0x253550],
  ],
}

export function fit(style: Style) {
  const market = style === 'market',
    courier = style === 'courier',
    commuter = style === 'commuter' || courier,
    gravel = style === 'gravel'
  const sport = !market && !commuter
  const reach = market ? 0.54 : commuter ? 0.53 : gravel ? 0.52 : 0.502
  const lean = market ? 0.235 : courier ? 0.4 : commuter ? 0.5 : gravel ? 0.765 : 0.925
  const hipY = market ? 0.995 : commuter ? 1.034 : gravel ? 1.008 : 1.027
  const hipZ = market ? 0.252 : commuter ? 0.225 : 0.209
  const hip: Point = [0, hipY, hipZ]
  const grip: Point = market
    ? [0.278, 1.105, -0.3]
    : courier
      ? [0.286, 1.04, -0.39]
      : commuter
        ? [0.286, 1.015, -0.438]
        : gravel
          ? [0.228, 0.954, -0.54]
          : [0.204, 0.885, -0.565]
  const kits = wardrobe[style]
  const [main, accent, pants, paint, skin, hair, helmet] = kits[0]
  // The head stays above the stem even on the drops.
  const neck: Point = [0, hipY + 0.55 * Math.cos(lean), hipZ - 0.55 * Math.sin(lean) - 0.034]
  return {
    kits,
    market,
    commuter,
    courier,
    gravel,
    sport,
    reach,
    lean,
    hipY,
    hipZ,
    hip,
    grip,
    length: (hipY - 0.158) / 2,
    main,
    accent,
    pants,
    paint,
    skin,
    hair,
    helmet,
    neck,
  }
}
export type Fit = ReturnType<typeof fit>

export function tilt(origin: Point, pitch: number, x: number, y: number, z: number): Point {
  return [
    origin[0] + x,
    origin[1] + y * Math.cos(pitch) - z * Math.sin(pitch),
    origin[2] + y * Math.sin(pitch) + z * Math.cos(pitch),
  ]
}

// Sweep in the bind pose. Consecutive sections can have different skin
// weights, so the mesh bends across knees and sleeves without separate caps.
type Slice = [
  height: number,
  width: number,
  depth: number,
  shift?: number,
  colour?: number,
  blend?: number,
]
type Band = [along: number, radius: number, colour?: number, blend?: number]

export class Form {
  private positions: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  private joints: number[] = []
  private weights: number[] = []
  private brightness: number[] = []
  joint = Joint.frame
  other = Joint.frame

  constructor(readonly detail: Detail) {}
  get indexCount() {
    return this.indices.length
  }
  get close() {
    return this.detail === 2
  }
  get far() {
    return this.detail === 0
  }
  count(near: number, middle: number, far: number) {
    return this.close ? near : this.far ? far : middle
  }

  surface(rows: number, steps: number, sample: (i: number, a: number) => void) {
    const base = this.positions.length / 3
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < steps; j++) {
        sample(i, (tau * j) / steps)
        if (!i) continue
        const u = base + i * steps + j,
          v = base + i * steps + ((j + 1) % steps)
        this.indices.push(u - steps, u, v, v, v - steps, u - steps)
      }
    }
  }

  vertex(x: number, y: number, z: number, colour: number, blend = 0, light = 1) {
    this.positions.push(x, y, z)
    this.colors.push(colour)
    this.brightness.push(light)
    this.joints.push(this.joint, this.other, 0, 0)
    const w = Math.round(blend * 255)
    this.weights.push(255 - w, w, 0, 0)
  }

  /** Flat convex panel with hard edges, counterclockwise from outside. */
  panel(points: Point[], colour: number, light = 1) {
    const base = this.positions.length / 3
    for (const p of points) this.vertex(...p, colour, 0, light)
    for (let i = 2; i < points.length; i++) this.indices.push(base, base + i - 1, base + i)
  }

  loft(
    origin: Point,
    rows: Slice[],
    colour: number,
    pitch = 0,
    steps = this.count(14, 9, 6),
    square = false,
  ) {
    if (this.far && rows.length > 5) rows = rows.filter((_, i) => !(i % 2) || i === rows.length - 1)
    const shape = (v: number) => (square ? Math.sign(v) * Math.sqrt(Math.abs(v)) : v)
    this.surface(rows.length, steps, (i, a) => {
      const [y, rx, rz, shift = 0, c = colour, w] = rows[i]
      const x = rx * shape(Math.cos(a)),
        z = shift + rz * shape(Math.sin(a))
      this.vertex(...tilt(origin, pitch, x, y, z), c, w, 1 - 0.075 * Math.abs(Math.cos(a)))
    })
  }

  oval(
    p: Point,
    x: number,
    y: number,
    z: number,
    c: number,
    pitch = 0,
    n = this.count(10, 7, 5),
    bands = Math.ceil(n * 0.55),
  ) {
    if (this.far) {
      n = 5
      bands = 3
    }
    this.surface(bands + 1, n, (i, a) => {
      const t = (i / bands - 0.5) * Math.PI
      const r = Math.cos(t)
      this.vertex(
        ...tilt(p, pitch, x * r * Math.cos(a), y * Math.sin(t), z * r * Math.sin(a)),
        c,
        0,
        0.91 + 0.09 * Math.sin(t),
      )
    })
  }

  tube(a: Point, b: Point, rows: Band[], colour: number, steps = this.count(9, 6, 4)) {
    if (this.far && rows.length > 4) rows = rows.filter((_, i) => !(i % 2) || i === rows.length - 1)
    const axis = new Vector3(...b).sub(new Vector3(...a))
    const u = Math.abs(axis.x) < 0.8 * axis.length() ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
    const v = new Vector3().crossVectors(u, axis).normalize()
    u.crossVectors(axis, v).normalize()
    this.surface(rows.length, steps, (i, t) => {
      const [f, r, c = colour, w] = rows[i]
      const s = r * Math.sin(t),
        h = r * Math.cos(t)
      this.vertex(
        a[0] + axis.x * f + u.x * h + v.x * s,
        a[1] + axis.y * f + u.y * h + v.y * s,
        a[2] + axis.z * f + u.z * h + v.z * s,
        c,
        w,
      )
    })
  }

  bar(a: Point, b: Point, r: number, c: number, end = r, n = this.count(7, 5, 4)) {
    this.tube(
      a,
      b,
      [
        [0, r],
        [1, end],
      ],
      c,
      n,
    )
  }

  line(points: Point[], r: number, c: number, n = this.count(7, 5, 4)) {
    // Share each bend ring between the two adjoining lengths of tube.
    const u = new Vector3(1, 0, 0),
      v = new Vector3()
    const axis = new Vector3()
    this.surface(points.length, n, (i, t) => {
      if (t === 0) {
        axis
          .fromArray(points[Math.min(i + 1, points.length - 1)])
          .sub(new Vector3(...points[Math.max(0, i - 1)]))
          .normalize()
        if (Math.abs(axis.dot(u)) > 0.99) u.set(0, 1, 0)
        v.crossVectors(u, axis).normalize()
        u.crossVectors(axis, v).normalize()
      }
      const [x, y, z] = points[i],
        h = r * Math.cos(t),
        k = r * Math.sin(t)
      this.vertex(x + u.x * h + v.x * k, y + u.y * h + v.y * k, z + u.z * h + v.z * k, c)
    })
  }

  build(f: Fit) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    // Keep an 8-bit swatch index per vertex. Only rewrite the existing
    // colour buffer on the first frame of a different outfit at this LOD.
    const swatches = [...new Set(this.colors)]
    const indices = Uint8Array.from(this.colors, (c) => swatches.indexOf(c))
    const light = Float32Array.from(this.brightness)
    const palettes = f.kits.map((kit) => swatches.map((c) => new Color(kit[f.kits[0].indexOf(c)] ?? c)))
    const colors = new Float32BufferAttribute(new Float32Array(indices.length * 3), 3)
    geometry.setAttribute('color', colors)
    geometry.setAttribute('skinIndex', new Uint8BufferAttribute(this.joints, 4))
    geometry.setAttribute('skinWeight', new Uint8BufferAttribute(this.weights, 4, true))
    geometry.setIndex(this.indices)
    geometry.computeVertexNormals()
    let active = -1
    function dress(look: number) {
      if (active === look) return
      const palette = palettes[look]
      for (let i = 0; i < indices.length; i++) {
        const c = palette[indices[i]],
          v = light[i]
        colors.setXYZ(i, c.r * v, c.g * v, c.b * v)
      }
      colors.needsUpdate = true
      active = look
    }
    return { geometry, dress }
  }
}
