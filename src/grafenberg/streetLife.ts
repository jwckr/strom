import { DoubleSide, Group, Mesh, ShapeUtils, Vector2 } from 'three'
import { kind, Part, Sections, streetMaterial } from '../paderborn/life/kit'
import type { Batch, P } from '../messe/geometry'
import type { Circuit } from '../world/course'
import { offset, Path, type Section, type XYZ } from '../world/path'
import type { Field } from './field'
import { tramIsland } from './tramIslands'
import { crossingIsland } from './islandCrossings'
import { terrainProjector } from './paths'
import { simrock, simrockSleepers } from './simrock'
import { profile } from './road'
import { greenWave, signal, type SignalHead } from './signals'
import { frontages, plotLift, plotTriangles, yardLift } from './pathsLawns'
import data from './streets.json'

const block = 180
const ranges = [28, 85, 255]
const shadows = 38
const steel = 0x626963
const dark = 0x282e2d

/** A single step-through frame in the reserved space between the two stands. */
function bicycle(p: Part) {
  const x = 0.32
  const rim = (v: number, i: number): P => [
    x,
    0.34 + 0.32 * Math.sin((i * Math.PI) / 6),
    v + 0.32 * Math.cos((i * Math.PI) / 6),
  ]
  const rear: P = [x, 0.34, 0.5],
    hub: P = [x, 0.31, 0.06],
    seat: P = [x, 0.89, 0.16]
  const front: P = [x, 0.34, -0.5],
    bar: P = [x, 0.95, -0.36]
  for (const z of [-0.5, 0.5])
    for (let i = 0; i < 12; i++) {
      p.beam(rim(z, i), rim(z, i + 1), 0.032, dark)
      if (i < 6) p.detail(2, () => p.beam(rim(z, i), rim(z, i + 6), 0.006, steel))
    }
  for (const [a, b] of [
    [rear, hub],
    [rear, seat],
    [seat, hub],
    [front, bar],
    [hub, [x, 0.74, -0.41] as P],
  ])
    p.beam(a, b, 0.035, 0x904835)
  p.box(x, 0.89, 0.17, 0.14, 0.05, 0.23, dark)
  p.box(x, 0.95, -0.36, 0.51, 0.035, 0.035, steel)
}

function fitting(p: Part, type: number) {
  switch (type) {
    case 0:
      p.round(
        0,
        0,
        [
          [-0.22, 0.065],
          [0.83, 0.06],
          [0.88, 0.04],
        ],
        dark,
      )
      p.detail(1, () =>
        p.round(
          0,
          0,
          [
            [0.64, 0.064],
            [0.74, 0.064],
          ],
          0xece9df,
        ),
      )
      break
    case 1:
      p.box(0, -0.23, 0.21, 0.064, 1.31, 0.064, steel)
      p.round(
        0,
        0,
        [
          [0.31, 0.16],
          [0.91, 0.195],
        ],
        0x586462,
      )
      p.detail(1, () => {
        p.round(
          0,
          0,
          [
            [0.91, 0.2],
            [0.96, 0.19],
          ],
          dark,
        )
        p.round(
          0,
          0,
          [
            [1.04, 0.21],
            [1.09, 0.13],
          ],
          steel,
        )
      })
      break
    case 2:
      p.box(0, -0.25, 0, 0.12, 1.08, 0.12, steel)
      p.box(0, 0.83, 0, 0.61, 0.7, 0.38, 0xf1bc1c)
      p.detail(1, () => {
        p.box(0, 1.36, -0.2, 0.45, 0.044, 0.037, dark)
        p.box(0, 1.04, -0.195, 0.23, 0.16, 0.015, 0xeeeada)
      })
      break
    case 3:
      for (const x of [-0.45, 0.45]) {
        for (const z of [-0.39, 0.39]) p.beam([x, -0.23, z], [x, 0.77, z], 0.045, steel)
        p.beam([x, 0.75, -0.4], [x, 0.75, 0.4], 0.046, steel)
        p.detail(1, () => p.beam([x, 0.47, -0.4], [x, 0.47, 0.4], 0.035, steel))
      }
      if (Math.round(p.x * 10) % 3) p.detail(1, () => bicycle(p))
      break
  }
}

function path(flat: number[]) {
  const points = []
  for (let i = 0; i < flat.length; i += 2) points.push({ x: flat[i] / 10, z: flat[i + 1] / 10, y: 0 })
  return new Path(points, false)
}

function segments(points: number[], spacing: number, visit: (a: Section, b: Section) => void) {
  const sections = path(points).sections(spacing, 1)
  for (let i = 1; i < sections.length; i++) visit(sections[i - 1], sections[i])
}

function finish(batch: Batch, lift: number, color: number, material: number) {
  const point = (p: XYZ): P => [p.x, p.y + lift, p.z]
  return {
    add(face: XYZ[]) {
      // A clipped terrain triangle is planar. Share each pair of
      // triangles as a quad in the street furniture buffer.
      const a = point(face[0])
      for (let i = 2; i < face.length; i += 2)
        batch.face(
          a,
          point(face[i - 1]),
          point(face[i]),
          face[i + 1] ? point(face[i + 1]) : null,
          color,
          material,
        )
    },
  }
}

function island(batch: Batch, ground: Field['ground'], flat: number[]) {
  const polygon = path(flat).points.map((p) => new Vector2(p.x, p.z))
  const triangles = ShapeUtils.triangulateShape(polygon, [])
  const at = (p: Vector2): P => [p.x, ground(p.x, p.y) + plotLift[1], p.y]
  function triangle(a: Vector2, b: Vector2, c: Vector2): void {
    const u = a.distanceToSquared(b),
      v = b.distanceToSquared(c),
      w = c.distanceToSquared(a)
    if (Math.max(u, v, w) > 16) {
      if (v > u && v >= w) return triangle(b, c, a)
      if (w > u) return triangle(c, a, b)
      const mid = a.clone().lerp(b, 0.5)
      triangle(a, mid, c)
      triangle(mid, b, c)
    } else batch.face(at(a), at(c), at(b), null, 0xb5b0a2, kind.slabs)
  }
  for (const [a, b, c] of triangles) triangle(polygon[a], polygon[b], polygon[c])
  for (const [i, p] of polygon.entries()) {
    const a = at(p),
      b = at(polygon[(i + 1) % polygon.length])
    batch.face(a, b, [b[0], b[1] - 0.18, b[2]], [a[0], a[1] - 0.18, a[2]], 0x8e887b)
  }
}

function garage(batch: Batch, ground: Field['ground'], height: number, points: number[]) {
  const ring = path(points).points.map((p) => new Vector2(p.x, p.z))
  const y = ring.map((p) => ground(p.x, p.y))
  const base = Math.min(...y) - 0.25,
    top = Math.max(...y) + height / 10
  const roof = (p: Vector2): P => [p.x, top, p.y]
  for (const [a, b, c] of ShapeUtils.triangulateShape(ring, []))
    batch.face(roof(ring[a]), roof(ring[c]), roof(ring[b]), null, steel)
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length]
    batch.wall([p.x, p.y], [q.x, q.y], base, top - 0.13, 0xb9ac98, kind.stone)
    batch.wall([p.x, p.y], [q.x, q.y], top - 0.13, top, 0x706961)
  })
}

export function streetLife(course: Circuit, field: Field) {
  const { ground } = field
  const root = new Group()
  root.name = 'Grafenberg · Straßenraum'
  const cells = new Sections(block)
  const at = (x: number, z: number) => cells.at(course.project({ x, z }).distance)
  const heads: SignalHead[] = []
  for (const [type, dx, dz, yaw] of data.furniture) {
    const x = dx / 10,
      z = dz / 10
    const { distance } = course.project({ x, z })
    const part = new Part(cells.at(distance), x, ground(x, z) + 0.05, z, yaw)
    if (type === 4) signal(heads, course, part, distance)
    else fitting(part, type)
  }
  for (const [height, ...points] of data.garages)
    garage(at(points[0] / 10, points[1] / 10), ground, height, points)
  const project = terrainProjector(field)
  for (const [type, ...points] of data.plots) {
    const batch = at(points[0] / 10, points[1] / 10)
    if (type === 1) {
      if (!crossingIsland(points)) island(batch, ground, points)
      continue
    }
    if (type === 2 && tramIsland(points, batch, project)) continue
    const color = type === 0 ? 0x787777 : type === 2 ? 0x889352 : 0xb4a693
    const material = type === 0 ? kind.matt : type === 2 ? kind.lawn : kind.slabs
    const surface = finish(batch, plotLift[type], color, material)
    for (const outline of plotTriangles(points)) project(outline, surface)
  }
  frontages(course, (s, green, outline) => {
    project(
      outline,
      finish(cells.at(s), yardLift, green ? 0x87964e : 0xb1a696, green ? kind.lawn : kind.slabs),
    )
  })
  for (const points of data.hedges) {
    const batch = at(points[0] / 10, points[1] / 10)
    segments(points, 1.4, (a, b) => {
      const h = ground(a.x, a.z),
        k = ground(b.x, b.z)
      const high = 1.15 + 0.042 * Math.sin(a.distance * 1.4)
      const ends = [-0.36, 0.36].map((r) => {
        const u = offset(a, r),
          v = offset(b, r)
        const p: P = [u.x, h + high, u.z],
          q: P = [v.x, k + high, v.z]
        batch.face([u.x, h - 0.18, u.z], [v.x, k - 0.18, v.z], q, p, 0x546537, kind.leaf)
        return [p, q]
      })
      batch.face(ends[0][0], ends[0][1], ends[1][1], ends[1][0], 0x748344, kind.leaf)
    })
  }
  // Keep the side branch in its own cell, outside the loop's station
  // numbers. The crossing retains its original visibility and shadow bounds.
  const branch = cells.at(-1)
  const layer = (lift: number, color: number) => finish(branch, lift, color, kind.matt)
  simrock(ground, project, layer)
  branch.level = 1
  simrockSleepers(project, layer)
  branch.level = 0

  // The mapped axes carry a 1435 mm gauge. Keep the flange groove and rail
  // head flush at crossings, including where tracks pass under the bike.
  for (const line of data.rails) {
    const rows = path(line)
      .sections(1.8, 1)
      .map((p) => {
        const { distance } = course.project(p)
        const lane = course.at(distance, 3.8)
        const section = profile(distance)
        const rail = (r: number): P => {
          const { x, z } = offset(p, r)
          const side = (z - lane.z) * lane.dx - (x - lane.x) * lane.dz
          const edge = section[side < 0 ? 1 : 2] / 10
          // Start the descent to the side street outside the lane. An abrupt
          // change in height would bury the last part of a crossing rail.
          const slope = Math.min(1, Math.max(0, (Math.abs(side) - edge - 0.65) / 1.8))
          return [x, ground(x, z) + 0.106 - slope * 0.04, z]
        }
        return {
          distance,
          // Gauge is measured between the running faces. The groove lies
          // inside each head, with a narrow seal against the asphalt outside.
          rails: [-1, 1].map((side) => [-0.042, 0, 0.055, 0.08].map((dr) => rail(side * (0.7175 + dr)))),
        }
      })
    for (let i = 1; i < rows.length; i++) {
      const batch = cells.at(rows[i].distance)
      for (const [j, [a, b, c, d]] of rows[i - 1].rails.entries()) {
        const [u, v, w, x] = rows[i].rails[j]
        batch.face(a, b, v, u, 0x242524)
        batch.face(b, c, w, v, 0x737777)
        batch.face(c, d, x, w, 0x373734)
      }
    }
  }
  const { material, setDusk } = streetMaterial()
  material.name = root.name
  material.side = DoubleSide
  const sections = cells.build(root, material, root.name, ranges, shadows)
  // The slab shader uses metre coordinates. Keep the joints continuous
  // across clipped triangles instead of restarting the bond at every cut.
  for (const mesh of root.children) {
    if (!(mesh instanceof Mesh)) continue
    const { position, surface } = mesh.geometry.attributes
    for (let i = 0; i < position.count; i++)
      if (surface.getZ(i) === kind.slabs) surface.setXY(i, position.getX(i), position.getZ(i))
  }
  const wave = greenWave(heads, root, material, course.length)
  return {
    root,
    update(x: number, z: number, time = 0, distance?: number) {
      sections.update(x, z)
      wave.update(x, z, time, distance)
    },
    setDusk,
    dispose() {
      root.removeFromParent()
      wave.dispose()
      sections.dispose()
      material.dispose()
      root.clear()
    },
  }
}
