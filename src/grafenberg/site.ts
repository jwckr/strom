import * as T from 'three'
import { disposeGroup, StreetObjects } from '../world/geometry'
import type { XYZ } from '../world/path'

export const point = (x: number, y: number, z: number) => ({ x, y, z })

/** Join the small, differently coloured faces of one local structure. */
export class Panels {
  private coords: number[] = []
  private colors: number[] = []
  private ink = new T.Color()

  triangle(a: XYZ, b: XYZ, c: XYZ, color: number) {
    this.ink.setHex(color)
    const { r, g, b: blue } = this.ink
    for (const p of [a, b, c]) {
      this.coords.push(p.x, p.y, p.z)
      this.colors.push(r, g, blue)
    }
  }

  quad(a: XYZ, b: XYZ, c: XYZ, d: XYZ, color: number) {
    this.triangle(a, b, c, color)
    this.triangle(a, c, d, color)
  }

  build(root: T.Group, name: string) {
    if (!this.coords.length) return
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.coords, 3))
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geometry.computeVertexNormals()
    const mesh = new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({
        vertexColors: true,
        side: T.DoubleSide,
        roughness: 0.83,
      }),
    )
    mesh.name = name
    mesh.castShadow = mesh.receiveShadow = true
    root.add(mesh)
  }
}

/** Local X is the long axis. With positive heading it points north of east. */
export function site(name: string, anchor: XYZ, heading: number, range: number, near: number) {
  const root = new T.Group(),
    detail = new T.Group()
  root.name = name
  root.position.copy(anchor)
  root.rotation.y = heading
  detail.name = name + ' · Details'
  root.add(detail)
  const frame = new StreetObjects(),
    trim = new StreetObjects()
  const faces = new Panels(),
    ornaments = new Panels()
  const c = Math.cos(heading),
    s = Math.sin(heading)
  const absolute = (x: number, z: number) => ({
    x: anchor.x + x * c + z * s,
    z: anchor.z - x * s + z * c,
  })
  function finish() {
    const metal = new T.MeshStandardMaterial({ roughness: 0.71 })
    frame.build(root, metal)
    trim.build(detail, metal)
    faces.build(root, name)
    ornaments.build(detail, detail.name)
    return {
      root,
      update(x: number, z: number) {
        const d2 = (x - anchor.x) ** 2 + (z - anchor.z) ** 2
        root.visible = d2 < range * range
        detail.visible = d2 < near * near
      },
      dispose() {
        disposeGroup(root)
      },
    }
  }
  return { root, detail, frame, trim, faces, ornaments, absolute, finish }
}

export function paint(width: number, height: number, draw: (g: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

/** Plane facing local +Z, with positive rotation towards +X. */
export function plaque(root: T.Group, p: XYZ, w: number, h: number, angle: number, map: T.Texture) {
  const mat = new T.MeshStandardMaterial({ map, roughness: 0.89, alphaTest: 0.35 })
  const mesh = new T.Mesh(new T.PlaneGeometry(w, h), mat)
  mesh.position.copy(p)
  mesh.rotation.y = angle
  mesh.receiveShadow = true
  root.add(mesh)
  return mat
}
