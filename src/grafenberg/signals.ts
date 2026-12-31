import { Mesh, type Group, type Material } from 'three'
import { Batch, type P } from '../messe/geometry'
import { kind, Part } from '../paderborn/life/kit'
import type { Circuit } from '../world/course'
import { wrap } from '../world/path'

const dark = 0x282e2d
const red = 0xe73d27
const amber = 0xffae19
const green = 0x23db86
const lensRange = 140
const repeatDistance = 45
const requestDistance = 60
const greenDistance = 35
const redAmberSeconds = 1

export type SignalHead = { p: Part; station: number }

/** A flat octagonal lens. A luminous box also shines towards the crossing road. */
function lens(p: Part, h: number, colour: number, light: number = kind.matt) {
  const edge = (i: number): P => {
    const a = ((i + 0.5) * Math.PI) / 4
    return [0.105 * Math.cos(a), h - 0.105 * Math.sin(a), light ? -0.275 : -0.262]
  }
  for (let i = 1; i < 7; i += 2) p.face(edge(0), edge(i), edge(i + 1), edge(i + 2), colour, light)
}

/** The head faces local -z. Check the incoming sight line too: at a bend the
 * tangent beside the post can already point down the intersecting street. */
export function signal(heads: SignalHead[], course: Circuit, p: Part, station: number) {
  const lane = course.at(station)
  const before = course.position(station - 30)
  const dx = p.x - before.x,
    dz = p.z - before.z
  const east = Math.sin(p.yaw),
    south = Math.cos(p.yaw)
  const along = lane.dx * east + lane.dz * south
  const facing = (dx * east + dz * south) / Math.hypot(dx, dz)
  const approach = along > 0.72 && facing > 0.5
  const opposite = along < -0.72 && facing < -0.5
  if (approach) heads.push({ p, station })

  p.round(
    0,
    0,
    [
      [-0.45, 0.068],
      [3.36, 0.059],
    ],
    0x878e88,
  )
  p.box(0, 2.38, -0.15, 0.35, 0.95, 0.21, 0x1e2625)
  // The cross street sees the red disc head on. Louvres keep it from
  // shining down the riding line, including through the bend at 9.2 km.
  const crossing = !approach && !opposite
  const lip = crossing ? -0.445 : -0.39
  for (const x of crossing ? [-0.11, -0.037, 0.037, 0.11] : [-0.11, 0.11])
    p.face([x, 2.47, -0.255], [x, 2.47, lip], [x, 3.3, lip], [x, 3.3, -0.255], dark)
  p.detail(1, () => {
    p.box(0, 2.32, -0.115, 0.48, 1.07, 0.04, dark)
    lens(p, 3.18, 0x321a17)
    lens(p, 2.89, 0x332919)
    lens(p, 2.6, 0x163328)
    for (const h of [3.29, 3, 2.71]) p.box(0, h, (lip - 0.255) / 2, 0.22, 0.015, -lip - 0.255, dark)
  })
  if (!approach) {
    if (opposite) lens(p, 2.6, green, kind.go)
    else lens(p, 3.18, red, kind.stop)
  }
}

/** Nearby heads on the same approach switch together. The three index ranges contain only
 * the luminous discs. The housings stay in their ordinary street sections. */
export function greenWave(heads: SignalHead[], root: Group, material: Material, length: number) {
  const groups: SignalHead[][] = []
  for (const head of heads.sort((a, b) => a.station - b.station)) {
    const last = groups.at(-1)
    if (last && head.station - last[0].station <= repeatDistance) last.push(head)
    else groups.push([head])
  }
  const lights = groups.map((group) => {
    const batch = new Batch()
    for (const { p } of group) {
      const face = new Part(batch, p.x, p.y, p.z, p.yaw)
      lens(face, 3.18, red, kind.stop)
      face.detail(1, () => lens(face, 2.89, amber, kind.stop))
      face.detail(2, () => lens(face, 2.6, green, kind.go))
    }
    const { geometry, counts } = batch.build()
    const mesh = new Mesh(geometry, material)
    const station = group[0].station
    mesh.name = 'Grafenberg · Ampeln · ' + Math.round(station)
    mesh.visible = false
    root.add(mesh)
    const { center, radius } = geometry.boundingSphere!
    return { mesh, station, counts, center, range: (lensRange + radius) ** 2, requested: Infinity }
  })
  return {
    update(x: number, z: number, time: number, distance?: number) {
      for (let i = 0; i < lights.length; i++) {
        const light = lights[i]
        const { mesh, center, station, counts } = light
        mesh.visible = (x - center.x) ** 2 + (z - center.z) ** 2 < light.range
        if (!mesh.visible) {
          light.requested = Infinity
          continue
        }
        const ahead =
          distance === undefined ? 0 : wrap(station - distance + length / 2, length) - length / 2
        // The clock completes red-amber even at rest. Joining close to the
        // crossing or jumping ahead in a replay always lands on green.
        if (ahead > requestDistance) {
          light.requested = Infinity
          mesh.geometry.setDrawRange(0, counts[0])
        } else {
          light.requested = Math.min(light.requested, time)
          if (ahead > greenDistance && time - light.requested < redAmberSeconds)
            mesh.geometry.setDrawRange(0, counts[1])
          else mesh.geometry.setDrawRange(counts[1], counts[2] - counts[1])
        }
      }
    },
    dispose() {
      for (const { mesh } of lights) mesh.geometry.dispose()
    },
  }
}
