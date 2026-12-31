import { BufferAttribute, BufferGeometry, Color } from 'three'
import { roomLight, type Opening } from './rooms'

type Point = [along: number, height: number, depth: number]
type Surface = (x: number, y: number) => [number, number]
export type Edge = [x: number, z: number, endX: number, endZ: number]

// Front elevations are measured from the left as seen from the street.
// The Atlas projection is affine on each of the surveyed vertical wall islands.
export function survey(geometry: BufferGeometry) {
  const pos = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  const corners = new Map<number, number[]>()
  function key(x: number, z: number) {
    return Math.round(x) * 4096 + Math.round(z)
  }
  for (let i = 0; i < pos.count; ++i) {
    if (pos.getY(i) < 4 || Math.abs(normal.getY(i)) > 0.01) continue
    const id = key(pos.getX(i), pos.getZ(i))
    const list = corners.get(id)
    if (list) list.push(i)
    else corners.set(id, [i])
  }

  return (batch: Masonry, [x, z, endX, endZ]: Edge) => {
    const length = Math.hypot(endX - x, endZ - z)
    const dx = (endX - x) / length
    const dz = (endZ - z) / length
    function corner(a: number, b: number) {
      // Adjacent walls often share one vertex. Require BOTH endpoints and orientation.
      for (let u = -1; u <= 1; ++u)
        for (let v = -1; v <= 1; ++v) {
          const list = corners.get(key(a + u, b + v))
          if (!list) continue
          for (const i of list) {
            if (Math.abs(pos.getX(i) - a) > 0.08 || Math.abs(pos.getZ(i) - b) > 0.08) continue
            if (-normal.getX(i) * dz + normal.getZ(i) * dx > 0.9995) return i
          }
        }
    }
    const a = corner(x, z)
    const b = corner(endX, endZ)
    if (a === undefined || b === undefined) return
    const ax = pos.getX(a),
      az = pos.getZ(a)
    const ux = pos.getX(b) - ax,
      uz = pos.getZ(b) - az
    const width = Math.hypot(ux, uz)
    const i = a - (a % 3)
    function along(j: number) {
      return ((pos.getX(j) - ax) * ux + (pos.getZ(j) - az) * uz) / width
    }
    const x0 = along(i),
      y0 = pos.getY(i)
    const x1 = along(i + 1) - x0,
      y1 = pos.getY(i + 1) - y0
    const x2 = along(i + 2) - x0,
      y2 = pos.getY(i + 2) - y0
    const det = x1 * y2 - y1 * x2
    if (Math.abs(det) < 0.001) return
    const project: Surface = (s, h) => {
      const t = ((s - x0) * y2 - (h - y0) * x2) / det
      const r = (x1 * (h - y0) - y1 * (s - x0)) / det
      return [
        (1 - t - r) * uv.getX(i) + t * uv.getX(i + 1) + r * uv.getX(i + 2),
        (1 - t - r) * uv.getY(i) + t * uv.getY(i + 1) + r * uv.getY(i + 2),
      ]
    }
    return new Wall(batch, ax, az, ux / width, uz / width, width, project)
  }
}

export const netting = -2,
  brick = 1,
  ashlar = 2,
  slate = 3,
  render = 4
export const shop = 5,
  sash = 6,
  transom = 7,
  attic = 8,
  showcase = 9 // First street-specific display. Higher kinds select different interiors.

export class Masonry {
  constructor(readonly reveal = 0.224) {}
  positions: number[] = []
  colors: number[] = []
  surface: number[] = []
  uv: number[] = []
  indices: number[] = []

  finish(compactNormals = false) {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.positions), 3))
    g.setAttribute('color', new BufferAttribute(new Uint8Array(this.colors), 3, true))
    g.setAttribute('surface', new BufferAttribute(new Float32Array(this.surface), 3))
    g.setAttribute('uv', new BufferAttribute(new Uint16Array(this.uv), 2, true))
    g.setIndex(this.indices)
    g.computeVertexNormals()
    if (compactNormals) {
      const n = g.getAttribute('normal')
      g.setAttribute(
        'normal',
        new BufferAttribute(
          Int8Array.from(n.array, (v) => Math.round(v * 127)),
          3,
          true,
        ),
      )
    }
    g.computeBoundingBox()
    return g
  }
}

const tint = new Color()

// Keep the exact municipal pitches and UVs, including the hips between gables.
// A thin tile layer softens baked-in skylights behind the new dormers.
export function roofTiles(geometry: BufferGeometry, fronts: Map<Edge, Masonry>) {
  const { position: p, normal, uv } = geometry.attributes
  for (let i = 0; i < p.count; i += 3) {
    if (normal.getY(i) < 0.18 || normal.getY(i) > 0.96 || p.getY(i) < 20) continue
    const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3
    const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3
    // Restrict treatment to the street side, within one roof slope of a
    // matched wall. Flat terraces and the separate yard wings stay untouched.
    let best = 8 ** 2
    let batch: Masonry | undefined
    for (const [[ax, az, bx, bz], tile] of fronts) {
      const dx = bx - ax,
        dz = bz - az
      const s = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)
      const t = Math.max(0, Math.min(1, s))
      const d2 = (x - ax - t * dx) ** 2 + (z - az - t * dz) ** 2
      if (d2 >= best) continue
      best = d2
      batch = tile
    }
    if (!batch) continue
    // Party walls run at an angle to the scene axes. Follow their bearing
    // across each pitch at the transition between slate and clay.
    const along = z - 0.39 * x
    const clay = along > 688.8 && along < 728
    tint.setHex(clay ? 0x875843 : 0x55565b)
    const alongZ = Math.abs(normal.getX(i)) > Math.abs(normal.getZ(i))
    for (let j = i; j < i + 3; j++) {
      batch.indices.push(batch.positions.length / 3)
      batch.positions.push(p.getX(j), p.getY(j) + 0.065, p.getZ(j))
      batch.colors.push(Math.round(tint.r * 255), Math.round(tint.g * 255), Math.round(tint.b * 255))
      batch.surface.push(alongZ ? p.getZ(j) : p.getX(j), p.getY(j), -1)
      batch.uv.push(Math.round(uv.getX(j) * 65535), Math.round(uv.getY(j) * 65535))
    }
  }
}

export class Wall {
  readonly openings: Opening[] = []

  constructor(
    private batch: Masonry,
    private x: number,
    private z: number,
    private dx: number,
    private dz: number,
    readonly width: number,
    private project: Surface,
  ) {}

  // Unique normals at every arris, shared vertices inside each planar quad.
  quad(
    a: Point,
    b: Point,
    c: Point,
    d: Point,
    color: number,
    kind = 0,
    topLight = 1,
    level = 0,
    tone = 0,
  ) {
    const batch = this.batch
    const first = batch.positions.length / 3
    tint.setHex(color)
    const glass = kind >= shop
    for (const p of [a, b, c, d]) {
      const [x, y, depth] = p
      batch.positions.push(
        this.x + this.dx * x - this.dz * depth,
        y,
        this.z + this.dz * x + this.dx * depth,
      )
      const light = (p === c || p === d ? topLight : 1) * 255
      batch.colors.push(
        Math.round(tint.r * light),
        Math.round(tint.g * light),
        Math.round(tint.b * light),
      )
      batch.surface.push(glass ? +(p === b || p === c) : x, glass ? +(p === c || p === d) : y, kind)
      if (kind > 0 && !glass) {
        const [u, v] = this.project(x, y)
        batch.uv.push(Math.round(u * 65535), Math.round(v * 65535))
      } else {
        // Only masonry samples the photo. Reuse the two otherwise empty
        // UV channels on the glazing and on the inside of its reveal.
        const bounce = glass ? level : level * (depth === Math.min(a[2], b[2]) ? 1 : 0.16)
        batch.uv.push(Math.round(bounce * 65535), Math.round(tone * 65535))
      }
    }
    batch.indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }

  face(l: number, r: number, b: number, t: number, z: number, color: number, kind = 0, topLight = 1) {
    this.quad([l, b, z], [r, b, z], [r, t, z], [l, t, z], color, kind, topLight)
  }

  /** Five-sided profile, open at the back where it meets the wall. */
  ledge(l: number, r: number, b: number, t: number, back: number, front: number, color: number) {
    this.face(l, r, b, t, front, color)
    this.quad([l, b, back], [l, b, front], [l, t, front], [l, t, back], color)
    this.quad([r, b, front], [r, b, back], [r, t, back], [r, t, front], color)
    this.quad([l, t, front], [r, t, front], [r, t, back], [l, t, back], color)
    this.quad([l, b, back], [r, b, back], [r, b, front], [l, b, front], 0x665a50)
  }

  // Recessed glass, dark soffit, jambs and a projecting sill. The bright
  // casement sits at the back of the reveal, including on oblique approaches.
  window(
    x: number,
    y: number,
    width: number,
    height: number,
    trim: number,
    type = sash,
    depth = 0,
    rise = 0,
  ) {
    const l = x - width / 2,
      r = x + width / 2,
      t = y + height
    const back = 0.136 + depth,
      front = back + this.batch.reveal
    const room = 0.95 * (0.5 + 0.5 * Math.sin(13.71 * (x + this.x) + 21.15 * y + this.z))
    const { level, tone } = roomLight(
      this.x + this.dx * x,
      this.z + this.dz * x,
      x,
      y,
      room,
      type === shop || type >= showcase,
      type === attic,
    )
    if (level && depth >= 0) this.openings.push({ x, y, width, height: height - 0.35 * rise, level })
    this.quad(
      [l, y, back],
      [r, y, back],
      [r, t, back],
      [l, t, back],
      type >= showcase ? trim : 0xe1dfd5,
      type + room,
      1,
      level,
      // Keep the light level for the distant photograph. Close displays use
      // the second normalised channel for aspect ratio instead of bulb tone.
      type >= showcase ? width / (width + height) : tone,
    )
    const spring = t - rise
    this.quad([l, y, front], [l, y, back], [l, spring, back], [l, spring, front], trim, 0, 0.4, level)
    this.quad([r, y, back], [r, y, front], [r, spring, front], [r, spring, back], trim, 0, 0.4, level)
    this.face(l - 0.12, l, y, spring, front, trim)
    this.face(r, r + 0.12, y, spring, front, trim)
    if (rise) {
      // Reveal follows the segmental or round head. Close the spandrel
      // between the intrados and the rectangular opening in the brickwork.
      const segments = rise > 0.45 ? 10 : 6
      for (let i = 0; i < segments; i++) {
        const a = (i * Math.PI) / segments,
          b = ((i + 1) * Math.PI) / segments
        const u = x - width * 0.5 * Math.cos(a),
          v = x - width * 0.5 * Math.cos(b)
        const h = spring + rise * Math.sin(a),
          k = spring + rise * Math.sin(b)
        const m = x - (width * 0.5 + 0.12) * Math.cos(a),
          n = x - (width * 0.5 + 0.12) * Math.cos(b)
        const p = h + 0.14 * Math.sin(a),
          q = k + 0.14 * Math.sin(b)
        this.quad([u, h, back], [v, k, back], [v, k, front], [u, h, front], 0x675a4b)
        this.quad([u, h, front], [v, k, front], [n, q, front], [m, p, front], trim)
        this.quad([m, p, front], [n, q, front], [n, t + 0.18, front], [m, t + 0.18, front], 0x947e65)
      }
    } else {
      this.quad([l, t, back], [r, t, back], [r, t, front], [l, t, front], 0x4c4845)
      this.face(l - 0.12, r + 0.12, t, t + 0.12, front, trim)
    }
    const cap = t + (rise ? 0.18 : 0.12)
    this.quad(
      [l - 0.12, y, depth],
      [l - 0.12, y, front],
      [l - 0.12, cap, front],
      [l - 0.12, cap, depth],
      trim,
      0,
      0.62,
    )
    this.quad(
      [r + 0.12, y, front],
      [r + 0.12, y, depth],
      [r + 0.12, cap, depth],
      [r + 0.12, cap, front],
      trim,
      0,
      0.62,
    )
    this.quad(
      [l - 0.12, cap, front],
      [r + 0.12, cap, front],
      [r + 0.12, cap, depth],
      [l - 0.12, cap, depth],
      trim,
    )
    this.ledge(
      l - 0.18,
      r + 0.18,
      y - 0.14,
      y,
      0.015 + depth,
      front + Math.min(0.14, this.batch.reveal * 0.65),
      trim,
    )
  }
}
