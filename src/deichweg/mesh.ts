import * as THREE from 'three'
import { clamp, mix, type XYZ } from '../world/path'
import type { Ground, Row } from './profile'

/** One indexed draw for the wearing course and its entire cross section. */
class Batch {
  private positions: number[] = []
  private normals: number[] = []
  private uv: number[] = []
  private finish: number[] = []
  private detailed: number[] = []
  private asphalt: number[] = []
  private distant: number[] = []

  private point(row: Row, p: XYZ, across: number, surface: number, slope = 0, up = 1) {
    const { dx, dz, grade, s, urban, divider, bridge } = row
    const index = this.positions.length / 3
    this.positions.push(p.x, p.y, p.z)
    const scale = 127 / Math.hypot(slope, up, up * grade)
    this.normals.push(
      Math.round((-dz * slope - dx * grade * up) * scale),
      Math.round(up * scale),
      Math.round((dx * slope - dz * grade * up) * scale),
    )
    this.uv.push(across, s)
    this.finish.push(surface, surface < -1 ? 0 : urban, divider, bridge)
    return index
  }

  private side(row: Row, sign: number, ground: Ground) {
    const { points, dx, dz, bridge } = row
    const base = points[sign < 0 ? 0 : points.length - 1]
    const kerb = row.urban
    const point = (r: number, h: number, slope: number, up = 1) => {
      // On the approach the shoulder folds evenly into the face of the deck.
      const over = r * (1 - bridge)
      const d = sign * over
      const y = base.y + mix(h, r > 0 ? -0.094 : 0, bridge)
      const p = { x: base.x - dz * d, y, z: base.z + dx * d }
      const lean = mix(slope, 1, bridge) * sign
      return this.point(row, p, over, sign < 0 && row.median ? -2 : -1, lean, up * (1 - bridge))
    }

    if (bridge === 1)
      return [point(0, 0, 1, 0), this.point(row, { ...base, y: base.y - 0.094 }, 0, -1, sign, 0)]
    if (sign < 0 && row.median) {
      const { x, y, z } = row.median
      const gap = (x - base.x) * dz - (z - base.z) * dx
      const edge = point(0, 0, 0.35)
      if (gap < 0.001) return [edge]
      const centre = this.point(row, { x, y, z }, gap, -2)
      return [edge, point(Math.min(0.019, gap * 0.42), -0.012, 0.35), centre]
    }
    // A chipped asphalt arris, a low chamfered kerb in town, then a
    // granular shoulder. The toe continues below the sampled ground.
    const u = base.x * 0.39 + base.z * 0.18
    const width = 0.48 + 0.058 * Math.sin(u) + 0.055 * Math.sin(base.z * 0.73)
    const groundY = ground(base.x - dz * sign * width, base.z + dx * sign * width)
    const drop = Math.max(0.083, base.y - groundY)
    const toe = clamp(drop * 0.66, 0.063, 0.13)
    const lip = [point(0, 0, 0.35), point(0.016, -0.015, 0.61)]
    const gravel = [
      point(0.18, -0.038, 0.37),
      point(width, -toe, 0.15),
      point(width + 0.085, -drop - 0.12, 1, 0.2),
    ]
    if (!kerb) return [...lip, ...gravel]
    return [
      ...lip,
      point(0.023, -0.018, -kerb, 1 - 0.95 * kerb),
      point(0.03, -0.022 + 0.047 * kerb, -kerb, 1 - 0.95 * kerb),
      point(0.043, -0.023 + 0.061 * kerb, -0.26 * kerb),
      point(0.158, -0.032 + 0.066 * kerb, 0.16),
      point(0.172, -0.034 + 0.057 * kerb, kerb, 1 - 0.95 * kerb),
      ...gravel,
    ]
  }

  append(row: Row, ground: Ground) {
    const { width, points } = row
    const top = points.map((p, i) => {
      const across =
        i === 0 ? -width : i === points.length - 1 ? width : (i - (points.length - 1) / 2) * 1.4
      return this.point(row, p, across, width)
    })
    return { top, left: this.side(row, -1, ground), right: this.side(row, 1, ground) }
  }

  // At a bridge abutment the whole shoulder narrows into a vertical
  // asphalt face. At the inside of a fork it ends at a single point.
  private connect(a: number[], b: number[], indices: number[]) {
    const m = a.length - 1,
      n = b.length - 1
    let i = 0,
      j = 0
    while (i < m || j < n) {
      if (j === n || (i < m && (i + 1) * n <= (j + 1) * m)) {
        indices.push(a[i], a[i + 1], b[j])
        i++
      } else {
        indices.push(a[i], b[j + 1], b[j])
        j++
      }
    }
  }

  span(a: CrossSection, b: CrossSection, first: boolean, last: boolean) {
    this.connect(a.top, b.top, this.asphalt)
    this.connect(b.left, a.left, this.detailed)
    this.connect(a.right, b.right, this.detailed)

    // Preserve the full profile where two independently culled batches
    // meet. Only simplify the shoulders, never the wheel paths.
    function verge(side: number[], boundary: boolean) {
      return boundary || side.length <= 3 ? side : [side[0], side.at(-2)!, side.at(-1)!]
    }
    this.connect(verge(b.left, last), verge(a.left, first), this.distant)
    this.connect(verge(a.right, first), verge(b.right, last), this.distant)
  }

  build(material: THREE.Material) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('normal', new THREE.Int8BufferAttribute(this.normals, 3, true))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    geometry.setAttribute('paving', new THREE.Float32BufferAttribute(this.finish, 4))
    geometry.setIndex(this.detailed.concat(this.asphalt, this.distant))
    geometry.computeBoundingSphere()
    const nearCount = this.detailed.length + this.asphalt.length
    const farStart = this.detailed.length
    geometry.setDrawRange(0, nearCount)
    const mesh = new THREE.Mesh(geometry, material)
    return { mesh, nearCount, farStart }
  }
}

type CrossSection = ReturnType<Batch['append']>

export function build(rows: Row[], ground: Ground, material: THREE.Material) {
  const sections = []
  for (let first = 0; first < rows.length - 1;) {
    const batch = new Batch()
    let last = first + 1
    while (last + 1 < rows.length && rows[last].s - rows[first].s < 400) last++
    let a = batch.append(rows[first], ground)
    for (let i = first + 1; i <= last; i++) {
      const b = batch.append(rows[i], ground)
      batch.span(a, b, i === first + 1, i === last)
      a = b
    }
    const section = batch.build(material)
    const { mesh } = section
    mesh.name = 'Deichweg · ' + Math.round(rows[first].s) + ' m'
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    sections.push(section)
    first = last
  }
  return sections
}
