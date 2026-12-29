import { Box3, Line3, Matrix4, Mesh, Quaternion, Ray, SkinnedMesh, Triangle, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { hood } from './bicycle'
import { createRider } from './index'

const style = {
  jersey: '#ff4523',
  bike: '#f5efdf',
  skin: '#bd7855',
  helmet: '#1c2028',
  build: 'regular',
  wheels: 'aero',
} as const
const riders = (['woman', 'man'] as const).flatMap((athlete) =>
  (['slim', 'regular', 'strong'] as const).map((build) => [build, athlete] as const),
)

type Rider = ReturnType<typeof createRider>
type Solid = Triangle[]
// The steering angle is capped at a curvature of 0.04, a radius of 25 m.
const bends = [0, 0.02, -0.02, 0.04, -0.04, 0.2, -0.2]
const hub = new Vector3(0, 340, -502)
const rotorX = -38

function ride(rider: Rider, bend: number, phase = 0, drink = 0) {
  rider.seek({ seconds: 1, along: 0, phase }, 8, 80, 0.5, bend, 0, drink)
  rider.root.updateMatrixWorld(true)
}

const corners = (body: Solid) => body.flatMap(({ a, b, c }) => [a, b, c])
const boxOf = (body: Solid) => new Box3().setFromPoints(corners(body))

/** Closed bodies of a mesh as drawn, bones included, in mm on the bike. End caps are fans and
 * belong to the tube before them. */
function solids(rider: Rider, name: string, parent?: string): Solid[] {
  const mesh = (rider.root.getObjectsByProperty('name', name) as Mesh[]).find(
    (m) => !parent || m.parent!.name === parent,
  )!
  const place = rider.root.children[0].matrixWorld.clone().invert().multiply(mesh.matrixWorld)
  const points = Array.from({ length: mesh.geometry.attributes.position.count }, (_, i) =>
    mesh.getVertexPosition(i, new Vector3()).applyMatrix4(place).multiplyScalar(1000),
  )
  const index = mesh.geometry.index!.array
  const parents = points.map((_, i) => i)
  const find = (i: number): number => {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]]
    return i
  }
  for (let i = 0; i < index.length; i += 3) {
    parents[find(index[i + 1])] = find(index[i])
    parents[find(index[i + 2])] = find(index[i])
  }
  const parts = new Map<number, Solid>()
  for (let i = 0; i < index.length; i += 3) {
    const root = find(index[i])
    if (!parts.has(root)) parts.set(root, [])
    parts.get(root)!.push(new Triangle(points[index[i]], points[index[i + 1]], points[index[i + 2]]))
  }
  const bodies: Solid[] = []
  for (const faces of parts.values()) {
    const fan = new Set(corners(faces)).size === faces.length + 1
    if (fan && bodies.length) bodies.at(-1)!.push(...faces)
    else bodies.push(faces)
  }
  return bodies
}

/** Exact distance between two faces, 0 where they cut. */
function apart(s: Triangle, t: Triangle) {
  const on = new Vector3(),
    normal = new Vector3(),
    hit = new Vector3()
  const edges = ({ a, b, c }: Triangle) => [new Line3(a, b), new Line3(b, c), new Line3(c, a)]
  let best = Infinity
  for (const [p, q] of [
    [s, t],
    [t, s],
  ]) {
    q.getNormal(normal)
    for (const { start, end } of edges(p)) {
      best = Math.min(best, q.closestPointToPoint(start, on).distanceToSquared(start))
      const from = normal.dot(start) - normal.dot(q.a),
        to = normal.dot(end) - normal.dot(q.a)
      if (from * to < 0 && q.containsPoint(hit.lerpVectors(start, end, from / (from - to)))) return 0
    }
  }
  for (const e of edges(s)) for (const f of edges(t)) best = Math.min(best, e.distanceSqToLine3(f))
  return Math.sqrt(best)
}

const between = (s: Box3, t: Box3) =>
  Math.hypot(
    Math.max(0, s.min.x - t.max.x, t.min.x - s.max.x),
    Math.max(0, s.min.y - t.max.y, t.min.y - s.max.y),
    Math.max(0, s.min.z - t.max.z, t.min.z - s.max.z),
  )

/** Distance between two bodies in mm, at most 40. The nearest faces come first. */
function clearance(a: Solid, b: Solid) {
  const near = (body: Solid, other: Box3) =>
    body
      .map((face) => ({ face, box: boxOf([face]) }))
      .map((item) => ({ ...item, away: between(item.box, other) }))
      .sort((s, t) => s.away - t.away)
  const mine = near(a, boxOf(b)),
    theirs = near(b, boxOf(a))
  let best = 40
  for (const s of mine) {
    if (s.away >= best) break
    for (const t of theirs) {
      if (t.away >= best) break
      if (between(s.box, t.box) < best) best = Math.min(best, apart(s.face, t.face))
    }
  }
  return best
}

type Profile = Map<number, [low: number, high: number]>

/** Extent in x at each millimetre of distance from the front axle, in the frame of the wheel.
 * Filled between its sides, so that the gap to it never overstates the room. */
function profile(body: Solid, wheel?: Matrix4): Profile {
  const rows: Profile = new Map()
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  for (const face of body) {
    a.copy(face.a)
    b.copy(face.b)
    c.copy(face.c)
    if (wheel) for (const p of [a, b, c]) p.applyMatrix4(wheel)
    const n = Math.ceil(Math.max(a.distanceTo(b), a.distanceTo(c))) || 1,
      m = Math.ceil(b.distanceTo(c)) || 1
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= m; j++) {
        const u = (i / n) * (1 - j / m),
          w = (i / n) * (j / m)
        const x = a.x + (b.x - a.x) * u + (c.x - a.x) * w,
          y = a.y + (b.y - a.y) * u + (c.y - a.y) * w,
          z = a.z + (b.z - a.z) * u + (c.z - a.z) * w
        const r = Math.round(Math.hypot(y, z)),
          row = rows.get(r)
        if (!row) rows.set(r, [x, x])
        else if (x < row[0]) row[0] = x
        else if (x > row[1]) row[1] = x
      }
    }
  }
  return rows
}

/** Smallest gap in x between a still body and one that turns about the axle, at any wheel angle. */
function sweptClearance(still: Profile, turning: Profile) {
  let best = 40
  for (const [r, [low, high]] of still) {
    const row = turning.get(r)
    if (row) best = Math.min(best, Math.max(0, low - row[1], row[0] - high))
  }
  return best
}

/** Inside a closed body, by the number of faces between a point and the outside. */
function within(body: Solid, p: Vector3) {
  const ray = new Ray(p, new Vector3(0.31, 0.83, 0.47).normalize()),
    hit = new Vector3()
  return body.filter(({ a, b, c }) => ray.intersectTriangle(a, b, c, false, hit)).length % 2 === 1
}

/** From the bike in mm into the frame of the front wheel, without its rotation about the axle. */
function wheelFrame(rider: Rider) {
  const wheel = rider.root.getObjectByName('Front wheel')!
  const rig = rider.root.children[0]
  const place = rig.matrixWorld.clone().invert().multiply(wheel.matrixWorld)
  place.elements[12] *= 1000
  place.elements[13] *= 1000
  place.elements[14] *= 1000
  return place.invert()
}

/** Everything in front that belongs to the wheel mount, named by its position. */
function frontEnd(rider: Rider) {
  const [down, , , head, ...rest] = solids(rider, 'Aero frame and fork')
  const [collar, arch, dropoutL, dropoutR, ...none] = rest.filter((body) => boxOf(body).max.z < -350)
  expect(none).toHaveLength(0)
  const near = (name: string) =>
    solids(rider, name).filter((body) => {
      const { min, max } = boxOf(body)
      return max.z < -400 && max.y < 600 && min.y > 300
    })
  const [endL, endR, ...caliper] = near('Contact points and cages')
  const hardware = near('Fittings')
  const seal = solids(rider, 'Fittings').find((body) => {
    const { min, max } = boxOf(body)
    return max.z < -350 && min.y > 640 && max.y < 720
  })!
  return {
    frame: { down, head },
    fork: { collar, arch, dropoutL, dropoutR },
    ends: { endL, endR },
    caliper,
    nuts: hardware.slice(0, 4),
    bolts: hardware.slice(4),
    seal,
  }
}
/** Left and right half of the arch without its caps, 8 rows of 24 faces each. */
const blades = (arch: Solid) => [arch.slice(0, 192), arch.slice(192, 384)]
const wheelParts = (rider: Rider) => ({
  tyre: solids(rider, 'Tyre and sidewalls', 'Front wheel').flat(),
  spokes: solids(rider, 'Carbon rim and spokes', 'Front wheel').flat(),
  rotor: solids(rider, 'Rotor and hardware', 'Front wheel').flat(),
})

/** Names of all parts that hang together with the first one through real contact. */
function assembly(parts: Record<string, Solid>, first: string) {
  const joined = [first]
  for (const name of joined)
    for (const other of Object.keys(parts))
      if (!joined.includes(other) && clearance(parts[name], parts[other]) === 0) joined.push(other)
  return joined.sort()
}
const numbered = (name: string, bodies: Solid[]) =>
  Object.fromEntries(bodies.map((body, i) => [`${name} ${i}`, body]))

describe('fork', () => {
  it.each(['aero', 'classic'] as const)(
    'keeps the %s wheel in the middle of the blades from straight ahead to the tightest bend',
    (wheels) => {
      const rider = createRider({ ...style, wheels })
      ride(rider, 0)
      const straight = wheelFrame(rider)
      const wheel = wheelParts(rider)
      const [spokes, rotor] = [wheel.spokes, wheel.rotor].map((body) => profile(body, straight))
      for (const bend of [0, 0.02, 0.04, -0.04, 0.2]) {
        ride(rider, bend)
        const { frame, fork, ends } = frontEnd(rider)
        const { tyre } = wheelParts(rider)
        const place = wheelFrame(rider)
        for (const [name, body] of Object.entries(fork))
          expect.soft(clearance(body, tyre), `${name}, tyre, bend ${bend}`).toBeGreaterThan(7)
        const { arch, ...rest } = fork
        const [bladeL, bladeR] = blades(arch)
        for (const [name, body] of Object.entries({ bladeL, bladeR, ...rest, ...ends })) {
          const room = name.startsWith('end') ? 0.4 : 2.4
          const still = profile(body, place)
          expect.soft(sweptClearance(still, spokes), `${name}, wheel`).toBeGreaterThan(room)
          expect.soft(sweptClearance(still, rotor), `${name}, rotor`).toBeGreaterThan(room)
        }
        // The tyre stays as far from the left blade as from the right one.
        const [left, right] = blades(fork.arch).map((blade) => clearance(blade, tyre))
        expect.soft(Math.abs(left - right)).toBeLessThan(0.05)
        // The fixed frame is never closer than it was with a fork that did not turn.
        expect.soft(clearance(frame.down, tyre), `down tube, bend ${bend}`).toBeGreaterThan(8.6)
        for (const body of Object.values(fork)) {
          expect.soft(clearance(frame.down, body), `down tube, bend ${bend}`).toBeGreaterThan(10)
          expect.soft(clearance(frame.head, body), `head tube, bend ${bend}`).toBeGreaterThan(0.5)
        }
      }
      rider.dispose()
    },
  )

  it('carries the axle in both dropouts and turns with the wheel about the head tube', () => {
    const rider = createRider(style)
    ride(rider, 0)
    const { head } = frontEnd(rider).frame
    const wheel = rider.root.getObjectByName('Front wheel')!
    const rig = rider.root.children[0]
    const bars = rig.getObjectByName('Handlebar and fork')!
    const { fork, ends, seal } = frontEnd(rider)
    // A dark seal bridges the joint. Blades, collar and dropouts hang together without the wheel.
    expect(clearance(seal, head)).toBe(0)
    const parts = { ...fork, ...ends, seal }
    expect(assembly(parts, 'seal')).toEqual(Object.keys(parts).sort())
    // Both blades are one arch. Its caps, two fans of 12 faces, disappear in the dropouts.
    for (const p of corners(fork.arch.slice(-24, -12))) expect(within(fork.dropoutL, p)).toBe(true)
    for (const p of corners(fork.arch.slice(-12))) expect(within(fork.dropoutR, p)).toBe(true)
    const upper = new Vector3(0, 0.828, -0.36),
      lower = new Vector3(0, 0.69, -0.402)
    const middle = upper.clone().lerp(lower, 0.5).multiplyScalar(1000)
    expect(within(head, middle)).toBe(true)
    for (const bend of bends) {
      ride(rider, bend)
      const local = rig.matrixWorld.clone().invert()
      const centre = wheel.getWorldPosition(new Vector3()).applyMatrix4(local)
      const axle = hub.clone().divideScalar(1000)
      const turned = (p: Vector3) => p.clone().applyQuaternion(bars.quaternion).add(bars.position)
      expect(centre.distanceTo(turned(axle))).toBeLessThan(1e-9)
      const spindle = new Vector3(1, 0, 0).transformDirection(local.clone().multiply(wheel.matrixWorld))
      expect(spindle.distanceTo(new Vector3(1, 0, 0).applyQuaternion(bars.quaternion))).toBeLessThan(
        1e-9,
      )
      for (const p of [upper, lower]) expect(turned(p).distanceTo(p)).toBeLessThan(1e-9)
      // The cap of 0.04 limits the angle, positive to the left.
      const angle = Math.atan(1.004 * Math.max(-0.04, Math.min(0.04, bend)))
      const q = new Quaternion().setFromAxisAngle(upper.clone().sub(lower).normalize(), angle)
      expect(bars.quaternion.angleTo(q)).toBeLessThan(1e-7)
      // The tilted axis leans the wheel by less than a degree. Its tread stays on the road.
      const lowest = boxOf(wheelParts(rider).tyre).min.y
      expect(Math.abs(lowest)).toBeLessThan(0.1)
    }
    // Standing still, the front end is straight.
    rider.seek({ seconds: 1, along: 0, phase: 0 }, 0, 0, 0, 0.04, 0, 0, 1)
    expect(bars.quaternion.angleTo(new Quaternion())).toBe(0)
    rider.dispose()
  })
})

describe('front caliper', () => {
  it.each(['aero', 'classic'] as const)('sits astride the turning rotor of the %s wheel', (wheels) => {
    const rider = createRider({ ...style, wheels })
    for (const bend of [0, 0.04, -0.04]) {
      ride(rider, bend)
      const { caliper, bolts } = frontEnd(rider)
      const { tyre, spokes, rotor } = wheelParts(rider)
      const place = wheelFrame(rider)
      expect(caliper).toHaveLength(6)
      for (const [i, body] of caliper.entries())
        expect.soft(clearance(body, rotor), `part ${i}`).toBeGreaterThan(0.3)
      const whole = [...caliper, ...bolts].flat()
      expect
        .soft(sweptClearance(profile(whole, place), profile(spokes, place)), 'spokes')
        .toBeGreaterThan(3)
      expect.soft(clearance(whole, tyre), 'tyre').toBeGreaterThan(30)
      // Within a millimetre of both braking faces, 69.5 mm from the axle, with nothing between them.
      const back = place.clone().invert()
      const wheel = rider.root.getObjectByName('Front wheel')!.rotation.x
      const caster = Math.atan2(42, 138)
      for (const side of [-1, 1]) {
        const at = 0.96 - caster - wheel
        const track = new Vector3(rotorX + side, 69.5 * Math.cos(at), 69.5 * Math.sin(at)).applyMatrix4(
          back,
        )
        const on = new Vector3()
        const gaps = caliper.map((body) =>
          Math.min(...body.map((face) => face.closestPointToPoint(track, on).distanceTo(track))),
        )
        expect.soft(Math.min(...gaps), `face ${side}`).toBeLessThan(1)
        expect(caliper.some((body) => within(body, track))).toBe(false)
      }
    }
    rider.dispose()
  })

  it('is bolted through the left blade from behind and touches nothing else', () => {
    const rider = createRider(style)
    ride(rider, 0)
    const { fork, ends, caliper, bolts } = frontEnd(rider)
    const { arch, ...others } = fork
    const parts = { arch, ...numbered('caliper', caliper), ...numbered('bolt', bolts) }
    expect(assembly(parts, 'arch')).toEqual(Object.keys(parts).sort())
    expect(bolts).toHaveLength(2)
    const foot = caliper.filter((body) => bolts.every((bolt) => clearance(body, bolt) === 0))
    expect(foot).toHaveLength(1)
    // A head in front of the blade, the thread in the foot behind it.
    for (const bolt of bolts) {
      const ends = corners(bolt)
      const front = ends.reduce((a, b) => (b.z < a.z ? b : a)),
        rear = ends.reduce((a, b) => (b.z > a.z ? b : a))
      expect(within(arch, front)).toBe(false)
      expect(within(foot[0], rear)).toBe(true)
      expect(clearance(bolt, arch)).toBe(0)
    }
    const whole = [...caliper, ...bolts].flat()
    for (const body of [...Object.values(others), ...Object.values(ends)])
      expect.soft(clearance(body, whole)).toBeGreaterThan(5)
    rider.dispose()
  })
})

describe('steering with the rider', () => {
  it.each(riders)('keeps both hands of the %s %s on the hoods in every bend', (build, athlete) => {
    const rider = createRider({ ...style, athlete, build })
    const rig = rider.root.children[0]
    const bars = rig.getObjectByName('Handlebar and fork')!
    for (const bend of bends) {
      ride(rider, bend)
      for (const side of [-1, 1]) {
        const name = side < 0 ? 'Left' : 'Right'
        const wrist = rig.getObjectByName(name + ' wrist')!
        const grip = hood(side).add(new Vector3(0, 0.022, 0.083))
        grip.applyQuaternion(bars.quaternion).add(bars.position)
        expect(wrist.position.distanceTo(grip)).toBeLessThan(1e-9)
        expect(wrist.quaternion.angleTo(bars.quaternion)).toBeLessThan(1e-7)
        const arm = rig.getObjectByName(name + ' arm') as SkinnedMesh
        const end = arm.skeleton.bones[2].localToWorld(new Vector3(0, -0.262, 0))
        expect(rig.worldToLocal(end).distanceTo(grip)).toBeLessThan(1e-4)
      }
    }
    rider.dispose()
  })

  it.each(riders)('leaves the shoes and knees of the %s %s their room', (build, athlete) => {
    const rider = createRider({ ...style, athlete, build })
    const rig = rider.root.children[0]
    const bars = rig.getObjectByName('Handlebar and fork')!
    const limbs = (rider.root.getObjectsByProperty('isMesh', true) as Mesh[]).filter((mesh) =>
      / (shoe|leg)/.test(mesh.parent!.name + ' ' + mesh.name),
    )
    expect(limbs).toHaveLength(8)
    const p = new Vector3(),
      q = new Vector3()
    let shoe = Infinity,
      knee = Infinity
    for (const bend of [-0.04, 0, 0.04]) {
      for (let deg = 0; deg < 360; deg += 30) {
        ride(rider, bend, (deg * Math.PI) / 180)
        const place = wheelFrame(rider)
        const local = rig.matrixWorld.clone().invert()
        const plugs = [-1, 1].map((s) =>
          new Vector3(s * 0.215, 0.749, -0.405)
            .applyQuaternion(bars.quaternion)
            .add(bars.position)
            .multiplyScalar(1000),
        )
        for (const mesh of limbs) {
          const at = local.clone().multiply(mesh.matrixWorld)
          for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
            mesh.getVertexPosition(i, p).applyMatrix4(at).multiplyScalar(1000)
            for (const plug of plugs) knee = Math.min(knee, plug.distanceTo(p))
            q.copy(p).applyMatrix4(place)
            const across = Math.max(0, Math.abs(q.x) - 15),
              out = Math.max(0, Math.hypot(q.y, q.z) - 340)
            shoe = Math.min(shoe, Math.hypot(across, out))
          }
        }
      }
    }
    expect.soft(shoe, 'front tyre').toBeGreaterThan(20)
    expect.soft(knee, 'end of the bar').toBeGreaterThan(20)
    rider.dispose()
  })

  it('takes the bottle and returns to the turned hood without a jump', () => {
    const rider = createRider({ ...style, build: 'strong' })
    const wrist = rider.root.getObjectByName('Right wrist')!
    const bottle = rider.root.getObjectByName('Down tube bottle')!
    for (const bend of [-0.04, 0.04]) {
      ride(rider, bend)
      const start = wrist.position.clone(),
        docked = bottle.position.clone(),
        last = wrist.position.clone()
      for (let i = 1; i <= 400; i++) {
        ride(rider, bend, 0, i / 400)
        expect(last.distanceTo(wrist.position)).toBeLessThan(0.027)
        last.copy(wrist.position)
      }
      expect(last.distanceTo(start)).toBeLessThan(1e-9)
      expect(bottle.position.distanceTo(docked)).toBeLessThan(1e-9)
    }
    rider.dispose()
  })
})
