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
const bracket = [272, 95],
  hub = [340, 502]

/** Closed bodies of a mesh in build order, in mm on the bike. End caps are fans and belong to the
 * tube before them. Everything below measures these triangles, not the path of the tube. */
function solids(rider: Rider, name: string, parent?: string): Solid[] {
  const found = rider.root.getObjectsByProperty('name', name) as Mesh[]
  const mesh = found.find((m) => !parent || m.parent!.name === parent)!
  const frame = rider.root.children[0].matrixWorld.clone().invert().multiply(mesh.matrixWorld)
  const { position } = mesh.geometry.attributes
  const index = mesh.geometry.index!.array
  const points = Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i).applyMatrix4(frame).multiplyScalar(1000),
  )
  const parents = points.map((_, i) => i)
  const find = (i: number): number => {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]]
    return i
  }
  for (let i = 0; i < index.length; i += 3) {
    parents[find(index[i + 1])] = find(index[i])
    parents[find(index[i + 2])] = find(index[i])
  }
  const parts = new Map<number, { size: number; faces: Solid }>()
  points.forEach((_, i) => {
    const part = parts.get(find(i)) ?? { size: 0, faces: [] }
    part.size++
    parts.set(find(i), part)
  })
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i], index[i + 1], index[i + 2]].map((j) => points[j])
    parts.get(find(index[i]))!.faces.push(new Triangle(a, b, c))
  }
  const bodies: Solid[] = []
  for (const { size, faces } of parts.values()) {
    if (faces.length === size - 1 && bodies.length) bodies.at(-1)!.push(...faces)
    else bodies.push(faces)
  }
  return bodies
}

const corners = (body: Solid) => body.flatMap(({ a, b, c }) => [a, b, c])
const range = (body: Solid, value: (p: Vector3) => number) => {
  let low = Infinity,
    high = -Infinity
  for (const p of corners(body)) {
    low = Math.min(low, value(p))
    high = Math.max(high, value(p))
  }
  return [low, high]
}

function chainstay(rider: Rider, side = 1) {
  const stays = solids(rider, 'Aero frame and fork').filter((body) => {
    const [front, back] = range(body, (p) => p.z)
    return (
      range(body, (p) => side * p.x)[0] > 5 &&
      front < 140 &&
      back > 480 &&
      range(body, (p) => p.y)[1] < 400
    )
  })
  expect(stays).toHaveLength(1)
  return stays[0]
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
  const boxed = (body: Solid) =>
    body.map((face) => ({ face, box: new Box3().setFromPoints([face.a, face.b, face.c]) }))
  const gap = (s: Box3, t: Box3) =>
    Math.hypot(
      Math.max(0, s.min.x - t.max.x, t.min.x - s.max.x),
      Math.max(0, s.min.y - t.max.y, t.min.y - s.max.y),
      Math.max(0, s.min.z - t.max.z, t.min.z - s.max.z),
    )
  const own = boxed(a),
    whole = new Box3().setFromPoints(corners(a))
  // Nearest faces first, so that the rest can be skipped by their boxes.
  const others = boxed(b)
    .map((other) => ({ ...other, away: gap(whole, other.box) }))
    .sort((s, t) => s.away - t.away)
  let best = 40
  for (const { face, box, away } of others) {
    if (away >= best) break
    for (const { face: mine, box: around } of own) {
      if (gap(around, box) < best) best = Math.min(best, apart(mine, face))
    }
  }
  return best
}

/** A full turn sweeps a body around its axle. In the plane of x and radius, the gap between two
 * outlines is the smallest gap at any crank angle, without sampling single angles. */
function outline(body: Solid, [y, z]: number[], step = 0.5) {
  const cells = new Set<number>()
  const p = new Vector3(),
    q = new Vector3()
  for (const { a, b, c } of body) {
    // Split along the shortest edge to keep long, thin faces cheap.
    const [s, t, tip] = [
      [a, b, c],
      [b, c, a],
      [c, a, b],
    ].sort((u, v) => u[0].distanceTo(u[1]) - v[0].distanceTo(v[1]))[0]
    const n = Math.ceil(s.distanceTo(t) / step) || 1
    const m = Math.ceil(Math.max(s.distanceTo(tip), t.distanceTo(tip)) / step)
    for (let i = 0; i <= n; i++) {
      p.lerpVectors(s, t, i / n)
      for (let j = 0; j <= m; j++) {
        q.lerpVectors(p, tip, j / m)
        const radius = Math.hypot(q.y - y, q.z - z)
        cells.add(Math.round(q.x / step + 500) * 10000 + Math.round(radius / step))
      }
    }
  }
  return [...cells].map((k) => [(Math.floor(k / 10000) - 500) * step, (k % 10000) * step])
}

function sweptClearance(a: Solid, b: Solid, axle: number[]) {
  // Fill the stay between its sides at each radius. That can only shorten a gap.
  const rows = new Map<number, [number, number]>()
  for (const [x, r] of outline(a, axle)) {
    const [low, high] = rows.get(r) ?? [x, x]
    rows.set(r, [Math.min(low, x), Math.max(high, x)])
  }
  let best = 40
  for (const [x, r] of outline(b, axle)) {
    for (const [radius, [low, high]] of rows) {
      const across = Math.max(0, low - x, x - high)
      if (across < best) best = Math.min(best, Math.hypot(across, radius - r))
    }
  }
  return best
}

// Both rings, spindle, spider, then arm, pedal spindle and pedal body on each side.
function crankset(rider: Rider, side: number) {
  const bodies = solids(rider, 'Cranks, pedals and chainrings')
  expect(bodies).toHaveLength(21)
  return {
    'large ring': bodies[0],
    'small ring': bodies[1],
    spindle: bodies[2],
    spider: bodies.slice(3, 15).flat(),
    arm: bodies[side < 0 ? 15 : 18],
    pedal: bodies.slice(...(side < 0 ? [16, 18] : [19])).flat(),
  }
}

// Twelve cogs, the lower and the upper jockey, the parts of the mech, then the chain with 64 links.
function drivetrain(rider: Rider) {
  const bodies = solids(rider, 'Rear mech, cassette and chain')
  const [jockey, guide] = bodies.slice(12, 14)
  return {
    cogs: bodies.slice(0, 12),
    jockey,
    guide,
    mech: bodies.slice(14, -65),
    chain: bodies.slice(-65).flat(),
  }
}

describe('chainstays', () => {
  it.each([
    ['right', 1],
    ['left', -1],
  ] as const)(
    'clear the rings, spider, spindle and crank arm on the %s through a full turn',
    (_, side) => {
      const rider = createRider(style)
      rider.root.updateMatrixWorld(true)
      const stay = chainstay(rider, side)
      const least = {
        'large ring': 4,
        'small ring': 4,
        spindle: 0.5,
        spider: 5,
        arm: 8,
        pedal: 20,
      }
      const crank = crankset(rider, side)
      for (const [name, body] of Object.entries(crank)) {
        const gap = sweptClearance(stay, body, bracket)
        expect.soft(gap, name).toBeGreaterThan(least[name as keyof typeof least])
        // The outline never promises more room than the real meshes have.
        expect.soft(clearance(stay, body), name + ' at rest').toBeGreaterThan(gap - 0.8)
      }
      rider.dispose()
    },
  )

  it.each(['aero', 'classic'] as const)(
    'clears the tyre, cassette, chain and mech with %s wheels',
    (wheels) => {
      const rider = createRider({ ...style, wheels })
      rider.root.updateMatrixWorld(true)
      const stay = chainstay(rider)
      expect
        .soft(clearance(stay, solids(rider, 'Tyre and sidewalls', 'Rear wheel').flat()), 'tyre')
        .toBeGreaterThan(6)
      for (const name of ['Carbon rim and spokes', 'Rotor and hardware']) {
        const turning = solids(rider, name, 'Rear wheel').flat()
        expect.soft(sweptClearance(stay, turning, hub), name).toBeGreaterThan(3)
      }
      const { cogs, jockey, guide, mech, chain } = drivetrain(rider)
      expect.soft(clearance(stay, cogs.flat()), 'cassette').toBeGreaterThan(2)
      expect.soft(clearance(stay, [...jockey, ...guide]), 'jockey wheels').toBeGreaterThan(20)
      expect.soft(clearance(stay, chain), 'chain').toBeGreaterThan(8)
      // The mech hangs on the dropout, not on the stay.
      expect.soft(clearance(stay, mech.flat()), 'mech').toBeGreaterThan(0.3)
      rider.dispose()
    },
  )

  it.each(['woman', 'man'] as const)(
    'leaves room for the right shoe of the %s in every build',
    (athlete) => {
      for (const build of ['slim', 'regular', 'strong'] as const) {
        const rider = createRider({ ...style, athlete, build })
        rider.root.updateMatrixWorld(true)
        const outer = range(chainstay(rider), (p) => p.x)[1]
        const shoe = rider.root.getObjectByName('Right shoe')!
        const p = new Vector3()
        let inner = Infinity
        for (const [drink, halt] of [
          [0, 0],
          [0.3, 0],
          [0, 0.5],
          [0, 1],
          [0.3, 1],
        ]) {
          for (let deg = 0; deg < 360; deg += 15) {
            rider.seek(
              { seconds: 1, along: 0, phase: (deg * Math.PI) / 180 },
              8,
              85,
              0.6,
              0,
              0,
              drink,
              halt,
            )
            rider.root.updateMatrixWorld(true)
            const local = rider.root.children[0].matrixWorld.clone().invert()
            for (const mesh of shoe.children as Mesh[]) {
              const { position } = mesh.geometry.attributes
              const frame = local.clone().multiply(mesh.matrixWorld)
              for (let i = 0; i < position.count; i++)
                inner = Math.min(inner, 1000 * p.fromBufferAttribute(position, i).applyMatrix4(frame).x)
            }
          }
        }
        // A plane between both bodies holds at every height and angle.
        expect(inner - outer, build).toBeGreaterThan(5)
        rider.dispose()
      }
    },
  )

  it.each([
    ['right', 1],
    ['left', -1],
  ] as const)('grow out of the bracket shell and close around the rear axle on the %s', (_, side) => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const stay = chainstay(rider, side)
    const [front] = range(stay, (p) => p.z)
    const start = corners(stay).filter((p) => p.z < front + 12)
    expect(start.length).toBeGreaterThan(10)
    for (const p of start) {
      // The shell is a cylinder of 18 sides, 74 mm across and 82 mm long.
      expect(Math.hypot(p.y - bracket[0], p.z - bracket[1])).toBeLessThan(37 * Math.cos(Math.PI / 18))
      expect(Math.abs(p.x)).toBeLessThan(41)
    }
    const end = corners(stay).filter((p) => p.z > 485)
    const [low, high] = [
      Math.min(...end.map((p) => side * p.x)),
      Math.max(...end.map((p) => side * p.x)),
    ]
    // Inside the length of the axle end, with enough material above and below its 24 mm.
    expect(low).toBeGreaterThan(60)
    expect(high).toBeLessThan(81)
    expect(high - low).toBeGreaterThan(7)
    expect(Math.max(...end.map((p) => p.y))).toBeGreaterThan(352.5)
    expect(Math.min(...end.map((p) => p.y))).toBeLessThan(327.5)
    // It still meets the seatstay on the same side.
    const seatstay = solids(rider, 'Aero frame and fork').find(
      (body) =>
        range(body, (p) => side * p.x)[0] > 0 &&
        range(body, (p) => p.y)[1] > 600 &&
        range(body, (p) => p.z)[1] > 480,
    )!
    expect(clearance(stay, seatstay)).toBe(0)
    rider.dispose()
  })
})

/** Frame parts of one side that reach the rear axle: both stays and the dropout. */
function rearEnd(rider: Rider, side: number) {
  const parts: Record<string, Solid> = {}
  for (const body of solids(rider, 'Aero frame and fork')) {
    const [low, high] = range(body, (p) => side * p.x)
    if (low < 0 || range(body, (p) => p.z)[1] < 480) continue
    const [bottom, top] = range(body, (p) => p.y)
    parts[top > 600 ? 'seatstay' : bottom < 300 ? 'chainstay' : 'dropout'] = body
    expect(high).toBeLessThan(81)
  }
  return parts
}

// The static ends of the axle, the parts of the brake caliper and its bolts.
function axleFittings(rider: Rider) {
  const near = (name: string) =>
    solids(rider, name).filter(
      (body) => range(body, (p) => p.z)[1] > 455 && range(body, (p) => p.y)[1] < 500,
    )
  const [left, right, ...caliper] = near('Contact points and cages')
  const bolts = near('Fittings').filter((body) => range(body, (p) => p.y)[0] > 360)
  return { left, right, caliper, bolts }
}

/** Inside a closed body, by the number of faces between a point and the outside. */
function within(body: Solid, p: Vector3) {
  const ray = new Ray(p, new Vector3(0.31, 0.83, 0.47).normalize()),
    hit = new Vector3()
  return body.filter(({ a, b, c }) => ray.intersectTriangle(a, b, c, false, hit)).length % 2 === 1
}

describe('seatstays and rear axle', () => {
  it.each([
    ['right', 'aero'],
    ['right', 'classic'],
    ['left', 'aero'],
    ['left', 'classic'],
  ] as const)('keep the %s side clear of a turning %s wheel and the drive', (name, wheels) => {
    const rider = createRider({ ...style, wheels })
    rider.root.updateMatrixWorld(true)
    const side = name === 'right' ? 1 : -1
    const parts = rearEnd(rider, side)
    const tyre = solids(rider, 'Tyre and sidewalls', 'Rear wheel').flat()
    const turning = ['Carbon rim and spokes', 'Rotor and hardware'].map((part) =>
      solids(rider, part, 'Rear wheel').flat(),
    )
    const { cogs, jockey, guide, mech, chain } = drivetrain(rider)
    const { caliper } = axleFittings(rider)
    for (const [part, body] of Object.entries(parts)) {
      expect.soft(clearance(body, tyre), part + ', tyre').toBeGreaterThan(6)
      for (const wheel of turning)
        expect.soft(sweptClearance(body, wheel, hub), part + ', wheel').toBeGreaterThan(4)
      if (side < 0) {
        // The caliper is bolted to the seatstay.
        if (part !== 'seatstay')
          expect.soft(clearance(body, caliper.flat()), part + ', caliper').toBeGreaterThan(8)
        continue
      }
      expect.soft(clearance(body, cogs.flat()), part + ', cassette').toBeGreaterThan(2)
      expect.soft(clearance(body, [...jockey, ...guide]), part + ', jockeys').toBeGreaterThan(20)
      expect.soft(clearance(body, chain), part + ', chain').toBeGreaterThan(8)
      // The dropout carries the mech. The stays stay out of its way.
      if (part !== 'dropout')
        expect.soft(clearance(body, mech.flat()), part + ', mech').toBeGreaterThan(0.3)
    }
    // The end of the axle clamps the dropout. The hub turns beside it.
    const end = axleFittings(rider)[name]
    for (const wheel of turning) expect.soft(sweptClearance(end, wheel, hub)).toBeGreaterThan(0.2)
    rider.dispose()
  })

  it('close their ends inside the seat tube and the dropouts on both sides', () => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const tube = solids(rider, 'Aero frame and fork')[1]
    const ends = axleFittings(rider)
    const [right, left] = [1, -1].map((side) => {
      const { seatstay, chainstay: lower, dropout } = rearEnd(rider, side)
      expect(dropout, 'dropout').toBeDefined()
      expect(clearance(dropout, side > 0 ? ends.right : ends.left)).toBe(0)
      // The caps are fans of ten faces at both ends, built after the tube.
      const caps = [seatstay.slice(-10), seatstay.slice(-20, -10), lower.slice(-10)]
      for (const [i, cap] of caps.entries()) {
        const around = i === 0 ? tube : dropout
        for (const p of corners(cap)) expect(within(around, p), `cap ${i}`).toBe(true)
      }
      return new Box3().setFromPoints(corners(seatstay).map((p) => new Vector3(side * p.x, p.y, p.z)))
    })
    expect(left.min.distanceTo(right.min)).toBeLessThan(0.01)
    expect(left.max.distanceTo(right.max)).toBeLessThan(0.01)
    rider.dispose()
  })

  it.each(
    (['woman', 'man'] as const).flatMap((athlete) =>
      (['slim', 'regular', 'strong'] as const).map((build) => [build, athlete] as const),
    ),
  )('leave room with the mech and caliper for the shoes and calves of the %s %s', (build, athlete) => {
    const rider = createRider({ ...style, athlete, build })
    rider.root.updateMatrixWorld(true)
    const limbs = rider.root
      .getObjectsByProperty('isMesh', true)
      .filter((mesh) => / (shoe|leg)/.test(mesh.parent!.name + ' ' + mesh.name)) as Mesh[]
    expect(limbs).toHaveLength(8)
    const p = new Vector3(),
      on = new Vector3()
    const frame = [1, -1].map((side) => {
      const { caliper, bolts } = axleFittings(rider)
      const fitted = side > 0 ? drivetrain(rider).mech : [...caliper, ...bolts]
      const body = [...Object.values(rearEnd(rider, side)), ...fitted].flat()
      return { body, room: new Box3().setFromPoints(corners(body)).expandByScalar(16) }
    })
    let least = 16
    for (const halt of [0, 0.3, 1]) {
      for (let deg = 0; deg < 360; deg += 30) {
        const at = { seconds: 1, along: 0, phase: (deg * Math.PI) / 180 }
        rider.seek(at, halt ? 0 : 8, halt ? 0 : 85, 0.6, 0, 0, 0, halt)
        rider.root.updateMatrixWorld(true)
        const local = rider.root.children[0].matrixWorld.clone().invert()
        for (const mesh of limbs) {
          const place = local.clone().multiply(mesh.matrixWorld)
          for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
            mesh.getVertexPosition(i, p).applyMatrix4(place).multiplyScalar(1000)
            for (const { body, room } of frame) {
              if (!room.containsPoint(p)) continue
              for (const face of body)
                least = Math.min(least, face.closestPointToPoint(p, on).distanceTo(p))
            }
          }
        }
      }
    }
    expect(least).toBeGreaterThan(15)
    rider.dispose()
  })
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

describe('rear mech', () => {
  it.each(['aero', 'classic'] as const)('stays clear of the cogs and the turning %s wheel', (wheels) => {
    const rider = createRider({ ...style, wheels })
    rider.root.updateMatrixWorld(true)
    const { cogs, jockey, guide, mech } = drivetrain(rider)
    for (const [i, cog] of cogs.entries()) {
      expect.soft(clearance(cog, mech.flat()), `mech, cog ${i + 1}`).toBeGreaterThan(4)
      expect.soft(clearance(cog, [...jockey, ...guide]), `jockeys, cog ${i + 1}`).toBeGreaterThan(8)
    }
    for (const name of ['Carbon rim and spokes', 'Rotor and hardware', 'Tyre and sidewalls']) {
      const turning = solids(rider, name, 'Rear wheel').flat()
      const gap = sweptClearance([...mech.flat(), ...jockey, ...guide], turning, hub)
      expect.soft(gap, name).toBeGreaterThan(6)
    }
    rider.dispose()
  })

  it('hangs from the dropout alone and carries both jockeys', () => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const { cogs, jockey, guide, mech } = drivetrain(rider)
    const { dropout, ...stays } = rearEnd(rider, 1)
    const parts = { dropout, jockey, guide, ...numbered('mech', mech) }
    expect(assembly(parts, 'dropout')).toEqual(Object.keys(parts).sort())
    for (const body of [axleFittings(rider).right, ...Object.values(stays), ...cogs])
      expect.soft(clearance(body, mech.flat())).toBeGreaterThan(0.3)
    // One hanger at the lower edge of the plate, below the end of the axle.
    const mounts = mech.filter((body) => clearance(body, dropout) === 0)
    expect(mounts).toHaveLength(1)
    const [low, high] = range(mounts[0], (p) => p.y)
    expect(high).toBeLessThan(hub[0] - 12)
    expect(high).toBeGreaterThan(range(dropout, (p) => p.y)[0])
    expect(low).toBeLessThan(range(dropout, (p) => p.y)[0] - 10)
    rider.dispose()
  })

  it('guides the chain in one plane from its cog around both jockeys', () => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const { cogs, jockey, guide, mech, chain } = drivetrain(rider)
    expect(cogs.flatMap((cog, i) => (clearance(cog, chain) === 0 ? [i + 1] : []))).toEqual([7])
    const middle = (body: Solid, value: (p: Vector3) => number) => {
      const [low, high] = range(body, value)
      return (low + high) / 2
    }
    const plane = middle(cogs[6], (p) => p.x)
    // Down in front of the upper jockey, then behind the lower one: they turn in opposite directions.
    for (const [name, pulley, way] of [
      ['guide', guide, -1],
      ['jockey', jockey, 1],
    ] as const) {
      expect.soft(Math.abs(middle(pulley, (p) => p.x) - plane), name).toBeLessThan(0.5)
      expect.soft(clearance(pulley, chain), name).toBe(0)
      const [y, z] = [middle(pulley, (p) => p.y), middle(pulley, (p) => p.z)]
      const beside = chain.filter((face) => {
        const [low, high] = range([face], (p) => p.y)
        return low <= y && high >= y && range([face], (p) => p.z)[0] > 440
      })
      expect(beside.length, name).toBeGreaterThan(0)
      for (const p of corners(beside)) expect.soft(way * (p.z - z), name).toBeGreaterThan(18)
    }
    expect(clearance(chain, mech.flat())).toBeGreaterThan(1.5)
    rider.dispose()
  })
})

describe('rear caliper', () => {
  it.each(['aero', 'classic'] as const)('sits astride the turning rotor of the %s wheel', (wheels) => {
    const rider = createRider({ ...style, wheels })
    rider.root.updateMatrixWorld(true)
    const { caliper, bolts } = axleFittings(rider)
    const rotor = solids(rider, 'Rotor and hardware', 'Rear wheel').flat()
    for (const [i, body] of caliper.entries()) {
      // The outline is rounded to half a millimetre, the exact gap covers the pads.
      expect.soft(clearance(body, rotor), `part ${i}`).toBeGreaterThan(0.3)
      expect.soft(sweptClearance(body, rotor, hub), `part ${i}, full turn`).toBeGreaterThan(0.2)
    }
    const whole = [...caliper, ...bolts].flat()
    const spokes = solids(rider, 'Carbon rim and spokes', 'Rear wheel').flat()
    expect.soft(sweptClearance(whole, spokes, hub), 'spokes').toBeGreaterThan(8)
    const tyre = solids(rider, 'Tyre and sidewalls', 'Rear wheel').flat()
    expect.soft(clearance(whole, tyre), 'tyre').toBeGreaterThan(8)
    // Within a millimetre of both braking faces, 69.5 mm from the axle.
    for (const side of [-1, 1]) {
      const track = new Vector3(-53 + side, hub[0] + 69.5 * Math.cos(0.2), hub[1] + 69.5 * Math.sin(0.2))
      const on = new Vector3()
      const gaps = caliper.map((body) =>
        Math.min(...body.map((face) => face.closestPointToPoint(track, on).distanceTo(track))),
      )
      expect.soft(Math.min(...gaps), `face ${side}`).toBeLessThan(1)
      expect(caliper.some((body) => within(body, track))).toBe(false)
    }
    rider.dispose()
  })

  it('is bolted to the left seatstay and to nothing else', () => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const { caliper, bolts, left } = axleFittings(rider)
    const { seatstay, chainstay: lower, dropout } = rearEnd(rider, -1)
    const parts = { seatstay, ...numbered('caliper', caliper), ...numbered('bolt', bolts) }
    expect(assembly(parts, 'seatstay')).toEqual(Object.keys(parts).sort())
    // Both bolts reach from the front of the stay into the same foot behind it.
    expect(bolts).toHaveLength(2)
    const foot = caliper.filter((body) => bolts.every((bolt) => clearance(body, bolt) === 0))
    expect(foot).toHaveLength(1)
    for (const bolt of bolts) expect(clearance(bolt, seatstay)).toBe(0)
    for (const body of [lower, dropout, left])
      expect.soft(clearance(body, [...caliper, ...bolts].flat())).toBeGreaterThan(8)
    rider.dispose()
  })
})

/** Parts of the main triangle in build order, before both sides of the stays and fork. */
function triangle(rider: Rider) {
  const [down, seat, top, head, shell] = solids(rider, 'Aero frame and fork')
  return { down, seat, top, head, shell }
}

describe('down tube', () => {
  it.each(['aero', 'classic'] as const)(
    'leaves a narrow gap to the turning and steering %s front wheel',
    (wheels) => {
      const rider = createRider({ ...style, wheels })
      rider.root.updateMatrixWorld(true)
      const { down, head } = triangle(rider)
      // Rim, spokes and rotor turn inside the tyre bead at every angle.
      for (const name of ['Carbon rim and spokes', 'Rotor and hardware']) {
        const [, reach] = range(solids(rider, name, 'Front wheel').flat(), (p) =>
          Math.hypot(p.y - 340, p.z + 502),
        )
        expect.soft(reach, name).toBeLessThan(315)
      }
      // The tyre is round, so that only steering changes its gap. The curvature is capped at 0.04.
      for (const bend of [0, -1, 1]) {
        rider.seek({ seconds: 1, along: 0, phase: 0 }, 8, 0, 0, bend, 0)
        rider.root.updateMatrixWorld(true)
        const tyre = solids(rider, 'Tyre and sidewalls', 'Front wheel').flat()
        const gap = clearance(down, tyre)
        expect.soft(gap, `tyre, bend ${bend}`).toBeGreaterThan(7)
        expect.soft(gap, `tyre, bend ${bend}`).toBeLessThan(12)
        expect.soft(clearance(head, tyre), `head tube, bend ${bend}`).toBeGreaterThan(10)
      }
      rider.dispose()
    },
  )

  it('joins the bracket and the head tube, clear of the top tube and the crank', () => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const { down, seat, top, head, shell } = triangle(rider)
    for (const body of [seat, shell]) expect(clearance(down, body)).toBe(0)
    // The upper cap, a fan of 16 faces, is the last part of the tube.
    for (const p of corners(down.slice(-16))) expect(within(head, p)).toBe(true)
    const upper = down.filter((face) => range([face], (p) => p.z)[1] < -200)
    expect(clearance(upper, top)).toBeGreaterThan(15)
    // A plane beside the tube keeps every turning part away at any crank angle.
    for (const side of [1, -1]) {
      const { spindle, ...turning } = crankset(rider, side)
      expect(clearance(down, spindle)).toBe(0)
      const parts = side > 0 ? turning : { arm: turning.arm, pedal: turning.pedal }
      for (const [name, body] of Object.entries(parts)) {
        const gap = range(body, (p) => side * p.x)[0] - range(down, (p) => side * p.x)[1]
        expect.soft(gap, name).toBeGreaterThan(5)
      }
    }
    // All four chevrons lie on each flank.
    const marks = solids(rider, 'Aero frame and fork').filter((body) => {
      const [low, high] = range(body, (p) => Math.abs(p.x))
      return (
        low > 15 && high < 30 && range(body, (p) => p.y)[1] < 620 && range(body, (p) => p.z)[0] > -250
      )
    })
    expect(marks).toHaveLength(8)
    for (const mark of marks) expect.soft(clearance(mark, down)).toBeLessThan(0.3)
    rider.dispose()
  })

  it('carries the bottle cage on two standoffs', () => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const { down } = triangle(rider)
    const cage = solids(rider, 'Contact points and cages').filter(
      (body) =>
        range(body, (p) => p.z)[1] < 0 &&
        range(body, (p) => p.y)[0] > 450 &&
        range(body, (p) => p.y)[1] < 720,
    )
    // Four bolts and spacers, the rail, two arms and their six ribs.
    expect(cage).toHaveLength(13)
    const parts = { down, ...numbered('cage', cage) }
    expect(assembly(parts, 'down')).toEqual(Object.keys(parts).sort())
    expect(cage.filter((body) => clearance(body, down) === 0)).toHaveLength(2)
    const bottle = solids(rider, 'Down tube bottle').flat()
    expect(clearance(bottle, down)).toBeGreaterThan(15)
    rider.dispose()
  })

  it('leaves room for the bottle and the gripping hand below the top tube', () => {
    const rider = createRider(style)
    rider.root.updateMatrixWorld(true)
    const { down, top, head } = triangle(rider)
    const bottle = rider.root.getObjectByName('Down tube bottle')!
    const wrist = rider.root.getObjectByName('Right wrist')!
    const hand = ['Glove and fingers', 'Fingertips'].map((name) => wrist.getObjectByName(name) as Mesh)
    const p = new Vector3(),
      on = new Vector3()
    const tubes = Object.entries({ down, top, head }).map(([name, body]) => ({
      name,
      body: body.map((face) => ({ face, box: new Box3().setFromPoints([face.a, face.b, face.c]) })),
      room: new Box3().setFromPoints(corners(body)).expandByScalar(50),
      bottle: 50,
      hand: 50,
    }))
    // Setting the bottle back runs through the same poses.
    for (let i = 50; i <= 140; i += 2) {
      rider.seek({ seconds: 1, along: 0, phase: 0 }, 8, 80, 0.5, 0, 0, i / 500)
      rider.root.updateMatrixWorld(true)
      const measure = (part: 'bottle' | 'hand', radius = 0) => {
        for (const tube of tubes) {
          if (!tube.room.containsPoint(p)) continue
          for (const { face, box } of tube.body) {
            if (box.distanceToPoint(p) - radius >= tube[part]) continue
            const away = face.closestPointToPoint(p, on).distanceTo(p)
            tube[part] = Math.min(tube[part], away - radius)
          }
        }
      }
      // The body is 72 mm across up to the shoulder, the cap 68 mm below its nozzle.
      for (let t = 0; t <= 175; t += 5) {
        p.set(0, t, 0).applyQuaternion(bottle.quaternion).addScaledVector(bottle.position, 1000)
        measure('bottle', t > 110 ? 34 : 36)
      }
      const local = rider.root.children[0].matrixWorld.clone().invert()
      for (const mesh of hand) {
        const place = local.clone().multiply(mesh.matrixWorld)
        for (let k = 0; k < mesh.geometry.attributes.position.count; k++) {
          mesh.getVertexPosition(k, p).applyMatrix4(place).multiplyScalar(1000)
          measure('hand')
        }
      }
    }
    for (const tube of tubes) {
      expect.soft(tube.bottle, `bottle, ${tube.name} tube`).toBeGreaterThan(6)
      expect.soft(tube.hand, `hand, ${tube.name} tube`).toBeGreaterThan(2.5)
    }
    rider.dispose()
  })
})
