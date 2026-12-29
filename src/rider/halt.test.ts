import { Line3, Mesh, SkinnedMesh, type Bone, type Object3D, type Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { move } from '../ride/physics'
import { crankLength, hood, pedalWidth } from './bicycle'
import { v } from './geometry'
import {
  HALT_IN_S,
  HALT_OUT_S,
  STRIDE_M,
  LiveHalt,
  TOUCHDOWN,
  backpedal,
  comesToRest,
  followRoad,
  nextGrounded,
  pausedAtRest,
  plausibleCadence,
  settleCrank,
  shownCadence,
  trailAt,
  turnCrank,
} from './halt'
import { DRINK_DURATION_S, createRider, groundedAt, type RiderStyle } from './index'

const tau = 2 * Math.PI
const degrees = 180 / Math.PI

function setup(athlete: 'man' | 'woman' = 'man', build: RiderStyle['build'] = 'regular') {
  const rider = createRider({
    athlete,
    build,
    jersey: '#ff4824',
    bike: '#f5efdf',
    skin: '#bd7855',
    helmet: '#1c2028',
    wheels: 'aero',
  })
  const { root } = rider
  const get = (name: string) => root.getObjectByName(name)!
  const bones = (name: string) => (get(name) as SkinnedMesh).skeleton.bones
  const end = (bone: Bone, length: number) => bone.localToWorld(v(0, -length))
  const pose = (grounded: number, phase = 0, drink = 0) => {
    rider.seek({ seconds: 0, along: 0, phase }, 0, 0, 0, 0, 0, drink, grounded)
    root.updateMatrixWorld()
  }
  function shoePoints(side: string, space: Object3D, visit: (point: Vector3) => void) {
    const point = v(),
      inverse = space.matrixWorld.clone().invert()
    for (const mesh of get(side + ' shoe').children as Mesh[]) {
      const { position } = mesh.geometry.attributes
      const local = inverse.clone().multiply(mesh.matrixWorld)
      for (let i = 0; i < position.count; i++)
        visit(point.fromBufferAttribute(position, i).applyMatrix4(local))
    }
  }
  /** Lowest vertex of a shoe above the road plane, measured on the meshes. */
  function sole(side: string) {
    let low = Infinity
    shoePoints(side, root, (point) => (low = Math.min(low, point.y)))
    return low
  }
  /** Deepest point of the left shoe inside its pedal body or spindle. Clipped
   * in, the cleat sits 2 mm inside. */
  function insidePedal() {
    let deepest = 0
    shoePoints('Left', get('Crank'), ({ x, y, z }) => {
      const radius = x < -0.125 && x > -0.151 ? 0.009 : x < -0.084 && x > -0.148 ? 0.006 : 0
      deepest = Math.max(deepest, radius - Math.hypot(y, z - crankLength))
    })
    return deepest
  }
  const everything = () => {
    root.updateMatrixWorld()
    const state: number[] = []
    root.traverse((node) => {
      state.push(...node.matrixWorld.elements)
      if (node instanceof Mesh && node.morphTargetInfluences) state.push(...node.morphTargetInfluences)
    })
    return state
  }
  return { ...rider, get, bones, end, pose, sole, insidePedal, everything }
}
type Rig = ReturnType<typeof setup>

interface Ride {
  watts: (seconds: number) => number
  rpm: number
  seconds: number
  grade?: number
  massKg?: number
  fps?: number
  grounded?: number
  speedMps?: number
}
/** The live loop: physics, stop and figure, with the bike rolling through the world. */
function ride(
  rig: Rig,
  options: Ride,
  frame: (at: { grounded: number; speedMps: number; seconds: number }) => void,
) {
  const { watts, rpm, seconds, grade = 0, massKg = 83, fps = 60 } = options
  let { grounded = 0, speedMps = 0 } = options
  let state = { speedMps, distanceM: 0, ascentM: 0 }
  let spin = watts(0) > 0 ? 0 : rpm
  for (let i = 1; i <= seconds * fps; i++) {
    const powerW = watts(i / fps)
    state = move(state, 1 / fps, powerW, massKg, () => grade)
    speedMps = state.speedMps
    grounded = nextGrounded(grounded, 1 / fps, { speedMps, powerW, gradePercent: grade })
    spin += (rpm - spin) * (1 - Math.exp(-9 / fps)) // as in world/renderer.ts
    rig.update(1 / fps, speedMps, spin, 0.4, 0, 0, 0, grounded)
    rig.root.position.z = -state.distanceM
    rig.root.updateMatrixWorld()
    frame({ grounded, speedMps, seconds: i / fps })
  }
}

function contacts({ get, bones, end, root }: Rig) {
  const at = (name: string) => get(name).getWorldPosition(v())
  const crank = get('Crank')
  const flexion: Record<string, number> = {}
  for (const side of ['Left', 'Right']) {
    const s = side === 'Left' ? -1 : 1
    const [, thigh, shin] = bones(side + ' leg')
    const hip = thigh.getWorldPosition(v()),
      knee = shin.getWorldPosition(v()),
      ankle = end(shin, 0.433)
    // The skeleton neither stretches nor leaves the shoe behind.
    expect(hip.distanceTo(knee)).toBeCloseTo(0.445, 6)
    expect(ankle.distanceTo(get(side + ' shoe').localToWorld(v(0, 0.099, 0.116)))).toBeLessThan(1e-5)
    flexion[side] = knee.clone().sub(hip).angleTo(ankle.clone().sub(knee)) * degrees
    expect(flexion[side]).toBeGreaterThan(5)
    const [, humerus, forearm] = bones(side + ' arm')
    expect(humerus.getWorldPosition(v()).distanceTo(forearm.getWorldPosition(v()))).toBeCloseTo(0.306, 6)
    expect(end(forearm, 0.262).distanceTo(at(side + ' wrist'))).toBeLessThan(1e-5)
    const pedal = crank.localToWorld(v(s * pedalWidth, 0, -s * crankLength))
    if (s > 0) expect(pedal.distanceTo(at('Right shoe'))).toBeLessThan(1e-6)
  }
  return { flexion, hips: root.worldToLocal(at('Jersey')) }
}

describe.each([
  ['man', 'slim'],
  ['man', 'regular'],
  ['man', 'strong'],
  ['woman', 'slim'],
  ['woman', 'regular'],
  ['woman', 'strong'],
] as const)('standing at the kerb · %s, %s', (athlete, build) => {
  it('plants the whole left sole, stands clear of the saddle and keeps every other contact', () => {
    const rig = setup(athlete, build)
    rig.root.position.set(1, 2, -3)
    rig.root.rotation.set(0.05, 0.87, 0, 'YXZ')
    for (const phase of [-0.2, 0, 0.45]) {
      rig.pose(1, phase)
      expect(Math.abs(rig.sole('Left'))).toBeLessThan(0.0005)
      expect(rig.sole('Right')).toBeGreaterThan(0.15)
      const { flexion, hips } = contacts(rig)
      expect(flexion.Left).toBeLessThan(25)
      expect(flexion.Right).toBeGreaterThan(75)
      expect(flexion.Right).toBeLessThan(115)
      // The saddle nose ends at z = 0.102.
      expect(hips.z).toBeLessThan(-0.03)
      expect(hips.y).toBeGreaterThan(0.94)
      const toe = rig.root.worldToLocal(rig.get('Left shoe').localToWorld(v(0, 0, -0.1)))
      const heel = rig.root.worldToLocal(rig.get('Left shoe').localToWorld(v(0, 0, 0.17)))
      expect(toe.x).toBeLessThan(heel.x) // turned out, beside the crank
      expect(toe.x).toBeLessThan(-0.2)
      for (const side of [-1, 1]) {
        const wrist = rig.get(side < 0 ? 'Left wrist' : 'Right wrist')
        expect(wrist.position.distanceTo(hood(side).add(v(0, 0.022, 0.083)))).toBeLessThan(1e-9)
      }
    }
    rig.dispose()
  })

  it('never drags the foot through the road or overstretches a limb, wherever the crank stopped', () => {
    const rig = setup(athlete, build)
    for (let k = 0; k < 8; k++) {
      let gap = Infinity
      for (let i = 0; i <= 25; i++) {
        const g = i / 25
        rig.pose(g, (k * tau) / 8)
        contacts(rig)
        const low = rig.sole('Left')
        expect(low).toBeGreaterThan(-0.0005)
        if (g < TOUCHDOWN - 0.05) gap = Math.min(gap, low)
        else if (g >= TOUCHDOWN) expect(low).toBeLessThan(0.0006)
      }
      expect(gap).toBeGreaterThan(0.002)
    }
    rig.dispose()
  })

  it.each([
    { power: 60, rpm: 0 },
    { power: 130, rpm: 55 },
    { power: 250, rpm: 90 },
    { power: 200, rpm: 70, grade: 5 },
    { power: 130, rpm: 60, fps: 30 },
    { power: 600, rpm: 110, grade: -8, massKg: 40 },
  ])(
    'pushes off from one spot on the road and swings back into the pedal · %o',
    ({ power, ...rest }) => {
      const rig = setup(athlete, build)
      rig.update(0.45 / tau, 0, 60, 0)
      rig.update(0, 0, 0, 0, 0, 0, 0, 1)
      rig.root.updateMatrixWorld()
      const shoe = rig.get('Left shoe')
      const spot = shoe.getWorldPosition(v())
      let rolled = 0
      let last: Vector3 | undefined, velocity: Vector3 | undefined
      const fps = rest.fps ?? 60
      ride(rig, { ...rest, watts: () => power, seconds: 1.5, grounded: 1 }, ({ grounded }) => {
        contacts(rig)
        expect(rig.sole('Left')).toBeGreaterThan(-0.0005)
        if (grounded >= TOUCHDOWN) {
          expect(rig.sole('Left')).toBeLessThan(0.0006)
          expect(shoe.getWorldPosition(v()).distanceTo(spot)).toBeLessThan(0.001)
          rolled = -rig.root.position.z
        }
        expect(rig.insidePedal()).toBeLessThan(grounded > 0.2 ? 1e-9 : 0.0025)
        const now = shoe.position.clone()
        if (last) {
          const speed = now.clone().sub(last).multiplyScalar(fps)
          expect(speed.length()).toBeLessThan(2.3)
          if (velocity) expect(speed.distanceTo(velocity) * fps).toBeLessThan(26)
          velocity = speed
        }
        last = now
      })
      expect(rolled).toBeGreaterThan(0.04)
      expect(rolled).toBeLessThan(STRIDE_M)
      // Clipped in, on the moving pedal.
      const pedal = rig.get('Crank').localToWorld(v(-pedalWidth, 0, crankLength))
      expect(pedal.distanceTo(shoe.getWorldPosition(v()))).toBeLessThan(1e-6)
      rig.dispose()
    },
  )

  it('leaves the pedal upwards and sideways without cutting through it', () => {
    const rig = setup(athlete, build)
    for (let k = 0; k < 12; k++) {
      for (let g = 0; g < 0.7; g += 0.03) {
        rig.pose(g, (k * tau) / 12)
        expect(rig.insidePedal()).toBeLessThan(g > 0.2 ? 1e-9 : 0.0025)
      }
    }
    rig.dispose()
  })

  it.each([0, 9])('stands still on %f %% while the trainer reports 55 rpm at zero watts', (grade) => {
    const rig = setup(athlete, build)
    const crank = rig.get('Crank')
    let phase = 0,
      forwards = 0
    let last: Vector3 | undefined, velocity: Vector3 | undefined
    const start = { grade, rpm: 55, speedMps: grade ? 1.4 : 0.09, seconds: 7 }
    ride(rig, { ...start, watts: () => 0 }, ({ grounded, speedMps }) => {
      const now = -crank.rotation.x
      const step = now - phase - tau * Math.round((now - phase) / tau)
      phase = now
      if (grounded > 0.14 && speedMps === 0) forwards += Math.max(0, step)
      contacts(rig)
      expect(rig.insidePedal()).toBeLessThan(0.0025)
      const foot = rig.get('Right shoe').position.clone()
      if (last) {
        const speed = foot.clone().sub(last).multiplyScalar(60)
        if (velocity) expect(speed.distanceTo(velocity) * 60).toBeLessThan(24)
        velocity = speed
      }
      last = foot
      if (grounded >= TOUCHDOWN) expect(speedMps).toBe(0)
    })
    expect(forwards).toBeLessThan(1e-9)
    expect(backpedal(phase)).toBeLessThan(0.02)
    expect(Math.abs(rig.sole('Left'))).toBeLessThan(0.0005)
    rig.dispose()
  })

  it.each([0, 0.3, 0.75])('stops with the bottle in the hand from %f of the drink', (from) => {
    const rig = setup(athlete, build)
    const crank = rig.get('Crank')
    const shoe = rig.get('Left shoe')
    const parts = ['Head', 'Jersey', 'Left shoe', 'Right shoe', 'Right wrist'].map(rig.get)
    let state = { speedMps: 1.05, distanceM: 0, ascentM: 0 }
    let grounded = 0,
      phase = 0,
      turning = Infinity,
      stoppedAt = Infinity,
      downAt = Infinity
    let last: Vector3[] | undefined, velocity: Vector3[] | undefined, spots: Vector3[] | undefined
    for (let i = 1; i <= 60 * 8; i++) {
      const seconds = i / 60
      const drink = from + seconds / DRINK_DURATION_S
      const drinkPhase = drink < 1 ? drink : 0
      state = move(state, 1 / 60, 0, 83, () => 9)
      const { speedMps } = state
      grounded = nextGrounded(grounded, 1 / 60, { speedMps, powerW: 0, gradePercent: 9 })
      rig.update(1 / 60, speedMps, 55, 0, drinkPhase, 0, 0, grounded)
      rig.root.updateMatrixWorld()
      if (speedMps === 0) stoppedAt = Math.min(stoppedAt, seconds)
      if (grounded >= TOUCHDOWN) downAt = Math.min(downAt, seconds)

      // Without power the crank only slows down, and never drives the standing wheel.
      const now = -crank.rotation.x
      const step = now - phase - tau * Math.round((now - phase) / tau)
      phase = now
      if (i > 1) expect(step).toBeLessThan(turning + 1e-9)
      if (speedMps === 0) expect(step).toBeLessThan(1e-9)
      turning = Math.max(0, step)

      contacts(rig)
      if (i % 3 === 0) {
        expect(rig.sole('Left')).toBeGreaterThan(-0.0006)
        if (grounded >= TOUCHDOWN) expect(rig.sole('Left')).toBeLessThan(0.001)
        expect(rig.insidePedal()).toBeLessThan(0.0025)
      }
      if (grounded >= TOUCHDOWN) {
        expect(speedMps).toBe(0)
        // The cleat stays exactly in place. Lowering the heel turns the shoe about it,
        // from 0.58 rad on the toes to flat. That moves the toe by 5.7 mm at most.
        const spot = [v(), v(0, 0.0253, -0.08)].map((point) => shoe.localToWorld(point).setY(0))
        spots ??= spot
        expect(spot[0].distanceTo(spots[0])).toBeLessThan(0.001)
        expect(spot[1].distanceTo(spots[1])).toBeLessThan(0.006)
      }
      const places = parts.map((part) => part.getWorldPosition(v()))
      const change = places.map((p, k) =>
        p
          .clone()
          .sub(last?.[k] ?? p)
          .multiplyScalar(60),
      )
      if (i > 2)
        for (const [k, speed] of change.entries()) {
          expect(speed.length()).toBeLessThan(1.4)
          if (velocity) expect(speed.distanceTo(velocity[k]) * 60).toBeLessThan(13)
        }
      last = places
      if (i > 1) velocity = change
    }
    // Half a second after the wheels, with most of the drink still to come.
    expect(downAt - stoppedAt).toBeLessThan(0.6)
    expect(grounded).toBe(1)
    expect(backpedal(phase)).toBeLessThan(0.02)
    expect(contacts(rig).hips.y).toBeLessThan(0.98)
    rig.dispose()
  })
})

/** Draw a ride at uneven intervals, as the renderer does. The road moves by its own clock. */
function draw(
  rig: Rig,
  frames: number[],
  at: (seconds: number) => { watts?: number; paused?: boolean; drinkPhase?: number },
  grade = 0,
) {
  const halt = new LiveHalt()
  const shoe = rig.get('Left shoe')
  let state = { speedMps: 0, distanceM: 1234, ascentM: 0 }
  halt.step(0, state.distanceM, 0, { ready: true, gradePercent: grade })
  rig.update(0, 0, 0, 0, 0, 0, 0, halt.grounded)
  let clock = 0,
    slip = 0,
    rolled = 0,
    spot: Vector3 | undefined
  for (const ms of frames) {
    for (let i = 0; i < ms; i++) {
      const { watts = 0, paused } = at((clock + i) / 1000)
      if (!paused) state = move(state, 0.001, watts, 83, () => grade)
    }
    clock += ms
    const { watts, paused, drinkPhase } = at(clock / 1000)
    const speedMps = paused ? 0 : state.speedMps
    halt.step(clock, state.distanceM, speedMps, {
      ready: false,
      powerW: paused ? undefined : watts,
      gradePercent: grade,
    })
    const { seconds, grounded, metres } = halt
    rig.update(seconds, speedMps, paused ? 0 : 60, 0.4, drinkPhase, 0, 0, grounded, metres)
    rig.root.position.z = 1234 - state.distanceM
    rig.root.updateMatrixWorld()
    contacts(rig)
    if (grounded >= TOUCHDOWN) {
      const now = shoe.getWorldPosition(v())
      spot ??= now
      slip = Math.max(slip, now.distanceTo(spot))
      rolled = state.distanceM - 1234
    } else spot = undefined
  }
  return { slip, rolled, grounded: halt.grounded }
}

describe('uneven frames', () => {
  const steady = (count: number, ms = 16) => Array<number>(count).fill(ms)

  it.each([
    ['one frame of 200 ms', [...steady(6), 200, ...steady(60)]],
    ['nothing but 200 ms', steady(12, 200)],
    ['250, 33 and 120 ms', [33, 120, 250, 33, 120, 33, 250, 250, 250, 250]],
  ])('keeps the foot on its spot through %s', (_, frames) => {
    for (const watts of [90, 250, 600]) {
      const rig = setup()
      const { slip, rolled, grounded } = draw(rig, frames, () => ({ watts }))
      expect(rolled).toBeGreaterThan(0.01)
      expect(slip).toBeLessThan(0.001)
      expect(grounded).toBe(0)
      rig.dispose()
    }
  })

  it('keeps the foot on its spot through a pause between two frames, and afterwards', () => {
    for (const from of [0.1, 0.171, 0.207]) {
      const rig = setup()
      const at = (seconds: number) => ({ watts: 250, paused: seconds > from && seconds < from + 1 })
      const { slip, rolled, grounded } = draw(rig, steady(150), at)
      expect(rolled).toBeGreaterThan(0.005)
      expect(slip).toBeLessThan(0.001)
      expect(grounded).toBe(0)
      rig.dispose()
    }
  })

  it('does not stretch the leg over many small pushes on a climb', () => {
    const rig = setup()
    const at = (seconds: number) => ({ watts: seconds % 0.6 < 0.12 ? 250 : 0 })
    expect(draw(rig, steady(900), at, 9).grounded).toBeGreaterThan(TOUCHDOWN - 0.1)
    rig.dispose()
  })

  it('takes a new start or a long absence for no step of the foot', () => {
    const halt = new LiveHalt()
    halt.step(1000, 50, 0, { ready: true, gradePercent: 0 })
    expect(halt).toMatchObject({ grounded: 1, seconds: 0, metres: 0 })
    halt.step(1016, 4000, 0, { ready: true, gradePercent: 0 })
    expect(halt).toMatchObject({ grounded: 1, metres: 0 })
    halt.step(61_016, 4400, 8, { ready: false, powerW: 200, gradePercent: 0 })
    expect(halt).toMatchObject({ grounded: 0, seconds: 60, metres: 400 })
    halt.step(61_032, 4400.1, 8)
    expect(halt.grounded).toBe(0)
    // Rode on and stopped again while nobody looked.
    const trail = { behind: 0.05, drift: 0.3 }
    followRoad(trail, 60, { grounded: 0.9, speedMps: 0.3 }, { grounded: 1, speedMps: 0 }, 400)
    expect(trail.behind).toBe(0)
  })
})

describe('stopping and setting off', () => {
  it('leaves the riding pose untouched without the argument and restores it exactly afterwards', () => {
    const { update, everything, dispose } = setup('woman')
    update(0.21, 8, 84, 0.7)
    const shot = (...grounded: number[]) => {
      update(0, 8, 84, 0.7, 0.3, 0.01, 0, ...grounded)
      return everything()
    }
    const riding = shot()
    expect(shot(0)).toEqual(riding)
    expect(shot(NaN)).toEqual(riding)
    update(0, 0, 0, 0, 0, 0, 0, 1)
    expect(everything()).not.toEqual(riding)
    expect(shot(0)).toEqual(riding)
    expect(shot()).toEqual(riding)
    dispose()
  })

  it.each([0.3, 1.6, 3.1, 4.7])('moves smoothly at 60 Hz with the crank stopped at %f', (from) => {
    const rig = setup()
    const { update, get, bones, root } = rig
    update(from / tau, 0, 60, 0)
    update(1 / 60, 0, 0, 0)
    const joints = () => {
      root.updateMatrixWorld()
      return [
        ...['Left shoe', 'Right shoe', 'Left wrist', 'Right wrist', 'Head', 'Jersey'].map((n) => get(n)),
        ...['Left leg', 'Right leg', 'Left arm', 'Right arm'].map((n) => bones(n)[2]),
      ].map((node) => node.getWorldPosition(v()))
    }
    const wheel = get('Rear wheel').rotation.x
    let before = joints(),
      velocity: Vector3[] | undefined
    let grounded = 0,
      crank = get('Crank').rotation.x,
      turned = 0
    for (let i = 0; i < 60 * 6; i++) {
      const stopped = i < 60 * 4
      const cadence = stopped ? 0 : Math.min(60, i - 60 * 4)
      grounded = nextGrounded(grounded, 1 / 60, {
        speedMps: 0,
        powerW: stopped ? 0 : 90,
        gradePercent: 0,
      })
      update(1 / 60, 0, cadence, 0, 0, 0, 0, grounded)
      const now = joints()
      const change = now.map((p, k) => p.clone().sub(before[k]).multiplyScalar(60))
      for (const [k, speed] of change.entries()) {
        expect(speed.length()).toBeLessThan(1.7) // below ordinary pedalling at 90 rpm
        if (velocity) expect(speed.distanceTo(velocity[k]) * 60).toBeLessThan(24)
      }
      before = now
      velocity = change
      // Forwards would drive the wheel, so the free crank only goes back.
      let step = get('Crank').rotation.x - crank
      step -= tau * Math.round(step / tau)
      if (stopped) {
        expect(step).toBeGreaterThan(-1e-9)
        turned += step
      }
      crank = get('Crank').rotation.x
      expect(get('Rear wheel').rotation.x).toBe(wheel)
      if (i === 60 * 4 - 1) {
        expect(grounded).toBe(1)
        expect(rig.sole('Left')).toBeLessThan(0.0005)
        expect(backpedal(-crank)).toBeLessThan(0.02)
      }
    }
    expect(turned).toBeCloseTo(backpedal(from), 1)
    // Clipped back in and following the pedal again.
    expect(grounded).toBe(0)
    const pedal = get('Crank').localToWorld(v(-pedalWidth, 0, crankLength))
    expect(pedal.distanceTo(get('Left shoe').getWorldPosition(v()))).toBeLessThan(1e-6)
    rig.dispose()
  })

  it('rolls from toe to cleat to heel without lifting or sinking through the road', () => {
    const rig = setup()
    for (const g of [TOUCHDOWN, 0.84, 0.88, 0.92, 0.96, 1]) {
      for (const drink of [0, 0.025, 0.05, 0.075, 0.1]) {
        rig.pose(g, 0, drink)
        expect(Math.abs(rig.sole('Left'))).toBeLessThan(0.00001)
      }
    }
    rig.dispose()
  })

  it('settles the crank independently of the frame rate and never past its rest', () => {
    for (const from of [0.6, 2, 4, 6]) {
      const run = (fps: number) => {
        let phase = from
        for (let i = 0; i < fps * 0.6; i++) phase = settleCrank(phase, 1, 1 / fps)
        return phase
      }
      expect(run(30)).toBeCloseTo(run(120), 9)
      expect(settleCrank(from, 1, 60)).toBeCloseTo(0.45, 9)
      expect(settleCrank(from, 0.5, 1)).toBe(from)
    }
    for (const phase of [-0.2, 0, 0.44]) expect(settleCrank(phase, 1, 1)).toBe(phase)
  })

  it('keeps the bottle clear of knee and forearm wherever the crank stopped', () => {
    const rig = setup('woman', 'strong')
    const { get, bones } = rig
    const knee = bones('Right leg')[2].position
    const elbow = bones('Right arm')[2].position
    const wrist = get('Right wrist').position
    const bottle = get('Down tube bottle')
    const closest = v()
    const gap = (from: Vector3, to: Vector3) =>
      new Line3(from, to).closestPointToPoint(knee, true, closest).distanceTo(knee)
    for (let k = 0; k < 12; k++) {
      for (let i = 12; i <= 84; i += 2) {
        rig.pose(1, (k * tau) / 12, i / 100)
        contacts(rig)
        const nozzle = v(0, 0.214).applyQuaternion(bottle.quaternion).add(bottle.position)
        expect(gap(bottle.position, nozzle)).toBeGreaterThan(0.102)
        expect(gap(wrist, elbow)).toBeGreaterThan(0.107)
      }
    }
    // With a nearly raised pedal the closest point lies between the usual
    // 30° crank samples and before full contact with the road.
    for (const pedal of [338, 340, 344, 346]) {
      for (const grounded of [0.7, 0.85, 1]) {
        for (let milliphase = 112; milliphase <= 138; milliphase += 2) {
          rig.pose(grounded, (pedal * tau) / 360, milliphase / 1000)
          expect(gap(wrist, elbow)).toBeGreaterThan(0.107)
        }
      }
    }
    rig.dispose()
  })

  it('lowers the same foot again when the climb wins, without a jump or sliding', () => {
    // Sometimes the foot has only rolled onto its toes, sometimes it is well in the air.
    for (const push of [0.12, 0.35, 0.6]) {
      const rig = setup()
      rig.update(0, 0, 0, 0, 0, 0, 0, 1)
      const shoe = rig.get('Left shoe')
      let before = 1
      let last: Vector3 | undefined, stood: Vector3 | undefined
      ride(
        rig,
        { watts: (t) => (t < push ? 250 : 0), rpm: 40, grade: 9, seconds: 5, grounded: 1 },
        (at) => {
          contacts(rig)
          expect(rig.sole('Left')).toBeGreaterThan(-0.0005)
          // It comes down again only once the wheels stand still.
          if (at.grounded > before && at.grounded >= TOUCHDOWN) expect(at.speedMps).toBe(0)
          before = at.grounded
          const world = shoe.getWorldPosition(v())
          if (at.grounded >= TOUCHDOWN) {
            if (stood) expect(world.distanceTo(stood)).toBeLessThan(0.001)
            stood ??= world
          } else stood = undefined
          const now = shoe.position.clone()
          if (last) expect(now.distanceTo(last) * 60).toBeLessThan(2.3)
          last = now
        },
      )
      expect(stood).toBeDefined()
      rig.dispose()
    }
  })

  it('shows a recorded start exactly like the live one', () => {
    const live = setup(),
      replay = setup()
    const from = 10,
      until = 13
    const metresAt = (t: number) => 20 + Math.max(0, t - until) ** 2
    let grounded = 1,
      phase = 0.45
    live.update(phase / tau, 0, 60, 0)
    live.update(0, 0, 0, 0, 0, 0, 0, 1)
    for (let i = 1; i <= 72; i++) {
      const seconds = until + i / 60
      const speed = 2 * (seconds - until)
      grounded = nextGrounded(grounded, 1 / 60, { speedMps: speed, powerW: 200, gradePercent: 0 })
      phase = turnCrank(phase, 1 / 60, 80, speed, grounded)
      live.update(1 / 60, speed, 80, 0.4, 0, 0, 0, grounded)
      replay.seek(
        { seconds, along: metresAt(seconds), phase },
        speed,
        80,
        0.4,
        0,
        0,
        0,
        groundedAt(seconds, from, until),
        trailAt(seconds, from, until, metresAt),
      )
      for (const name of ['Left shoe', 'Right shoe'])
        expect(live.get(name).position.distanceTo(replay.get(name).position)).toBeLessThan(1e-6)
    }
    // Nothing trails before setting off, once clipped in, or if the foot never came down.
    expect(trailAt(until, from, until, metresAt)).toBe(0)
    expect(trailAt(until + 5, from, until, metresAt)).toBe(0)
    expect(trailAt(from + 1.3, from, from + 1, (t) => t)).toBe(0)
    live.dispose()
    replay.dispose()
  })

  it('seeks a recorded stop without moving the live crank', () => {
    const { update, seek, get, dispose } = setup()
    update(0.25, 0, 60, 0)
    const crank = get('Crank').rotation.x
    seek({ seconds: 4, along: 20, phase: 2.4 }, 0, 0, 0, 0, 0, 0, 1)
    expect(get('Crank').rotation.x).toBeCloseTo(-2.4)
    update(0, 0, 0, 0)
    expect(get('Crank').rotation.x).toBe(crank)
    dispose()
  })
})

describe('when to stop', () => {
  /** Coast through the ride physics at 60 Hz, starting in the saddle. */
  function coast(speedMps: number, grade: number, seconds: number) {
    let state = { speedMps, distanceM: 0, ascentM: 0 }
    let grounded = 0
    const log: { speed: number; grounded: number }[] = []
    for (let i = 0; i < seconds * 60; i++) {
      state = move(state, 1 / 60, 0, 83, () => grade)
      grounded = nextGrounded(grounded, 1 / 60, {
        speedMps: state.speedMps,
        powerW: 0,
        gradePercent: grade,
      })
      log.push({ speed: state.speedMps, grounded })
    }
    return log
  }

  it.each([0, 1, 4, 9])('touches the road only after the wheels stand still on %f %%', (grade) => {
    const log = coast(3, grade, grade ? 30 : 100)
    expect(log.at(-1)).toEqual({ speed: 0, grounded: 1 })
    for (const { speed, grounded } of log) {
      if (speed > 1.2) expect(grounded).toBe(0)
      if (grounded >= TOUCHDOWN) expect(speed).toBe(0)
    }
    // On the level zero watts mean many seconds of rolling first.
    if (!grade) expect(log.findIndex((f) => f.grounded > 0)).toBeGreaterThan(40 * 60)
  })

  it.each([-0.6, -2, -7])('keeps rolling with no power on %f %%, even from a crawl', (grade) => {
    for (const start of [0, 0.02, 0.5, 9])
      expect(coast(start, grade, 20).every((f) => f.grounded === 0)).toBe(true)
  })

  it('waits on the start screen, holds the pose through silence and lifts off with the first watts', () => {
    expect(nextGrounded(0, 0, { ready: true, speedMps: 0, gradePercent: -5 })).toBe(1)
    for (const grounded of [0, 0.4, 1]) {
      expect(nextGrounded(grounded, 1, { speedMps: 0, gradePercent: 0 })).toBe(grounded)
    }
    // Without a reading a rolling bike never sets a foot down, nor drags one along.
    expect(nextGrounded(0, 1, { speedMps: 7, gradePercent: 0 })).toBe(0)
    expect(nextGrounded(0.7, 0.1, { speedMps: 1, gradePercent: 0 })).toBeCloseTo(0.7 - 0.1 / HALT_OUT_S)
    expect(
      nextGrounded(1, 0.1, { ready: true, speedMps: 0.2, powerW: 80, gradePercent: 0 }),
    ).toBeLessThan(1)
    expect(comesToRest(0, 1, 0)).toBe(false)
    const lifting = nextGrounded(1, 0.1, { speedMps: 0, powerW: 60, gradePercent: 0 })
    expect(lifting).toBeCloseTo(1 - 0.1 / HALT_OUT_S)
    expect(comesToRest(NaN, 0, 0)).toBe(false)
  })

  it('passes a reported cadence through on the move and limits it to the wheels at a stop', () => {
    for (const rpm of [0, 55, 120, NaN]) {
      expect(shownCadence(rpm, 0, 0)).toBe(rpm)
      expect(shownCadence(rpm, 8, NaN)).toBe(rpm)
    }
    expect(shownCadence(55, 0, 0.14)).toBe(0)
    expect(shownCadence(55, 0, 1)).toBe(0)
    expect(shownCadence(55, 1.3, 1)).toBeCloseTo(30)
    expect(shownCadence(20, 1.3, 1)).toBe(20)
    // The last part of clipping in blends to the reading without a step.
    let previous = 55
    for (let g = 0; g <= 0.2; g += 0.005) {
      const rpm = shownCadence(55, 0, g)
      expect(rpm).toBeLessThanOrEqual(previous)
      expect(previous - rpm).toBeLessThan(3.1)
      previous = rpm
    }
  })

  it('limits an estimate to slow wheels at a few watts and fades that out with power', () => {
    for (const watts of [1, 3, 5, 12, 25]) {
      expect(plausibleCadence(55, 1.3, watts)).toBeCloseTo(30)
      expect(plausibleCadence(55, 2.4, watts)).toBe(55)
      expect(plausibleCadence(12, 1.3, watts)).toBe(12)
    }
    expect(plausibleCadence(55, 0.3, 75)).toBe(55)
    expect(plausibleCadence(55, 0.3, 400)).toBe(55)
    // No switch anywhere, neither along power nor along speed.
    for (let watts = 0; watts < 100; watts++) {
      const step = plausibleCadence(55, 0.3, watts + 1) - plausibleCadence(55, 0.3, watts)
      expect(step).toBeGreaterThanOrEqual(0)
      expect(step).toBeLessThan(1.6)
    }
    for (let speed = 0; speed < 3; speed += 0.01) {
      const step = plausibleCadence(55, speed + 0.01, 3) - plausibleCadence(55, speed, 3)
      expect(step).toBeGreaterThanOrEqual(0)
      expect(step).toBeLessThan(0.24)
    }
  })

  it('finishes a stop in a pause only if the bike itself stands', () => {
    expect(pausedAtRest({ moving: false, speedMps: 0 })).toBe(true)
    expect(pausedAtRest({ moving: false, speedMps: 0.02 })).toBe(false)
    expect(pausedAtRest({ moving: true, speedMps: 0 })).toBe(false)
    for (const gradePercent of [-5, 0, 6]) {
      const paused = { speedMps: 0, gradePercent }
      let grounded = 0.3
      for (let i = 0; i < 90; i++) {
        const next = nextGrounded(grounded, 1 / 60, { ...paused, atRest: true })
        expect(next - grounded).toBeLessThan(1 / 60 / HALT_IN_S + 1e-9)
        expect(next).toBeGreaterThanOrEqual(grounded)
        grounded = next
      }
      expect(grounded).toBe(1)
      expect(nextGrounded(0.3, 1, { ...paused, atRest: false })).toBe(0.3)
    }
    // Pushing off again counts as usual.
    expect(
      nextGrounded(1, 0.1, { speedMps: 0.1, powerW: 90, gradePercent: 0, atRest: false }),
    ).toBeLessThan(1)
  })

  it('gives replays the same envelope in any order, also for a stop cut short', () => {
    let grounded = 0
    const stop = (powerW: number) => ({ speedMps: 0, powerW, gradePercent: 0 })
    for (let i = 1; i <= 240; i++) {
      const t = i / 60
      grounded = nextGrounded(grounded, 1 / 60, stop(t <= 1.0001 ? 0 : 80))
      expect(groundedAt(10 + t, 10, 11)).toBeCloseTo(grounded, 9)
    }
    expect(groundedAt(9, 10)).toBe(0)
    expect(groundedAt(10 + HALT_IN_S, 10)).toBeCloseTo(1)
    expect(groundedAt(500, 10)).toBe(1)
  })
})
