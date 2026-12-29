import {
  BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, type LoadingManager, type Material,
} from 'three'
import { cycleMark } from '../deichweg/cycleMark'
import { pavement } from '../deichweg/material'
import type { Circuit } from '../world/course'
import { bakedSurface, disposeGroup, StreetObjects, Surface } from '../world/geometry'
import { mix, offset, type Section, type XYZ } from '../world/path'
import type { Stage } from '../world/renderer'
import {
  bays, border, brink, face, laneEdge, lowerRoad, outlet, outletPath, pathEdge, reach, strength, wall,
} from './profile'
import { terraced, wallRange } from './terrace'

type Ground = (x: number, z: number) => number

// Detail levels, metres from the rider. A stronger device may raise them.
/** Single coping stones, treads and handrails. Beyond it the wall keeps its plain crown. */
export const detailRange = 85
/** The wall casts a shadow only inside the shadow map around the rider. */
const shadowRange = 39
/** Length of a coping stone. */
const slab = 1.24
/** Spacing of the cross-sections. */
const pitch = 4
/** A flight of stairs in the recess of the wall. `top` is the station of its upper end. */
const stairs = { tops: [bays[1].from, bays[2].from], risers: 16, tread: 0.34, landing: 1.5, head: 1.1, cheek: 0.34 }
export const stairLength = stairs.head + stairs.risers * stairs.tread + stairs.landing

/** Ribbon in the material of the lane, so gravel and asphalt keep one grain across the edge. */
class Ribbon {
  private positions: number[] = []
  private uv: number[] = []
  private paving: number[] = []
  private indices: number[] = []
  /** Two edges with their own height, u across and half width (or -1 for the verge). */
  add(rows: { left: XYZ; right: XYZ; u: [number, number]; half: number; s: number; surface: number }[]) {
    for (let i = 0; i < rows.length; i++) {
      const { left, right, u, half, s, surface } = rows[i]
      const n = this.positions.length / 3
      this.positions.push(left.x, left.y, left.z, right.x, right.y, right.z)
      this.uv.push(u[0], s, u[1], s)
      this.paving.push(half, surface, 0, 0, half, surface, 0, 0)
      if (i) this.indices.push(n - 2, n - 1, n + 1, n + 1, n, n - 2)
    }
  }
  build(root: Group, material: Material, name: string) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    geometry.setAttribute('paving', new Float32BufferAttribute(this.paving, 4))
    geometry.setIndex(this.indices)
    geometry.computeVertexNormals()
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    mesh.receiveShadow = true
    root.add(mesh)
    return mesh
  }
}

/** Ground taken by the walk, the wall and the lower road. Nothing may be planted there. */
export function promenadeClear(course: Circuit, ground: Ground) {
  if (!course.downtownRhine || !terraced(course, ground)) return () => false
  const rows: { p: Section; to: number }[] = []
  const first = bays[0].from,
    last = bays[bays.length - 1].to
  for (let back = first + outlet; back >= last - outlet; back -= 1) {
    const beside = back <= reach.from && back >= reach.to
    const to = beside ? brink(back) : outletPath(back).right
    rows.push({ p: course.at(course.length - back, 4.4), to: to + 0.4 })
  }
  return (x: number, z: number) =>
    rows.some(({ p, to }) => {
      const dx = x - p.x,
        dz = z - p.z
      if (Math.abs(dx * p.dx + dz * p.dz) > 0.6) return false
      const right = dz * p.dx - dx * p.dz
      return right > laneEdge && right < to
    })
}

/** Flood wall, footpath and lower road of the Rheinpark. Empty on the other laps and on fallback terrain. */
export function createGolzheim(course: Circuit, ground: Ground, manager?: LoadingManager): Stage {
  const root = new Group()
  root.name = 'Rheinpark Golzheim · Ufermauer'
  const parts: { group: Group; fine: Group; walls: Mesh[]; min: XYZ; max: XYZ }[] = []
  const built = course.downtownRhine && terraced(course, ground)
  if (built) {
    const path = pavement(cycleMark())
    path.name = 'Rheinpark · Schotter und Rheinweg'
    const stone = bakedSurface('masonry', 0.95, manager, 0xb9aa97)
    stone.userData.roadLight = true
    const metal = new MeshStandardMaterial({ roughness: 0.7, metalness: 0.2 })
    const at = (back: number) => course.at(course.length - back, 4.4)
    const top = (p: Section, right: number) => {
      const { x, z } = offset(p, right)
      return { x, y: ground(x, z), z }
    }
    for (const bay of bays) {
      const pieces = Math.max(1, Math.round((bay.from - bay.to) / 116))
      for (let i = 0; i < pieces; i++) {
        const from = mix(bay.from, bay.to, i / pieces),
          to = mix(bay.from, bay.to, (i + 1) / pieces)
        const group = new Group(),
          fine = new Group()
        const ribbon = new Ribbon(),
          mass = new Surface(4),
          crown = new Surface(4),
          rails = new StreetObjects()
        const spans = Math.ceil((from - to) / pitch)
        const stops = Array.from({ length: spans + 1 }, (_, k) => k / spans)
        // Where the walk leaves the natural ground at either end, four-metre chords would dip below it.
        const quarters = [0.25, 0.5, 0.75]
        if (bay === bays[0] && !i) stops.splice(1, 0, ...quarters.map((q) => q / spans))
        if (bay === bays[bays.length - 1] && i === pieces - 1)
          stops.splice(-1, 0, ...quarters.map((q) => 1 - (1 - q) / spans))
        const n = stops.length - 1
        const rows = stops.map((stop) => {
          const back = mix(from, to, stop)
          const p = at(back),
            f = face(back, bay)
          return { back, p, f, s: p.distance, w: strength(back) }
        })

        // Where the walk meets the natural ground at either end, one centimetre keeps both apart.
        const clear = (back: number) =>
          0.01 * Math.max(0, 1 - Math.min(bays[0].from - back, back - bays[bays.length - 1].to) / pitch)
        // Lawn strip and footpath up to the inner face of the wall.
        ribbon.add(
          rows.map(({ back, p, s }) => {
            const e = pathEdge(back) + 0.12
            const raised = (right: number) => {
              const q = top(p, right)
              return { ...q, y: q.y + clear(back) }
            }
            return { left: raised(laneEdge + 0.004), right: raised(e), u: [0.35, e - laneEdge + 0.35], half: -1, s, surface: -1 }
          }),
        )
        for (const [a, b] of [[0, 0.5], [0.5, 1]])
          ribbon.add(
            rows.map(({ back, p, f, s }) => {
              const l = pathEdge(back),
                r = f - wall.depth + 0.04,
                half = (r - l) / 2
              const point = (t: number) => {
                const q = top(p, mix(l, r, t))
                return { ...q, y: q.y + 0.012 + clear(back) }
              }
              return { left: point(a), right: point(b), u: [mix(-half, half, a), mix(-half, half, b)], half, s, surface: -2 }
            }),
          )

        // Past either end of the wall the footpath swings back to the lane on the natural ground.
        for (const [end, open] of [[from + outlet, bay === bays[0] && !i], [to, bay === bays[bays.length - 1] && i === pieces - 1]] as const) {
          if (!open) continue
          const swing = Array.from({ length: outlet + 1 }, (_, k) => {
            const back = end - k
            const p = at(back),
              beside = Math.min(Math.abs(back - from), Math.abs(back - to))
            // Clear of the terrain, level with the last row beside the wall.
            const lift = 0.022 + 0.01 * Math.min(1, beside / 2)
            const level = top(p, laneEdge).y
            const point = (right: number, up: number) => {
              const q = top(p, right)
              return { ...q, y: Math.max(q.y, level) + up }
            }
            return { p, ...outletPath(back), lift, point }
          })
          ribbon.add(
            swing.map(({ p, left, lift, point }) => ({
              left: point(laneEdge + 0.004, lift - 0.012), right: point(left + 0.02, lift - 0.012),
              u: [0.35, left - laneEdge + 0.35], half: -1, s: p.distance, surface: -1,
            })),
          )
          for (const [a, b] of [[0, 0.5], [0.5, 1]])
            ribbon.add(
              swing.map(({ p, left, right, lift, point }) => {
                const half = (right - left) / 2
                return {
                  left: point(mix(left, right, a), lift), right: point(mix(left, right, b), lift),
                  u: [mix(-half, half, a), mix(-half, half, b)], half, s: p.distance, surface: -2,
                }
              }),
            )
          // Grown-over edge down into the lawn.
          ribbon.add(
            swing.map(({ p, right, lift, point }) => {
              const foot = top(p, right + 0.3)
              return { left: point(right, lift), right: { ...foot, y: foot.y - 0.05 }, u: [0.2, 0.5], half: -1, s: p.distance, surface: -1 }
            }),
          )
        }

        // First offset below the wall. Where two bays meet, the further face decides,
        // or the lower road would climb to the walk beside the stairs.
        const river = (p: Section, f: number) => Math.max(f, face(course.length - p.distance)) + 0.15

        // Lower road and its sett border, laid on the cut terrain.
        const street = rows.filter(({ w }) => w > 0.02)
        const low = (p: Section, right: number, f: number) => {
          const q = top(p, Math.max(right, river(p, f)))
          return { ...offset(p, right), y: q.y + 0.1 }
        }
        const shares = [0, 0.25, 0.6, 1]
        for (let j = 1; j < shares.length; j++)
          ribbon.add(
            street.map(({ back, p, f, s, w }) => {
              const road = lowerRoad(back)
              const l = mix(road.left, f, w),
                half = (road.right - l) / 2
              const point = (t: number) => low(p, mix(l, road.right, t), f)
              const across = (t: number) => mix(-half, half, t)
              return {
                left: point(shares[j - 1]),
                right: point(shares[j]),
                u: [across(shares[j - 1]), across(shares[j])],
                half,
                s,
                surface: 0.45,
              }
            }),
          )
        for (let k = 1; k < street.length; k++) {
          const a = street[k - 1],
            b = street[k]
          const [l, r] = [a, b].map(({ back, p, f, w }) => {
            const inner = lowerRoad(back).right
            const outer = inner + (border + 0.2) * w
            return { inner: low(p, inner, f), outer: { ...low(p, outer, f), y: low(p, outer, f).y - 0.06 } }
          })
          mass.quad(l.inner, l.outer, r.outer, r.inner, 0, a.s, border, b.s - a.s, 1.1)
        }

        // The wall: river face, inner face of the parapet and a plain crown.
        const height = (r: (typeof rows)[number]) => top(r.p, r.f - wall.depth - 0.05).y + wall.parapet
        for (let k = 1; k < rows.length; k++) {
          const a = rows[k - 1],
            b = rows[k]
          const [ha, hb] = [height(a), height(b)]
          const [ga, gb] = [a, b].map(({ p, f }) => top(p, river(p, f)).y - 0.5)
          const edge = (r: typeof a, out: number, y: number) => ({ ...offset(r.p, r.f + out), y })
          mass.vertical(edge(a, 0, ga), edge(a, 0, ha), edge(b, 0, hb), edge(b, 0, gb), a.s, b.s, 0.92)
          const inside = -wall.depth
          mass.vertical(edge(b, inside, hb - 1.3), edge(b, inside, hb), edge(a, inside, ha), edge(a, inside, ha - 1.3), b.s, a.s, 1.02)
          mass.quad(edge(a, inside, ha), edge(a, 0, ha), edge(b, 0, hb), edge(b, inside, hb), 0, a.s, wall.depth, b.s - a.s, 1.12)
          // Coping stones with open joints. They cover the plain crown near the rider.
          const count = Math.max(1, Math.round((b.s - a.s) / slab))
          for (let m = 0; m < count; m++) {
            const joint = 0.006 / (b.s - a.s)
            const [u, v] = [m / count + joint, (m + 1) / count - joint]
            const seed = Math.abs(Math.sin((a.s + m * slab) * 12.9898) * 43758.5453) % 1
            const tint = 1.1 + 0.28 * seed,
              lift = 0.055 + 0.012 * seed
            const corner = (t: number, out: number, up: number) => {
              const q = edge(a, out, ha),
                r = edge(b, out, hb)
              return { x: mix(q.x, r.x, t), y: mix(q.y, r.y, t) + up, z: mix(q.z, r.z, t) }
            }
            const l = -wall.depth - 0.035,
              r = 0.035,
              foot = -0.075
            const [s, len] = [a.s + u * (b.s - a.s), (v - u) * (b.s - a.s)]
            const side = (p: XYZ, q: XYZ, c: XYZ, d: XYZ, width: number, shade: number) =>
              crown.quad(p, q, c, d, s, seed * 4, width, 0.13, tint * shade)
            crown.quad(corner(u, l, lift), corner(u, r, lift), corner(v, r, lift), corner(v, l, lift), seed * 4, s, r - l, len, tint)
            side(corner(v, l, foot), corner(u, l, foot), corner(u, l, lift), corner(v, l, lift), len, 0.9)
            side(corner(u, r, foot), corner(v, r, foot), corner(v, r, lift), corner(u, r, lift), len, 0.9)
            side(corner(u, l, foot), corner(u, r, foot), corner(u, r, lift), corner(u, l, lift), r - l, 0.6)
            side(corner(v, r, foot), corner(v, l, foot), corner(v, l, lift), corner(v, r, lift), r - l, 0.6)
          }
        }
        // Close both ends of a bay. At the stairs this is the end of the parapet.
        for (const [r, open] of [[rows[0], i === 0], [rows[n], i === pieces - 1]] as const) {
          if (!open) continue
          const h = height(r),
            g = top(r.p, river(r.p, r.f)).y - 0.5
          const a = offset(r.p, r.f - wall.depth),
            b = offset(r.p, r.f)
          mass.vertical({ ...a, y: g }, { ...a, y: h }, { ...b, y: h }, { ...b, y: g }, 0, wall.depth, 0.96)
        }

        const flight = stairs.tops.find((s) => s === to)
        if (flight !== undefined) steps(flight)
        /** Two flights down along the wall, facing downstream, in the recess before the next bay. */
        function steps(end: number) {
          const outer = bays[bays.indexOf(bay) + 1].face[0][1]
          const inner = face(end, bay)
          const p = at(end)
          const upper = top(p, inner - 0.6).y
          const foot = top(at(end + stairLength), outer - 0.2).y + 0.1
          const rise = (upper - foot) / stairs.risers
          // Along the straight chord of the wall. `along` counts down the stairs.
          const point = (along: number, right: number, y: number) => ({ ...offset(p, right, 0, -along), y })
          const l = inner - 0.1,
            r = outer
          const block = (u: number, v: number, y: number, tint: number, target: Surface) => {
            target.quad(point(v, l, y), point(v, r, y), point(u, r, y), point(u, l, y), l, u, r - l, v - u, tint)
            target.quad(point(v, l, y - rise - 0.02), point(v, r, y - rise - 0.02), point(v, r, y), point(v, l, y), l, y, r - l, rise, tint * 0.7)
          }
          let u = 0,
            y = upper
          block(0, stairs.head, y, 1.25, mass)
          u = stairs.head
          const profile: [number, number][] = [[0, y], [u, y]]
          for (let k = 1; k < stairs.risers; k++) {
            y -= rise
            const v = u + stairs.tread + (k === stairs.risers / 2 ? stairs.landing : 0)
            block(u, v, y, 1.2 + 0.1 * (k % 2), mass)
            u = v
            profile.push([u, y])
          }
          // Solid cheek on the road side, with a handrail.
          for (let k = 1; k < profile.length; k++) {
            const [u0, y0] = profile[k - 1],
              [u1, y1] = profile[k]
            for (const out of [r, r - stairs.cheek])
              mass.vertical(point(u0, out, foot - 0.4), point(u0, out, y0 + 0.24), point(u1, out, y1 + 0.24), point(u1, out, foot - 0.4), u0, u1, 0.95)
            mass.quad(point(u1, r - stairs.cheek, y1 + 0.24), point(u1, r, y1 + 0.24), point(u0, r, y0 + 0.24), point(u0, r - stairs.cheek, y0 + 0.24), 0, u0, stairs.cheek, u1 - u0, 1.15)
          }
          const last = profile[profile.length - 1]
          mass.vertical(point(last[0], r - stairs.cheek, foot - 0.4), point(last[0], r - stairs.cheek, last[1] + 0.24), point(last[0], r, last[1] + 0.24), point(last[0], r, foot - 0.4), 0, stairs.cheek, 0.92)
          mass.vertical(point(0, l, foot - 0.4), point(0, l, upper), point(0, r, upper), point(0, r, foot - 0.4), l, r, 0.92)
          const posts = [profile[1], profile[stairs.risers / 2 + 1], last]
          posts.forEach(([v, h], k) => {
            const hand = point(v, r - stairs.cheek / 2, h + 1.02)
            rails.beam(point(v, r - stairs.cheek / 2, h + 0.2), hand, 0.021, 0x3b4244)
            if (k) rails.beam(point(posts[k - 1][0], r - stairs.cheek / 2, posts[k - 1][1] + 1.02), hand, 0.024, 0x3b4244)
          })
        }

        ribbon.build(group, path, 'Rheinpark · Wege')
        const walls = [mass.build(group, stone, 'Rheinpark · Ufermauer')!]
        walls.push(crown.build(fine, stone, 'Rheinpark · Mauerabdeckung')!)
        rails.build(fine, metal, false)
        group.add(fine)
        root.add(group)
        const boxes = walls[0].geometry
        boxes.computeBoundingBox()
        parts.push({ group, fine, walls, min: boxes.boundingBox!.min, max: boxes.boundingBox!.max })
      }
    }
  }
  function update(x: number, z: number) {
    for (const { group, fine, walls, min, max } of parts) {
      const d = Math.hypot(Math.max(0, min.x - x, x - max.x), Math.max(0, min.z - z, z - max.z))
      group.visible = d < wallRange
      fine.visible = d < detailRange
      for (const mesh of walls) mesh.castShadow = d < shadowRange
    }
  }
  update(course.points[0].x, course.points[0].z)
  return {
    root,
    update,
    dispose() {
      disposeGroup(root)
      parts.length = 0
    },
  }
}
