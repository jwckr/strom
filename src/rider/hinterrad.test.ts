import { Box3, Line3, Mesh, Ray, Triangle, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { createRider } from './index'

const style = {
  jersey: '#ff4523',
  bike: '#f5efdf',
  skin: '#bd7855',
  helmet: '#1c2028',
  build: 'regular',
  wheels: 'aero',
} as const

type Rider = ReturnType<typeof createRider>
type Solid = Triangle[]
const points = (body: Solid) => body.flatMap(({ a, b, c }) => [a, b, c])
const bounds = (body: Solid) => new Box3().setFromPoints(points(body))

/** Closed bodies of a mesh in build order, in mm on the bike: x right, y up, z back. The caps of
 * a tube are fans with their own points and stay with the tube before them. */
function solids(rider: Rider, name: string, parent = ''): Solid[] {
  rider.root.updateMatrixWorld(true)
  const mesh = rider.root
    .getObjectsByProperty('name', name)
    .find((m) => !parent || m.parent!.name === parent) as Mesh
  const frame = rider.root.children[0].matrixWorld.clone().invert().multiply(mesh.matrixWorld)
  const { position } = mesh.geometry.attributes
  const index = mesh.geometry.index!.array
  const p = Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i).applyMatrix4(frame).multiplyScalar(1000),
  )
  const up = p.map((_, i) => i)
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])))
  for (let i = 0; i < index.length; i++) up[find(index[i])] = find(index[i - (i % 3)])
  const parts = new Map<number, { size: number; faces: Solid }>()
  for (let i = 0; i < p.length; i++) {
    const part = parts.get(find(i)) ?? { size: 0, faces: [] }
    part.size++
    parts.set(find(i), part)
  }
  for (let i = 0; i < index.length; i += 3)
    parts.get(find(index[i]))!.faces.push(new Triangle(p[index[i]], p[index[i + 1]], p[index[i + 2]]))
  const bodies: Solid[] = []
  for (const { size, faces } of parts.values()) {
    if (faces.length === size - 1 && bodies.length) bodies.at(-1)!.push(...faces)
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

function clearance(a: Solid, b: Solid) {
  const gap = (s: Box3, t: Box3) =>
    Math.hypot(
      ...(['x', 'y', 'z'] as const).map((k) => Math.max(0, s.min[k] - t.max[k], t.min[k] - s.max[k])),
    )
  const own = a.map((face) => ({ face, box: bounds([face]) })),
    whole = bounds(a)
  const others = b
    .map((face) => ({ face, box: bounds([face]) }))
    .map((other) => ({ ...other, away: gap(whole, other.box) }))
    .sort((s, t) => s.away - t.away)
  let best = 40
  for (const { face, box, away } of others) {
    if (away >= best) break
    for (const mine of own) if (gap(mine.box, box) < best) best = Math.min(best, apart(mine.face, face))
  }
  return best
}

/** Distances from a point to every face that a ray meets, nearest first. */
function hits(body: Solid, from: Vector3, direction: Vector3) {
  const ray = new Ray(from, direction.clone().normalize()),
    on = new Vector3()
  return body
    .flatMap(({ a, b, c }) => (ray.intersectTriangle(a, b, c, false, on) ? [on.distanceTo(from)] : []))
    .sort((s, t) => s - t)
}
const within = (body: Solid, p: Vector3) => hits(body, p, new Vector3(0.31, 0.83, 0.47)).length % 2 === 1

const frameOf = (rider: Rider) => solids(rider, 'Aero frame and fork')
const rearTyre = (rider: Rider) => solids(rider, 'Tyre and sidewalls', 'Rear wheel').flat()

describe('seat tube', () => {
  it.each(['aero', 'classic'] as const)('follows the rolling %s tyre with an even gap', (wheels) => {
    const rider = createRider({ ...style, wheels })
    const tube = frameOf(rider)[1]
    // Everything else on the wheel turns inside the tyre bead.
    for (const name of ['Carbon rim and spokes', 'Rotor and hardware']) {
      const reach = points(solids(rider, name, 'Rear wheel').flat()).map((p) =>
        Math.hypot(p.y - 340, p.z - 502),
      )
      expect(Math.max(...reach), name).toBeLessThan(315)
    }
    // Uneven steps meet the 128 segments of the tyre at different places, also in tight bends.
    for (const [along, bend] of [
      [0, 0],
      [0.31, 0.04],
      [0.77, -0.04],
      [1.46, 0],
    ]) {
      rider.seek({ seconds: 1, along, phase: 3 * along }, 8, 85, 0.6, bend, 0)
      const gap = clearance(tube, rearTyre(rider))
      expect.soft(gap, `at ${along} m`).toBeGreaterThan(6.5)
      expect.soft(gap, `at ${along} m`).toBeLessThan(8)
    }
    // A wheel 2 mm out of true sideways and 1 mm towards the tube still runs free.
    const loose = new Vector3(2, 0.19, -0.98)
    const tyre = rearTyre(rider).map(
      ({ a, b, c }) =>
        new Triangle(...([a, b, c].map((p) => p.clone().add(loose)) as [Vector3, Vector3, Vector3])),
    )
    expect(clearance(tube, tyre)).toBeGreaterThan(5)
    // The cut-out runs parallel to the tyre instead of touching it at a single point.
    const axis = new Vector3(0, 515, 157).normalize(),
      back = new Vector3(1e-4, -157, 515).normalize()
    for (let t = 130; t <= 240; t += 10) {
      const from = new Vector3(0, 272, 95).addScaledVector(axis, t)
      const edge = from.clone().addScaledVector(back, hits(tube, from, back).at(-1)!)
      const gap = Math.hypot(edge.y - 340, edge.z - 502) - 340
      expect.soft(gap, `edge at ${t} mm`).toBeGreaterThan(6.5)
      expect.soft(gap, `edge at ${t} mm`).toBeLessThan(9)
    }
    rider.dispose()
  })

  it('keeps its strength, its straight front and all of its joints', () => {
    const rider = createRider(style)
    const [down, tube, top, , shell, ...rest] = frameOf(rider)
    const axis = new Vector3(0, 515, 157).normalize()
    const ahead = new Vector3(1e-4, 157, -515).normalize()
    const across = new Vector3(1, 1e-4, 1e-4)
    const front: Vector3[] = []
    for (let t = 60; t <= 500; t += 20) {
      const from = new Vector3(0, 272, 95).addScaledVector(axis, t)
      const fore = hits(tube, from, ahead).at(-1)!,
        aft = hits(tube, from, ahead.clone().negate()).at(-1)!
      expect.soft(fore + aft, `depth at ${t} mm`).toBeGreaterThan(50)
      expect.soft(2 * hits(tube, from, across).at(-1)!, `width at ${t} mm`).toBeGreaterThan(29)
      front.push(from.addScaledVector(ahead, fore))
    }
    // The second bottle cage sits on the front between 100 and 300 mm.
    const line = new Line3(front[3], front[12])
    const on = new Vector3()
    for (const p of front.slice(3, 13))
      expect.soft(line.closestPointToPoint(p, true, on).distanceTo(p)).toBeLessThan(0.5)
    const cage = solids(rider, 'Contact points and cages').filter((body) => {
      const { min, max } = bounds(body)
      return min.y > 330 && max.y < 560 && max.z < 190 && min.z > -40
    })
    expect(cage.filter((body) => clearance(body, tube) === 0).length).toBeGreaterThanOrEqual(2)
    // Both chainstays grow out of the shell beside it, both seatstays end inside it.
    const seatstays = rest.filter((body) => {
      const { min, max } = bounds(body)
      return max.y > 600 && max.z > 480
    })
    expect(seatstays).toHaveLength(2)
    for (const stay of seatstays) {
      const { max } = bounds(stay)
      const end = points(stay).filter((p) => p.y > max.y - 22 && Math.abs(p.x) < 13)
      expect(end.some((p) => within(tube, p))).toBe(true)
      for (const p of points(stay.slice(-10))) expect(within(tube, p)).toBe(true)
    }
    for (const body of [down, top, shell]) expect(clearance(tube, body)).toBe(0)
    rider.dispose()
  })
})

const middle = (body: Solid) => bounds(body).getCenter(new Vector3())
type Pulley = { name: string; body: Solid; centre: Vector3; way: number; radius: number }

/** Twelve cogs, the lower and the upper jockey, the mech, then the chain and its 64 links. */
function drive(rider: Rider) {
  const bodies = solids(rider, 'Rear mech, cassette and chain')
  const chain = bodies.at(-65)!
  const ring = solids(rider, 'Cranks, pedals and chainrings')[0]
  // In the order in which the chain passes them. The upper jockey turns the other way.
  const pulleys = [
    { name: 'cog', body: bodies[6], way: 1, radius: 44 },
    { name: 'upper jockey', body: bodies[13], way: -1, radius: 24.5 },
    { name: 'lower jockey', body: bodies[12], way: 1, radius: 24.5 },
    { name: 'chainring', body: ring, way: 1, radius: 102 },
  ].map((pulley): Pulley => ({ ...pulley, centre: middle(pulley.body) }))
  return { chain, links: bodies.slice(-64), pulleys }
}

/** Angle from the top to the back at which a straight, taut run leaves one pulley for the next.
 * It touches opposite sides of two pulleys that turn against each other. */
function leaves(a: Pulley, b: Pulley) {
  const y = b.centre.y - a.centre.y,
    z = b.centre.z - a.centre.z
  return Math.atan2(z, y) - Math.acos((a.way * a.radius - b.way * b.radius) / Math.hypot(y, z))
}
const spot = ({ centre, way, radius }: Pulley, angle: number) =>
  new Vector3(0, way * Math.cos(angle), way * Math.sin(angle)).multiplyScalar(radius).add(centre)

/** Middle of the chain on a ray from inside a pulley, and the sides of its section there. */
function section(chain: Solid, from: Vector3, direction: Vector3, near: number) {
  const inPlane = hits(chain, from, direction).filter((d) => Math.abs(d - near) < 8)
  return inPlane.length === 2 ? (inPlane[0] + inPlane[1]) / 2 : NaN
}
/** The plane of the chain leans by the 1 mm between chainring and cog. */
const chainPlane = (chain: Solid, p: Vector3) => {
  const beside = points(chain).sort((a, b) => a.distanceToSquared(p) - b.distanceToSquared(p))[0]
  return beside.z > 440 ? 50.8 : beside.z < 200 ? 50 : 50 + (0.8 * (p.z - 95)) / 407
}

describe('chain', () => {
  const rider = createRider(style)
  const { chain, links, pulleys } = drive(rider)
  const runs = pulleys.map((from, i) => {
    const to = pulleys[(i + 1) % 4],
      angle = leaves(from, to)
    return { from, to, angle, start: spot(from, angle), end: spot(to, angle) }
  })

  it.each(pulleys.map((pulley, i) => [pulley.name, i] as const))(
    'lies round on the %s from tangent to tangent',
    (_, i) => {
      const pulley = pulleys[i],
        { centre, way, radius } = pulley
      const begin = runs[(i + 3) % 4].angle
      const turn = ((((runs[i].angle - begin) * way) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
      // Contact of about 105, 16, 90 and 180 degrees
      expect(turn).toBeGreaterThan([1.8, 0.25, 1.5, 3][i])
      const steps = Math.ceil(turn / 0.02)
      // Between the steps, since a ray exactly through the closing seam meets no side.
      for (let k = 0.5; k < steps; k++) {
        const angle = begin + (way * turn * k) / steps
        const out = spot(pulley, angle).sub(centre).normalize()
        const from = centre.clone().setX(chainPlane(chain, spot(pulley, angle)))
        const at = `${Math.round((turn * k * 180) / steps / Math.PI)}°`
        // Chords of a coarse or shortened arc cut below the pitch circle.
        expect.soft(Math.abs(section(chain, from, out, radius) - radius), at).toBeLessThan(0.25)
      }
      expect(clearance(chain, pulley.body)).toBe(0)
    },
  )

  it.each(runs.map(({ from, to }, i) => [from.name, to.name, i] as const))(
    'runs straight along the tangent from the %s to the %s',
    (_from, _to, i) => {
      const { start, end } = runs[i]
      const along = end.clone().sub(start).setX(0).normalize()
      const out = new Vector3(0, -along.z, along.y)
      for (let k = 0.5; k < 40; k++) {
        const p = start.clone().lerp(end, k / 40)
        const from = p.setX(chainPlane(chain, p)).addScaledVector(out, -10)
        const away = section(chain, from, out, 10) - 10
        expect.soft(Math.abs(away), `${Math.round(k * 2.5)} %`).toBeLessThan(0.3)
      }
    },
  )

  it('closes without a sharp corner and carries its links on the long runs', () => {
    // Middles of the rings of six points along the tube, both end caps left out.
    const rings: Vector3[] = []
    const { position } = (rider.root.getObjectByName('Rear mech, cassette and chain') as Mesh).geometry
      .attributes
    const first = Array.from({ length: position.count }, (_, i) =>
      new Vector3().fromBufferAttribute(position, i).multiplyScalar(1000),
    )
    const start = first.findIndex((p) => p.distanceTo(chain[0].a) < 0.001)
    const count = (chain.length - 12) / 12 + 1
    for (let i = 0; i < count; i++) {
      const ring = first.slice(start + 6 * i, start + 6 * i + 6)
      rings.push(ring.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(6))
    }
    expect(rings[0].distanceTo(rings.at(-1)!)).toBeLessThan(0.01)
    const ways = rings.slice(1).map((p, i) => p.clone().sub(rings[i]))
    ways.push(ways[0])
    for (let i = 1; i < ways.length; i++)
      expect.soft((ways[i].angleTo(ways[i - 1]) * 180) / Math.PI, `ring ${i}`).toBeLessThan(12)
    for (const link of links) expect.soft(clearance(link, chain)).toBe(0)
  })
})

describe('bolts of the rear caliper', () => {
  it('sink into the front edge of the seatstay with only their heads proud', () => {
    const rider = createRider(style)
    const stay = frameOf(rider).find((body) => {
      const { min, max } = bounds(body)
      return max.x < 0 && max.y > 600 && max.z > 480
    })!
    const bolts = solids(rider, 'Fittings').filter((body) => {
      const { min, max } = bounds(body)
      return max.z > 455 && min.y > 360 && max.y < 500
    })
    expect(bolts).toHaveLength(2)
    for (const bolt of bolts) {
      // Both caps come last, eight faces each. The first one is the head in front of the stay.
      const [head, foot] = [bolt.slice(-16, -8), bolt.slice(-8)]
      const inwards = middle(foot).sub(middle(head))
      expect(inwards.z).toBeGreaterThan(0)
      for (const p of [middle(head), ...points(head)]) {
        const [proud] = hits(stay, p, inwards)
        // The whole rim of the head stands over the stay, just in front of it.
        expect.soft(proud).toBeGreaterThan(0.3)
        expect.soft(proud).toBeLessThan(0.9)
      }
      expect(2 * middle(head).distanceTo(head[0].b)).toBeGreaterThan(3.5)
    }
    rider.dispose()
  })
})
