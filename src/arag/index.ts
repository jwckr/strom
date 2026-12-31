import * as T from 'three'
import { paint, point as p, site } from '../grafenberg/site'
import { seeded } from '../world/path'

// Principal axis, parapet and two raised crowns from LoD2, 17/68012/43734.
export const tower = { x: 2131.22, z: -2216.84, y: 10.1, angle: Math.atan2(47.68, 36.65) }
const skyline = 3200,
  near = 540
const halfSpan = 30.07
const levels = 30
const bays = 40
const balconies = [4, 10, 16, 22]
export const depth = (x: number) => 10.92 - 3.57 * (x / halfSpan) ** 2

function glazing(lit: boolean) {
  const rand = seeded(734)
  const w = 20,
    h = 40
  return paint(w * bays, h * levels, (g) => {
    for (let i = 0; i < bays; i++) {
      const strip = 1 - ((i + 0.5) / bays - 0.46) ** 2 * 1.65
      for (let j = 0; j < levels; j++) {
        const x = i * w,
          y = (levels - 1 - j) * h
        const shade = rand(),
          blind = rand(),
          occupied = rand() < 0.42
        const recess = balconies.some((level) => j >= level && j < level + 2) && i >= 11 && i < 29
        const scale = (0.51 + (0.46 * j) / levels + 0.15 * shade) * strip * (recess ? 0.68 : 1)
        const tint = (r: number, g: number, b: number) =>
          'rgb(' + [r, g, b].map((n) => Math.round(n * scale)).join(',') + ')'
        g.fillStyle = lit ? '#000' : '#223243'
        g.fillRect(x, y, w, h)
        const band = g.createLinearGradient(x, y, x, y + h)
        if (lit) {
          band.addColorStop(0, occupied ? '#ffdab1' : '#080a0b')
          band.addColorStop(1, occupied ? '#865a38' : '#02040b')
        } else {
          band.addColorStop(0, tint(181, 215, 236))
          band.addColorStop(1, tint(83, 127, 162))
        }
        g.fillStyle = band
        g.fillRect(x + 1.1, y + 1, w - 1.6, h - 3)
        if (!recess && blind > 0.43) {
          g.fillStyle = lit ? '#0009' : tint(195, 202, 204)
          g.fillRect(x + 1, y + 1, w - 1.5, 23 * (blind - 0.42))
        }
        g.fillStyle = lit ? '#000' : '#668295'
        g.fillRect(x, y + h - 5, w, 3)
        g.fillStyle = lit ? '#000' : '#b9c9d1'
        g.fillRect(x, y + h - 2, w, 1.3)
      }
    }
  })
}

export function aragTower() {
  const { root, frame, trim, faces, finish } = site('ARAG-Tower', tower, tower.angle, skyline, near)
  const crown = 124.1
  const sill = 1.6
  const pitch = (crown - sill) / levels
  const steel = 0x8eabbc
  const ends = 0x233d57
  const glass = new T.MeshPhongMaterial({
    map: glazing(false),
    emissiveMap: glazing(true),
    emissive: 0xffe6c6,
    emissiveIntensity: 0,
    shininess: 26,
    specular: 0x9ca9ba,
    side: T.DoubleSide,
  })
  for (const sign of [-1, 1]) {
    const coords: number[] = [],
      uv: number[] = [],
      indices: number[] = []
    for (let i = 0; i <= bays; i++) {
      const x = halfSpan * ((i * 2) / bays - 1)
      const z = depth(x) * sign
      coords.push(x, sill, z, x, crown, z)
      uv.push(i / bays, 0, i / bays, 1)
      const n = i * 2
      if (i) {
        indices.push(n - 2, n, n + 1, n - 2, n + 1, n - 1)
        const a = x - (2 * halfSpan) / bays,
          az = depth(a) * sign
        const rise = Math.abs(x) < 20 ? 124.85 : 124.2
        faces.quad(p(a, crown, az), p(x, crown, z), p(x, rise, z), p(a, rise, az), steel)
        faces.quad(p(a, 124, 0), p(x, 124, 0), p(x, 124, z), p(a, 124, az), 0x637681)
        faces.quad(p(a, -3, az), p(x, -3, z), p(x, sill, z), p(a, sill, az), ends)
        if (i > 10 && i <= 30)
          for (const level of balconies) {
            const y = sill + pitch * level
            for (const h of [y, y + pitch * 2]) trim.beam(p(a, h, az), p(x, h, z), 0.125, steel, false)
          }
      }
      if (i % 4 === 0) trim.box(p(x, (sill + crown) / 2, z), 0.122, crown - sill, 0.22, 0, steel)
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setIndex(indices)
    geo.computeVertexNormals()
    const skin = new T.Mesh(geo, glass)
    skin.name = 'Gewölbte Glasfassade'
    skin.castShadow = skin.receiveShadow = true
    root.add(skin)
    const end = sign * halfSpan
    frame.box(p(end, 60, 0), 0.43, 128, depth(end) * 2, 0, ends)
    for (const z of [-6.84, -5.87, 5.87, 6.84]) frame.box(p(end, 60, z), 0.62, 128.2, 0.29, 0, steel)
    for (let k = -4; k <= 4; k++) trim.box(p(end, 60, k), 0.49, 126, 0.085, 0, 0x59748e)
  }
  return {
    ...finish(),
    setDusk(enabled: boolean) {
      glass.emissiveIntensity = enabled ? 0.79 : 0
    },
  }
}
