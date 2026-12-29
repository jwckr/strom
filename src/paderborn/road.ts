import * as T from 'three'
import type { Circuit } from '../world/course'
import { bakedVariants, disposeGroup, StreetObjects, Surface } from '../world/geometry'
import { offset } from '../world/path'
import { EDGE, laneAt, lanes } from './lanes'
import { grain } from './terrain'

export function town(s: number) {
  return (
    s < 3590 ||
    (s > 8070 && s < 9080) ||
    (s > 13640 && s < 15160) ||
    (s > 17220 && s < 18190) ||
    s > 20450
  )
}

const KERB = 0.15

/** The riding line, finish and oncoming bikes share the same level strip, two metres
 * to each side. Everything beyond it follows the surveyed cross-section in `lanes`. */
export function createValleyRoad(course: Circuit, manager?: T.LoadingManager) {
  const root = new T.Group()
  root.name = 'Paderborn · Fahrbahn'
  const lane = laneAt(course.length)
  const [asphalt, track] = bakedVariants('asphalt', manager, [0.3], [0.42])
  const [setts, slabs] = bakedVariants('setts', manager, [0.3, 0xf6efe6], [0.16])
  const materials = {
    asphalt,
    track,
    setts,
    slabs,
    granite: new T.MeshStandardMaterial({
      color: 0x9d9a92,
      map: grain(61, 0.3),
      side: T.DoubleSide,
      roughness: 0.86,
      vertexColors: true,
    }),
    verge: new T.MeshStandardMaterial({
      color: 0x8f8a63,
      map: grain(117, 0.67),
      side: T.DoubleSide,
      vertexColors: true,
    }),
    paint: new T.MeshStandardMaterial({ color: 0xe4e1d6, side: T.DoubleSide, roughness: 0.9 }),
  }
  type Name = keyof typeof materials
  const names: Record<Name, string> = {
    asphalt: 'Asphalt',
    track: 'Wirtschaftsweg',
    setts: 'Pflaster',
    slabs: 'Gehweg',
    granite: 'Bordstein und Rinne',
    verge: 'Bankett',
    paint: 'Markierungen',
  }
  const repeat: Record<Name, number> = {
    asphalt: 4,
    track: 5,
    setts: 3,
    slabs: 1.6,
    granite: 2,
    verge: 4,
    paint: 1,
  }
  // The shared texture shows fresh, dark asphalt. The aerial image of Paderborn does not.
  materials.asphalt.color.setRGB(1.5, 1.42, 1.3)
  materials.track.color.setRGB(2.5, 2.25, 1.9)
  for (const mat of Object.values(materials)) mat.userData.roadLight = true
  // The posts start exactly at each surveyed end. Split the strip there too,
  // so even the first and last post of a bridge stand on its deck.
  const bands = course.sections(1.75, 3.8)
  for (const { from, to } of course.geography.spans) bands.push(course.at(from, 3.8), course.at(to, 3.8))
  for (const [from] of lanes) if (from) bands.push(course.at(from, 3.8))
  bands.sort((a, b) => a.distance - b.distance)
  for (let from = 0; from < bands.length - 1; from += 384) {
    const mesh = Object.fromEntries(
      Object.keys(materials).map((name) => [name, new Surface(repeat[name as Name])]),
    ) as Record<Name, Surface>
    for (let i = from; i < Math.min(from + 384, bands.length - 1); i++) {
      const a = bands[i],
        b = bands[i + 1],
        s = (a.distance + b.distance) / 2
      if (b.distance - a.distance < 1e-6) continue
      const bridge = course.viaduct(s)
      const mid = lane(s)
      const [p, q] = [lane(a.distance + 1e-4), lane(b.distance - 1e-4)]
      /** A band whose two edges may move between the stations. */
      const ribbon = (
        to: Surface,
        [a0, a1]: readonly [number, number],
        [b0, b1]: readonly [number, number],
        inner = 0,
        outer = inner,
        tint = 1,
        tintEnd = tint,
      ) => {
        if (Math.abs(a1 - a0) + Math.abs(b1 - b0) < 0.02) return
        to.quad(
          offset(a, a0, inner),
          offset(a, a1, outer),
          offset(b, b1, outer),
          offset(b, b0, inner),
          a0,
          a.distance,
          a1 - a0,
          b.distance - a.distance,
          tint,
          tintEnd,
        )
      }
      const paved = mid.kind === 'square' || mid.kind === 'park'
      const top = paved ? mesh.setts : mid.kind === 'lane' ? mesh.track : mesh.asphalt
      const limit = bridge ? 3.6 : EDGE
      const l0 = Math.min(p.left, limit),
        l1 = Math.min(q.left, limit),
        r0 = Math.min(p.right, limit),
        r1 = Math.min(q.right, limit)
      // Short transverse intervals keep the road level through banked S-bends.
      ribbon(top, [-2, 0], [-2, 0])
      ribbon(top, [0, 2], [0, 2])
      ribbon(top, [-l0, -2], [-l1, -2])
      ribbon(top, [2, r0], [2, r1])
      if (bridge) {
        mesh.slabs.strip(a, b, 3.8, -3.8, -0.36, -0.36, 0.5)
        for (const end of [a, b]) {
          if (course.viaduct(end.distance - 0.01) && course.viaduct(end.distance + 0.01)) continue
          mesh.slabs.vertical(
            offset(end, -3.8),
            offset(end, -3.8, -0.36),
            offset(end, 3.8, -0.36),
            offset(end, 3.8),
            0,
            7.6,
            0.66,
          )
        }
        for (const r of [-3.8, 3.8])
          mesh.slabs.vertical(
            offset(a, r),
            offset(a, r, -0.36),
            offset(b, r, -0.36),
            offset(b, r),
            a.distance,
            b.distance,
            0.6,
          )
      }
      for (const sign of [-1, 1] as const) {
        const e0 = sign < 0 ? l0 : r0,
          e1 = sign < 0 ? l1 : r1
        const walk = sign < 0 ? mid.walkLeft : mid.walkRight
        const span = (from: number, to: number, end: number, far: number) =>
          [
            [sign * from, sign * to],
            [sign * end, sign * far],
          ] as const
        const kerbed = bridge || walk > 0.5
        const outer = bridge ? 3.8 : kerbed || mid.kind === 'square' ? EDGE : 0
        if (kerbed && e0 < outer - KERB) {
          // Damp gutter, then a kerb flush with the pavement. The step itself stays below
          // the resolution of the ride and would lift the banners of the finish line.
          const gutter = 0.24
          ribbon(mesh.granite, ...span(e0, e0 + gutter, e1, e1 + gutter), 0, 0, 0.62, 0.7)
          ribbon(
            mesh.granite,
            ...span(e0 + gutter, e0 + gutter + KERB, e1 + gutter, e1 + gutter + KERB),
            0,
            0.004,
          )
          ribbon(
            mesh.slabs,
            ...span(e0 + gutter + KERB, outer, e1 + gutter + KERB, outer),
            0.004,
            0,
            0.92,
            1,
          )
        } else if (!kerbed && mid.kind !== 'square') {
          // Worn edge and a narrow strip of trodden grass. The terrain takes over beyond it.
          const shoulder = mid.kind === 'street' ? 0.5 : 0.38
          ribbon(mesh.verge, ...span(e0, e0 + shoulder, e1, e1 + shoulder), 0, -0.065, 1, 0.8)
        }
        if (bridge) continue
        const rim0 = outer || e0 + 0.4,
          rim1 = outer || e1 + 0.4
        const edge = kerbed || mid.kind === 'square' ? mesh.slabs : mesh.verge
        const drop = outer ? 0 : -0.065
        ribbon(edge, ...span(rim0, rim0 + 0.27, rim1, rim1 + 0.27), drop, -0.22, 0.9, 0.75)
      }
      const middle = (mid.right - mid.left) / 2
      if (mid.lines && i % 5 < 2) mesh.paint.strip(a, b, middle - 0.06, middle + 0.06, 0.008)
      if (mid.lines === 2)
        for (const r of [-mid.left + 0.22, mid.right - 0.22])
          mesh.paint.strip(a, b, r - 0.06, r + 0.06, 0.008)
    }
    for (const name of Object.keys(materials) as Name[])
      mesh[name].build(root, materials[name], names[name])
  }
  return {
    root,
    // Crossings borrow the same asphalt until this world is retired.
    asphalt,
    update() {},
    dispose() {
      disposeGroup(root)
    },
  }
}

/** Railings of the bridges over the Alme and the railway. */
export function railings(course: Circuit) {
  const root = new T.Group()
  root.name = 'Paderborn · Brückengeländer'
  const posts = new StreetObjects()
  for (const { from, to } of course.geography.spans) {
    const n = Math.ceil((to - from) / 2)
    for (const r of [-3.6, 3.6])
      for (let i = 0; i < n; i++) {
        const a = course.at(from + ((to - from) * i) / n),
          b = course.at(from + ((to - from) * (i + 1)) / n)
        posts.beam(offset(a, r, -0.23), offset(a, r, 1.14), 0.045, 0x475358, false)
        for (const h of [0.31, 0.72, 1.12])
          posts.beam(offset(a, r, h), offset(b, r, h), h === 1.12 ? 0.055 : 0.023, 0x5b6568)
        if (i === n - 1) posts.beam(offset(b, r, -0.23), offset(b, r, 1.14), 0.045, 0x475358, false)
      }
  }
  posts.build(root, new T.MeshStandardMaterial({ roughness: 0.7 }))
  return {
    root,
    update() {},
    dispose() {
      disposeGroup(root)
    },
  }
}
