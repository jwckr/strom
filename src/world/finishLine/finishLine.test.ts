import { createLakeRoad } from '../../paderborn/lakeRoad'
import { createValleyRoad } from '../../paderborn/road'
import { createHillRoad } from '../../grafenberg/road'
import { type Mesh, Raycaster, Texture, TextureLoader, Vector3 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDikeRoad } from '../../deichweg'
import { createHavelweg } from '../../havelweg'
import * as northern from '../../long-course'
import { circuits, type Circuit } from '../course'
import { horizontal, offset, type XYZ } from '../path'
import { photoRoom } from '../photoCamera'
import { rideCamera } from '../rideCamera'
import { createRoad } from '../road'
import { createFinishLine, range } from './index'
import { banner, placement, readMounts, slip, type Ground } from './placement'
import { mounts } from './mounts'
import { terrain } from './terrain.fixture'
import { trafficSpace } from './traffic.fixture'

const courses = Object.values(circuits)
const grounds = new Map<string, Promise<Ground>>()
/** The terrain without the data package. It needs no files. */
function basic(course: Circuit) {
  const { id } = course
  if (!grounds.has(id)) grounds.set(id, terrain(course, 'Rückfall'))
  return grounds.get(id)!
}
afterEach(() => vi.restoreAllMocks())

function lateral(course: Circuit, metres: number, eye: XYZ) {
  const p = course.at(metres, 3.8)
  const along = (eye.x - p.x) * p.dx + (eye.z - p.z) * p.dz
  return { along, right: (eye.z - p.z) * p.dx - (eye.x - p.x) * p.dz, up: eye.y - p.y }
}

/** Triangles of the real pavement around the given places, found in one pass. */
function pavement(course: Circuit) {
  vi.spyOn(TextureLoader.prototype, 'load').mockImplementation(() => new Texture<HTMLImageElement>())
  const road =
    course.id === 'seentour'
      ? createLakeRoad(course)
      : course.id === 'haxterberg'
        ? createValleyRoad(course)
        : course.id === 'grafenberg'
          ? createHillRoad(course)
          : course.id === 'havel'
            ? createHavelweg(course, () => -3)
            : course.id === 'long'
              ? createDikeRoad(northern, () => -3)
              : createRoad(course, () => -3)
  const triangles = new Map<string, number[][]>()
  const key = (x: number, z: number) => Math.floor(x / 8) + ',' + Math.floor(z / 8)
  road.root.traverse((node) => {
    const mesh = node as Mesh
    if (!mesh.isMesh || (course.downtownRhine && mesh.name !== 'Radweg')) return
    const { position } = mesh.geometry.attributes
    const index = mesh.geometry.index!
    for (let i = 0; i < index.count; i += 3) {
      const t = [0, 1, 2].flatMap((k) => {
        const v = index.getX(i + k)
        return [position.getX(v), position.getY(v), position.getZ(v)]
      })
      const xs = [t[0], t[3], t[6]],
        zs = [t[2], t[5], t[8]]
      for (let x = Math.floor(Math.min(...xs) / 8); x <= Math.floor(Math.max(...xs) / 8); x++)
        for (let z = Math.floor(Math.min(...zs) / 8); z <= Math.floor(Math.max(...zs) / 8); z++) {
          const list = triangles.get(x + ',' + z)
          if (list) list.push(t)
          else triangles.set(x + ',' + z, [t])
        }
    }
  })
  road.dispose()
  /** Pavement closest to the expected height, as two roads can cross. */
  return ({ x, y, z }: XYZ) => {
    let best: number | undefined
    for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of triangles.get(key(x, z)) ?? []) {
      const det = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
      const u = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / det
      const v = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / det
      // World coordinates in 32 bits are only good to a millimetre.
      if (!(u >= -2e-3 && v >= -2e-3 && u + v <= 1 + 2e-3)) continue
      const h = ay + u * (by - ay) + v * (cy - ay)
      if (best === undefined || Math.abs(h - y) < Math.abs(best - y)) best = h
    }
    return best
  }
}

/** Eyes of all riding views, listed by the metre of the course they pass. */
function views(course: Circuit) {
  const eyes = Array.from({ length: Math.ceil(course.length) }, () => [] as ReturnType<typeof lateral>[])
  for (let s = 0; s < course.length; s++)
    for (const view of ['chase', 'side', 'wide'] as const)
      for (const reduced of [false, true]) {
        const { eye } = rideCamera(course, s, view, reduced)
        let at = s
        // The course bends between the rider and the eye. Twice is enough to land beside it.
        for (let i = 0; i < 2; i++) at += lateral(course, at, eye).along
        at = ((at % course.length) + course.length) % course.length
        eyes[Math.floor(at)].push({ ...lateral(course, at, eye), along: at })
      }
  return eyes
}

it('reserves the full side camera and pole margins on the two long bridge approaches', async () => {
  const course = circuits.long
  const ground = await basic(course)
  for (const s of [4668, 17797]) {
    const mast = placement(course, s, ground).masts.find((m) => m.side === -1)!
    const pole = offset(mast.section, mast.pole)
    let gap = Infinity
    for (let i = 0; i <= 80; i++) {
      const { eye } = rideCamera(course, mast.section.distance + i / 10, 'side')
      gap = Math.min(gap, horizontal(eye, pole))
    }
    // Same reservations as the full survey in mounts.test.ts, without a data package.
    expect(gap, `${s} m`).toBeGreaterThan(0.18 + 0.05)
  }
})

it('keeps the left Seentour banner clear of oncoming bikes in all four tight bends', async () => {
  const course = circuits.seentour
  const ground = await basic(course)
  const traffic = trafficSpace(course)
  for (const s of [6684, 9556, 11179, 18497]) {
    const row = traffic[course.distances.findIndex((at) => at > s) - 1]
    expect(row.length).toBeGreaterThan(0)
    const flag = placement(course, s, ground).masts.find((m) => m.side === -1)!
    expect(flag.section.distance).toBe(s)
    const inside = Math.max(flag.pole, flag.centre + flag.width / 2)
    // Keep the 5 cm survey allowance even when a rider waits at the finish.
    expect(inside + 0.05, s + ' m').toBeLessThan(Math.min(...row.map((box) => box.left)))
  }
}, 30_000)

describe.each(courses)('finish on $title', (course) => {
  it('leaves the road, the traffic beside it and every camera free, wherever the target lands', async () => {
    const ground = await basic(course)
    let single = 0,
      none = 0,
      steps = 0
    const eyes = views(course)
    for (let s = 0; s < course.length; s += 5) {
      const { masts, road } = placement(course, s, ground)
      steps++
      if (masts.length === 1) single++
      if (!masts.length) none++
      for (const { side, centre, pole, width, section, bottom } of masts) {
        const at = section.distance
        const inner = Math.min(Math.abs(centre) - width / 2, Math.abs(pole))
        const where = `${course.id} ${s} ${side}`
        expect(Math.abs(at - s), where).toBeLessThanOrEqual(slip)
        expect(inner, where).toBeGreaterThan(photoRoom(course, at, side > 0))
        // The bridges keep a hand's width of the lane for the pole at the railing.
        const edge = Math.abs(side < 0 ? road.left : road.right)
        if (at === s) expect(inner, where).toBeGreaterThan(edge - (course.viaduct(s) ? 0.3 : 0.1))
        for (let k = Math.floor(at) - 2; k <= at + 2; k++)
          for (const { along, right, up } of eyes[((k % eyes.length) + eyes.length) % eyes.length]) {
            // Shortest way around the lap, for a mast beside the start.
            const ahead = Math.abs(along - (at % course.length))
            if (Math.min(ahead, course.length - ahead) > 0.6) continue
            if (up > bottom + banner.height + 0.3) continue
            expect(Math.abs(right - pole) - 0.02, where).toBeGreaterThan(0.12)
            // Lower eyes pass beneath a raised panel, beside its pole.
            if (up > bottom - 0.1)
              expect(Math.abs(right - centre) - width / 2, where).toBeGreaterThan(0.12)
          }
      }
    }
    console.info(course.id, steps, 'Ziele,', single, 'mit einem Banner,', none, 'ohne')
    // A few short stretches only have room on one side.
    expect(none).toBe(0)
    expect(single / steps).toBeLessThan(0.03)
  }, 20_000)

  it('keeps the two banners together where they give way', async () => {
    const ground = await basic(course)
    // Nearest free place of each side on its own, beyond the line first. This is how they stood before.
    const shifts = [0, 1, -1].flatMap((way) =>
      way ? Array.from({ length: 2 * slip }, (_, i) => (way * (i + 1)) / 2) : 0,
    )
    const lists = (['left', 'right'] as const).map((side) => readMounts(mounts[course.id][side]))
    const alone = (s: number) => {
      const [a, b] = lists.map((list) =>
        shifts.find((shift) => {
          const at = (s + shift + course.length) % course.length
          return !!list.filter((mount) => mount.from <= at).at(-1)!.width
        }),
      )
      return a === undefined || b === undefined ? undefined : Math.abs(a - b)
    }
    let apart = 0,
      before = 0,
      widest = 0,
      displaced = 0
    for (let s = 0; s < course.length; s += 5) {
      const { masts } = placement(course, s, ground)
      const old = alone(s)
      if (masts.length < 2 || old === undefined) continue
      const [a, b] = masts.map(({ section }) => section.distance - s)
      const spread = Math.abs(a - b)
      // Two free places beside the line are always used.
      if (!old && !a && !b) continue
      displaced++
      apart += spread
      before += old
      widest = Math.max(widest, spread)
    }
    console.info(
      course.id,
      displaced,
      'Ausweichstellen, Abstand im Mittel',
      (before / displaced).toFixed(2),
      'jetzt',
      (apart / displaced).toFixed(2),
      'höchstens',
      widest,
    )
    if (before === 0) expect(widest).toBe(0)
    else expect(apart).toBeLessThan(before / 2)
  }, 20_000)

  it('lays the strip on the real pavement across slopes, bends, forks and bridges', async () => {
    const height = pavement(course)
    const line = createFinishLine(course, await basic(course))
    const targets = Array.from({ length: 160 }, (_, i) => (i * course.length) / 160 + 1.7)
    for (const { from, to } of course.geography.spans) targets.push(from, from + 9, (from + to) / 2, to)
    if (course.id === 'long') targets.push(0, 3, 20, 30, 4600, 4640, 4650, 31425, 31440, 31470, 36060)
    let checked = 0,
      deepest = 9,
      highest = 0
    const v = new Vector3()
    for (const s of targets) {
      if (course.werft(s)) continue
      line.place(s)
      line.update(course.position(s).x, course.position(s).z, 0, s)
      const { geometry } = line.root as Mesh
      const { position, normal } = geometry.attributes
      const end = (geometry.drawRange.count / 6) * 4
      line.update(course.position(s).x + range.strip + 1, course.position(s).z, 0, s)
      const masts = (geometry.drawRange.count / 6) * 4
      for (let i = 0; i < end; i++) {
        v.fromBufferAttribute(position, i)
        // Only the upper faces of the strip, which follows the masts in the buffer.
        const { along, right } = lateral(course, s, v)
        const { road } = line.placement!
        if (
          i < masts ||
          Math.abs(along) > 1 ||
          normal.getY(i) < 0.9 ||
          right < road.left ||
          right > road.right
        )
          continue
        const ground = height(v)
        if (ground === undefined) throw new Error(`no pavement ${course.id} ${s} ${right}`)
        checked++
        deepest = Math.min(deepest, v.y - ground)
        highest = Math.max(highest, v.y - ground)
      }
    }
    line.dispose()
    console.info(course.id, checked, 'Punkte,', deepest.toFixed(4), 'bis', highest.toFixed(4))
    expect(checked).toBeGreaterThan(2000)
    expect(deepest).toBeGreaterThan(0)
    expect(highest).toBeLessThan(0.06)
  }, 20_000)
})

describe('finish model', () => {
  it('no longer sends the banners in opposite directions between the bridge and its ramp', async () => {
    const { masts } = placement(circuits.city, 5588, await basic(circuits.city))
    const [left, right] = masts.map(({ section }) => section.distance - 5588)
    expect(right).toBe(left)
    expect(Math.abs(left)).toBeLessThan(slip)
  })

  it('keeps its buffers when the target moves and does nothing while it rests', async () => {
    const course = circuits.havel
    const line = createFinishLine(course, await basic(course))
    const mesh = line.root as Mesh
    const { geometry } = mesh
    const { position } = geometry.attributes
    const { array } = position
    line.update(0, 0, 0, 0)
    expect(line.root.visible).toBe(false)
    line.place(5000)
    const version = (position as unknown as { version: number }).version
    const first = array.slice()
    line.place(5000.01)
    const p = course.position(4950)
    for (let i = 0; i < 20; i++) line.update(p.x, p.z, i, 4950)
    expect((position as unknown as { version: number }).version).toBe(version)
    line.place(7100)
    expect(mesh.geometry).toBe(geometry)
    expect(geometry.attributes.position.array).toBe(array)
    expect(array).not.toEqual(first)
    expect(array.every(Number.isFinite)).toBe(true)
    expect(geometry.index!.count / 3).toBeLessThan(1000)
    expect(line.place(null)).toBeNull()
    line.update(p.x, p.z, 0, 4950)
    expect(line.root.visible).toBe(false)
    line.dispose()
  })

  it('shows itself only on the lap and the side of the dike it belongs to', async () => {
    const course = circuits.long
    const line = createFinishLine(course, await basic(course))
    const target = course.length + 2000
    line.place(target)
    const show = (s: number) => {
      const { x, z } = course.position(s)
      line.update(x, z, 0, s)
      return line.root.visible
    }
    expect(show(1900)).toBe(false)
    expect(show(target - 200)).toBe(true)
    const far = (line.root as Mesh).geometry.drawRange.count
    expect(line.root.castShadow).toBe(false)
    expect(show(target - 20)).toBe(true)
    expect((line.root as Mesh).geometry.drawRange.count).toBeGreaterThan(far)
    expect(line.root.castShadow).toBe(true)
    expect(show(target + range.behind - 1)).toBe(true)
    expect(show(target + range.behind + 1)).toBe(false)
    // Homebound, on the opposite lane of the same place.
    const here = course.position(target)
    const other = course.geography.route.findIndex(
      (p, i) => course.distances[i] > 31500 && Math.hypot(p.x - here.x, p.z - here.z) < 6,
    )
    expect(show(course.length + course.distances[other])).toBe(false)
    line.dispose()
  })

  it('reads ZIEL from both sides and turns its faces outwards', async () => {
    const course = circuits.city
    const line = createFinishLine(course, await basic(course))
    const s = 4500
    const { masts } = line.place(s)!
    line.update(course.position(s).x, course.position(s).z, 0, s)
    line.root.updateMatrixWorld()
    const mesh = line.root as Mesh
    const { color } = mesh.geometry.attributes
    const ray = new Raycaster()
    const mast = masts[0]
    /** Rows of the panel as seen by someone looking along the ray, `#` where a letter is hit. */
    function look(face: 1 | -1) {
      const rows: string[] = []
      for (let y = 2.3; y > 0.55; y -= 0.0683) {
        let row = ''
        for (let x = -0.24; x <= 0.24; x += 0.032) {
          const from = offset(mast.section, mast.centre + face * x, mast.bottom + y, -face)
          const to = offset(mast.section, mast.centre + face * x, mast.bottom + y, face)
          const origin = new Vector3().copy(from)
          ray.set(origin, new Vector3().copy(to).sub(origin).normalize())
          const [hit] = ray.intersectObject(mesh)
          row += hit && color.getX(hit.face!.a) > 0.8 && color.getZ(hit.face!.a) > 0.8 ? '#' : '.'
        }
        rows.push(row)
      }
      return rows
    }
    const front = look(1)
    expect(look(-1)).toEqual(front)
    expect(front.join('\n')).toMatchInlineSnapshot(`
      "...............
      ...............
      ...############
      .........####..
      ......####.....
      ...####........
      .############..
      ...............
      .......####....
      .......###.....
      ......####.....
      ......###......
      .....####......
      ...............
      ...############
      ..####.........
      ..###########..
      .####..........
      .############..
      ...............
      ...####........
      ..####.........
      ..####.........
      .####..........
      .############..
      ..............."
    `)
    line.dispose()
  })

  it('lies the way the mark does, bright lane furthest away, with its middle on the target', async () => {
    const course = circuits.city
    const line = createFinishLine(course, await basic(course))
    line.place(4500)
    const { position, normal, color } = (line.root as Mesh).geometry.attributes
    const lanes = new Map<number, number[]>()
    const v = new Vector3()
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i)
      const { along, right, up } = lateral(course, 4500, v)
      const green = Math.round(color.getY(i) * 100)
      // Dark base plate and the masts aside.
      if (Math.abs(right) > 2 || up > 0.1 || normal.getY(i) < 0.9 || green < 20) continue
      const list = lanes.get(green) ?? []
      list.push(along)
      lanes.set(green, list)
    }
    const centre = [...lanes]
      .sort(([a], [b]) => b - a)
      .map(([, a]) => (Math.min(...a) + Math.max(...a)) / 2)
    expect(centre).toHaveLength(3)
    expect(centre[0]).toBeGreaterThan(centre[1])
    expect(centre[1]).toBeCloseTo(0, 2)
    expect(centre[2]).toBeLessThan(centre[1])
    line.dispose()
  })
})
