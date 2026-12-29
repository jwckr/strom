import { InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3, type Object3D } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { cast } from './portraits.fixture'
import { reach as promenade } from '../../golzheim/profile'
import { faceFor } from '../../portraits'
import { bone } from '../../promenade-people/rig'
import { planHavelPeople } from '../../havelmenschen/plan'
import { createParkLife } from '../../rheinpark'
import { hound } from '../../rheinpark/hound'
import { cast as supporters } from '../../supporters/groups'
import { circuits, type Circuit } from '../course'
import { placement } from '../finishLine/placement'
import { carriageway } from '../finishLine/profile'
import { surveyed, terrain } from '../finishLine/terrain.fixture'
import { offset } from '../path'
import { crew, outfit } from './crew'
import { createFinishCrowd, portraits, range } from './index'
import { createPose } from './pose'
import { along, body, fewest, gather, pointAt, zoneAt, type Ground, type Side } from './sites'

const courses = Object.values(circuits)
const grounds = new Map<string, Promise<Ground>>()
function best(course: Circuit) {
  if (!grounds.has(course.id))
    grounds.set(course.id, terrain(course, surveyed(course) ? 'DGM1' : 'Rückfall'))
  return grounds.get(course.id)!
}
/** First finish beyond `from` with everyone present. */
function full(course: Circuit, ground: Ground, from = 0) {
  for (let s = from; s < course.length; s += 10)
    if (gather(course, s, ground).length === crew.length) return s
  throw new Error('No finish with a complete audience')
}
const meshes = (root: Object3D) => {
  const list: InstancedMesh[] = []
  root.traverse((node) => node instanceof InstancedMesh && list.push(node))
  return list
}
const triangles = (root: Object3D) =>
  meshes(root)
    .filter((m) => m.visible)
    .reduce((sum, m) => sum + (m.count * m.geometry.index!.count) / 3, 0)

describe('people', () => {
  it('wear the portrait that belongs to their clothes, each only once', () => {
    expect(new Set(crew.map((p) => p.face)).size).toBe(crew.length)
    for (const [i, { face, style }] of crew.entries()) {
      const look = outfit(i)
      expect(face % 2).toBe(style % 2)
      // Dark skin has portraits of its own.
      expect([4, 7].includes(faceFor(look))).toBe([4, 7].includes(face))
      expect(look.cup || look.phone || look.pack || look.sitting || look.running).toBe(false)
    }
  })

  it('look at the rider', () => {
    const pose = createPose()
    const state = { x: 0, y: 0, z: 0, heading: 0, distance: 0, speedFraction: 0, slope: 0, turn: 0 }
    const forward = (m: Matrix4) => new Vector3().setFromMatrixColumn(m, 2).negate()
    for (let i = 0; i < crew.length; i++)
      for (const gaze of [-0.8, -0.4, 0, 0.4, 0.8])
        for (let t = 0; t < 12; t += 0.4) {
          const face = forward(pose(i, outfit(i), state, t, gaze, 12)[bone.head])
          // Positive angles are to the left, which is the negative x axis.
          expect(Math.abs(Math.atan2(-face.x, -face.z) - gaze)).toBeLessThan(0.7)
        }
  })
})

describe.each(courses)('$title', (course) => {
  it('gives everyone free ground beside the road, or stays empty', { timeout: 30_000 }, async () => {
    const ground = await best(course)
    const cells = new Map<string, number[]>()
    course.points.forEach((p, i) => {
      const key = Math.floor(p.x / 16) + ',' + Math.floor(p.z / 16)
      const list = cells.get(key)
      if (list) list.push(i)
      else cells.set(key, [i])
    })
    const totals = [0, 0, 0]
    let count = 0
    for (let s = 3; s < course.length; s += 37) {
      const spots = gather(course, s, ground)
      count++
      totals[spots.length === crew.length ? 0 : spots.length ? 1 : 2]++
      if (!spots.length) continue
      expect(spots.length).toBeGreaterThanOrEqual(fewest)
      expect(new Set(spots.map((p) => p.member)).size).toBe(spots.length)
      const { masts } = placement(course, s, ground)
      for (const p of spots) {
        expect(Math.abs(p.along)).toBeLessThanOrEqual(along)
        const side = Math.sign(p.right) as Side,
          right = Math.abs(p.right)
        const { near, far } = zoneAt(course, s + p.along, side)
        if (right < near || right > far) {
          // Outside the strips only the exact single places are surveyed.
          const metre = Math.round(s + p.along)
          expect(Math.abs(s + p.along - metre)).toBeLessThan(1e-6)
          expect(right).toBe(pointAt(course, metre, side))
        }
        expect(Math.abs(p.y - course.at(s + p.along, 3.8).y)).toBeLessThan(0.75)
        for (const q of spots)
          if (q !== p) expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThanOrEqual(0.9)
        for (const mast of masts) {
          const pole = offset(mast.section, mast.pole)
          expect(Math.hypot(p.x - pole.x, p.z - pole.z)).toBeGreaterThan(body.reach)
        }
        // No lane of this or of another lap, or of the way back.
        const i0 = Math.floor(p.x / 16),
          j0 = Math.floor(p.z / 16)
        for (let i = i0 - 1; i <= i0 + 1; i++)
          for (let j = j0 - 1; j <= j0 + 1; j++)
            for (const k of cells.get(i + ',' + j) ?? []) {
              const a = course.points[k],
                b = course.points[(k + 1) % course.points.length]
              const length = Math.hypot(b.x - a.x, b.z - a.z)
              const dx = (b.x - a.x) / length,
                dz = (b.z - a.z) / length
              const t = (p.x - a.x) * dx + (p.z - a.z) * dz
              if (t < 0 || t > length) continue
              const right = (p.z - a.z) * dx - (p.x - a.x) * dz
              const road = carriageway(course, course.distances[k] + t)
              expect(right < road.left - 0.6 || right > road.right + 0.6).toBe(true)
            }
      }
    }
    const percent = totals.map((n) => ((100 * n) / count).toFixed(1))
    console.info(`${course.id}: ${percent[0]} % alle, ${percent[1]} % einige, ${percent[2]} % niemand`)
    expect(totals[0]).toBeGreaterThan(0)
  })
})

/** Picnics, dogs and the walks of the people around them, read from their own modules. */
function neighbours(course: Circuit, ground: Ground) {
  const things: { x: number; z: number }[] = []
  const add = (root: Object3D) => {
    root.updateMatrixWorld(true)
    root.traverse((node) => {
      if (!(node instanceof Mesh)) return
      const { position } = node.geometry.attributes
      for (let i = 0; i < position.count; i++)
        things.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld))
    })
  }
  const park = createParkLife(course, ground)
  add(park.root)
  const people = [...park.people]
  if (course.id === 'havel') {
    const { people: visitors, dogs } = planHavelPeople(course, ground)
    people.push(...visitors)
    for (const site of dogs) {
      const { mesh } = hound(site, [], new MeshStandardMaterial())
      mesh.position.copy(site)
      mesh.rotation.y = site.heading
      add(mesh)
    }
  }
  for (const { path = [], ...person } of people) {
    const line = [person, ...path]
    line.forEach((p, i) => {
      const q = line[i + 1] ?? p
      const steps = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.3) + 1
      for (let t = 0; t < steps; t++)
        things.push({ x: p.x + ((q.x - p.x) * t) / steps, z: p.z + ((q.z - p.z) * t) / steps })
    })
  }
  for (const { start, end } of supporters(course.points)) things.push(start, end)
  return things
}

it.each([circuits.city, circuits.north, circuits.havel])(
  'leaves room for picnics, dogs, fans and walkers in $title',
  { timeout: 30_000 },
  async (course) => {
    const ground = await best(course)
    const things = neighbours(course, ground)
    expect(things.length).toBeGreaterThan(100)
    const cell = 4
    const cells = new Map<string, { x: number; z: number }[]>()
    for (const p of things) {
      const key = Math.floor(p.x / cell) + ',' + Math.floor(p.z / cell)
      const list = cells.get(key)
      if (list) list.push(p)
      else cells.set(key, [p])
    }
    /** Distance to the nearest of them, exact up to `limit`. */
    function distance({ x, z }: { x: number; z: number }, limit: number) {
      let least = Infinity
      for (let i = Math.floor((x - limit) / cell); i <= Math.floor((x + limit) / cell); i++)
        for (let j = Math.floor((z - limit) / cell); j <= Math.floor((z + limit) / cell); j++)
          for (const p of cells.get(i + ',' + j) ?? [])
            least = Math.min(least, Math.hypot(p.x - x, p.z - z))
      return least
    }
    // Finishes close to one of them, found by the nearest point of the course.
    const places = course.points.flatMap((q, i) => (distance(q, 14) < 14 ? [i] : []))
    let nearest = Infinity
    for (const i of places)
      for (const spot of gather(course, course.distances[i], ground))
        nearest = Math.min(nearest, distance(spot, cell))
    console.info(course.id, places.length, 'Ziele', nearest.toFixed(2), 'm')
    expect(nearest).toBeGreaterThan(body.reach)
  },
)

describe('stage', { timeout: 20_000 }, () => {
  const course = circuits.city
  const rider = (s: number) => course.at(s, 3.8)

  it('costs nothing without a finish and builds the clothes only once', async () => {
    const ground = vi.fn(await best(course))
    const start = performance.now()
    const crowd = createFinishCrowd(course, ground, cast())
    const built = performance.now() - start
    const batches = meshes(crowd.root)
    const materials = batches.map((m) => m.material)
    const bytes = () =>
      batches.reduce(
        (sum, { geometry }) =>
          sum + Object.values(geometry.attributes).reduce((n, a) => n + a.array.byteLength, 0),
        0,
      )
    expect(bytes()).toBeLessThan(20_000)
    crowd.update(0, 0, 1, 0)
    expect(crowd.root.visible).toBe(false)
    expect(ground).not.toHaveBeenCalled()

    const at = full(course, ground)
    const first = performance.now()
    expect(crowd.place(at)).toHaveLength(crew.length)
    const cut = performance.now() - first
    const { x, z } = rider(at - 10)
    crowd.update(x, z, 1, at - 10)
    expect(crowd.root.visible).toBe(true)
    // The lamps patch the materials once, so they must be the same ones.
    expect(batches.map((m) => m.material)).toEqual(materials)
    const attributes = batches.map((m) => m.geometry.attributes.position)
    const freed = vi.fn()
    for (const m of batches) m.geometry.addEventListener('dispose', freed)

    expect(crowd.place(null)).toEqual([])
    expect(crowd.root.visible).toBe(false)
    expect(freed).toHaveBeenCalledTimes(6)
    crowd.place(null)
    expect(freed).toHaveBeenCalledTimes(6)
    crowd.update(x, z, 1, at - 10)
    expect(crowd.root.visible).toBe(false)

    const again = performance.now()
    crowd.place(at)
    const second = performance.now() - again
    expect(batches.map((m) => m.geometry.attributes.position)).toEqual(attributes)
    const spots = crowd.spots
    expect(crowd.place(at + 0.01)).toBe(spots)
    ground.mockClear()

    const frames = 600
    const from = performance.now()
    for (let i = 0; i < frames; i++) {
      const s = at - 15 + i / 30
      const p = rider(s)
      crowd.update(p.x, p.z, i / 60, s)
    }
    const frame = (performance.now() - from) / frames
    const far = rider(at - 600)
    const idle = performance.now()
    for (let i = 0; i < 10_000; i++) crowd.update(far.x, far.z, i / 60, at - 600)
    const quiet = (performance.now() - idle) / 10_000
    console.info(
      `Aufbau ${built.toFixed(1)} ms, erstes Ziel ${cut.toFixed(0)} ms, weitere ${second.toFixed(1)} ms, ` +
        `Bild nah ${frame.toFixed(3)} ms, Bild fern ${(1000 * quiet).toFixed(2)} µs, ${(bytes() / 1024).toFixed(0)} KB`,
    )
    crowd.dispose()
    crowd.dispose()
    expect(crowd.place(at)).toEqual([])
    expect(crowd.root.children).toHaveLength(0)
  })

  it('appears in its own lap only and keeps the details close', async () => {
    const ground = await best(course)
    const crowd = createFinishCrowd(course, ground, cast())
    const at = full(course, ground) + course.length
    crowd.place(at)
    const show = (s: number, rides = s) => {
      const { x, z } = rider(s)
      crowd.update(x, z, 5, rides)
      return crowd.root.visible
    }
    expect(show(at - 20)).toBe(true)
    expect(show(at - 20, at - 20 - course.length)).toBe(false)
    expect(show(at - 20, at - 20 + course.length)).toBe(false)
    expect(show(at - range.people - 40)).toBe(false)
    expect(show(at + range.behind + 5)).toBe(false)
    expect(show(at + range.behind - 5)).toBe(true)

    const drawn = (s: number) => {
      show(s)
      const visible = meshes(crowd.root).filter((m) => m.visible)
      const heads = visible.filter((m) => m.name.includes('Porträt')).reduce((n, m) => n + m.count, 0)
      const people = visible.filter((m) => !m.name.includes('Porträt')).reduce((n, m) => n + m.count, 0)
      return { heads, people, calls: visible.length, triangles: triangles(crowd.root) }
    }
    const far = drawn(at - 100),
      middle = drawn(at - 30),
      close = drawn(at)
    console.info({ far, middle, close })
    expect(far).toMatchObject({ heads: 0, people: 8, calls: 1 })
    expect(far.triangles).toBeLessThan(3000)
    expect(middle).toMatchObject({ heads: 0, people: 8, calls: 1 })
    expect(middle.triangles).toBeLessThan(12_000)
    expect(close.people).toBe(8)
    expect(close.heads).toBe(portraits)
    expect(close.triangles).toBeLessThan(70_000)
    crowd.dispose()
  })

  it('leaves the shared portraits to the other people of the world', async () => {
    const ground = await best(course)
    const faces = cast()
    const freed = vi.fn()
    for (const { geometry, map } of faces) {
      geometry.addEventListener('dispose', freed)
      map.addEventListener('dispose', freed)
    }
    const others = createFinishCrowd(course, ground, faces)
    const crowd = createFinishCrowd(course, ground, faces)
    crowd.place(full(course, ground))
    crowd.place(null)
    crowd.dispose()
    expect(freed).not.toHaveBeenCalled()
    others.dispose()
    expect(freed).toHaveBeenCalledTimes(2 * faces.length)
  })

  it('works without the portraits', async () => {
    const ground = await best(course)
    const crowd = createFinishCrowd(course, ground)
    const at = full(course, ground)
    crowd.place(at)
    const { x, z } = rider(at)
    crowd.update(x, z, 3, at)
    expect(crowd.root.visible).toBe(true)
    expect(crowd.root.children.every((m) => m instanceof Mesh)).toBe(true)
    crowd.dispose()
  })
})

it(
  'keeps elbow room in tight bends and lets a spectator wave even in groups of four',
  { timeout: 30000 },
  async () => {
    let shortest = Infinity,
      waved = 0,
      small = 0
    for (const course of [circuits.long, circuits.havel]) {
      const ground = await terrain(course, 'Rückfall')
      for (let s = 0; s < course.length; s += 11) {
        const people = gather(course, s, ground)
        for (const p of people)
          for (const q of people)
            if (q.member > p.member) shortest = Math.min(shortest, Math.hypot(p.x - q.x, p.z - q.z))
        if (people.length === 4) {
          small++
          if (people.some((p) => crew[p.member].cheer === 'wave')) waved++
        }
      }
    }
    expect(small).toBeGreaterThan(20)
    expect.soft(shortest).toBeGreaterThanOrEqual(0.9)
    expect.soft(waved).toBe(small)
  },
)

it('leaves the approach to the harbour footbridge clear on both courses', () => {
  for (const course of [circuits.city, circuits.north]) {
    for (const s of [1427, 1428, 1429.4, 1437.2, 1437.99])
      expect(zoneAt(course, s, 1).near).toBe(Infinity)
  }
})

it('keeps the upper walk along the Golzheim wall clear on both courses', () => {
  for (const course of [circuits.city, circuits.north]) {
    for (let back = promenade.from; back >= promenade.to; back--) {
      const s = course.length - back
      expect(zoneAt(course, s, 1).near, `${course.id} at ${s} m`).toBe(Infinity)
    }
  }
})
