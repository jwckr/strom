import * as T from 'three'
import { paint, plaque } from '../grafenberg/site'
import { grain } from '../grafenberg/terrain'
import type { Field } from '../grafenberg/field'
import { disposeGroup, StreetObjects, Surface } from '../world/geometry'
import type { XYZ } from '../world/path'
import { paddocks } from './paddocks'
import { sailplane, thermal } from './glider'

const white = 0xfffcf4,
  signal = 0xe63220
const range = 1550,
  fieldRange = 940
export const strips = [
  { name: '08/26', x: 5342.48, z: -3698.78, east: 6362.76, south: -4062.51 },
  { name: '12/30', x: 5397.07, z: -3767.87, east: 5779.2, south: -3592.35 },
] as const

function windsock(at: XYZ, objects: StreetObjects) {
  const foot = { ...at, y: at.y - 0.45 }
  const top = { ...at, y: at.y + 7.6 }
  objects.beam(foot, top, 0.061, 0xabadac)
  objects.globe(top, 0.115, signal)
  const sock = new T.Group()
  sock.position.copy(top)
  for (let i = 0; i < 5; i++) {
    const band = new T.Mesh(
      new T.CylinderGeometry(0.45 - (i + 1) * 0.056, 0.45 - i * 0.056, 0.715, 20, 1, true),
      new T.MeshStandardMaterial({ color: i % 2 ? white : signal, side: T.DoubleSide, roughness: 0.95 }),
    )
    band.position.x = 0.58 + (i + 0.5) * 0.71
    band.rotation.z = -Math.PI / 2
    band.castShadow = true
    sock.add(band)
  }
  const stays = new StreetObjects()
  for (const y of [-0.42, 0.42]) stays.beam({ x: 0, y: 0, z: 0 }, { x: 0.58, y, z: 0 }, 0.016, 0x403f3b)
  stays.build(sock, new T.MeshStandardMaterial())
  return sock
}

function grass(root: T.Group, ground: Field['ground'], axis: (typeof strips)[number]) {
  const dx = axis.east - axis.x,
    dz = axis.south - axis.z
  const length = Math.hypot(dx, dz)
  const strip = new Surface(8)
  const height = axis === strips[0] ? 0.095 : 0.14
  const at = (s: number, r: number) => {
    const x = axis.x + (s * dx - r * dz) / length,
      z = axis.z + (s * dz + r * dx) / length
    return { x, z, y: ground(x, z) + height }
  }
  for (let s = 0; s < length; s += 5) {
    const t = Math.min(length, s + 5)
    for (let r = -25; r < 25; r += 5) {
      const tint = r % 10 ? 1 : 0.91
      strip.quad(at(s, r), at(s, r + 5), at(t, r + 5), at(t, r), r, s, 5, t - s, tint, tint)
    }
  }
  strip.build(
    root,
    new T.MeshStandardMaterial({
      color: 0x9dae57,
      vertexColors: true,
      side: T.DoubleSide,
      map: grain(51, 0.43),
    }),
    axis.name,
  )
}

export function wolfsaap({ ground }: Field) {
  const root = new T.Group(),
    field = new T.Group()
  root.name = 'Segelfluggelände Wolfsaap'
  field.name = 'Startstelle'
  const fences = paddocks(ground)
  root.add(field, fences.root)
  for (const strip of strips) grass(field, ground, strip)
  const objects = new StreetObjects()
  const at = (x: number, z: number) => ({ x, z, y: ground(x, z) })
  const sock = windsock(at(5970, -3962), objects)
  field.add(sock)
  // Two access barriers on the field side of Grütersaaper Weg. The club's
  // warning board stays alongside the barrier and faces the public path.
  const notice = paint(360, 220, (g) => {
    g.fillStyle = '#be271c'
    g.fillRect(0, 0, 360, 220)
    g.fillStyle = '#f9f8f2'
    g.fillRect(11, 11, 338, 198)
    g.fillStyle = '#262928'
    g.font = 'bold 49px sans-serif'
    g.textAlign = 'center'
    g.fillText('Flugbetrieb', 180, 88, 316)
    g.fillText('Lebensgefahr!', 180, 162, 315)
  })
  for (const [x, z, yaw] of [
    [6022, -4005.4, 2.59],
    [5658.3, -3936.3, 2.86],
  ]) {
    const post = at(x, z)
    const bar = (u: number, h: number) => ({
      x: x + u * Math.cos(yaw),
      y: post.y + h,
      z: z - u * Math.sin(yaw),
    })
    for (const sign of [-1, 1]) objects.box(bar(sign * 2.15, 0.31), 0.19, 1.57, 0.19, yaw, 0x585956)
    for (let j = -4; j <= 4; j++)
      objects.box(bar(0.48 * j, 1.04), 0.48, 0.13, 0.12, yaw, j % 2 ? signal : white)
    objects.box(bar(2.57, 0.47), 0.084, 1.98, 0.08, yaw, 0x686b66)
    plaque(field, bar(2.57, 1.61), 1.01, 0.62, yaw, notice)
  }
  const parked = sailplane()
  // Set a tip down on the grass and fit the wheel and tail to the local slope.
  const heading = Math.atan2(strips[0].east - strips[0].x, strips[0].south - strips[0].z)
  const x = 5717,
    z = -3912
  const slope = (u: number, v: number) =>
    ground(
      x + u * Math.cos(heading) + v * Math.sin(heading),
      z - u * Math.sin(heading) + v * Math.cos(heading),
    )
  const y = slope(0, 0.52)
  parked.rotation.set(
    Math.atan((slope(0, -4.8) - y - 0.64) / 5.32),
    heading,
    Math.asin((slope(8.95, 0) - y - 1.42) / 8.95),
    'YXZ',
  )
  parked.position.set(x, y + 0.07, z)
  field.add(parked)
  const soaring = sailplane()
  root.add(soaring)
  objects.build(field, new T.MeshStandardMaterial({ roughness: 0.77 }))
  const stage = {
    root,
    setDusk(enabled: boolean) {
      soaring.visible = !enabled
    },
    update(x: number, z: number, time: number) {
      const d2 = (x - 5850) ** 2 + (z + 3880) ** 2
      root.visible = d2 < range * range
      if (!root.visible) return
      fences.update(x, z)
      field.visible = d2 < fieldRange * fieldRange
      sock.rotation.set(
        0,
        0.34 + 0.1 * Math.sin(time * 0.68),
        -0.19 + 0.08 * Math.sin(1.84 * time),
        'YXZ',
      )
      const a = thermal(time)
      soaring.position.set(a.x, a.y, a.z)
      soaring.rotation.set(a.pitch, a.yaw, a.bank, 'YXZ')
    },
    dispose() {
      disposeGroup(root)
    },
  }
  stage.update(x, z, 0)
  return stage
}
