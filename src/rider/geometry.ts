import {
  Bone, BufferGeometry, Color, Float32BufferAttribute, Mesh, MeshStandardMaterial,
  Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3,
} from 'three'
import type { BufferAttribute, Object3D } from 'three'

export const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z)
export const X = v(1), Y = v(0, 1), Z = v(0, 0, 1)
export const tau = Math.PI * 2
export const sides = [-1, 1] as const
export const mix = (a: Vector3, b: Vector3, t: number) => a.clone().lerp(b, t)
export const tint = (color: Paint, factor: number) => new Color(color).multiplyScalar(factor)
export const smooth = (t: number) => (t = Math.min(1, Math.max(0, t)), t * t * (3 - 2 * t))
export type Paint = string | Color | number
type PaintAt = Paint | ((angle: number, row: number) => Paint)
type Vertex = (angle: number, row: number) => Vector3

/** A section's two radial axes cross in the direction in which the loft advances. */
export function section(center: Vector3, u: Vector3, w: Vector3, exponent = 1) {
  function signedPower(x: number) {
    return exponent === 1 ? x : Math.sign(x) * Math.pow(Math.abs(x), exponent)
  }
  return (angle: number) => center.clone()
    .addScaledVector(u, signedPower(Math.cos(angle)))
    .addScaledVector(w, signedPower(Math.sin(angle)))
}

export type Ring = (angle: number) => Vector3
export type Profile = [height: number, width: number, depth: number, back?: number, lateral?: number, exponent?: number]
export function horizontal([y, width, depth, z = 0, x = 0, e]: Profile) {
  return section(v(x, y, z), v(width), v(0, 0, -depth), e)
}

/** Positions and smooth normals only. Topology, UVs and finishes stay shared. */
export function addPose(mesh: Mesh, position: BufferAttribute) {
  const { index, morphAttributes } = mesh.geometry
  const pose = new BufferGeometry().setIndex(index).setAttribute('position', position)
  pose.computeVertexNormals()
  morphAttributes.position ??= []
  morphAttributes.normal ??= []
  morphAttributes.position.push(position)
  morphAttributes.normal.push(pose.getAttribute('normal'))
  mesh.updateMorphTargets()
}

/** One indexed buffer per finish and moving part. Colours are linear, including seam shading. */
export class Surface {
  private positions: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  private uvs: number[] = []
  private joints: number[] = []
  private weights: number[] = []
  private bone = 0
  private weight = 0
  private other = 0
  private color = new Color()

  /** Vertices so far. */
  get count() {
    return this.positions.length / 3
  }

  skin(first: number, next: number, weight: number) {
    this.bone = first
    this.other = next
    this.weight = weight
  }

  private vertex(p: Vector3, color: Paint) {
    this.positions.push(p.x, p.y, p.z)
    const { r, g, b } = this.color.set(color)
    this.colors.push(r, g, b)
    if (this.bone || this.other) {
      this.joints.push(this.bone, this.other, 0, 0)
      this.weights.push(1 - this.weight, this.weight, 0, 0)
    }
  }

  /** Open patches use 0..1, closed rings use radians. Shared edges give smooth normals. */
  grid(
    n: number,
    rows: number,
    point: Vertex,
    paint: PaintAt,
    closed = false,
    flip = false,
    uv?: (p: Vector3, u: number, row: number) => [number, number],
  ) {
    const start = this.positions.length / 3
    const width = closed ? n : n + 1
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < width; i++) {
        const a = (i / n) * (closed ? tau : 1)
        const p = point(a, j)
        if (uv) {
          this.uvs.length = (2 * this.positions.length) / 3
          this.uvs.push(...uv(p, a, j))
        }
        this.vertex(p, typeof paint === 'function' ? paint(a, j) : paint)
        if (j === 0 || i === n) continue
        const c = start + j * width + i,
          d = c + 1 - (i + 1 === width ? width : 0)
        const a0 = c - width,
          b = d - width
        if (flip) this.indices.push(a0, c, b, b, c, d)
        else this.indices.push(a0, b, c, b, d, c)
      }
    }
  }

  loft(rings: Ring[], paint: PaintAt, n = 16, caps = true) {
    this.grid(n, rings.length, (a, j) => rings[j](a), paint, true)
    if (!caps) return
    for (const j of [0, rings.length - 1]) {
      const color = typeof paint === 'function' ? paint(0, j) : paint
      this.disc(rings[j], color, color, n, j === 0)
    }
  }

  disc(ring: Ring, center: Paint, edge: Paint, n = 12, flip = false) {
    const start = this.positions.length / 3
    this.vertex(mix(ring(0), ring(Math.PI), 0.5), center)
    for (let i = 0; i < n; i++) {
      this.vertex(ring((i / n) * tau), edge)
      const a = start + i + 1,
        b = start + ((i + 1) % n) + 1
      this.indices.push(start, flip ? b : a, flip ? a : b)
    }
  }

  /** Parallel transport avoids twists along curved stays, bar tape and piping. */
  tube(
    path: Vector3[],
    radius: number | number[],
    paint: PaintAt,
    n = 8,
    ratio: number | number[] = 1,
    ref?: Vector3,
    e = 1,
    caps = true,
  ) {
    let axis = ref?.clone()
    this.loft(
      path.map((p, i) => {
        const tangent = path[Math.min(i + 1, path.length - 1)]
          .clone()
          .sub(path[Math.max(0, i - 1)])
          .normalize()
        axis ??= Math.abs(tangent.x) < 0.9 ? X.clone() : Y.clone()
        axis.addScaledVector(tangent, -axis.dot(tangent)).normalize()
        const r = typeof radius === 'number' ? radius : radius[i]
        return section(
          p,
          axis.clone().multiplyScalar(r),
          tangent.cross(axis).multiplyScalar(r * (typeof ratio === 'number' ? ratio : ratio[i])),
          e,
        )
      }),
      paint,
      n,
      caps,
    )
  }

  line(a: Vector3, b: Vector3, radius: number, color: Paint, n = 8) {
    this.tube([a, b], radius, color, n)
  }

  oval(p: Vector3, x: number, y: number, z: number, color: Paint, n = 12, m = 8) {
    const start = this.positions.length / 3
    this.grid(
      n,
      m - 1,
      (a, j) => {
        const b = ((j + 1) / m - 0.5) * Math.PI
        return v(
          p.x + Math.cos(a) * x * Math.cos(b),
          p.y + Math.sin(b) * y,
          p.z - Math.sin(a) * z * Math.cos(b),
        )
      },
      color,
      true,
    )
    // Share each pole instead of emitting a ring of zero-area triangles.
    for (const sign of sides) {
      const pole = this.positions.length / 3
      this.vertex(v(p.x, p.y + y * sign, p.z), color)
      const row = sign < 0 ? start : start + (m - 2) * n
      for (let i = 0; i < n; i++) {
        const a = row + i,
          b = row + ((i + 1) % n)
        this.indices.push(pole, sign < 0 ? b : a, sign < 0 ? a : b)
      }
    }
  }

  /** Revolve a profile [axial position, radius] counterclockwise about the wheel axle. */
  lathe(p: Vector3, profile: [number, number][], paint: PaintAt, n = 64) {
    this.loft(
      profile.map(([x, r]) => section(p.clone().addScaledVector(X, x), v(0, r), v(0, 0, r))),
      paint,
      n,
      false,
    )
  }

  rim(p: Vector3, x: number, inner: number, outer: number, half: number, color: Paint, n = 48) {
    this.lathe(
      p,
      [
        [x - half, inner],
        [x - half, outer],
        [x + half, outer],
        [x + half, inner],
        [x - half, inner],
      ],
      color,
      n,
    )
  }

  private geometry() {
    const geo = new BufferGeometry()
    geo.setIndex(this.indices)
    geo.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geo.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    if (this.uvs.length) {
      const uv = new Float32Array((this.positions.length / 3) * 2)
      this.uvs.forEach((value, i) => {
        uv[i] = value
      })
      geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    }
    if (this.joints.length) {
      geo.setAttribute('skinIndex', new Uint16BufferAttribute(this.joints, 4))
      geo.setAttribute('skinWeight', new Float32BufferAttribute(this.weights, 4))
    }
    geo.computeVertexNormals()
    return geo
  }

  standard(parent: Object3D, name: string, roughness: number, metalness = 0) {
    return this.mesh(
      parent,
      name,
      new MeshStandardMaterial({ vertexColors: true, roughness, metalness }),
    )
  }

  morphTarget(mesh: Mesh) {
    addPose(mesh, new Float32BufferAttribute(this.positions, 3))
  }

  mesh(parent: Object3D, name: string, mat: MeshStandardMaterial, bones?: Bone[] | Skeleton) {
    const geo = this.geometry()
    // Project in bind space. The tiny repeating swatches stay attached to the
    // rider, including around the joint, without a UV split down each limb.
    if (mat.map && !geo.hasAttribute('uv')) {
      const uv = []
      const p = geo.getAttribute('position')
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          z = p.getZ(i)
        uv.push((x + z * 0.76) * 14, (y - z * 0.53) * 14)
      }
      geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
    }
    const mesh = bones ? new SkinnedMesh(geo, mat) : new Mesh(geo, mat)
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    if (bones && mesh instanceof SkinnedMesh) {
      if (bones instanceof Skeleton) mesh.bind(bones, mesh.matrixWorld)
      else {
        mesh.add(...bones)
        mesh.bind(new Skeleton(bones))
      }
      // Animated knees move beyond the rest bounds. Keep a conservative local sphere.
      geo.computeBoundingSphere()
      mesh.boundingSphere = geo.boundingSphere!.clone()
      mesh.boundingSphere.radius += 0.45
    }
    parent.add(mesh)
    return mesh
  }
}
