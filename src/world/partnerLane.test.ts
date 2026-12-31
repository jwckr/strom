import { Euler, Matrix4, Mesh, Vector3 } from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { fleet, footprint, player as envelope, separation } from '../../tools/encounters/bikes'
import { groundFor } from '../../tools/encounters/ground'
import { createTraffic } from '../cycling-life/traffic'
import { createRider, LiveHalt } from '../rider'
import { circuits, type Circuit } from './course'
import { bankAngle, bendAt, MAX_BANK, orientRider } from './cornering'
import { placement } from './finishLine/placement'
import { carriageway } from './finishLine/profile'
import {
  BEHIND,
  BESIDE,
  besideAt,
  BODY_GAP,
  COMFORT,
  DIKE,
  EDGE,
  FASTEST,
  figure,
  partnerGap,
  partnerLane,
  partnerView,
  preparePartnerLane,
} from './partnerLane'
import { offset, type Section, type XYZ } from './path'
import { initialOrbit, photoCamera, photoRoom } from './photoCamera'
import { rideCamera } from './rideCamera'

const courses = Object.values(circuits)
/** Sideways reach of the head in the hardest lean, negative to the left. */
const tilt = (course: Circuit, s: number) =>
  -Math.sin(bankAngle(bendAt(course, s), FASTEST)) * figure.height

type Box = { at: XYZ; dx: number; dz: number; left: number; right: number }
/** Gap between two figures seen from above, on the best separating axis. Negative when they overlap. */
function gapBetween(a: Box, b: Box) {
  const corners = ({ at, dx, dz, left, right }: Box) =>
    [-left, right].flatMap((r) =>
      [-figure.half, figure.half].map((f) => [at.x - dz * r + dx * f, at.z + dx * r + dz * f]),
    )
  const p = corners(a),
    q = corners(b)
  let gap = -Infinity
  for (const { dx, dz } of [a, b])
    for (const [x, z] of [
      [dx, dz],
      [-dz, dx],
    ]) {
      const u = p.map((c) => c[0] * x + c[1] * z),
        v = q.map((c) => c[0] * x + c[1] * z)
      gap = Math.max(gap, Math.min(...u) - Math.max(...v), Math.min(...v) - Math.max(...u))
    }
  return gap
}

/** Posed vertices around the origin of the bike, x y z in turn. */
type Pose = Float32Array
const maxTilt = Math.sin(MAX_BANK)
const nobody = () => ({ left: 0, right: 0, half: 0, height: 0, bankedRight: 0 })

function reachOf(pose: Pose) {
  const reach = nobody()
  for (let i = 0; i < pose.length; i += 3) {
    reach.left = Math.max(reach.left, -pose[i])
    reach.right = Math.max(reach.right, pose[i])
    reach.height = Math.max(reach.height, pose[i + 1])
    // Pitch in YXZ leaves the lateral projection unchanged. Bound all rolls
    // using each vertex's own height, even for the foot-down and restart poses.
    const tilted = Math.max(0, pose[i]) + Math.abs(pose[i + 1]) * maxTilt
    reach.bankedRight = Math.max(reach.bankedRight, tilted)
    reach.half = Math.max(reach.half, Math.abs(pose[i + 2]))
  }
  return reach
}

/** Both athletes of one side of the pair, with the widest pose of each towards the other side. */
const side = (towards: 'left' | 'right') => {
  const reach = nobody()
  const riding: Pose[] = [],
    widest: Pose[] = []
  return {
    reach,
    riding,
    widest,
    watch() {
      let most = 0
      const index = widest.length
      return (pose: Pose) => {
        const now = reachOf(pose)
        for (const key of Object.keys(reach) as (keyof typeof reach)[])
          reach[key] = Math.max(reach[key], now[key])
        if (now[towards] <= most) return
        most = now[towards]
        widest[index] = pose
      }
    },
  }
}
/** The player drinks. The partner passes on the right of the player and never has a bottle in hand. */
const player = side('right'),
  partner = side('left')

/** Run the animation instead of picking poses, so that a new way to stop or drink is measured too. */
function measure(athlete: 'woman' | 'man') {
  const rider = createRider({
    athlete,
    build: 'strong',
    wheels: 'aero',
    jersey: '#ff4824',
    bike: '#f5efdf',
    helmet: '#1c2028',
    skin: '#bd7855',
  })
  const meshes: Mesh[] = []
  rider.root.traverse((node) => {
    if (node instanceof Mesh) meshes.push(node)
  })
  const count = meshes.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0)
  const v = new Vector3()
  function posed(): Pose {
    const pose = new Float32Array(3 * count)
    let next = 0
    rider.root.updateMatrixWorld(true)
    for (const mesh of meshes)
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++, next += 3)
        mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).toArray(pose, next)
    return pose
  }
  const own = player.watch(),
    other = partner.watch()
  const turn = 2 * Math.PI
  // One revolution in a sprint, with the bars turned as far as the sharpest bend and beyond.
  for (let i = 0; i < 12; i++) {
    const at = { seconds: i / 18, along: 0, phase: (i * turn) / 12 }
    rider.seek(at, 12, 90, 1, 0.08 * ((i % 3) - 1), 0)
    const pose = posed()
    own(pose)
    other(pose)
    if (i % 3 === 0) partner.riding.push(pose)
  }
  // The whole way of the bottle, each time with the crank in four places.
  for (let i = 1; i < 40; i++)
    for (let k = 0; k < 4; k++) {
      const phase = ((k + (i % 3) / 3) * turn) / 4
      rider.seek({ seconds: i / 6, along: 0, phase }, 12, 90, 1, 0, 0, i / 40)
      own(posed())
    }
  // Put the foot down, set off by one push that stalls, then ride away. After the
  // push the bike stands ahead of the foot, which spreads the leg a little more.
  const dt = 0.1
  const speedAt = (frame: number) => (frame === 21 || frame >= 28 ? 1.2 : 0)
  for (const bottle of [false, true])
    for (let k = 0; k < (bottle ? 2 : 4); k++) {
      const halt = new LiveHalt()
      let along = 0
      rider.update(k / 4, 12, 60, 0) // A quarter turn of the crank further each time.
      halt.step(0, along, 1, { powerW: 0, gradePercent: 0 })
      for (let frame = 1; frame <= 38; frame++) {
        const speed = speedAt(frame)
        along += speed * dt
        halt.step(frame * dt * 1000, along, speed, { powerW: speed * 80, gradePercent: 0 })
        const drink = bottle ? frame / 60 : 0
        rider.update(halt.seconds, speed, speed * 23, 0, drink, 0, 0, halt.grounded, halt.metres, false)
        if (bottle) own(posed())
        else other(posed())
      }
    }
  rider.dispose()
}
beforeAll(() => {
  measure('woman')
  measure('man')
}, 60_000)

it('reserves the space both riders need while drinking, stopping and setting off, and little more', () => {
  console.info('player', player.reach, 'partner', partner.reach)
  expect(player.reach.bankedRight).toBeLessThan(envelope.right)
  expect(partner.reach.bankedRight).toBeLessThan(envelope.right)
  const need = {
    left: partner.reach.left,
    right: Math.max(player.reach.right, partner.reach.right),
    half: Math.max(player.reach.half, partner.reach.half),
    height: Math.max(player.reach.height, partner.reach.height),
  }
  for (const key of Object.keys(need) as (keyof typeof need)[])
    expect(need[key], key).toBeLessThanOrEqual(figure[key])
  // A change in scale or a missing wheel must not make the checks for clearance pass.
  for (const key of ['half', 'height'] as const)
    expect(need[key], key).toBeGreaterThan(figure[key] - 0.04)
  // The animation may become narrower. Only measure the figure again once
  // the spare space between both adds up to a second gap.
  expect(figure.left + figure.right - need.left - need.right).toBeLessThan(BODY_GAP)
  // The suggested 0.7 m would let the drinking hand touch the other bar, even upright.
  expect(need.left + need.right).toBeGreaterThan(0.7)
  expect(figure.left + figure.right + BODY_GAP).toBeLessThan(COMFORT)
})

let models: ReturnType<typeof fleet>
beforeAll(() => {
  models = fleet()
})

describe.each(courses)('partner on $title', (course) => {
  let ground: Awaited<ReturnType<typeof groundFor>>
  beforeAll(async () => {
    // The built-in terrain is enough. It only sets the feet of the masts and filters oncoming traffic.
    ground = await groundFor(course, '')
  }, 60_000)

  it('never shows two figures in the same place', () => {
    let least = Infinity,
      where = ''
    const n = Math.round(course.length * 2)
    const line = Array.from({ length: n }, (_, i) => course.at((i * course.length) / n, 3.8))
    for (let i = 0; i < n; i += 4) {
      const p = line[i],
        s = p.distance
      const own = { at: p, dx: p.dx, dz: p.dz, left: figure.left, right: figure.right }
      for (let k = -12; k <= 12; k++) {
        const gap = (k * course.length) / n
        const { right, opacity } = partnerLane(course, s, s + gap)
        if (opacity < 0.004) continue
        const q = line[(i + k + n) % n]
        const other = {
          at: offset(q, right),
          dx: q.dx,
          dz: q.dz,
          left: figure.left,
          right: figure.right,
        }
        // Too far apart for even the corners to meet.
        if (Math.hypot(other.at.x - p.x, other.at.z - p.z) > 3) continue
        // Either bike may stand upright while the other one corners at full speed.
        const space = Math.min(
          gapBetween({ ...own, right: own.right + Math.max(0, tilt(course, s)) }, other),
          gapBetween(own, { ...other, left: other.left + Math.max(0, -tilt(course, s + gap)) }),
        )
        if (space < least) {
          least = space
          where = `${s} ${gap} ${right.toFixed(2)} ${opacity.toFixed(2)}`
        }
      }
    }
    console.info(course.id, 'smallest gap', least.toFixed(3), 'at', where)
    expect(least, where).toBeGreaterThan(0.05)
  }, 60_000)

  it('keeps the planned gap between the two real figures where they ride closest and lean furthest', () => {
    const { right, clear } = preparePartnerLane(course)
    const at = (i: number) => (i * course.length) / right.length
    const places = Array.from(right.keys()).filter((i) => clear[i] === 1)
    const first = (score: (i: number) => number) =>
      at(places.reduce((best, i) => (score(i) < score(best) ? i : best)))
    const rotation = new Euler(),
      turned = new Matrix4()
    let least = Infinity,
      where = ''
    for (const s of [
      first((i) => right[i]),
      first((i) => bendAt(course, at(i))),
      first((i) => -bendAt(course, at(i))),
    ]) {
      const p = course.at(s, 3.8)
      const lane = partnerLane(course, s, s)
      expect(lane.opacity, `${s}`).toBeCloseTo(1, 6)
      /** Furthest point of a figure on the player's right (1) or left (-1), in metres from the bike. */
      const furthest = (poses: Pose[], towards: 1 | -1, speed: number) => {
        orientRider(rotation, p, course.grade(s), bendAt(course, s), speed)
        const m = turned.makeRotationFromEuler(rotation).elements
        const [x, y, z] = [0, 4, 8].map((c) => towards * (m[c + 2] * p.dx - m[c] * p.dz))
        let most = -Infinity
        for (const pose of poses)
          for (let i = 0; i < pose.length; i += 3)
            most = Math.max(most, x * pose[i] + y * pose[i + 1] + z * pose[i + 2])
        return most
      }
      // Either bike may stand upright while the other one corners at full speed.
      const own = Math.max(furthest(player.widest, 1, 0), furthest(player.widest, 1, FASTEST))
      const other = Math.max(furthest(partner.widest, -1, 0), furthest(partner.riding, -1, FASTEST))
      const air = lane.right - own - other
      if (air < least) {
        least = air
        where = `${s.toFixed(0)} ${lane.right.toFixed(2)}`
      }
    }
    console.info(course.id, 'free air', least.toFixed(3), 'at', where)
    expect(least, where).toBeGreaterThan(BODY_GAP)
  }, 60_000)

  it('stays on the pavement and inside the surveyed room, and finds enough places', () => {
    const { right, clear } = preparePartnerLane(course)
    let shown = 0
    for (let i = 0; i < right.length; i++) {
      const s = (i * course.length) / right.length
      const out = right[i]
      expect(out, `${s}`).toBeGreaterThanOrEqual(0)
      if (out) {
        expect(out, `${s}`).toBeLessThan(carriageway(course, s).right - EDGE + 1e-3)
        const reach = out + figure.right + Math.max(0, tilt(course, s))
        expect(reach, `${s}`).toBeLessThan(photoRoom(course, s, true) + 1e-3)
      }
      if (clear[i]) expect(out, `${s}`).toBeGreaterThan(figure.left + figure.right + BODY_GAP - 1e-3)
      if (clear[i] === 1) shown++
    }
    const share = shown / right.length
    console.info(course.id, 'abreast on', (100 * share).toFixed(1) + ' %')
    expect(share).toBeGreaterThan(
      { city: 0.6, north: 0.6, long: 0.5, havel: 0.6, haxterberg: 0.7, grafenberg: 0.99, seentour: 0.7 }[
        course.id
      ],
    )
  })

  it('passes inside the finish banners', () => {
    for (let s = 0; s < course.length; s += 60)
      for (const { side, centre, pole, width, section } of placement(course, s, ground).masts) {
        if (side < 0) continue
        const at = section.distance
        const reach = besideAt(course, at).right + figure.right + Math.max(0, tilt(course, at))
        expect(Math.min(centre - width / 2, pole), `${s}`).toBeGreaterThan(reach)
      }
  }, 60_000)

  it('leaves the lane of every oncoming cyclist, also as one of them on the dike', () => {
    const traffic = createTraffic(course, ground)
    let least = Infinity,
      where = '',
      met = 0
    for (let time = 0, s = 0; s < course.length; time += 0.4, s = time * 7) {
      const p = course.at(s, 3.8)
      for (const bike of traffic(p.x, p.z, time, s)) {
        met++
        const nearest = course.project(bike).distance
        const space = footprint(bike, models[bike.style])
        for (const d of [-1.5, 0, 1.5]) {
          const { right, opacity } = partnerLane(course, s, nearest + d)
          if (!opacity) continue
          const q = course.at(nearest + d, 3.8)
          const gap = separation({ ...q, ...offset(q, right) }, space)
          if (gap < least) {
            least = gap
            where = `${s.toFixed(0)} ${nearest.toFixed(0)} ${right.toFixed(2)} ${bike.style}`
          }
        }
      }
    }
    console.info(course.id, 'oncoming', met, least.toFixed(3), 'at', where)
    expect(met).toBeGreaterThan(100)
    expect(least, where).toBeGreaterThan(0)
  }, 60_000)

  it('moves and fades without a step, across the timing line and after several laps', () => {
    const step = 0.25
    let slide = 0,
      fade = 0
    for (let s = -40; s < course.length; s += 7.3)
      for (const gap of [-23, -12, -5, -3, 0, 2.5, 4.5, 9, 20]) {
        const a = partnerLane(course, s, s + gap)
        for (const [own, other] of [
          [step, step],
          [step, 0],
          [0, step],
        ]) {
          const b = partnerLane(course, s + own, s + gap + other)
          slide = Math.max(slide, Math.abs(b.right - a.right) / step)
          fade = Math.max(fade, Math.abs(b.opacity - a.opacity) / step)
        }
      }
    console.info(course.id, 'per metre: right', slide.toFixed(3), 'opacity', fade.toFixed(3))
    expect(slide).toBeLessThan(0.2)
    expect(fade).toBeLessThan(0.45)
    const { length } = course
    for (const [own, other] of [
      [length - 2, 3],
      [1, length - 4],
      [100, 101],
    ]) {
      const a = partnerLane(course, own, other)
      const b = partnerLane(course, own + 3 * length, other + 7 * length)
      expect(b.right).toBeCloseTo(a.right, 5)
      expect(b.opacity).toBeCloseTo(a.opacity, 5)
    }
    expect(partnerGap(course, length - 2, 3)).toBeCloseTo(5, 6)
    expect(partnerGap(course, 1, 2 * length - 4)).toBeCloseTo(-5, 6)
  })

  it('uses the riding line in the distance and hides an overlap on narrow stretches', () => {
    const { clear } = preparePartnerLane(course)
    const narrow = (clear.findIndex((c, i) => i > 50 && !c) * course.length) / clear.length
    expect(partnerLane(course, narrow, narrow).opacity).toBeCloseTo(0, 6)
    expect(partnerLane(course, narrow - BEHIND.hidden, narrow).opacity).toBeCloseTo(0, 5)
    expect(partnerLane(course, narrow - BEHIND.clear, narrow).opacity).toBe(1)
    for (const s of [0, narrow, 1000, course.length - 5])
      for (const gap of [-BESIDE.far, BESIDE.far, 90]) {
        const { right, opacity } = partnerLane(course, s, s + gap)
        expect(opacity).toBe(1)
        expect(right).toBeCloseTo(0, 6)
      }
  })

  it('fades gently while one overtakes the other in front of the camera', () => {
    // 3 m/s faster, sixty times a second, started all around the lap.
    let most = 0
    for (let start = 0; start < course.length; start += 397)
      for (const sign of [-1, 1]) {
        let last: number | undefined
        for (let frame = 0; frame < 60 * 9; frame++) {
          const s = start + (frame * (8 - 1.5 * sign)) / 60,
            other = start - 13 * sign + (frame * (8 + 1.5 * sign)) / 60
          const { right, opacity } = partnerLane(course, s, other)
          const p = course.at(s, 3.8)
          const { eye } = rideCamera(course, s, 'chase', false, p)
          const shown = opacity * partnerView(eye, p, course.at(other, 3.8), right)
          if (last !== undefined) most = Math.max(most, Math.abs(shown - last))
          last = shown
        }
      }
    console.info(course.id, 'opacity per frame', most.toFixed(3))
    // At least a fifth of a second even where the partner slips past the lens.
    expect(most).toBeLessThan(0.12)
  }, 60_000)

  it('keeps the lens and the view of the player free in every camera', () => {
    let least = Infinity,
      where = '',
      hidden = 0,
      abreast = 0
    function look(eye: XYZ, p: Section, s: number, gap: number, name: string) {
      const q = course.at(s + gap, 3.8)
      const { right, opacity } = partnerLane(course, s, s + gap)
      const view = partnerView(eye, p, q, right)
      if (gap === 0 && opacity === 1 && name === 'chase') {
        abreast++
        if (view < 1) hidden++
      }
      if (opacity * view < 0.004) return
      // From the lens to the figure, both seen from above.
      const x = eye.x - q.x,
        z = eye.z - q.z
      const across = z * q.dx - x * q.dz - right,
        along = x * q.dx + z * q.dz
      // The lens is lower than the helmet, where the lean reaches furthest.
      const lean = tilt(course, s + gap) * Math.min(1, (eye.y - q.y + 0.12) / figure.height)
      const reach = across < 0 ? figure.left + Math.max(0, -lean) : figure.right + Math.max(0, lean)
      const above = eye.y - q.y - figure.height
      const space = Math.max(Math.abs(across) - reach, Math.abs(along) - figure.half, above)
      if (space < least) {
        least = space
        where = `${name} ${s} ${gap}`
      }
    }
    for (let s = 0; s < course.length; s += 6) {
      const p = course.at(s, 3.8)
      for (const gap of [-9, -7.4, -6, -5.2, -4, -3, -1.5, 0, 1.5, 3, 4.5]) {
        for (const name of ['chase', 'wide', 'side', 'cockpit'] as const)
          look(rideCamera(course, s, name, false, p).eye, p, s, gap, name)
        const orbit = { ...initialOrbit, yaw: (s % 48) * (Math.PI / 24) }
        look(photoCamera(course, s, p, orbit, 1.6).eye, p, s, gap, 'photo')
      }
    }
    console.info(course.id, 'lens', least.toFixed(3), where, 'chase hides', hidden, 'of', abreast)
    expect(least, where).toBeGreaterThan(0.12)
    expect(hidden / abreast).toBeLessThan(0.12)
  }, 60_000)
})

it('fades an overlapping partner only at the narrowest of the three Grafenberg passages', () => {
  const course = circuits.grafenberg
  // The middle passage has only 2.16 m to the right, including room for the rider to lean.
  for (const at of [6789, 18390]) expect(partnerLane(course, at, at).opacity).toBe(1)
  expect(partnerLane(course, 11060, 11060).opacity).toBe(0)
})

it('shows a partner beside the player from behind, from the left and from the bars, but not in between', () => {
  const course = circuits.city
  const s = 1500
  const p = course.at(s, 3.8)
  const { right, opacity } = partnerLane(course, s, s)
  expect(opacity).toBe(1)
  expect(right).toBeGreaterThan(0.9)
  for (const view of ['chase', 'wide', 'side', 'cockpit'] as const)
    expect(partnerView(rideCamera(course, s, view).eye, p, p, right), view).toBe(1)
  // The free camera on the right looks through the partner.
  const { eye } = photoCamera(course, s, p, { ...initialOrbit, yaw: Math.PI / 2 }, 1.6)
  expect(partnerView(eye, p, p, right)).toBe(0)
  // On one line behind the player, right in front of the lens. Ten metres ahead is fine.
  const chase = rideCamera(course, s, 'chase').eye
  expect(partnerView(chase, p, course.at(s - 4), 0)).toBe(0)
  expect(partnerView(chase, p, course.at(s + 10), 0)).toBe(1)
  // A partner on a deck far above is no obstacle.
  expect(partnerView(chase, p, { ...p, y: p.y + 8 }, 0)).toBe(1)
})

it('meets the player on the common dike with room for both and for the traffic beside them', () => {
  const course = circuits.long
  const p = course.at(2000, 3.8)
  const opposite = course.project(offset(p, -2.8)).distance
  const { right, opacity } = partnerLane(course, 2000, opposite)
  expect(opacity).toBe(1)
  expect(right).toBeCloseTo(DIKE, 5)
  const q = course.at(opposite, 3.8)
  const at = offset(q, right)
  expect(Math.hypot(at.x - p.x, at.z - p.z)).toBeGreaterThan(2)
  // Not a reason to leave the line for someone a kilometre away.
  expect(Math.abs(partnerLane(course, 2000, opposite - 1000).right)).toBe(0)
})
